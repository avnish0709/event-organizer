"""Versioned editable venue-scene contract (meters, X/Z ground plane, Y up)."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from app.schemas.venue import VenueSchema, VenueType


class SceneVector(VenueSchema):
    x: float = Field(ge=-5000, le=5000, allow_inf_nan=False)
    y: float = Field(ge=-5000, le=5000, allow_inf_nan=False)
    z: float = Field(ge=-5000, le=5000, allow_inf_nan=False)


class SceneDimensions(VenueSchema):
    x: float = Field(gt=0, le=10000, allow_inf_nan=False)
    y: float = Field(gt=0, le=10000, allow_inf_nan=False)
    z: float = Field(gt=0, le=10000, allow_inf_nan=False)


class SceneMaterial(VenueSchema):
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    roughness: float = Field(default=0.78, ge=0, le=1, allow_inf_nan=False)
    metalness: float = Field(default=0, ge=0, le=1, allow_inf_nan=False)


class SceneSeatingLayout(VenueSchema):
    rows: int = Field(ge=0, le=200)
    seats_per_row: int = Field(ge=0, le=200)
    aisle_count: int = Field(default=0, ge=0, le=20)
    row_spacing_m: float = Field(default=0.85, ge=0.55, le=2, allow_inf_nan=False)
    seat_spacing_m: float = Field(default=0.55, ge=0.4, le=1.5, allow_inf_nan=False)
    row_rise_m: float = Field(default=0, ge=0, le=0.5, allow_inf_nan=False)
    pattern: Literal["rectangular", "bowl", "amphitheatre"] = "rectangular"
    inner_width_m: float | None = Field(default=None, gt=0, le=10000, allow_inf_nan=False)
    inner_length_m: float | None = Field(default=None, gt=0, le=10000, allow_inf_nan=False)

    @model_validator(mode="after")
    def bounded_layout(self) -> "SceneSeatingLayout":
        if bool(self.rows) != bool(self.seats_per_row):
            raise ValueError("Rows and seats per row must both be zero or both be positive.")
        count = self.rows * max(0, self.seats_per_row - self.aisle_count)
        if count > 12_000:
            raise ValueError("A scene may contain at most 12,000 instanced seats.")
        if self.aisle_count >= self.seats_per_row and self.rows:
            raise ValueError("Aisles must leave at least one seat in each row.")
        return self


class SceneSourceReferences(VenueSchema):
    blueprint_revision_id: UUID | None = None
    blueprint_element_id: UUID | None = None
    blueprint_asset_id: UUID | None = None
    blueprint_page: int | None = Field(default=None, ge=1, le=20)
    photograph_analysis_job_id: UUID | None = None
    photograph_annotation_ids: list[UUID] = Field(default_factory=list, max_length=100)
    photograph_architecture_review_revision_id: UUID | None = None


class SceneObject(VenueSchema):
    object_id: UUID
    kind: Literal["ground", "wall", "pillar", "boundary", "opening", "roof", "stage", "seating_region", "venue_field", "audience_zone"]
    label: str = Field(min_length=1, max_length=120)
    position: SceneVector
    rotation: SceneVector
    dimensions: SceneDimensions
    shape: Literal["box", "polygon", "line", "ellipse", "stadium_bowl", "seating_grid"] = "box"
    footprint: list[SceneVector] = Field(default_factory=list, max_length=2000)
    material: SceneMaterial
    visible: bool = True
    locked: bool = False
    seating_layout: SceneSeatingLayout | None = None
    provenance: Literal["confirmed_blueprint", "project_dimensions", "assumed", "manual", "photo_reference"]
    measurement_reliability: Literal["verified_measurement", "user_provided_unverified", "assumed_or_estimated", "synthetic_test", "legacy_unverified", "manual_generated", "photo_annotation"]
    source_references: SceneSourceReferences = Field(default_factory=SceneSourceReferences)

    @model_validator(mode="after")
    def seating_has_layout(self) -> "SceneObject":
        if self.kind == "seating_region" and self.seating_layout is None:
            raise ValueError("A seating region requires an explicit instanced seating layout.")
        if self.kind != "seating_region" and self.seating_layout is not None:
            raise ValueError("Only seating regions may contain a seating layout.")
        if self.shape == "polygon" and len(self.footprint) < 3:
            raise ValueError("Polygon scene objects require at least three footprint vertices.")
        if self.shape == "stadium_bowl" and self.seating_layout is None:
            raise ValueError("A stadium bowl requires an instanced seating layout.")
        return self


class SceneLocks(VenueSchema):
    structure: bool = False
    stage: bool = False
    seating: bool = False


class SceneVenueDimensions(VenueSchema):
    length_m: float = Field(gt=0, le=10000, allow_inf_nan=False)
    width_m: float = Field(gt=0, le=10000, allow_inf_nan=False)
    ceiling_height_m: float | None = Field(default=None, gt=0, le=100, allow_inf_nan=False)
    source_unit: Literal["m", "ft"]
    measurement_reliability: Literal["user_provided_unverified", "assumed_or_estimated", "synthetic_test", "legacy_unverified"]


class VenueScene(VenueSchema):
    schema_version: Literal["1.0"] = "1.0"
    project_id: UUID
    scene_id: UUID
    revision_id: UUID
    revision: int = Field(ge=1)
    status: Literal["ready"] = "ready"
    source_mode: Literal["confirmed_blueprint", "dimensions"]
    source_blueprint_revision_id: UUID | None = None
    source_photograph_analysis_job_id: UUID | None = None
    source_photograph_annotation_ids: list[UUID] = Field(default_factory=list, max_length=100)
    source_photograph_architecture_review_revision_id: UUID | None = None
    venue_type: VenueType
    coordinate_system: Literal["right-handed-x-right-y-up-z-plan-down"] = "right-handed-x-right-y-up-z-plan-down"
    units: Literal["m"] = "m"
    venue_dimensions: SceneVenueDimensions
    expected_visitors: int = Field(ge=1, le=1_000_000)
    ground_geometry: UUID
    objects: list[SceneObject] = Field(min_length=1, max_length=2000)
    locks: SceneLocks = Field(default_factory=SceneLocks)
    generated_seat_count: int = Field(ge=0, le=12000)
    assumptions: list[str] = Field(default_factory=list, max_length=100)
    warnings: list[str] = Field(default_factory=list, max_length=100)
    created_at: datetime
    modified_at: datetime

    @model_validator(mode="after")
    def unique_objects_and_ground(self) -> "VenueScene":
        ids = [item.object_id for item in self.objects]
        if len(ids) != len(set(ids)):
            raise ValueError("Scene object IDs must be unique.")
        if self.ground_geometry not in set(ids):
            raise ValueError("Ground geometry must identify an object in this scene.")
        return self


class SceneStageInput(VenueSchema):
    width_m: float = Field(gt=0.5, le=300, allow_inf_nan=False)
    depth_m: float = Field(gt=0.5, le=300, allow_inf_nan=False)
    height_m: float = Field(gt=0, le=30, allow_inf_nan=False)
    position_x_m: float = Field(default=0, ge=-5000, le=5000, allow_inf_nan=False)
    position_z_m: float | None = Field(default=None, ge=-5000, le=5000, allow_inf_nan=False)
    rotation_y_radians: float = Field(default=0, ge=-6.2832, le=6.2832, allow_inf_nan=False)
    provenance: Literal["assumed", "user_provided_unverified"] = "assumed"


class StadiumReconstructionInput(VenueSchema):
    """User-controlled stadium ring dimensions; elevations are always assumptions."""
    playing_field_element_id: UUID
    outer_boundary_element_id: UUID | None = None
    outer_width_m: float = Field(gt=1, le=10000, allow_inf_nan=False)
    outer_length_m: float = Field(gt=1, le=10000, allow_inf_nan=False)
    bowl_depth_m: float = Field(gt=1, le=150, allow_inf_nan=False)
    tier_count: int = Field(default=3, ge=1, le=8)
    tier_height_m: float = Field(default=0.9, ge=0.3, le=3, allow_inf_nan=False)
    sector_count: int = Field(default=8, ge=2, le=24)
    roof_canopy: bool = False
    floodlight_towers: bool = False


class SceneGenerationRequest(VenueSchema):
    mode: Literal["confirmed_blueprint", "dimensions"]
    geometry_revision_id: UUID | None = None
    photograph_analysis_job_id: UUID | None = None
    photograph_annotation_ids: list[UUID] = Field(default_factory=list, max_length=100)
    photograph_architecture_review_revision_id: UUID | None = None
    structure_height_m: float = Field(default=5, gt=0, le=100, allow_inf_nan=False)
    structure_height_provenance: Literal["assumed", "user_provided_unverified"] = "assumed"
    stage: SceneStageInput
    seating: SceneSeatingLayout
    support_pillar_count: int = Field(default=0, ge=0, le=50)
    include_stadium_tiers: bool = False
    stadium: StadiumReconstructionInput | None = None

    @model_validator(mode="after")
    def source_matches_mode(self) -> "SceneGenerationRequest":
        if self.mode == "confirmed_blueprint" and self.geometry_revision_id is None:
            raise ValueError("Confirmed blueprint generation requires an explicit confirmed geometry revision.")
        if self.mode == "dimensions" and self.geometry_revision_id is not None:
            raise ValueError("Dimension-based generation cannot include a blueprint geometry revision.")
        if self.photograph_annotation_ids and self.photograph_analysis_job_id is None:
            raise ValueError("Photograph annotation IDs require their analysis job ID.")
        if self.photograph_architecture_review_revision_id and self.photograph_analysis_job_id is None:
            raise ValueError("An architectural review revision requires its photograph analysis job ID.")
        if len(set(self.photograph_annotation_ids)) != len(self.photograph_annotation_ids):
            raise ValueError("Photograph annotation IDs must be unique.")
        return self


class SceneEditRequest(VenueSchema):
    expected_revision_id: UUID
    objects: list[SceneObject] = Field(min_length=1, max_length=2000)
    locks: SceneLocks
    assumptions: list[str] = Field(default_factory=list, max_length=100)
    warnings: list[str] = Field(default_factory=list, max_length=100)

