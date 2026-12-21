"""Bounded, explainable image processing for real uploaded venue blueprints."""

from __future__ import annotations

import math
from dataclasses import dataclass
from io import BytesIO
from uuid import UUID, uuid4

import cv2
import fitz
import numpy as np
from PIL import Image
from shapely.geometry import Polygon

from app.schemas.geometry import BlueprintCandidate, BlueprintTextObservation, PixelPoint
from app.services.file_validation import validate_upload

MAX_PDF_PAGES = 20
MAX_PDF_DRAWINGS = 20_000
MAX_IMAGE_EDGE = 12_000
MAX_IMAGE_PIXELS = 40_000_000
MAX_RENDER_EDGE = 2_400
MAX_LINES = 800
MAX_BOUNDARIES = 8
MAX_CANDIDATES = 1_000
PROCESSING_VERSION = "phase6.1-cv-3-stadium"


class BlueprintAnalysisError(ValueError):
    """An input or processing issue that can be explained to the project owner."""


@dataclass(frozen=True)
class AnalysisOutput:
    width: int
    height: int
    page_count: int
    page_number: int
    preview_png: bytes
    candidates: list[BlueprintCandidate]
    label_observations: list[BlueprintTextObservation]
    processing_steps: list[str]


def _point(x: float, y: float, width: int, height: int) -> PixelPoint:
    return PixelPoint(x=max(0, min(float(width), x)), y=max(0, min(float(height), y)))


def _cubic_points(p0: fitz.Point, p1: fitz.Point, p2: fitz.Point, p3: fitz.Point, samples: int = 8) -> list[tuple[float, float, float, float]]:
    output = []
    previous = p0
    for index in range(1, samples + 1):
        t = index / samples
        inv = 1 - t
        current = fitz.Point(
            inv**3 * p0.x + 3 * inv**2 * t * p1.x + 3 * inv * t**2 * p2.x + t**3 * p3.x,
            inv**3 * p0.y + 3 * inv**2 * t * p1.y + 3 * inv * t**2 * p2.y + t**3 * p3.y,
        )
        output.append((previous.x, previous.y, current.x, current.y))
        previous = current
    return output


def _pdf_vector_lines(page: fitz.Page, scale_x: float, scale_y: float) -> list[tuple[float, float, float, float]]:
    """Extract bounded line, rect, quad, and flattened cubic vector strokes."""
    lines: list[tuple[float, float, float, float]] = []
    try:
        drawings = page.get_drawings()
    except Exception as error:
        raise BlueprintAnalysisError("The selected PDF page has unreadable vector drawing data.") from error
    for drawing in drawings[:MAX_PDF_DRAWINGS]:
        for item in drawing.get("items", ()):
            kind = item[0]
            if kind == "l":
                p1, p2 = item[1], item[2]
                lines.append((p1.x * scale_x, p1.y * scale_y, p2.x * scale_x, p2.y * scale_y))
            elif kind == "re":
                rect = item[1]
                left, top, right, bottom = rect.x0 * scale_x, rect.y0 * scale_y, rect.x1 * scale_x, rect.y1 * scale_y
                lines.extend(((left, top, right, top), (right, top, right, bottom), (right, bottom, left, bottom), (left, bottom, left, top)))
            elif kind == "qu":
                quad = item[1]
                points = [quad.ul, quad.ur, quad.lr, quad.ll, quad.ul]
                lines.extend((a.x * scale_x, a.y * scale_y, b.x * scale_x, b.y * scale_y) for a, b in zip(points, points[1:]))
            elif kind == "c":
                lines.extend((x1 * scale_x, y1 * scale_y, x2 * scale_x, y2 * scale_y) for x1, y1, x2, y2 in _cubic_points(*item[1:5]))
            if len(lines) >= MAX_LINES * 4:
                return lines[:MAX_LINES * 4]
    return [line for line in lines if math.hypot(line[2] - line[0], line[3] - line[1]) >= 3 and all(math.isfinite(v) for v in line)]


def _merge_duplicate_lines(lines: list[tuple[float, float, float, float]], width: int, height: int) -> list[tuple[float, float, float, float]]:
    """Merge only substantially overlapping collinear segments, preserving openings."""
    tolerance = max(1.0, min(5.0, min(width, height) * 0.0012))
    gap_tolerance = max(0.5, min(1.5, min(width, height) * 0.0003))
    groups: list[dict[str, object]] = []
    for x1, y1, x2, y2 in lines:
        dx, dy = x2 - x1, y2 - y1
        if math.hypot(dx, dy) < max(3.0, min(width, height) * 0.004):
            continue
        angle = math.atan2(dy, dx) % math.pi
        ux, uy = math.cos(angle), math.sin(angle)
        nx, ny = -uy, ux
        offset = nx * x1 + ny * y1
        start, end = sorted((ux * x1 + uy * y1, ux * x2 + uy * y2))
        found = None
        for group in groups:
            angle_gap = abs(angle - float(group["angle"]))
            angle_gap = min(angle_gap, math.pi - angle_gap)
            if angle_gap <= math.radians(2) and abs(offset - float(group["offset"])) <= tolerance:
                intervals = group["intervals"]
                if any(start <= old_end + gap_tolerance and end >= old_start - gap_tolerance for old_start, old_end in intervals):
                    found = group
                    break
        if found is None:
            groups.append({"angle": angle, "offset": offset, "offset_count": 1, "intervals": [(start, end)]})
        else:
            count = int(found["offset_count"])
            found["offset"] = (float(found["offset"]) * count + offset) / (count + 1)
            found["offset_count"] = count + 1
            found["intervals"].append((start, end))
            values = found["intervals"]
            consolidated = []
            for interval_start, interval_end in sorted(values):
                if consolidated and interval_start <= consolidated[-1][1] + gap_tolerance:
                    consolidated[-1] = (consolidated[-1][0], max(consolidated[-1][1], interval_end))
                else:
                    consolidated.append((interval_start, interval_end))
            found["intervals"] = consolidated

    merged: list[tuple[float, float, float, float]] = []
    for group in groups:
        angle, offset = float(group["angle"]), float(group["offset"])
        ux, uy = math.cos(angle), math.sin(angle)
        nx, ny = -uy, ux
        for start, end in group["intervals"]:
            merged.append((ux * start + nx * offset, uy * start + ny * offset, ux * end + nx * offset, uy * end + ny * offset))
    return merged[:MAX_LINES]


def _pdf_label_observations(page: fitz.Page, scale_x: float, scale_y: float, width: int, height: int, asset_id: UUID, page_number: int) -> list[BlueprintTextObservation]:
    """Store actual PDF words separately; a word box is not a structure footprint."""
    observations: list[BlueprintTextObservation] = []
    try:
        words = page.get_text("words")
    except Exception as error:
        raise BlueprintAnalysisError("Text observations could not be read from this PDF page.") from error
    for word in words[:20_000]:
        x0, y0, x1, y1, text = word[:5]
        if not str(text).strip() or x1 <= x0 or y1 <= y0:
            continue
        observations.append(BlueprintTextObservation(
            id=uuid4(), text=str(text)[:200],
            pixelBounds=[_point(x0 * scale_x, y0 * scale_y, width, height), _point(x1 * scale_x, y1 * scale_y, width, height)],
            sourceAssetId=asset_id, sourcePage=page_number,
        ))
        if len(observations) >= 200:
            break
    return observations


def _stadium_candidates(rgb: np.ndarray, asset_id: UUID, page_number: int) -> tuple[list[BlueprintCandidate], list[str]]:
    """Return only evidence-backed field/outer/ring candidates for stadium plans."""
    height, width = rgb.shape[:2]
    image_area = float(width * height)
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    green_mask = cv2.inRange(hsv, np.array([28, 38, 32], np.uint8), np.array([100, 255, 255], np.uint8))
    scale = max(1, round(min(width, height) * 0.004))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (scale * 2 + 1, scale * 2 + 1))
    green_mask = cv2.morphologyEx(green_mask, cv2.MORPH_OPEN, kernel)
    green_mask = cv2.morphologyEx(green_mask, cv2.MORPH_CLOSE, kernel, iterations=2)
    green_contours, green_hierarchy = cv2.findContours(green_mask, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    binary = cv2.adaptiveThreshold(cv2.medianBlur(gray, 3), 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 8)
    binary = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, kernel, iterations=2)
    mono_contours, _ = cv2.findContours(binary, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)

    def valid_contour(contour: np.ndarray, *, min_ratio: float = 0.008, max_ratio: float = 0.82) -> bool:
        area = cv2.contourArea(contour)
        x, y, w, h = cv2.boundingRect(contour)
        margin = min(width, height) * 0.018
        return (image_area * min_ratio <= area <= image_area * max_ratio and w >= width * 0.12 and h >= height * 0.12
                and x > margin and y > margin and x + w < width - margin and y + h < height - margin)

    def make_region(contour: np.ndarray, kind: str, label: str, confidence: float, method: str) -> BlueprintCandidate:
        perimeter = cv2.arcLength(contour, True)
        approx = cv2.approxPolyDP(contour, max(1.0, perimeter * 0.003), True)
        coords = [(float(p[0][0]), float(p[0][1])) for p in approx]
        if len(coords) < 3:
            coords = [(float(p[0][0]), float(p[0][1])) for p in contour[::max(1, len(contour) // 64)]]
        if len(coords) > 200:
            coords = coords[::math.ceil(len(coords) / 200)]
        if coords and coords[0] != coords[-1]:
            coords.append(coords[0])
        return BlueprintCandidate(
            id=uuid4(), kind=kind, label=label, pixelGeometry="Polygon",
            pixelCoordinates=[_point(x, y, width, height) for x, y in coords],
            confidence=confidence, uncertaintyPixels=max(3, min(width, height) * 0.006),
            detectionMethod=method, sourceAssetId=asset_id, sourcePage=page_number,
        )

    def make_ellipse(contour: np.ndarray, kind: str, label: str, confidence: float) -> BlueprintCandidate | None:
        if len(contour) < 5:
            return None
        (cx, cy), (axis_a, axis_b), angle_deg = cv2.fitEllipse(contour)
        if min(axis_a, axis_b) <= 1 or max(axis_a, axis_b) / min(axis_a, axis_b) > 4.5:
            return None
        angle = math.radians(angle_deg)
        points = []
        for index in range(48):
            theta = index * 2 * math.pi / 48
            local_x, local_y = axis_a * 0.5 * math.cos(theta), axis_b * 0.5 * math.sin(theta)
            points.append(_point(cx + local_x * math.cos(angle) - local_y * math.sin(angle), cy + local_x * math.sin(angle) + local_y * math.cos(angle), width, height))
        points.append(points[0])
        return BlueprintCandidate(
            id=uuid4(), kind=kind, label=label, pixelGeometry="Polygon", pixelCoordinates=points,
            confidence=confidence, uncertaintyPixels=max(4, min(width, height) * 0.009),
            detectionMethod="raster_contour", sourceAssetId=asset_id, sourcePage=page_number,
        )

    candidates: list[BlueprintCandidate] = []
    steps: list[str] = ["Stadium pass: applied HSV green segmentation with open/close morphology; candidates remain unverified."]
    green_options = [item for item in green_contours if valid_contour(item, min_ratio=0.004, max_ratio=0.30)]
    field = max(green_options, key=cv2.contourArea) if green_options else None
    method = "raster_contour"
    if field is not None:
        fitted = make_ellipse(field, "playing_field", "Approximate ellipse fit for green playing field; verify", 0.68)
        candidates.append(fitted or make_region(field, "playing_field", "Possible green playing field; verify contour", 0.58, method))
        steps.append("Green-region evidence found for a possible playing field.")
    else:
        usable = [item for item in mono_contours if valid_contour(item, min_ratio=0.01, max_ratio=0.70)]
        if usable:
            # Keep the most compact supported inner closed region as a candidate, never confirmed.
            field = min(usable, key=lambda item: abs(cv2.contourArea(item) / image_area - 0.12))
            candidates.append(make_region(field, "playing_field", "Possible inner playing region from monochrome contours; verify", 0.38, "raster_contour"))
            steps.append("Monochrome fallback used nested closed contours; the inner-region classification is low confidence.")
        else:
            steps.append("Neither green segmentation nor monochrome closed-region analysis found a supported playing field.")

    # Find a larger, similarly centered closed contour to support an outer boundary.
    outer = None
    if field is not None:
        fx, fy, fw, fh = cv2.boundingRect(field)
        field_center = np.array([fx + fw / 2, fy + fh / 2])
        options = [item for item in mono_contours if valid_contour(item, min_ratio=0.03, max_ratio=0.82)
                   and cv2.contourArea(item) > cv2.contourArea(field) * 1.45]
        centered = []
        for item in options:
            x, y, w, h = cv2.boundingRect(item)
            center_gap = np.linalg.norm(np.array([x + w / 2, y + h / 2]) - field_center) / max(width, height)
            if center_gap <= 0.12:
                centered.append((center_gap, item))
        if centered:
            # Prefer the largest centered closed contour in the useful image range;
            # nearer nested bands are evaluated as seating levels below.
            outer = max(centered, key=lambda pair: cv2.contourArea(pair[1]))[1]
            fitted = make_ellipse(outer, "stadium_boundary", "Approximate ellipse fit for outer stadium perimeter; verify", 0.58 if green_options else 0.34)
            candidates.append(fitted or make_region(outer, "stadium_boundary", "Possible outer stadium perimeter; verify", 0.5 if green_options else 0.3, "raster_contour"))
            steps.append("A larger centered closed contour supports an approximate outer stadium boundary.")

    if field is not None and outer is not None:
        outer_area = cv2.contourArea(outer)
        nested = []
        source_contours = mono_contours
        for item in source_contours:
            area = cv2.contourArea(item)
            if area <= cv2.contourArea(field) * 1.12 or area >= outer_area * 0.97:
                continue
            x, y, w, h = cv2.boundingRect(item)
            fx, fy, fw, fh = cv2.boundingRect(outer)
            if abs((x + w / 2) - (fx + fw / 2)) < width * 0.08 and abs((y + h / 2) - (fy + fh / 2)) < height * 0.08:
                nested.append(item)
        nested = sorted(nested, key=cv2.contourArea, reverse=True)[:4]
        for index, contour in enumerate(nested):
            candidates.append(make_region(contour, "seating_level", f"Possible concentric seating level {index + 1}; verify", 0.40, "raster_contour"))
        if nested:
            steps.append(f"Found {len(nested)} additional nested closed bands as possible seating levels; no vertical elevation was inferred.")
        else:
            steps.append("No reliable concentric seating level bands were separated; tier count and elevations must remain user-configured assumptions.")

        moments = cv2.moments(outer)
        if moments["m00"]:
            center = (moments["m10"] / moments["m00"], moments["m01"] / moments["m00"])
            edges = cv2.Canny(gray, 45, 135)
            hough = cv2.HoughLinesP(edges, 1, np.pi / 180, max(20, min(width, height) // 30), minLineLength=min(width, height) * 0.10, maxLineGap=min(width, height) * 0.025)
            radial = []
            if hough is not None:
                for raw in hough[:MAX_LINES]:
                    x1, y1, x2, y2 = map(float, raw[0])
                    dx, dy = x2 - x1, y2 - y1
                    segment = max(math.hypot(dx, dy), 1)
                    distance = abs(dy * center[0] - dx * center[1] + x2 * y1 - y2 * x1) / segment
                    if distance <= min(width, height) * 0.035:
                        radial.append((x1, y1, x2, y2))
            if len(radial) >= 4:
                for index, line in enumerate(radial[:12]):
                    candidates.append(BlueprintCandidate(
                        id=uuid4(), kind="sector", label=f"Possible radial sector divider {index + 1}; verify",
                        pixelGeometry="LineString", pixelCoordinates=[_point(line[0], line[1], width, height), _point(line[2], line[3], width, height)],
                        confidence=0.32, uncertaintyPixels=5, detectionMethod="hough_line",
                        sourceAssetId=asset_id, sourcePage=page_number,
                    ))
                steps.append(f"Hough detected {len(radial[:12])} long lines near the stadium center as possible sector dividers; confidence is low.")
            else:
                steps.append("Radial Hough evidence was insufficient; no sectors or aisles were inferred.")

    return candidates[:32], steps


def analyze_blueprint(data: bytes, filename: str, asset_id: UUID, *, page_number: int = 1, max_bytes: int = 20 * 1024 * 1024, venue_type: str | None = None) -> AnalysisOutput:
    """Analyze one selected PDF page or raster image; output only unverified evidence."""
    try:
        validated = validate_upload(filename, None, data, purpose="blueprint", max_bytes=max_bytes)
    except ValueError as error:
        raise BlueprintAnalysisError(str(error)) from error

    vector_lines: list[tuple[float, float, float, float]] = []
    observations: list[BlueprintTextObservation] = []
    if validated.content_type == "application/pdf":
        try:
            with fitz.open(stream=data, filetype="pdf") as document:
                page_count = document.page_count
                if page_count < 1:
                    raise BlueprintAnalysisError("The blueprint PDF has no pages.")
                if page_count > MAX_PDF_PAGES:
                    raise BlueprintAnalysisError(f"The blueprint has {page_count} pages; the processing limit is {MAX_PDF_PAGES}.")
                if page_number < 1 or page_number > page_count:
                    raise BlueprintAnalysisError(f"Choose a PDF page from 1 to {page_count}.")
                page = document[page_number - 1]
                scale = min(MAX_RENDER_EDGE / page.rect.width, MAX_RENDER_EDGE / page.rect.height, 2.5)
                pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), colorspace=fitz.csRGB, alpha=False)
                width, height = pix.width, pix.height
                if width <= 0 or height <= 0 or width * height > MAX_IMAGE_PIXELS:
                    raise BlueprintAnalysisError("The selected PDF page exceeds the safe image dimensions for analysis.")
                rgb = np.frombuffer(pix.samples, dtype=np.uint8).reshape(height, width, pix.n)[..., :3].copy()
                scale_x, scale_y = width / page.rect.width, height / page.rect.height
                vector_lines = _pdf_vector_lines(page, scale_x, scale_y)
                observations = _pdf_label_observations(page, scale_x, scale_y, width, height, asset_id, page_number)
        except BlueprintAnalysisError:
            raise
        except Exception as error:
            raise BlueprintAnalysisError("The selected PDF page could not be rendered. Re-export it and try again.") from error
        page_count_for_result = page_count
        preview_note = "Rendered the selected PDF page from the private uploaded blueprint."
    else:
        try:
            with Image.open(BytesIO(validated.data)) as image:
                image.load()
                original_width, original_height = image.size
                if original_width > MAX_IMAGE_EDGE or original_height > MAX_IMAGE_EDGE or original_width * original_height > MAX_IMAGE_PIXELS:
                    raise BlueprintAnalysisError("Blueprint images must be at most 12,000 pixels per side and 40 megapixels overall.")
                rgb = np.asarray(image.convert("RGB"), dtype=np.uint8)
        except BlueprintAnalysisError:
            raise
        except Exception as error:
            raise BlueprintAnalysisError("The uploaded blueprint image could not be decoded.") from error
        if max(original_width, original_height) > MAX_RENDER_EDGE:
            ratio = MAX_RENDER_EDGE / max(original_width, original_height)
            rgb = cv2.resize(rgb, (round(original_width * ratio), round(original_height * ratio)), interpolation=cv2.INTER_AREA)
        height, width = rgb.shape[:2]
        page_count_for_result = 1
        page_number = 1
        preview_note = "Loaded the uploaded raster blueprint and bounded the analysis resolution."

    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    denoised = cv2.medianBlur(gray, 3)
    gray_std = float(np.std(denoised))
    edge_density = float(np.count_nonzero(cv2.Canny(denoised, 50, 150)) / (width * height))
    candidates: list[BlueprintCandidate] = []
    processing_steps = [preview_note, "Converted to grayscale and median-filtered image noise."]
    if gray_std < 1.0 or edge_density < 0.00008:
        processing_steps.append("The page has little visible line evidence; no structural candidates were inferred.")
    else:
        threshold = cv2.adaptiveThreshold(denoised, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 8)
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
        closed = cv2.morphologyEx(threshold, cv2.MORPH_CLOSE, kernel, iterations=1)
        cleaned = cv2.morphologyEx(closed, cv2.MORPH_OPEN, np.ones((2, 2), dtype=np.uint8), iterations=1)
        edges = cv2.Canny(denoised, 50, 150, apertureSize=3, L2gradient=True)
        threshold_value = max(18, min(width, height) // 90)
        min_length = max(20, min(width, height) * 0.018)
        max_gap = max(6, min(width, height) * 0.008)
        hough = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=threshold_value, minLineLength=min_length, maxLineGap=max_gap)
        raster_lines = [tuple(map(float, line[0])) for line in hough[:MAX_LINES]] if hough is not None else []
        lines = _merge_duplicate_lines(vector_lines[:MAX_LINES] + raster_lines, width, height)
        for x1, y1, x2, y2 in lines:
            vector_match = any(math.hypot(x1 - a, y1 - b) < 3 and math.hypot(x2 - c, y2 - d) < 3 for a, b, c, d in vector_lines[:MAX_LINES * 4])
            candidates.append(BlueprintCandidate(
                id=uuid4(), kind="line_candidate", label="Unclassified line evidence", pixelGeometry="LineString",
                pixelCoordinates=[_point(x1, y1, width, height), _point(x2, y2, width, height)],
                confidence=0.5 if vector_match else 0.32, uncertaintyPixels=2.0 if vector_match else 5.0,
                detectionMethod="pdf_vector" if vector_match else "hough_line", sourceAssetId=asset_id, sourcePage=page_number,
            ))

        contours, _ = cv2.findContours(cleaned, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        boundary_count = 0
        structural_count = 0
        minimum_area = max(20.0, width * height * 0.00015)
        for contour in sorted(contours, key=cv2.contourArea, reverse=True)[:2_000]:
            area = cv2.contourArea(contour)
            if area < minimum_area:
                continue
            perimeter = cv2.arcLength(contour, True)
            approximation = cv2.approxPolyDP(contour, max(0.8, 0.006 * perimeter), True)
            if len(approximation) < 4 or len(approximation) > 40:
                continue
            coords = [(float(point[0][0]), float(point[0][1])) for point in approximation]
            polygon = Polygon(coords)
            if not polygon.is_valid:
                polygon = polygon.buffer(0)
            if polygon.is_empty or polygon.geom_type != "Polygon" or not polygon.is_valid or polygon.area <= minimum_area:
                continue
            area_ratio = polygon.area / (width * height)
            if 0.025 <= area_ratio <= 0.96 and boundary_count < MAX_BOUNDARIES:
                compactness = 4 * math.pi * polygon.area / max(perimeter * perimeter, 1)
                candidates.append(BlueprintCandidate(
                    id=uuid4(), kind="boundary_candidate", label="Possible closed boundary; verify the full region",
                    pixelGeometry="Polygon", pixelCoordinates=[_point(x, y, width, height) for x, y in coords + [coords[0]]],
                    confidence=min(0.45, 0.18 + area_ratio * 0.2 + compactness * 0.1), uncertaintyPixels=max(4, min(width, height) * 0.01),
                    detectionMethod="raster_contour", sourceAssetId=asset_id, sourcePage=page_number,
                ))
                boundary_count += 1
            min_x, min_y, max_x, max_y = polygon.bounds
            box_width, box_height = max_x - min_x, max_y - min_y
            aspect = box_width / box_height if box_height else 0
            if 4 <= box_width <= min(width, height) * 0.07 and 4 <= box_height <= min(width, height) * 0.07 and 0.65 <= aspect <= 1.5 and structural_count < 100:
                points = list(polygon.minimum_rotated_rectangle.exterior.coords)
                candidates.append(BlueprintCandidate(
                    id=uuid4(), kind="structural_candidate", label="Small square feature; possible pillar, verify manually",
                    pixelGeometry="Polygon", pixelCoordinates=[_point(x, y, width, height) for x, y in points], confidence=0.2,
                    uncertaintyPixels=5, detectionMethod="raster_contour", sourceAssetId=asset_id, sourcePage=page_number,
                ))
                structural_count += 1
            if len(candidates) >= MAX_CANDIDATES:
                break
        processing_steps.extend([
            "Applied adaptive thresholding and morphological close/open operations.",
            "Ran Canny edges and probabilistic Hough line detection.",
            f"Merged overlapping duplicate segments; found {len(lines)} line candidates, {boundary_count} alternate boundary candidates, and {len(contours)} contours.",
            "Line and contour results remain unverified evidence; PDF text is stored separately and is not used as a structure footprint.",
        ])

    if venue_type in {"cricket-stadium", "stadium", "arena", "indoor-sports-arena"}:
        stadium, stadium_steps = _stadium_candidates(rgb, asset_id, page_number)
        candidates.extend(stadium)
        processing_steps.extend(stadium_steps)

    output = BytesIO()
    Image.fromarray(rgb, "RGB").save(output, format="PNG", optimize=True)
    return AnalysisOutput(
        width=width, height=height, page_count=page_count_for_result, page_number=page_number,
        preview_png=output.getvalue(), candidates=candidates[:MAX_CANDIDATES], label_observations=observations,
        processing_steps=processing_steps,
    )
