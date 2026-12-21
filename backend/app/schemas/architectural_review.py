"""User-reviewed architectural interpretation of source photographs."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from app.schemas.venue import VenueSchema


class PhotographViewpoint(VenueSchema):
    source_asset_id: UUID
    viewpoint: Literal["front", "rear", "side", "stage_facing_audience", "audience_facing_stage", "balcony", "exterior", "unknown"] = "unknown"
    reviewed: bool = False


class ArchitecturalObservation(VenueSchema):
    observation_id: UUID
    feature: Literal["venue_interior", "stage", "seating", "floor_slope", "aisle", "balcony", "ceiling", "wall", "pillar", "curtain", "screen", "lighting", "speaker", "material", "other"]
    description: str = Field(min_length=1, max_length=500)
    source_asset_ids: list[UUID] = Field(min_length=1, max_length=10)
    evidence: str = Field(min_length=1, max_length=500)
    confidence: float = Field(ge=0, le=1, allow_inf_nan=False)
    uncertainty: str = Field(min_length=1, max_length=300)
    provenance: Literal["manual_review", "computer_vision_visual_summary"]
    review_status: Literal["accepted", "rejected", "corrected"]


class ReviewedArchitectureProfile(VenueSchema):
    """Explicitly confirmed controls; no uncalibrated photograph measurement is implied."""
    stage_width_m: float = Field(gt=0.5, le=300, allow_inf_nan=False)
    stage_depth_m: float = Field(gt=0.5, le=300, allow_inf_nan=False)
    stage_height_m: float = Field(gt=0, le=30, allow_inf_nan=False)
    stage_x_m: float = Field(ge=-5000, le=5000, allow_inf_nan=False)
    stage_z_m: float = Field(ge=-5000, le=5000, allow_inf_nan=False)
    stage_shape: Literal["rectangular", "elliptical"] = "rectangular"
    seating_rows: int = Field(ge=0, le=200)
    seats_per_row: int = Field(ge=0, le=200)
    aisle_count: int = Field(ge=0, le=20)
    row_spacing_m: float = Field(ge=0.55, le=2, allow_inf_nan=False)
    seat_spacing_m: float = Field(ge=0.4, le=1.5, allow_inf_nan=False)
    row_rise_m: float = Field(ge=0, le=0.5, allow_inf_nan=False)
    tier_count: int = Field(default=1, ge=1, le=6)
    balcony_count: int = Field(default=0, ge=0, le=3)
    ceiling_shape: Literal["flat", "vaulted", "none"] = "flat"
    wall_color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    floor_color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    stage_color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    seating_color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    observations: list[ArchitecturalObservation] = Field(default_factory=list, max_length=100)
    viewpoints: list[PhotographViewpoint] = Field(min_length=1, max_length=10)
    source_asset_ids: list[UUID] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def valid_photo_review(self) -> "ReviewedArchitectureProfile":
        assets = set(self.source_asset_ids)
        if len(assets) != len(self.source_asset_ids):
            raise ValueError("Source photograph IDs must be unique.")
        if {item.source_asset_id for item in self.viewpoints} != assets:
            raise ValueError("Every source photograph must have exactly one viewpoint review.")
        if any(not set(item.source_asset_ids).issubset(assets) for item in self.observations):
            raise ValueError("Architectural observations must reference selected source photographs.")
        if bool(self.seating_rows) != bool(self.seats_per_row):
            raise ValueError("Seating rows and seats per row must both be zero or both be positive.")
        return self


class ArchitecturalReviewRevision(VenueSchema):
    schema_version: Literal["1.0"] = "1.0"
    project_id: UUID
    job_id: UUID
    revision_id: UUID
    revision: int = Field(ge=1)
    profile: ReviewedArchitectureProfile
    created_at: datetime


class ArchitecturalReviewSaveRequest(VenueSchema):
    request_id: UUID
    job_id: UUID
    profile: ReviewedArchitectureProfile

