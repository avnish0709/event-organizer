"""Private project API request and response models."""

from datetime import datetime
from typing import Literal

from pydantic import Field, ValidationInfo, field_validator, model_validator

from app.schemas.venue import (
    IndoorVenueMeasurements,
    VenueDimensions,
    VenueSchema,
    VenueType,
    VenueWorkflow,
)


class ProjectCreateRequest(VenueSchema):
    name: str = Field(min_length=2, max_length=120)
    type: VenueType
    custom_venue_type: str | None = Field(default=None, max_length=100)
    dimensions: VenueDimensions
    indoor_measurements: IndoorVenueMeasurements | None = None
    expected_visitors: int = Field(ge=1, le=1_000_000)
    workflow: VenueWorkflow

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
