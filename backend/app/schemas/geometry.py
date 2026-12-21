"""Versioned contracts for blueprint candidates and user-confirmed plan geometry."""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, field_validator, model_validator


class GeometrySchema(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class PixelPoint(GeometrySchema):
    x: float = Field(ge=0, le=20_000)
    y: float = Field(ge=0, le=20_000)


class BlueprintCandidate(GeometrySchema):
    id: UUID
    kind: Literal["line_candidate", "boundary_candidate", "structural_candidate", "measurement_annotation", "wall", "boundary", "pillar", "stage", "seating_area", "opening", "playing_field", "stadium_boundary", "seating_bowl", "seating_level", "sector", "aisle", "entrance"]
    label: str = Field(max_length=120)
    pixel_geometry: Literal["LineString", "Polygon"] = Field(alias="pixelGeometry")
    pixel_coordinates: list[PixelPoint] = Field(min_length=2, max_length=500, alias="pixelCoordinates")
    confidence: float = Field(ge=0, le=1, description="Heuristic ranking, not a calibrated probability.")
    uncertainty_pixels: float = Field(gt=0, le=20_000, alias="uncertaintyPixels")
    detection_method: Literal["hough_line", "pdf_vector", "raster_contour", "manual"] = Field(default="hough_line", alias="detectionMethod")
    verification_status: Literal["unverified"] = Field(default="unverified", alias="verificationStatus")
    source_asset_id: UUID = Field(alias="sourceAssetId")
    source_page: int = Field(ge=1, le=20, alias="sourcePage")

    @model_validator(mode="after")
    def validate_geometry(self) -> "BlueprintCandidate":
        if self.pixel_geometry == "LineString" and len(self.pixel_coordinates) < 2:
            raise ValueError("Lines require at least two points.")
        if self.pixel_geometry == "Polygon" and len(self.pixel_coordinates) < 3:
            raise ValueError("Regions require at least three points.")
        return self


class BlueprintAnalysisJob(GeometrySchema):
    job_id: UUID = Field(alias="jobId")
    project_id: UUID = Field(alias="projectId")
    asset_id: UUID = Field(alias="assetId")
    status: Literal["queued", "processing", "awaiting_confirmation", "failed"]
    page_count: int | None = Field(default=None, ge=1, le=20, alias="pageCount")
    page_number: int = Field(ge=1, le=20, alias="pageNumber")
    image_width: int | None = Field(default=None, ge=1, le=20_000, alias="imageWidth")
    image_height: int | None = Field(default=None, ge=1, le=20_000, alias="imageHeight")
    candidates: list[BlueprintCandidate] = Field(default_factory=list, max_length=1000)
    preview_url: str | None = Field(default=None, alias="previewUrl")
    processing_steps: list[str] = Field(default_factory=list, alias="processingSteps")
    error: str | None = Field(default=None, max_length=300)
    configuration_fingerprint: str | None = Field(default=None, max_length=64, alias="configurationFingerprint")
    created_at: datetime | None = Field(default=None, alias="createdAt")
    updated_at: datetime | None = Field(default=None, alias="updatedAt")
    label_observations: list["BlueprintTextObservation"] = Field(default_factory=list, max_length=200, alias="labelObservations")


class BlueprintTextObservation(GeometrySchema):
    id: UUID
    text: str = Field(max_length=200)
    pixel_bounds: list[PixelPoint] = Field(min_length=2, max_length=4, alias="pixelBounds")
    source_asset_id: UUID = Field(alias="sourceAssetId")
    source_page: int = Field(ge=1, le=20, alias="sourcePage")
    detection_method: Literal["pdf_text"] = Field(default="pdf_text", alias="detectionMethod")
    verification_status: Literal["unverified"] = Field(default="unverified", alias="verificationStatus")


class ScaleCalibration(GeometrySchema):
    mode: Literal["reference_points", "verified_segment"] = "reference_points"
    first_point: PixelPoint | None = Field(default=None, alias="firstPoint")
    second_point: PixelPoint | None = Field(default=None, alias="secondPoint")
    distance_meters: float | None = Field(default=None, gt=0, le=100_000, alias="distanceMeters")
    reference_element_id: UUID | None = Field(default=None, alias="referenceElementId")
    measurement_reliability: Literal["verified_measurement", "user_provided_unverified", "assumed_or_estimated", "synthetic_test", "legacy_unverified"] = Field(default="user_provided_unverified", alias="measurementReliability")
    source_description: str | None = Field(default=None, max_length=240, alias="sourceDescription")

    @model_validator(mode="after")
    def require_distinct_points(self) -> "ScaleCalibration":
        if self.mode == "reference_points":
            if self.first_point is None or self.second_point is None or self.distance_meters is None:
                raise ValueError("Reference-point calibration requires two points and a measured distance.")
            if (self.first_point.x, self.first_point.y) == (self.second_point.x, self.second_point.y):
                raise ValueError("Choose two distinct reference points.")
        elif self.reference_element_id is None or self.distance_meters is None:
            raise ValueError("Verified-segment calibration requires a selected line and its known length.")
        return self


class GeometryCalibrationReference(GeometrySchema):
    mode: Literal["reference_points", "verified_segment"]
    first_point: PixelPoint | None = Field(default=None, alias="firstPoint")
    second_point: PixelPoint | None = Field(default=None, alias="secondPoint")
    distance_meters: float | None = Field(default=None, gt=0, le=100_000, alias="distanceMeters")
    reference_element_id: UUID | None = Field(default=None, alias="referenceElementId")
    measurement_reliability: Literal["verified_measurement", "user_provided_unverified", "assumed_or_estimated", "synthetic_test", "legacy_unverified"] = Field(default="legacy_unverified", alias="measurementReliability")
    source_description: str | None = Field(default=None, max_length=240, alias="sourceDescription")


class MeterPoint(GeometrySchema):
    x: float = Field(ge=-100_000, le=100_000)
    z: float = Field(ge=-100_000, le=100_000, validation_alias=AliasChoices("z", "y"))


class GeometryMeasurement(GeometrySchema):
    length_meters: float | None = Field(default=None, gt=0, le=100_000, alias="lengthMeters")
    area_square_meters: float | None = Field(default=None, gt=0, le=1_000_000_000, alias="areaSquareMeters")


class GeometryElement(GeometrySchema):
    id: UUID
    kind: Literal["wall", "boundary", "pillar", "stage", "seating_area", "opening", "other", "playing_field", "stadium_boundary", "seating_bowl", "seating_level", "sector", "aisle", "entrance"]
    label: str = Field(max_length=120)
    geometry: Literal["LineString", "Polygon"]
    coordinates: list[MeterPoint] = Field(min_length=2, max_length=500)
    measurements: GeometryMeasurement = Field(default_factory=GeometryMeasurement)
    source_asset_id: UUID = Field(alias="sourceAssetId")
    source_page: int = Field(ge=1, le=20, alias="sourcePage")
    confidence: float = Field(ge=0, le=1)
    uncertainty_meters: float = Field(gt=0, le=100_000, alias="uncertaintyMeters")
    verification_status: Literal["confirmed", "corrected"] = Field(alias="verificationStatus")

    @model_validator(mode="after")
    def validate_geometry(self) -> "GeometryElement":
        if self.geometry == "LineString" and len(self.coordinates) < 2:
            raise ValueError("Lines require at least two points.")
        if self.geometry == "Polygon" and len(self.coordinates) < 3:
            raise ValueError("Regions require at least three points.")
        if self.geometry == "Polygon" and self.coordinates[0] != self.coordinates[-1]:
            raise ValueError("Polygon coordinates must close by repeating the first point.")
        return self


class ConfirmedElementInput(BlueprintCandidate):
    kind: Literal["wall", "boundary", "pillar", "stage", "seating_area", "opening", "playing_field", "stadium_boundary", "seating_bowl", "seating_level", "sector", "aisle", "entrance"]
    verification_status: Literal["confirmed", "corrected"] = Field(alias="verificationStatus")


class GeometryConfirmationRequest(GeometrySchema):
    confirmation_id: UUID | None = Field(default=None, alias="confirmationId")
    analysis_job_id: UUID = Field(alias="analysisJobId")
    calibration: ScaleCalibration
    elements: list[ConfirmedElementInput] = Field(max_length=1000)


class GeometryDocument(GeometrySchema):
    schema_version: Literal["1.0"] = Field(default="1.0", alias="schemaVersion")
    project_id: UUID = Field(alias="projectId")
    units: Literal["m"] = "m"
    source_asset_id: UUID = Field(alias="sourceAssetId")
    source_page: int = Field(ge=1, le=20, alias="sourcePage")
    calibrated_by: Literal["reference_points", "user_dimensions"] = Field(alias="calibratedBy")
    meters_per_pixel: float = Field(gt=0, le=1000, alias="metersPerPixel")
    elements: list[GeometryElement] = Field(max_length=1000)
    revision_id: UUID | None = Field(default=None, alias="revisionId")
    revision_number: int | None = Field(default=None, ge=1, alias="revisionNumber")
    coordinate_convention: Literal["x-right_z-down_ground_y-up"] = Field(default="x-right_z-down_ground_y-up", alias="coordinateConvention")
    calibration_reference: GeometryCalibrationReference | None = Field(default=None, alias="calibrationReference")
    analysis_job_id: UUID | None = Field(default=None, alias="analysisJobId")

    @field_validator("elements")
    @classmethod
    def unique_element_ids(cls, values: list[GeometryElement]) -> list[GeometryElement]:
        ids = [element.id for element in values]
        if len(ids) != len(set(ids)):
            raise ValueError("Geometry element IDs must be unique.")
        return values
