import pytest
from pydantic import ValidationError

from app.api.routes.health import get_health
from app.core.config import Settings
from app.main import api_app
from app.schemas.venue import VenueProjectDraft, VenueType


def test_health_route_is_registered_at_versioned_path() -> None:
    assert api_app.openapi()["paths"]["/api/v1/health"]["get"]["responses"]["200"]


def test_health_response_is_the_typed_ok_contract() -> None:
    assert get_health().model_dump() == {"status": "ok"}


def test_cors_configuration_parses_exact_origins_only() -> None:
    settings = Settings(
        cors_origins="http://localhost:5173, https://preview.example/",
    )

    assert settings.cors_origin_list == [
        "http://localhost:5173",
        "https://preview.example",
    ]
    assert "*" not in settings.cors_origin_list


def test_default_cors_allowlist_includes_vite_fallback_port() -> None:
    default_origins = Settings.model_fields["cors_origins"].default
    settings = Settings(cors_origins=default_origins)

    assert settings.cors_origin_list == [
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:5174",
        "http://localhost:5174",
    ]


def test_cors_configuration_rejects_wildcard_origins() -> None:
    with pytest.raises(ValidationError):
        Settings(cors_origins="*")


def test_venue_project_schema_keeps_legacy_catalogue_types_compatible() -> None:
    draft = VenueProjectDraft.model_validate({
        "name": "Community event",
        "type": "open-air",
        "dimensions": {"length": 80, "width": 45, "unit": "m"},
        "expectedVisitors": 500,
        "workflow": "photos-only",
    })

    assert draft.type is VenueType.LEGACY_OPEN_AIR
    assert draft.indoor_measurements is None


def test_venue_project_schema_accepts_explicit_indoor_and_custom_details() -> None:
    draft = VenueProjectDraft.model_validate({
        "name": "Warehouse concert",
        "type": "custom",
        "customVenueType": "  converted warehouse ",
        "dimensions": {"length": 32, "width": 18, "unit": "m"},
        "indoorMeasurements": {
            "ceilingHeight": 9.5,
            "numberOfFloorLevels": 2,
            "stageElevation": 0.4,
            "balconyAvailability": "available",
            "structuralPillarsCount": 6,
        },
        "expectedVisitors": 250,
        "workflow": "blueprint",
    })

    assert draft.custom_venue_type == "converted warehouse"
    assert draft.indoor_measurements is not None
    assert draft.indoor_measurements.ceiling_height == 9.5
    assert draft.model_dump(by_alias=True)["indoorMeasurements"]["numberOfFloorLevels"] == 2


def test_venue_project_schema_does_not_require_indoor_details_and_requires_custom_description() -> None:
    base = {
        "name": "Theatre",
        "dimensions": {"length": 30, "width": 20, "unit": "m"},
        "expectedVisitors": 100,
        "workflow": "blueprint",
    }
    assert VenueProjectDraft.model_validate({**base, "type": "theatre"}).indoor_measurements is None
    with pytest.raises(ValidationError, match="customVenueType is required"):
        VenueProjectDraft.model_validate({**base, "type": "custom"})
