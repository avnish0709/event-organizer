"""Private project API request and response models."""

from datetime import datetime
import math
from typing import Literal

from pydantic import Field, ValidationInfo, field_validator, model_validator

from app.schemas.venue import (
    IndoorVenueMeasurements,
    VenueDimensions,
    VenueSchema,
    VenueType,
    VenueWorkflow,
)
class ProjectLocationSource(VenueSchema):
    provider: Literal["openstreetmap", "user_drawn"]
    provider_id: str = Field(min_length=3, max_length=100)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    source_url: str = Field(min_length=8, max_length=500)
    boundary_coordinates_m: list[tuple[float, float]] = Field(min_length=4, max_length=10000)
    boundary_polygons_m: list[list[tuple[float,float]]] = Field(default_factory=list,max_length=50)
    area_m2: float = Field(gt=0, allow_inf_nan=False)
    perimeter_m: float = Field(gt=0, allow_inf_nan=False)
    reliability: Literal["approximate_open_map_geometry", "user_drawn_unverified"]

    @model_validator(mode="after")
    def validate_location_rings(self):
        rings = [self.boundary_coordinates_m, *self.boundary_polygons_m]
        for ring in rings:
            if len(ring) < 4 or ring[0] != ring[-1] or len(set(ring[:-1])) < 3:
                raise ValueError("Location boundaries must be closed rings with at least three distinct vertices.")
            if any(not math.isfinite(value) for point in ring for value in point):
                raise ValueError("Location boundary coordinates must be finite numbers.")
        return self

class ProjectLocationIdentity(VenueSchema):
    provider: Literal["openstreetmap"]
    provider_id: str = Field(min_length=3,max_length=100)
    name: str = Field(min_length=1,max_length=200)
    address: str = Field(default="",max_length=500)
    latitude: float = Field(ge=-90,le=90)
    longitude: float = Field(ge=-180,le=180)


class ProjectCreateRequest(VenueSchema):
    name: str = Field(min_length=2, max_length=120)
    type: VenueType
    custom_venue_type: str | None = Field(default=None, max_length=100)
    dimensions: VenueDimensions
    indoor_measurements: IndoorVenueMeasurements | None = None
    expected_visitors: int = Field(ge=1, le=1_000_000)
    workflow: VenueWorkflow
    location_source: ProjectLocationSource | None = None
    location_identity: ProjectLocationIdentity | None = None

    @field_validator("name", "custom_venue_type")
    @classmethod
    def trim_strings(cls, value: str | None, info: ValidationInfo) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("Value cannot be blank.")
        if info.field_name == "name" and len(trimmed) < 2:
            raise ValueError("Name must contain at least two non-space characters.")
        return trimmed

    @model_validator(mode="after")
    def validate_custom_type(self) -> "ProjectCreateRequest":
        if self.type is VenueType.CUSTOM and not self.custom_venue_type:
            raise ValueError("customVenueType is required when type is custom")
        if self.type is not VenueType.CUSTOM:
            self.custom_venue_type = None
        return self


class ProjectAsset(VenueSchema):
    asset_id: str
    purpose: Literal["blueprint", "photograph"]
    filename: str
    content_type: str
    size_bytes: int
    uploaded_at: datetime


class ProjectResponse(ProjectCreateRequest):
    project_id: str
    created_at: datetime
    updated_at: datetime
    status: Literal["draft", "uploaded"]
    assets: list[ProjectAsset] = Field(default_factory=list)


class AssetUploadResponse(VenueSchema):
    project_id: str
    asset: ProjectAsset
    duplicate: bool = False
