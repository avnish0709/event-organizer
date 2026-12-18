"""Venue project draft schema for the future validated API boundary."""

from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def to_camel(value: str) -> str:
    head, *tail = value.split("_")
    return head + "".join(part.capitalize() for part in tail)


class VenueSchema(BaseModel):
    model_config = ConfigDict(populate_by_name=True, alias_generator=to_camel)


class VenueType(str, Enum):
    CRICKET_STADIUM = "cricket-stadium"
    OPEN_AIR_EVENT_GROUND = "open-air-event-ground"
    GARDEN_LAWNS = "garden-lawns"
    AMPHITHEATRE = "amphitheatre"
    RACECOURSE = "racecourse"
    SPORTS_GROUND = "sports-ground"
    FESTIVAL_GROUNDS = "festival-grounds"
    THEATRE = "theatre"
    AUDITORIUM = "auditorium"
    CONCERT_HALL = "concert-hall"
    CLUB_NIGHTCLUB = "club-nightclub"
    BANQUET_HALL = "banquet-hall"
    CONVENTION_CENTRE = "convention-centre"
    EXHIBITION_HALL = "exhibition-hall"
    INDOOR_SPORTS_ARENA = "indoor-sports-arena"
    COMMUNITY_HALL = "community-hall"
    CONFERENCE_HALL = "conference-hall"
    ARENA = "arena"
    NATIONAL_INDOOR_ARENAS = "national-indoor-arenas"
    HYBRID = "hybrid"
    CUSTOM = "custom"
    # Values used by the original catalogue and local drafts stay valid.
    LEGACY_STADIUM = "stadium"
    LEGACY_OPEN_AIR = "open-air"
    LEGACY_GARDEN = "garden"


class MeasurementUnit(str, Enum):
    METERS = "m"
    FEET = "ft"


class VenueWorkflow(str, Enum):
    BLUEPRINT = "blueprint"
    PHOTOS_ONLY = "photos-only"


class VenueDimensions(VenueSchema):
    length: float = Field(gt=0)
    width: float = Field(gt=0)
    height: float | None = Field(default=None, gt=0)
    unit: MeasurementUnit


class IndoorVenueMeasurements(VenueSchema):
    """Only user-provided indoor measurements are represented; no values are inferred."""

    ceiling_height: float | None = Field(default=None, gt=0)
    number_of_floor_levels: int | None = Field(default=None, ge=1)
    stage_elevation: float | None = Field(default=None, ge=0)
    seating_elevation: float | None = Field(default=None, ge=0)
    balcony_availability: Literal["available", "not-available"] | None = None
    structural_pillars_count: int | None = Field(default=None, ge=0)


class VenueUploadFileReference(VenueSchema):
    name: str = Field(min_length=1, max_length=255)
    content_type: str = Field(min_length=1, max_length=100)
    size_bytes: int = Field(ge=1)
    last_modified: int = Field(ge=0)


class VenueProjectDraft(VenueSchema):
    """Draft metadata contract; it does not upload files or create geometry."""

    name: str = Field(min_length=2, max_length=120)
    type: VenueType
    custom_venue_type: str | None = Field(default=None, max_length=100)
    dimensions: VenueDimensions
    indoor_measurements: IndoorVenueMeasurements | None = None
    expected_visitors: int = Field(ge=1)
    workflow: VenueWorkflow
    blueprints: list[VenueUploadFileReference] = Field(default_factory=list)
    reference_photos: list[VenueUploadFileReference] = Field(default_factory=list)

    @field_validator("custom_venue_type")
    @classmethod
    def trim_custom_venue_type(cls, value: str | None) -> str | None:
        return value.strip() if value is not None else None

    @model_validator(mode="after")
    def require_custom_venue_description(self) -> "VenueProjectDraft":
        if self.type is VenueType.CUSTOM and not self.custom_venue_type:
            raise ValueError("customVenueType is required when type is custom")
        return self
