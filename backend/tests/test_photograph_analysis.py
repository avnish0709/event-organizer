from __future__ import annotations

from io import BytesIO
from uuid import uuid4

import numpy as np
import pytest
from PIL import Image

from app.services.photograph_analysis import (
    PhotographAnalysisError,
    StoredPhotograph,
    analyze_photographs,
    prepare_photograph,
)


class EmptyDetector:
    def predict(self, image: Image.Image):
        return []


class ChairDetector:
    def predict(self, image: Image.Image):
        return [{"className": "chair", "confidence": 0.84, "boundingBox": [0, 0, image.width, image.height]}]


def photo_bytes(*, size=(2000, 1000), seed=41, image_format="JPEG", orientation=None):
    rng = np.random.default_rng(seed)
    pixels = rng.integers(0, 255, (size[1], size[0], 3), dtype=np.uint8)
    image = Image.fromarray(pixels, "RGB")
    stream = BytesIO()
    kwargs = {"quality": 88}
    if orientation is not None:
        exif = Image.Exif()
        exif[274] = orientation
        kwargs["exif"] = exif
    image.save(stream, format=image_format, **kwargs)
    return stream.getvalue()


def test_preprocessing_corrects_exif_orientation_and_bounds_analysis_preview():
    prepared = prepare_photograph(StoredPhotograph(str(uuid4()), "side.jpg", photo_bytes(size=(900, 500), orientation=6)))
    assert (prepared.source_width, prepared.source_height) == (500, 900)
    assert max(prepared.analysis_image.size) <= 1600
    assert prepared.preview_jpeg.startswith(b"\xff\xd8\xff")


def test_invalid_content_and_oversized_source_are_rejected():
    with pytest.raises(PhotographAnalysisError, match="corrupt"):
        prepare_photograph(StoredPhotograph(str(uuid4()), "corrupt.jpg", b"not an image"))
    with pytest.raises(PhotographAnalysisError, match="20 MiB"):
        prepare_photograph(StoredPhotograph(str(uuid4()), "large.jpg", b"x" * (20 * 1024 * 1024 + 1)))


def test_quality_metrics_are_real_heuristics_and_empty_detector_stays_empty():
    photo = StoredPhotograph(str(uuid4()), "texture.jpg", photo_bytes(size=(640, 480)))
    output = analyze_photographs([photo], EmptyDetector())
    result = output.results[0]
    assert result["quality"]["scoreKind"] == "heuristic"
    assert 0 <= result["quality"]["suitabilityScore"] <= 1
    assert result["sourceWidth"] == 640
    assert result["detections"] == []
    assert result["visualSummary"]["structuralSummaryStatus"] == "heuristic_visual_features"
    assert 1 <= len(result["visualSummary"]["dominantColors"]) <= 5
    assert result["visualSummary"]["houghLineCount"] >= 0


def test_detection_box_is_mapped_from_bounded_analysis_to_oriented_source_pixels():
    photo = StoredPhotograph(str(uuid4()), "venue.jpg", photo_bytes(size=(2000, 1000)))
    output = analyze_photographs([photo], ChairDetector())
    detection = output.results[0]["detections"][0]
    assert detection["className"] == "chair"
    assert detection["confidence"] == 0.84
    assert detection["boundingBox"] == {"x1": 0.0, "y1": 0.0, "x2": 2000.0, "y2": 1000.0}


def test_duplicate_detection_and_orb_match_preview_use_actual_distinct_photo_bytes():
    first = photo_bytes(size=(720, 480), seed=221)
    same = first
    different = photo_bytes(size=(720, 480), seed=992)
    output = analyze_photographs([
        StoredPhotograph(str(uuid4()), "first.jpg", first),
        StoredPhotograph(str(uuid4()), "duplicate.jpg", same),
        StoredPhotograph(str(uuid4()), "different.jpg", different),
    ], EmptyDetector())
    assert output.results[1]["quality"]["duplicateOfAssetId"] == output.results[0]["assetId"]
    assert len(output.matches) == 3
    assert any(output.previews.values())
    assert any(item["status"] == "insufficient_matches" for item in output.matches)


def test_pair_comparison_limit_is_bounded_for_ten_photos():
    photos = [StoredPhotograph(str(uuid4()), f"{index}.jpg", photo_bytes(size=(64, 64), seed=index)) for index in range(10)]
    output = analyze_photographs(photos, EmptyDetector())
    assert len(output.matches) <= 12
    assert output.omitted_pairs == 33


def test_corrupt_photo_failure_does_not_discard_valid_photo_analysis():
    output = analyze_photographs([
        StoredPhotograph(str(uuid4()), "valid.jpg", photo_bytes(size=(320, 240))),
        StoredPhotograph(str(uuid4()), "corrupt.jpg", b"bad bytes"),
    ], EmptyDetector())
    assert [item["status"] for item in output.results] == ["complete", "failed"]
    assert output.results[1]["error"]
    assert len(output.photo_previews) == 1
