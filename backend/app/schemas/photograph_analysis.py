"""Versioned contracts for actual reference-photograph analysis."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from app.schemas.venue import VenueSchema


class PixelBoundingBox(VenueSchema):
    x1: float = Field(ge=0)
    y1: float = Field(ge=0)
    x2: float = Field(gt=0)
    y2: float = Field(gt=0)

    @model_validator(mode="after")
    def positive_area(self) -> "PixelBoundingBox":
        if self.x2 <= self.x1 or self.y2 <= self.y1:
            raise ValueError("A bounding box must have positive width and height.")
        return self


class PhotographQuality(VenueSchema):
    width: int = Field(gt=0)
    height: int = Field(gt=0)
    brightness_mean: float = Field(ge=0, le=255)
    contrast_std_dev: float = Field(ge=0, le=128)
    laplacian_variance: float = Field(ge=0)
    overexposed_percent: float = Field(ge=0, le=100)
    underexposed_percent: float = Field(ge=0, le=100)
    suitability_score: float = Field(ge=0, le=1)
    orb_keypoint_count: int = Field(ge=0)
    feature_matching_suitability: float = Field(ge=0, le=1)
    score_kind: Literal["heuristic"] = "heuristic"
    warnings: list[str] = Field(default_factory=list, max_length=10)
    duplicate_of_asset_id: UUID | None = None
    duplicate_similarity: float | None = Field(default=None, ge=0, le=1)


class PhotographVisualSummary(VenueSchema):
    """Measured low-level image properties, not architectural detections."""
    dominant_colors: list[str] = Field(min_length=1, max_length=5)
    canny_edge_density: float = Field(ge=0, le=1)
    hough_line_count: int = Field(ge=0, le=5000)
    structural_summary_status: Literal["heuristic_visual_features"] = "heuristic_visual_features"


class PhotographDetection(VenueSchema):
    detection_id: UUID
    source_asset_id: UUID
    class_name: str = Field(min_length=1, max_length=80)
    confidence: float = Field(ge=0, le=1)
    bounding_box: PixelBoundingBox
    model_name: str
    model_version: str
    review_status: Literal["unreviewed", "accepted", "rejected", "edited"] = "unreviewed"
    corrected_class_name: str | None = Field(default=None, max_length=80)
    confirmed_blueprint_element_id: UUID | None = None


class PhotographAnnotation(VenueSchema):
    annotation_id: UUID
    source_asset_id: UUID
    class_name: str = Field(min_length=1, max_length=80)
    bounding_box: PixelBoundingBox
    provenance: Literal["detector", "manual"]
    detection_id: UUID | None = None
    confidence: float | None = Field(default=None, ge=0, le=1)
    review_status: Literal["accepted", "rejected", "edited", "manual"]
    confirmed_blueprint_element_id: UUID | None = None


class PhotographMatch(VenueSchema):
    pair_id: UUID
    first_asset_id: UUID
    second_asset_id: UUID
    status: Literal["overlap_candidate", "insufficient_matches", "not_enough_overlap_evidence"]
    first_keypoint_count: int = Field(ge=0)
    second_keypoint_count: int = Field(ge=0)
    filtered_match_count: int = Field(ge=0)
    inlier_count: int = Field(ge=0)
    inlier_ratio: float = Field(ge=0, le=1)
    perceptual_similarity: float = Field(ge=0, le=1)
    near_duplicate: bool = False
    preview_path: str | None = None


class PhotographAssetResult(VenueSchema):
    asset_id: UUID
    status: Literal["queued", "processing", "complete", "failed"]
    source_width: int | None = Field(default=None, gt=0)
    source_height: int | None = Field(default=None, gt=0)
    analysis_preview_url: str | None = None
    quality: PhotographQuality | None = None
    visual_summary: PhotographVisualSummary | None = None
    detections: list[PhotographDetection] = Field(default_factory=list, max_length=200)
    processing_duration_ms: int | None = Field(default=None, ge=0)
    error: str | None = Field(default=None, max_length=300)


class PhotographAnalysisJob(VenueSchema):
    schema_version: Literal["1.0"] = "1.0"
    job_id: UUID
    project_id: UUID
    status: Literal["queued", "processing", "awaiting_review", "failed"]
    asset_results: list[PhotographAssetResult]
    matches: list[PhotographMatch] = Field(default_factory=list, max_length=45)
    annotations: list[PhotographAnnotation] = Field(default_factory=list, max_length=1000)
    annotation_revision: int = Field(default=0, ge=0)
    annotation_revision_id: UUID | None = None
    model_name: str
    model_version: str
    configuration_fingerprint: str
    omitted_pair_count: int = Field(default=0, ge=0)
    error: str | None = Field(default=None, max_length=300)
    created_at: datetime
    updated_at: datetime


class PhotographAnalysisRequest(VenueSchema):
    asset_ids: list[UUID] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def unique_assets(self) -> "PhotographAnalysisRequest":
        if len(set(self.asset_ids)) != len(self.asset_ids):
            raise ValueError("Photograph asset IDs must be unique.")
        return self


class PhotographAnnotationSaveRequest(VenueSchema):
    request_id: UUID
    annotations: list[PhotographAnnotation] = Field(max_length=1000)
