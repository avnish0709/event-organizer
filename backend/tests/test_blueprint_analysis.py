from __future__ import annotations

from io import BytesIO
from uuid import uuid4

import fitz
import numpy as np
import pytest
from PIL import Image, ImageDraw

from app.services.blueprint_analysis import BlueprintAnalysisError, _merge_duplicate_lines, analyze_blueprint


def raster_blueprint_fixture_a() -> bytes:
    image = Image.new("RGB", (640, 420), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((40, 35, 600, 385), outline="black", width=5)
    draw.line((40, 210, 600, 210), fill="black", width=4)
    draw.line((315, 35, 315, 210), fill="black", width=4)
    draw.rectangle((80, 75, 125, 110), outline="black", width=3)
    out = BytesIO()
    image.save(out, format="PNG")
    return out.getvalue()


def raster_blueprint_fixture_b() -> bytes:
    image = Image.new("RGB", (640, 420), "white")
    draw = ImageDraw.Draw(image)
    draw.polygon([(90, 40), (560, 80), (520, 370), (50, 330)], outline="black", width=6)
    draw.line((100, 100, 480, 300), fill="black", width=5)
    draw.ellipse((260, 140, 350, 230), outline="black", width=5)
    out = BytesIO()
    image.save(out, format="PNG")
    return out.getvalue()


def stadium_blueprint_fixture(*, monochrome: bool = False) -> bytes:
    image = Image.new("RGB", (800, 520), "#fffdf8")
    draw = ImageDraw.Draw(image)
    ink = "#17213b"
    draw.ellipse((72, 46, 728, 474), outline=ink, width=5)
    for inset in (30, 62, 94):
        draw.ellipse((72 + inset, 46 + inset, 728 - inset, 474 - inset), outline="#7b7469", width=3)
    draw.ellipse((235, 145, 565, 375), fill="#4e945d" if not monochrome else "#e0e0e0", outline=ink, width=4)
    for angle in range(0, 360, 45):
        radians = np.deg2rad(angle)
        draw.line((400, 260, 400 + int(315 * np.cos(radians)), 260 + int(200 * np.sin(radians))), fill=ink, width=3)
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def vector_pdf_fixture() -> bytes:
    document = fitz.open()
    page = document.new_page(width=600, height=400)
    page.draw_rect(fitz.Rect(35, 30, 565, 370), width=4)
    page.draw_line(fitz.Point(35, 200), fitz.Point(565, 200), width=3)
    page.draw_rect(fitz.Rect(75, 70, 190, 140), width=2)
    page.insert_text(fitz.Point(95, 105), "STAGE")
    page.insert_text(fitz.Point(400, 285), "SEATING")
    page.insert_text(fitz.Point(500, 180), "EXIT")
    result = document.tobytes()
    document.close()
    return result


def test_distinct_raster_blueprints_produce_input_dependent_candidates():
    asset_id = uuid4()
    first = analyze_blueprint(raster_blueprint_fixture_a(), "plan.png", asset_id)
    second = analyze_blueprint(raster_blueprint_fixture_b(), "plan.png", asset_id)

    assert first.width == second.width == 640
    assert first.height == second.height == 420
    assert first.candidates
    assert second.candidates
    first_lines = [tuple((point.x, point.y) for point in item.pixel_coordinates) for item in first.candidates if item.pixel_geometry == "LineString"]
    second_lines = [tuple((point.x, point.y) for point in item.pixel_coordinates) for item in second.candidates if item.pixel_geometry == "LineString"]
    assert first_lines != second_lines
    assert first.preview_png != second.preview_png
    assert all(item.verification_status == "unverified" for item in first.candidates + second.candidates)


def test_stadium_analysis_proposes_unverified_field_outer_rings_and_radial_evidence_from_input():
    asset = uuid4()
    result = analyze_blueprint(stadium_blueprint_fixture(), "stadium.png", asset, venue_type="cricket-stadium")
    kinds = {item.kind for item in result.candidates}
    assert {"playing_field", "stadium_boundary"} <= kinds
    assert "Stadium pass" in " ".join(result.processing_steps)
    assert all(item.verification_status == "unverified" for item in result.candidates if item.kind in {"playing_field", "stadium_boundary", "seating_level", "sector"})
    assert all(item.source_asset_id == asset for item in result.candidates if item.kind in {"playing_field", "stadium_boundary", "seating_level", "sector"})


def test_stadium_analysis_uses_monochrome_fallback_when_green_field_is_absent():
    result = analyze_blueprint(stadium_blueprint_fixture(monochrome=True), "stadium.png", uuid4(), venue_type="arena")
    assert any(item.kind == "playing_field" and "monochrome" in item.label for item in result.candidates)


def test_pdf_vector_strokes_and_explicit_labels_are_extracted():
    result = analyze_blueprint(vector_pdf_fixture(), "hall.pdf", uuid4(), page_number=1)

    assert result.page_count == 1
    assert result.preview_png.startswith(b"\x89PNG\r\n\x1a\n")
    assert any(item.kind == "line_candidate" and item.detection_method == "pdf_vector" for item in result.candidates)
    assert not any(item.kind in {"stage", "seating_area", "opening"} for item in result.candidates)
    assert {item.text for item in result.label_observations} >= {"STAGE", "SEATING", "EXIT"}
    assert all(item.verification_status == "unverified" for item in result.label_observations)


def test_pdf_page_count_and_selected_page_are_bounded():
    document = fitz.open()
    for _ in range(21):
        document.new_page(width=100, height=100)
    data = document.tobytes()
    document.close()
    with pytest.raises(BlueprintAnalysisError, match="processing limit"):
        analyze_blueprint(data, "many-pages.pdf", uuid4())

    with pytest.raises(BlueprintAnalysisError, match="Choose a PDF page"):
        analyze_blueprint(vector_pdf_fixture(), "one-page.pdf", uuid4(), page_number=2)


def test_raster_dimensions_are_bounded_even_when_file_size_is_small():
    image = Image.new("RGB", (12_001, 10), "white")
    out = BytesIO()
    image.save(out, format="PNG", optimize=True)
    with pytest.raises(BlueprintAnalysisError, match="12,000 pixels per side"):
        analyze_blueprint(out.getvalue(), "too-wide.png", uuid4())


def test_jpeg_blueprint_is_decoded_and_scanned_pdf_is_rendered():
    image = Image.new("RGB", (640, 420), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((40, 40, 600, 380), outline="black", width=7)
    jpeg = BytesIO()
    image.save(jpeg, format="JPEG", quality=95)
    raster = analyze_blueprint(jpeg.getvalue(), "plan.jpg", uuid4())
    assert raster.preview_png.startswith(b"\x89PNG\r\n\x1a\n")
    assert raster.candidates

    document = fitz.open()
    page = document.new_page(width=640, height=420)
    page.insert_image(page.rect, stream=jpeg.getvalue())
    scanned = document.tobytes()
    document.close()
    result = analyze_blueprint(scanned, "scan.pdf", uuid4())
    assert result.page_count == 1
    assert result.candidates


def test_page_two_preview_and_candidates_follow_the_selected_page():
    document = fitz.open()
    page_one = document.new_page(width=600, height=400)
    page_one.draw_line(fitz.Point(30, 40), fitz.Point(550, 40), width=4)
    page_two = document.new_page(width=600, height=400)
    page_two.draw_line(fitz.Point(60, 80), fitz.Point(200, 300), width=4)
    page_two.insert_text(fitz.Point(70, 100), "SECOND PAGE")
    data = document.tobytes()
    document.close()
    first = analyze_blueprint(data, "multi.pdf", uuid4(), page_number=1)
    second = analyze_blueprint(data, "multi.pdf", uuid4(), page_number=2)
    assert second.page_number == 2
    assert second.preview_png != first.preview_png
    assert second.label_observations[0].text == "SECOND"
    first_coords = [(p.x, p.y) for c in first.candidates for p in c.pixel_coordinates]
    second_coords = [(p.x, p.y) for c in second.candidates for p in c.pixel_coordinates]
    assert first_coords != second_coords


def test_blank_and_low_content_drawings_do_not_invent_candidates():
    blank = Image.new("RGB", (480, 320), "white")
    out = BytesIO()
    blank.save(out, format="PNG")
    result = analyze_blueprint(out.getvalue(), "blank.png", uuid4())
    assert result.candidates == []
    assert any("no structural candidates" in item for item in result.processing_steps)


def test_unsupported_image_format_is_rejected():
    image = Image.new("RGB", (16, 16), "white")
    out = BytesIO()
    image.save(out, format="GIF")
    with pytest.raises(BlueprintAnalysisError, match="Detected GIF"):
        analyze_blueprint(out.getvalue(), "plan.gif", uuid4())


def test_line_cleanup_deduplicates_overlaps_but_keeps_opening_gap_and_diagonal():
    source = [(10, 20, 50, 20), (12, 21, 48, 21), (52, 20, 120, 20), (20, 20, 20, 100), (30, 30, 90, 90)]
    result = _merge_duplicate_lines(source, 640, 420)
    assert len(result) == 4
    assert any(abs(line[0] - line[2]) > 10 and abs(line[1] - line[3]) > 10 for line in result)
    horizontal = [line for line in result if abs(line[1] - line[3]) < 2]
    assert len(horizontal) == 2
    assert max(line[0] for line in horizontal) <= min(line[2] for line in horizontal) + 2


@pytest.mark.parametrize("data, filename", [(b"broken", "plan.png"), (b"%PDF-not-a-pdf", "plan.pdf")])
def test_corrupt_blueprints_return_actionable_errors(data, filename):
    with pytest.raises(BlueprintAnalysisError):
        analyze_blueprint(data, filename, uuid4())
