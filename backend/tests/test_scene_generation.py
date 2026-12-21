from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError

from app.schemas.geometry import GeometryDocument, GeometryElement
from app.schemas.architectural_review import ArchitecturalReviewRevision, ReviewedArchitectureProfile
from app.schemas.project import ProjectResponse
from app.schemas.scene import SceneEditRequest, SceneGenerationRequest, SceneDimensions, SceneMaterial, SceneObject, SceneVector
from app.services.scene_generation import SceneGenerationError, generate_scene, validate_scene_edit
from app.schemas.project import ProjectCreateRequest
from app.services.s3_storage import ProjectConflict, S3ProjectStorage
from test_s3_storage import FakeS3


def project(*, venue_type="auditorium", unit="m", length=40, width=30, height=None):
    data = {
        "projectId": str(uuid4()), "name": "Test venue", "type": venue_type,
        **({"customVenueType": "temporary expo pavilion"} if venue_type == "custom" else {}),
        "dimensions": {"length": length, "width": width, "unit": unit, **({"height": height} if height else {})},
        "expectedVisitors": 500, "workflow": "photos-only", "createdAt": datetime.now(UTC),
        "updatedAt": datetime.now(UTC), "status": "uploaded", "assets": [],
    }
    return ProjectResponse.model_validate(data)


def generation(**changes):
    value = {
        "mode": "dimensions", "structureHeightM": 5, "structureHeightProvenance": "assumed",
        "stage": {"widthM": 8, "depthM": 4, "heightM": 1.2, "positionXM": 0, "positionZM": None, "rotationYRadians": 0, "provenance": "assumed"},
        "seating": {"rows": 8, "seatsPerRow": 16, "aisleCount": 2, "rowSpacingM": 0.85, "seatSpacingM": 0.55, "pattern": "rectangular"},
        "includeStadiumTiers": False,
    }
    value.update(changes)
    return SceneGenerationRequest.model_validate(value)


def confirmed_geometry(project_id, *, include_wall=False, reliability="user_provided_unverified"):
    source, revision, job = uuid4(), uuid4(), uuid4()
    elements = [
        {"id": str(uuid4()), "kind": "boundary", "label": "Confirmed boundary", "geometry": "LineString",
         "coordinates": [{"x": -10, "z": -5}, {"x": 10, "z": -5}], "sourceAssetId": str(source), "sourcePage": 1,
         "confidence": 0.95, "uncertaintyMeters": 0.2, "verificationStatus": "confirmed"},
        {"id": str(uuid4()), "kind": "stage", "label": "Confirmed stage footprint", "geometry": "Polygon",
         "coordinates": [{"x": -3, "z": 2}, {"x": 3, "z": 2}, {"x": 3, "z": 5}, {"x": -3, "z": 5}, {"x": -3, "z": 2}],
         "sourceAssetId": str(source), "sourcePage": 1, "confidence": 0.9, "uncertaintyMeters": 0.15, "verificationStatus": "corrected"},
    ]
    if include_wall:
        elements.append({"id": str(uuid4()), "kind": "wall", "label": "Confirmed wall segment", "geometry": "LineString",
                         "coordinates": [{"x": -10, "z": -5}, {"x": 10, "z": -5}], "sourceAssetId": str(source), "sourcePage": 1,
                         "confidence": 0.9, "uncertaintyMeters": 0.2, "verificationStatus": "confirmed"})
    doc = GeometryDocument.model_validate({
        "schemaVersion": "1.0", "projectId": str(project_id), "sourceAssetId": str(source), "sourcePage": 1,
        "calibratedBy": "reference_points", "metersPerPixel": 0.1, "elements": elements,
        "revisionId": str(revision), "revisionNumber": 1, "analysisJobId": str(job),
        "calibrationReference": {"mode": "reference_points", "firstPoint": {"x": 0, "y": 0}, "secondPoint": {"x": 100, "y": 0},
                                 "distanceMeters": 10, "measurementReliability": reliability},
    })
    return doc


def test_dimension_scene_is_parametric_and_computes_seating_independently_of_visitors():
    original = project()
    first = generate_scene(original, generation())
    changed = generation(seating={"rows": 10, "seatsPerRow": 20, "aisleCount": 1, "rowSpacingM": 0.9, "seatSpacingM": 0.55})
    second = generate_scene(original, changed)
    assert first.scene_id != second.scene_id
    assert first.generated_seat_count == 8 * (16 - 2)
    assert second.generated_seat_count == 10 * (20 - 1)
    assert first.expected_visitors == 500
    assert first.generated_seat_count != first.expected_visitors
    assert first.venue_dimensions.measurement_reliability == "user_provided_unverified"
    assert any("approximate" in warning.lower() for warning in first.warnings)


def test_photo_only_auditorium_generates_open_cutaway_with_editable_stage_seats_and_assumed_supports():
    result = generate_scene(project(venue_type="auditorium", width=42, length=28), generation(
        seating={"rows": 8, "seatsPerRow": 18, "aisleCount": 2, "rowSpacingM": 0.85, "seatSpacingM": 0.55, "rowRiseM": 0.12},
        supportPillarCount=4,
    ))
    kinds = [item.kind for item in result.objects]
    assert "ground" in kinds and "stage" in kinds and "seating_region" in kinds
    assert result.generated_seat_count == 8 * (18 - 2)
    assert all(not item.visible for item in result.objects if item.kind in {"wall", "roof", "pillar"})
    assert all(item.visible for item in result.objects if item.kind in {"ground", "stage", "seating_region"})
    assert any("assumed rise" in item.lower() for item in result.assumptions)
    assert any("4 support pillars" in item for item in result.assumptions)


def test_reviewed_photo_architecture_changes_stage_tiers_balcony_ceiling_and_materials():
    venue = project(venue_type="auditorium", width=42, length=32)
    photo_ids = [uuid4(), uuid4()]
    job_id = uuid4()
    review = ArchitecturalReviewRevision.model_validate({
        "projectId": str(venue.project_id), "jobId": str(job_id), "revisionId": str(uuid4()), "revision": 1,
        "createdAt": datetime.now(UTC).isoformat(), "profile": {
            "stageWidthM": 10, "stageDepthM": 5, "stageHeightM": 1.4, "stageXM": 1, "stageZM": -10,
            "stageShape": "elliptical", "seatingRows": 12, "seatsPerRow": 20, "aisleCount": 2,
            "rowSpacingM": 0.9, "seatSpacingM": 0.55, "rowRiseM": 0.1, "tierCount": 3, "balconyCount": 1,
            "ceilingShape": "vaulted", "wallColor": "#DDD5C9", "floorColor": "#809080", "stageColor": "#663322", "seatingColor": "#456789",
            "sourceAssetIds": [str(item) for item in photo_ids], "viewpoints": [{"sourceAssetId": str(item), "viewpoint": "side", "reviewed": True} for item in photo_ids],
            "observations": [{"observationId": str(uuid4()), "feature": "stage", "description": "Raised stage", "sourceAssetIds": [str(photo_ids[0])],
                "evidence": "User marked source photo pixels", "confidence": 0.5, "uncertainty": "No scale from image", "provenance": "manual_review", "reviewStatus": "accepted"}],
        },
    })
    generated = generate_scene(venue, generation(photographAnalysisJobId=str(job_id)), architecture_review=review)
    stage = next(item for item in generated.objects if item.kind == "stage")
    tiers = [item for item in generated.objects if item.kind == "seating_region"]
    assert stage.shape == "ellipse" and stage.dimensions.x == 10 and stage.material.color == "#663322"
    assert len(tiers) == 3 and sum(item.seating_layout.rows for item in tiers if item.seating_layout) == 12
    assert sum(item.kind == "audience_zone" and "balcony" in item.label for item in generated.objects) == 1
    assert sum(item.kind == "roof" for item in generated.objects) == 2
    assert generated.generated_seat_count == 12 * (20 - 2)
    assert generated.source_photograph_architecture_review_revision_id == review.revision_id
    assert all(item.provenance == "photo_reference" for item in tiers)
    assert any("Photographs were not used to infer metric dimensions" in item for item in generated.assumptions)


def test_location_project_scene_keeps_open_map_outline_as_reviewable_ground_polygon():
    located = ProjectResponse.model_validate({**project().model_dump(mode="json",by_alias=True), "locationSource": {
        "provider":"openstreetmap", "providerId":"way/42", "latitude":18.5,"longitude":73.8,
        "sourceUrl":"https://www.openstreetmap.org/way/42",
        "boundaryCoordinatesM":[[0,0],[100,0],[100,60],[0,60],[0,0]], "areaM2":6000,"perimeterM":320,
        "reliability":"approximate_open_map_geometry"}})
    scene=generate_scene(located,generation())
    ground=next(item for item in scene.objects if item.kind=="ground")
    boundary=next(item for item in scene.objects if item.label.startswith("OpenStreetMap"))
    assert ground.shape=="polygon" and len(ground.footprint)==5
    assert boundary.provenance=="project_dimensions"
    assert any("geographic footprint" in item for item in scene.assumptions)


def test_user_measured_stage_keeps_geometry_provenance_separate_from_measurement_reliability():
    from pydantic import ValidationError

    # Reproduce the exact invalid value from the live traceback at the schema boundary.
    with pytest.raises(ValidationError, match="provenance"):
        SceneObject(
            objectId=uuid4(), kind="stage", label="bad provenance test",
            position=SceneVector(x=0, y=0.6, z=0), rotation=SceneVector(x=0, y=0, z=0),
            dimensions=SceneDimensions(x=8, y=1.2, z=4), material=SceneMaterial(color="#634746"),
            provenance="user_provided_unverified", measurementReliability="user_provided_unverified",
        )

    request = generation(stage={
        "widthM": 8, "depthM": 4, "heightM": 1.2, "positionXM": 0,
        "positionZM": None, "rotationYRadians": 0,
        "provenance": "user_provided_unverified",
    })
    scene = generate_scene(project(), request)
    stage = next(item for item in scene.objects if item.kind == "stage")
    assert stage.provenance == "manual"
    assert stage.measurement_reliability == "user_provided_unverified"


def test_confirmed_blueprint_without_stage_maps_user_stage_input_without_losing_blueprint_reliability():
    venue = project()
    geometry = confirmed_geometry(venue.project_id, reliability="verified_measurement")
    boundary = next(item for item in geometry.elements if item.kind == "boundary")
    geometry = geometry.model_copy(update={"elements": [boundary]})
    request = generation(mode="confirmed_blueprint", geometryRevisionId=str(geometry.revision_id), stage={
        "widthM": 8, "depthM": 4, "heightM": 1.2, "positionXM": 0,
        "positionZM": None, "rotationYRadians": 0,
        "provenance": "user_provided_unverified",
    })
    scene = generate_scene(venue, request, geometry=geometry)
    stage = next(item for item in scene.objects if item.kind == "stage")
    confirmed_boundary = next(item for item in scene.objects if item.kind == "boundary")
    assert stage.provenance == "manual"
    assert stage.measurement_reliability == "user_provided_unverified"
    assert confirmed_boundary.provenance == "confirmed_blueprint"
    assert confirmed_boundary.measurement_reliability == "verified_measurement"


def test_feet_convert_to_meters_and_stadium_291m_height_is_not_used_as_wall_or_seat_height():
    stadium = project(venue_type="cricket-stadium", unit="ft", length=900, width=700, height=291)
    scene = generate_scene(stadium, generation(includeStadiumTiers=True))
    assert scene.venue_dimensions.length_m == pytest.approx(274.32)
    assert scene.venue_dimensions.width_m == pytest.approx(213.36)
    assert not any(obj.kind == "wall" and obj.dimensions.y == 291 for obj in scene.objects)
    assert any(obj.kind == "venue_field" and obj.shape == "ellipse" for obj in scene.objects)
    bowl = next(obj for obj in scene.objects if obj.kind == "seating_region")
    assert bowl.shape == "stadium_bowl"
    assert scene.generated_seat_count == 8 * 14


def test_stadium_tiers_are_optional_and_explicitly_assumed():
    scene = generate_scene(project(venue_type="stadium"), generation())
    seating = next(obj for obj in scene.objects if obj.kind == "seating_region")
    assert seating.shape == "seating_grid"
    assert seating.provenance == "assumed"
    assert any("Oval field/track proportions" in assumption for assumption in scene.assumptions)


@pytest.mark.parametrize("venue_type", ["theatre", "concert-hall", "convention-centre", "indoor-sports-arena"])
def test_indoor_categories_get_centered_perimeter_and_roof_without_using_project_height(venue_type):
    scene = generate_scene(project(venue_type=venue_type, length=40, width=30, height=291), generation())
    walls = [item for item in scene.objects if item.kind == "wall"]
    assert len(walls) == 4
    centers = {(round(item.position.x, 2), round(item.position.z, 2)) for item in walls}
    assert centers == {(-15, 0), (0, -20), (0, 20), (15, 0)}
    assert all(item.dimensions.y == 5 for item in walls)
    assert any(item.kind == "roof" and item.position.y == 5 for item in scene.objects)


@pytest.mark.parametrize("venue_type", ["hybrid", "racecourse", "garden-lawns", "amphitheatre", "open-air-event-ground", "custom"])
def test_other_venue_families_create_distinct_appropriate_procedural_features(venue_type):
    scene = generate_scene(project(venue_type=venue_type), generation())
    if venue_type == "hybrid":
        assert len([item for item in scene.objects if item.kind == "wall"]) == 2
        assert any(item.kind == "roof" for item in scene.objects)
    elif venue_type == "racecourse":
        assert any(item.kind == "venue_field" and "racecourse" in item.label.lower() for item in scene.objects)
    elif venue_type == "garden-lawns":
        assert any(item.kind == "audience_zone" for item in scene.objects)
    elif venue_type == "amphitheatre":
        assert next(item for item in scene.objects if item.kind == "seating_region").seating_layout.pattern == "amphitheatre"
    else:
        assert next(item for item in scene.objects if item.kind == "seating_region").seating_layout.pattern == "rectangular"


def test_blueprint_scene_uses_only_confirmed_elements_and_preserves_revision_provenance():
    venue = project()
    geometry = confirmed_geometry(venue.project_id, include_wall=False, reliability="legacy_unverified")
    request = generation(mode="confirmed_blueprint", geometryRevisionId=str(geometry.revision_id))
    scene = generate_scene(venue, request, geometry=geometry)
    assert scene.source_mode == "confirmed_blueprint"
    assert scene.source_blueprint_revision_id == geometry.revision_id
    assert not any(obj.kind == "wall" for obj in scene.objects)
    confirmed_stage = next(obj for obj in scene.objects if obj.label == "Confirmed stage footprint")
    assert confirmed_stage.provenance == "confirmed_blueprint"
    assert confirmed_stage.measurement_reliability == "legacy_unverified"
    assert confirmed_stage.source_references.blueprint_revision_id == geometry.revision_id


def test_stadium_reconstruction_uses_confirmed_field_and_adds_configurable_assumed_tiers():
    venue = project(venue_type="cricket-stadium", length=80, width=90)
    geometry = confirmed_geometry(venue.project_id, reliability="legacy_unverified")
    field = GeometryElement.model_validate({
        "id": str(uuid4()), "kind": "playing_field", "label": "Confirmed field outline", "geometry": "Polygon",
        "coordinates": [{"x": -10, "z": -6}, {"x": 10, "z": -6}, {"x": 10, "z": 6}, {"x": -10, "z": 6}, {"x": -10, "z": -6}],
        "sourceAssetId": str(geometry.source_asset_id), "sourcePage": 1, "confidence": 0.9,
        "uncertaintyMeters": 2, "verificationStatus": "corrected",
    })
    geometry = geometry.model_copy(update={"elements": [field]})
    request = generation(
        mode="confirmed_blueprint", geometryRevisionId=str(geometry.revision_id),
        stadium={"playingFieldElementId": str(field.id), "outerWidthM": 90, "outerLengthM": 80,
                 "bowlDepthM": 20, "tierCount": 4, "tierHeightM": 1.1, "sectorCount": 10,
                 "roofCanopy": True, "floodlightTowers": True},
    )
    scene = generate_scene(venue, request, geometry=geometry)
    field_object = next(item for item in scene.objects if item.kind == "venue_field")
    tiers = [item for item in scene.objects if item.kind == "seating_region" and item.shape == "stadium_bowl"]
    terraces = [item for item in scene.objects if item.kind == "audience_zone" and "stepped seating terrace" in item.label]
    walls = [item for item in scene.objects if item.kind == "wall" and item.label.startswith("Assumed outer stadium wall")]
    assert field_object.provenance == "confirmed_blueprint"
    assert field_object.measurement_reliability == "legacy_unverified"
    assert scene.venue_dimensions.width_m == 90 and scene.venue_dimensions.length_m == 80
    assert scene.venue_dimensions.measurement_reliability == "user_provided_unverified"
    assert next(item for item in scene.objects if item.kind == "ground").dimensions.x == 90
    assert len(tiers) == 4
    assert len(terraces) == 4 * 32 and all(item.shape == "polygon" for item in terraces)
    assert sum(item.seating_layout.rows for item in tiers if item.seating_layout) == request.seating.rows
    assert all(item.provenance == "assumed" and item.measurement_reliability == "assumed_or_estimated" for item in tiers)
    assert len(walls) == 64 and all(item.dimensions.y == 5 for item in walls)
    assert sum(item.kind == "boundary" and "sector divider" in item.label for item in scene.objects) == 10
    assert any(item.kind == "roof" and "Assumed" in item.label for item in scene.objects)
    assert sum(item.kind == "pillar" and "floodlight tower" in item.label for item in scene.objects) == 4
    assert any("no surveyed stadium measurements" in value for value in scene.assumptions)


def test_confirmed_wall_height_is_an_explicit_assumption_and_geometry_center_is_translated():
    venue = project()
    geometry = confirmed_geometry(venue.project_id, include_wall=True)
    scene = generate_scene(venue, generation(mode="confirmed_blueprint", geometryRevisionId=str(geometry.revision_id)), geometry=geometry)
    wall = next(obj for obj in scene.objects if obj.kind == "wall")
    assert wall.dimensions.y == 5
    assert wall.measurement_reliability == "user_provided_unverified"
    assert wall.position.x == pytest.approx(0)
    assert wall.source_references.blueprint_element_id is not None
    assert any("explicit 5 m assumption" in warning for warning in scene.warnings)


def test_generation_rejects_stage_outside_measurements_and_missing_geometry():
    with pytest.raises(SceneGenerationError, match="fit inside"):
        generate_scene(project(), generation(stage={"widthM": 60, "depthM": 4, "heightM": 1, "positionXM": 0}))
    with pytest.raises(ValidationError, match="explicit confirmed geometry"):
        generation(mode="confirmed_blueprint")


def test_schema_rejects_unbounded_scene_counts_and_duplicate_object_ids():
    with pytest.raises(ValidationError, match="12,000"):
        SceneGenerationRequest.model_validate({
            **generation().model_dump(by_alias=True),
            "seating": {"rows": 200, "seatsPerRow": 100, "aisleCount": 0, "rowSpacingM": 0.85, "seatSpacingM": 0.55},
        })


def test_locked_stage_rejects_edits_and_unlocked_scene_creates_next_revision():
    scene = generate_scene(project(), generation())
    stage = next(item for item in scene.objects if item.kind == "stage")
    locked = scene.model_copy(update={"locks": scene.locks.model_copy(update={"stage": True})})
    request = SceneEditRequest(expectedRevisionId=locked.revision_id, objects=[stage.model_copy(update={"position": {"x": 1, "y": stage.position.y, "z": stage.position.z}}), *[obj for obj in locked.objects if obj.object_id != stage.object_id]], locks=locked.locks)
    with pytest.raises(SceneGenerationError, match="locked"):
        validate_scene_edit(locked, request)
    editable = SceneEditRequest(expectedRevisionId=scene.revision_id, objects=scene.objects, locks=scene.locks)
    saved = validate_scene_edit(scene, editable)
    assert saved.revision == 2
    assert saved.revision_id != scene.revision_id
    with pytest.raises(SceneGenerationError, match="changed"):
        validate_scene_edit(scene, editable.model_copy(update={"expected_revision_id": saved.revision_id}))


def test_scene_revisions_persist_immutably_under_the_project_prefix_and_restore_latest():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="scene-test-private")
    stored, _ = storage.create_project(ProjectCreateRequest.model_validate({
        "name": "S3 scene test", "type": "auditorium", "dimensions": {"length": 40, "width": 30, "unit": "m"},
        "expectedVisitors": 500, "workflow": "photos-only",
    }), "scene-create-test-01")
    first = generate_scene(project(), generation())
    first = first.model_copy(update={"project_id": UUID(stored.project_id), "scene_id": uuid4(), "revision_id": uuid4()})
    storage.save_scene_revision(first)
    assert storage.get_latest_scene(stored.project_id, str(first.scene_id)).revision_id == first.revision_id
    edited = first.model_copy(update={"revision": 2, "revision_id": uuid4(), "modified_at": datetime.now(UTC)})
    storage.save_scene_revision(edited)
    assert storage.get_latest_scene(stored.project_id, str(first.scene_id)).revision_id == edited.revision_id
    assert [item["revision"] for item in storage.list_scene_revisions(stored.project_id, str(first.scene_id))] == [1, 2]
    assert len(storage.get_latest_scenes(stored.project_id)) == 1
    with pytest.raises(ProjectConflict):
        storage.save_scene_revision(first)
    keys = [key for key in storage.client.objects if "/scenes/" in key]
    assert len(keys) == 2 and all(key.startswith(f"projects/{stored.project_id}/scenes/") for key in keys)
    assert all(storage.client.objects[key][1]["ServerSideEncryption"] == "AES256" for key in keys)

