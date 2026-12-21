"""Bounded image quality, object detection, duplicate and ORB match analysis."""

from __future__ import annotations

import hashlib
import io
import math
import time
import uuid
from dataclasses import dataclass
from typing import Any, Protocol

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from app.services.object_detector import MODEL_NAME, MODEL_VERSION, get_detector

MAX_IMAGE_BYTES = 20 * 1024 * 1024
MAX_IMAGE_PIXELS = 40_000_000
MAX_IMAGE_EDGE = 12_000
ANALYSIS_EDGE = 1_600
PREVIEW_EDGE = 1_200
MAX_MATCH_PAIRS = 12
MAX_DETECTIONS_PER_PHOTO = 100


class PhotographAnalysisError(ValueError):
    pass


class Detector(Protocol):
    def predict(self, image: Image.Image) -> list[dict[str, Any]]: ...


@dataclass(frozen=True)
class StoredPhotograph:
    asset_id: str
    filename: str
    data: bytes


@dataclass
class PreparedPhotograph:
    asset_id: str
    source_width: int
    source_height: int
    image: Image.Image
    analysis_image: Image.Image
    grayscale: np.ndarray
    preview_jpeg: bytes
    sha256: str
    difference_hash: int


@dataclass
class PhotographAnalysisOutput:
    results: list[dict[str, Any]]
    matches: list[dict[str, Any]]
    previews: dict[str, bytes]
    photo_previews: dict[str, bytes]
    omitted_pairs: int


def prepare_photograph(photo: StoredPhotograph) -> PreparedPhotograph:
    if not photo.data or len(photo.data) > MAX_IMAGE_BYTES:
        raise PhotographAnalysisError("Photograph is empty or exceeds the 20 MiB analysis limit.")
    try:
        with Image.open(io.BytesIO(photo.data)) as probe:
            if probe.format not in {"JPEG", "PNG", "WEBP"}:
                raise PhotographAnalysisError("Stored reference photograph must be JPEG, PNG or WebP.")
            if probe.width > MAX_IMAGE_EDGE or probe.height > MAX_IMAGE_EDGE or probe.width * probe.height > MAX_IMAGE_PIXELS:
                raise PhotographAnalysisError("Photograph dimensions exceed the bounded analysis limit.")
            probe.verify()
        with Image.open(io.BytesIO(photo.data)) as decoded:
            oriented = ImageOps.exif_transpose(decoded).convert("RGB")
            oriented.load()
    except PhotographAnalysisError:
        raise
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise PhotographAnalysisError("Photograph content is corrupt or cannot be decoded.") from error

    width, height = oriented.size
    ratio = min(1.0, ANALYSIS_EDGE / max(width, height))
    analysis = oriented.copy() if ratio == 1 else oriented.resize((max(1, round(width * ratio)), max(1, round(height * ratio))), Image.Resampling.LANCZOS)
    preview_ratio = min(1.0, PREVIEW_EDGE / max(width, height))
    preview = oriented.copy() if preview_ratio == 1 else oriented.resize((max(1, round(width * preview_ratio)), max(1, round(height * preview_ratio))), Image.Resampling.LANCZOS)
    output = io.BytesIO()
    preview.save(output, format="JPEG", quality=82, optimize=True)
    gray = cv2.cvtColor(np.asarray(analysis), cv2.COLOR_RGB2GRAY)
    dhash_gray = cv2.resize(gray, (9, 8), interpolation=cv2.INTER_AREA)
    difference_hash = 0
    for value in (dhash_gray[:, 1:] > dhash_gray[:, :-1]).flatten():
        difference_hash = (difference_hash << 1) | int(value)
    return PreparedPhotograph(
        asset_id=photo.asset_id,
        source_width=width,
        source_height=height,
        image=oriented,
        analysis_image=analysis,
        grayscale=gray,
        preview_jpeg=output.getvalue(),
        sha256=hashlib.sha256(photo.data).hexdigest(),
        difference_hash=difference_hash,
    )


def assess_quality(image: PreparedPhotograph) -> dict[str, Any]:
    gray = image.grayscale
    brightness = float(np.mean(gray))
    contrast = float(np.std(gray))
    blur = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    overexposed = float(np.count_nonzero(gray >= 250) * 100 / gray.size)
    underexposed = float(np.count_nonzero(gray <= 5) * 100 / gray.size)
    warnings: list[str] = []
    if min(image.source_width, image.source_height) < 600:
        warnings.append("Low image resolution may limit detail.")
    if blur < 60:
        warnings.append("The photograph may be blurry (Laplacian variance heuristic).")
    if brightness < 45 or underexposed > 25:
        warnings.append("The photograph may be underexposed.")
    if brightness > 220 or overexposed > 20:
        warnings.append("The photograph may be overexposed.")
    if contrast < 28:
        warnings.append("Low image contrast may reduce feature matching.")
    resolution_score = min(1.0, image.source_width * image.source_height / (1920 * 1080))
    blur_score = min(1.0, blur / 220)
    contrast_score = min(1.0, contrast / 70)
    exposure_score = max(0.0, 1.0 - max(0.0, 45 - brightness) / 45 - max(0.0, brightness - 220) / 35 - (overexposed + underexposed) / 100)
    score = max(0.0, min(1.0, 0.25 * resolution_score + 0.30 * blur_score + 0.20 * contrast_score + 0.25 * exposure_score))
    orb = cv2.ORB_create(nfeatures=900, scaleFactor=1.2, nlevels=8, fastThreshold=12)
    keypoints = len(orb.detect(gray, None))
    feature_score = max(0.0, min(1.0, 0.6 * min(1.0, keypoints / 300) + 0.2 * contrast_score + 0.2 * blur_score))
    return {
        "width": image.source_width,
        "height": image.source_height,
        "brightnessMean": round(brightness, 2),
        "contrastStdDev": round(contrast, 2),
        "laplacianVariance": round(blur, 2),
        "overexposedPercent": round(overexposed, 2),
        "underexposedPercent": round(underexposed, 2),
        "suitabilityScore": round(score, 3),
        "orbKeypointCount": keypoints,
        "featureMatchingSuitability": round(feature_score, 3),
        "scoreKind": "heuristic",
        "warnings": warnings,
    }


def summarize_visual_features(image: PreparedPhotograph) -> dict[str, Any]:
    """Extract real colour/edge statistics; never label them as architecture."""
    sample = image.analysis_image.resize((min(320, image.analysis_image.width), min(320, image.analysis_image.height)))
    quantized = sample.quantize(colors=5, method=Image.Quantize.FASTOCTREE)
    palette, counts = quantized.getpalette(), quantized.getcolors(maxcolors=5)
    colors = []
    for _, index in sorted(counts or [], reverse=True):
        rgb = palette[index * 3:index * 3 + 3]
        if len(rgb) == 3:
            colors.append("#" + "".join(f"{channel:02X}" for channel in rgb))
    gray = image.grayscale
    edges = cv2.Canny(gray, 70, 160)
    lines = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=50,
        minLineLength=max(20, min(gray.shape) // 20), maxLineGap=max(4, min(gray.shape) // 100))
    return {
        "dominantColors": colors or ["#808080"],
        "cannyEdgeDensity": round(float(np.count_nonzero(edges) / edges.size), 5),
        "houghLineCount": min(5000, len(lines) if lines is not None else 0),
        "structuralSummaryStatus": "heuristic_visual_features",
    }


def _dhash_similarity(first: int, second: int) -> float:
    return 1 - (first ^ second).bit_count() / 64


def _match_pair(first: PreparedPhotograph, second: PreparedPhotograph) -> tuple[dict[str, Any], bytes | None]:
    orb = cv2.ORB_create(nfeatures=900, scaleFactor=1.2, nlevels=8, fastThreshold=12)
    kp1, descriptors1 = orb.detectAndCompute(first.grayscale, None)
    kp2, descriptors2 = orb.detectAndCompute(second.grayscale, None)
    kp1, kp2 = kp1 or [], kp2 or []
    good: list[Any] = []
    inliers = 0
    preview: bytes | None = None
    if descriptors1 is not None and descriptors2 is not None and len(descriptors1) and len(descriptors2):
        raw = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(descriptors1, descriptors2, k=2)
        good = [pair[0] for pair in raw if len(pair) == 2 and pair[0].distance < 0.75 * pair[1].distance]
        if len(good) >= 4:
            src = np.float32([kp1[item.queryIdx].pt for item in good]).reshape(-1, 1, 2)
            dst = np.float32([kp2[item.trainIdx].pt for item in good]).reshape(-1, 1, 2)
            cv2.setRNGSeed(0)
            _, mask = cv2.findHomography(src, dst, cv2.RANSAC, 4.0, maxIters=400, confidence=0.995)
            if mask is not None:
                inliers = int(mask.ravel().sum())
            drawn = cv2.drawMatches(np.asarray(first.analysis_image), kp1, np.asarray(second.analysis_image), kp2, good[:40], None, flags=cv2.DrawMatchesFlags_NOT_DRAW_SINGLE_POINTS)
            max_preview = 1500
            if drawn.shape[1] > max_preview:
                scale = max_preview / drawn.shape[1]
                drawn = cv2.resize(drawn, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
            ok, encoded = cv2.imencode(".jpg", drawn, [cv2.IMWRITE_JPEG_QUALITY, 78])
            if ok:
                preview = encoded.tobytes()
    ratio = inliers / max(1, min(len(kp1), len(kp2)))
    similarity = _dhash_similarity(first.difference_hash, second.difference_hash)
    if len(good) < 4:
        status = "insufficient_matches"
    elif inliers >= 8 and ratio >= 0.06:
        status = "overlap_candidate"
    else:
        status = "not_enough_overlap_evidence"
    pair_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"event-organizer-photo-pair:{first.asset_id}:{second.asset_id}"))
    return ({
        "pairId": pair_id,
        "firstAssetId": first.asset_id,
        "secondAssetId": second.asset_id,
        "status": status,
        "firstKeypointCount": len(kp1),
        "secondKeypointCount": len(kp2),
        "filteredMatchCount": len(good),
        "inlierCount": inliers,
        "inlierRatio": round(min(1.0, ratio), 4),
        "perceptualSimilarity": round(similarity, 4),
        "nearDuplicate": similarity >= 0.875,
        "previewPath": f"matches/{pair_id}.jpg" if preview else None,
    }, preview)


def analyze_photographs(photos: list[StoredPhotograph], detector: Detector | None = None) -> PhotographAnalysisOutput:
    if not 1 <= len(photos) <= 10:
        raise PhotographAnalysisError("Select between 1 and 10 stored reference photographs.")
    prepared: list[PreparedPhotograph] = []
    results: list[dict[str, Any]] = []
    model = detector or get_detector()
    for photo in photos:
        started = time.perf_counter()
        try:
            image = prepare_photograph(photo)
            prepared.append(image)
            quality = assess_quality(image)
            visual_summary = summarize_visual_features(image)
            detections: list[dict[str, Any]] = []
            for item in model.predict(image.analysis_image):
                x1, y1, x2, y2 = item["boundingBox"]
                x_scale = image.source_width / image.analysis_image.width
                y_scale = image.source_height / image.analysis_image.height
                box = [max(0, x1 * x_scale), max(0, y1 * y_scale), min(image.source_width, x2 * x_scale), min(image.source_height, y2 * y_scale)]
                if box[2] <= box[0] or box[3] <= box[1]:
                    continue
                detections.append({
                    "detectionId": str(uuid.uuid4()), "sourceAssetId": photo.asset_id,
                    "className": str(item["className"]), "confidence": round(float(item["confidence"]), 4),
                    "boundingBox": {"x1": round(box[0], 2), "y1": round(box[1], 2), "x2": round(box[2], 2), "y2": round(box[3], 2)},
                    "modelName": MODEL_NAME, "modelVersion": MODEL_VERSION, "reviewStatus": "unreviewed",
                })
                if len(detections) >= MAX_DETECTIONS_PER_PHOTO:
                    break
            results.append({
                "assetId": photo.asset_id, "status": "complete", "sourceWidth": image.source_width,
                "sourceHeight": image.source_height, "quality": quality, "visualSummary": visual_summary, "detections": detections,
                "processingDurationMs": max(0, round((time.perf_counter() - started) * 1000)),
            })
        except Exception as error:
            # Keep corruption/inference failure local to this image so other actual photos can finish.
            results.append({"assetId": photo.asset_id, "status": "failed", "detections": [], "processingDurationMs": max(0, round((time.perf_counter() - started) * 1000)), "error": (str(error) or "This photograph could not be analyzed.")[:300]})
    pairs = [(first, second) for index, first in enumerate(prepared) for second in prepared[index + 1:]]
    selected_pairs = pairs[:MAX_MATCH_PAIRS]
    matches: list[dict[str, Any]] = []
    previews: dict[str, bytes] = {}
    for first, second in selected_pairs:
        result, preview = _match_pair(first, second)
        matches.append(result)
        if preview is not None:
            previews[result["pairId"]] = preview
    # Duplicate signatures supplement ORB overlap evidence; no geometry is inferred.
    for index, image in enumerate(prepared):
        prior = next((candidate for candidate in prepared[:index] if candidate.sha256 == image.sha256), None)
        if prior is None:
            prior = next((candidate for candidate in prepared[:index] if _dhash_similarity(candidate.difference_hash, image.difference_hash) >= 0.875), None)
        if prior is not None:
            results[index]["quality"]["duplicateOfAssetId"] = prior.asset_id
            results[index]["quality"]["duplicateSimilarity"] = round(_dhash_similarity(prior.difference_hash, image.difference_hash), 4)
            results[index]["quality"]["warnings"].append("This photograph appears identical or near-duplicate to another selected photo.")
    return PhotographAnalysisOutput(results, matches, previews, {item.asset_id: item.preview_jpeg for item in prepared}, len(pairs) - len(selected_pairs))
