from __future__ import annotations

from io import BytesIO
from datetime import UTC, datetime, timedelta
from uuid import UUID

import fitz
import pytest
from fastapi import BackgroundTasks, Response
from botocore.exceptions import ClientError
from PIL import Image

from app.api.routes.blueprints import (
    _to_geometry_document,
    confirm_blueprint_geometry,
    get_blueprint_analysis,
    get_blueprint_preview,
    process_blueprint_job,
    start_blueprint_analysis,
)
from app.schemas.geometry import GeometryConfirmationRequest, GeometryDocument, PixelPoint
from app.schemas.project import ProjectCreateRequest
from app.services.s3_storage import S3ProjectStorage
from app.services.s3_storage import ProjectConflict, ProjectNotFound, StorageUnavailable
from test_s3_storage import FakeS3
from test_blueprint_analysis import vector_pdf_fixture
from test_project_routes import make_request


def test_legacy_geometry_without_measurement_reliability_defaults_to_unverified():
    legacy = GeometryDocument.model_validate({
        "schemaVersion": "1.0", "projectId": "142844b2-5459-5cf8-9e49-4e4f422e8a3d",
        "sourceAssetId": "2bce4402-ca43-516b-afd5-4368bb824ab9", "sourcePage": 1,
        "calibratedBy": "reference_points", "metersPerPixel": 0.5, "elements": [],
        "revisionId": "d86814b6-d88f-4d1d-98be-e5debf428569", "revisionNumber": 1,
        "coordinateConvention": "x-right_z-down_ground_y-up",
        "calibrationReference": {"mode": "reference_points", "firstPoint": {"x": 1, "y": 2}, "secondPoint": {"x": 8, "y": 2}, "distanceMeters": 7},
    })
    assert legacy.calibration_reference is not None
    assert legacy.calibration_reference.measurement_reliability == "legacy_unverified"
    assert legacy.calibration_reference.source_description is None


def stored_blueprint_project(storage: S3ProjectStorage):
    project, _ = storage.create_project(ProjectCreateRequest.model_validate({
        "name": "Blueprint test hall", "type": "auditorium",
        "dimensions": {"length": 40, "width": 30, "unit": "m"},
        "expectedVisitors": 250, "workflow": "blueprint",
    }), "phase61-create-001")
    pdf = vector_pdf_fixture()
    blueprint, _ = storage.upload_asset(
        project.project_id, purpose="blueprint", filename="hall.pdf", extension=".pdf",
        content_type="application/pdf", data=pdf, idempotency_key="phase61-blueprint-001",
        max_blueprints=4, max_photos=10,
    )
    photo = BytesIO()
    Image.new("RGB", (16, 12), (60, 80, 120)).save(photo, format="PNG")
    storage.upload_asset(
        project.project_id, purpose="photograph", filename="angle.png", extension=".png",
        content_type="image/png", data=photo.getvalue(), idempotency_key="phase61-photo-001",
        max_blueprints=4, max_photos=10,
    )
    storage.complete_project(project.project_id)
    return project.project_id, blueprint.asset_id


def test_blueprint_analysis_persists_real_job_preview_and_user_confirmed_geometry():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    project_id, asset_id = stored_blueprint_project(storage)
    background = BackgroundTasks()
    queued = start_blueprint_analysis(
        UUID(project_id), UUID(asset_id), background, Response(), None, storage, page_number=1,
    )
    assert queued.status == "queued"
    duplicate_background = BackgroundTasks()
    duplicate = start_blueprint_analysis(UUID(project_id), UUID(asset_id), duplicate_background, Response(), None, storage, page_number=1)
    assert duplicate.job_id == queued.job_id
    assert not duplicate_background.tasks
    process_blueprint_job(UUID(project_id), queued.job_id, storage)

    result = get_blueprint_analysis(UUID(project_id), queued.job_id, None, storage)
    preview = get_blueprint_preview(UUID(project_id), queued.job_id, None, storage)
    assert result.status == "awaiting_confirmation"
    assert result.image_width and result.image_height
    assert result.candidates
    assert preview.media_type == "image/png"
    assert preview.body.startswith(b"\x89PNG\r\n\x1a\n")

    candidate = next(item for item in result.candidates if item.pixel_geometry == "LineString")
    body = candidate.model_dump(by_alias=True)
    body["kind"] = "wall"
    body["verificationStatus"] = "confirmed"
    confirmation = GeometryConfirmationRequest.model_validate({
        "analysisJobId": str(queued.job_id),
        "calibration": {
            "firstPoint": {"x": 0, "y": 0},
            "secondPoint": {"x": 100, "y": 0},
            "distanceMeters": 10,
        },
        "elements": [body],
    })
    saved = confirm_blueprint_geometry(UUID(project_id), queued.job_id, confirmation, None, storage)

    assert saved.schema_version == "1.0"
    assert saved.revision_number == 1
    assert saved.revision_id is not None
    assert saved.coordinate_convention == "x-right_z-down_ground_y-up"
    assert saved.units == "m"
    assert saved.meters_per_pixel == 0.1
    assert saved.elements[0].verification_status == "confirmed"
    assert saved.elements[0].measurements.length_meters is not None
    assert saved.calibration_reference.first_point == PixelPoint(x=0, y=0)
    assert saved.calibration_reference.distance_meters == 10.0
    assert saved.calibration_reference.measurement_reliability == "user_provided_unverified"
    assert saved.elements[0].label == candidate.label
    assert storage.get_confirmed_geometry(project_id) == saved
    geometry_keys = [key for key in storage.client.objects if key.startswith(f"projects/{project_id}/geometry/")]
    assert len(geometry_keys) == 1
    assert storage.client.objects[geometry_keys[0]][1]["ServerSideEncryption"] == "AES256"
    revisions = storage.list_geometry_revisions(project_id)
    assert revisions == [{"revisionId": str(saved.revision_id), "revisionNumber": 1, "createdAt": revisions[0]["createdAt"], "active": True}]
    assert storage.get_geometry_revision(project_id, str(saved.revision_id)) == saved
    assert storage.restore_geometry_revision(project_id, str(saved.revision_id)) == saved


def test_confirmation_retry_is_idempotent_and_reused_key_rejects_changed_geometry():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    project_id, asset_id = stored_blueprint_project(storage)
    job = start_blueprint_analysis(UUID(project_id), UUID(asset_id), BackgroundTasks(), Response(), None, storage, page_number=1)
    process_blueprint_job(UUID(project_id), job.job_id, storage)
    analysis = get_blueprint_analysis(UUID(project_id), job.job_id, None, storage)
    candidate = next(item for item in analysis.candidates if item.pixel_geometry == "LineString")
    body = candidate.model_dump(by_alias=True)
    body.update(kind="wall", verificationStatus="corrected")
    confirmation_id = "3f0126ef-86bc-44ad-9e14-3213000a0001"
    request = GeometryConfirmationRequest.model_validate({
        "confirmationId": confirmation_id,
        "analysisJobId": str(job.job_id),
        "calibration": {"firstPoint": {"x": 0, "y": 0}, "secondPoint": {"x": 100, "y": 0}, "distanceMeters": 10},
        "elements": [body],
    })
    first = confirm_blueprint_geometry(UUID(project_id), job.job_id, request, None, storage)
    retry = confirm_blueprint_geometry(UUID(project_id), job.job_id, request, None, storage)
    assert first == retry
    assert len(storage.list_geometry_revisions(project_id)) == 1

    changed = request.model_copy(update={"calibration": request.calibration.model_copy(update={"distance_meters": 12})})
    changed_geometry = _to_geometry_document(UUID(project_id), analysis, changed)
    with pytest.raises(ProjectConflict, match="different geometry"):
        storage.save_confirmed_geometry(changed_geometry, confirmation_id=confirmation_id)


def test_failed_project_metadata_write_rolls_back_revision_and_keeps_no_false_active_geometry():
    class FailingMetadataS3(FakeS3):
        fail_project_update = False

        def put_object(self, **kwargs):
            if self.fail_project_update and kwargs["Key"].endswith("/project.json"):
                raise ClientError({"Error": {"Code": "AccessDenied", "Message": "simulated"}}, "PutObject")
            return super().put_object(**kwargs)

    client = FailingMetadataS3()
    storage = S3ProjectStorage(client=client, bucket_name="test-private-bucket")
    project_id, asset_id = stored_blueprint_project(storage)
    job = start_blueprint_analysis(UUID(project_id), UUID(asset_id), BackgroundTasks(), Response(), None, storage, page_number=1)
    process_blueprint_job(UUID(project_id), job.job_id, storage)
    analysis = get_blueprint_analysis(UUID(project_id), job.job_id, None, storage)
    candidate = next(item for item in analysis.candidates if item.pixel_geometry == "LineString")
    body = candidate.model_dump(by_alias=True)
    body.update(kind="wall", verificationStatus="confirmed")
    request = GeometryConfirmationRequest.model_validate({
        "analysisJobId": str(job.job_id),
        "calibration": {"firstPoint": {"x": 0, "y": 0}, "secondPoint": {"x": 100, "y": 0}, "distanceMeters": 10},
        "elements": [body],
    })
    geometry = _to_geometry_document(UUID(project_id), analysis, request)
    client.fail_project_update = True
    with pytest.raises(StorageUnavailable, match="denied access"):
        storage.save_confirmed_geometry(geometry)
    client.fail_project_update = False
    assert storage.list_geometry_revisions(project_id) == []
    with pytest.raises(ProjectNotFound):
        storage.get_confirmed_geometry(project_id)


def test_geometry_revision_restore_is_explicit_and_does_not_overwrite_revision_content():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    project_id, asset_id = stored_blueprint_project(storage)
    job = start_blueprint_analysis(UUID(project_id), UUID(asset_id), BackgroundTasks(), Response(), None, storage, page_number=1)
    process_blueprint_job(UUID(project_id), job.job_id, storage)
    analysis = get_blueprint_analysis(UUID(project_id), job.job_id, None, storage)
    candidate = next(item for item in analysis.candidates if item.pixel_geometry == "LineString")
    body = candidate.model_dump(by_alias=True)
    body.update(kind="wall", verificationStatus="confirmed")
    request = GeometryConfirmationRequest.model_validate({
        "analysisJobId": str(job.job_id),
        "calibration": {"firstPoint": {"x": 0, "y": 0}, "secondPoint": {"x": 100, "y": 0}, "distanceMeters": 10},
        "elements": [body],
    })
    first = confirm_blueprint_geometry(UUID(project_id), job.job_id, request, None, storage)
    second_request = request.model_copy(update={"calibration": request.calibration.model_copy(update={"distance_meters": 20})})
    second = confirm_blueprint_geometry(UUID(project_id), job.job_id, second_request, None, storage)
    assert first.revision_number == 1 and second.revision_number == 2
    assert storage.get_confirmed_geometry(project_id) == second
    assert storage.restore_geometry_revision(project_id, str(first.revision_id)) == first
    assert storage.get_confirmed_geometry(project_id) == first
    assert storage.get_geometry_revision(project_id, str(second.revision_id)) == second


def test_known_dimension_is_used_only_when_assigned_to_corrected_line_segment():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    project_id, asset_id = stored_blueprint_project(storage)
    job = start_blueprint_analysis(UUID(project_id), UUID(asset_id), BackgroundTasks(), Response(), None, storage, page_number=1)
    process_blueprint_job(UUID(project_id), job.job_id, storage)
    analysis = get_blueprint_analysis(UUID(project_id), job.job_id, None, storage)
    candidate = next(item for item in analysis.candidates if item.pixel_geometry == "LineString")
    body = candidate.model_dump(by_alias=True)
    body.update(kind="boundary", verificationStatus="corrected")
    request = GeometryConfirmationRequest.model_validate({
        "analysisJobId": str(job.job_id),
        "calibration": {"mode": "verified_segment", "referenceElementId": str(candidate.id), "distanceMeters": 25, "measurementReliability": "synthetic_test", "sourceDescription": "functional test only"},
        "elements": [body],
    })
    geometry = confirm_blueprint_geometry(UUID(project_id), job.job_id, request, None, storage)
    pixel_length = ((candidate.pixel_coordinates[-1].x - candidate.pixel_coordinates[0].x) ** 2 + (candidate.pixel_coordinates[-1].y - candidate.pixel_coordinates[0].y) ** 2) ** 0.5
    assert geometry.calibrated_by == "user_dimensions"
    assert geometry.meters_per_pixel == 25 / pixel_length
    assert geometry.calibration_reference.reference_element_id == candidate.id
    assert geometry.calibration_reference.measurement_reliability == "synthetic_test"
    assert geometry.calibration_reference.source_description == "functional test only"


def test_only_a_project_blueprint_can_be_retrieved_for_analysis():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    project_id, asset_id = stored_blueprint_project(storage)
    asset, data = storage.get_blueprint_file(project_id, asset_id, max_bytes=1_000_000)
    assert asset.purpose == "blueprint"
    assert data.startswith(b"%PDF-")
    photo_id = next(item.asset_id for item in storage.get_project(project_id).assets if item.purpose == "photograph")
    from app.services.s3_storage import ProjectNotFound
    import pytest
    with pytest.raises(ProjectNotFound):
        storage.get_blueprint_file(project_id, photo_id, max_bytes=1_000_000)


def test_transient_blueprint_read_is_retried_with_bounded_attempts():
    class FlakyS3(FakeS3):
        failed = False
        def get_object(self, *, Bucket, Key):
            if Key.endswith('.pdf') and not self.failed:
                self.failed = True
                raise ClientError({"Error": {"Code": "SlowDown", "Message": "temporary"}}, "GetObject")
            return super().get_object(Bucket=Bucket, Key=Key)

    client = FlakyS3()
    storage = S3ProjectStorage(client=client, bucket_name="test-private-bucket")
    project_id, asset_id = stored_blueprint_project(storage)
    job = start_blueprint_analysis(UUID(project_id), UUID(asset_id), BackgroundTasks(), Response(), None, storage, page_number=1)
    process_blueprint_job(UUID(project_id), job.job_id, storage)
    assert client.failed
    assert get_blueprint_analysis(UUID(project_id), job.job_id, None, storage).status == "awaiting_confirmation"


def test_stale_queued_job_becomes_failed_and_can_be_retried_idempotently():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    project_id, asset_id = stored_blueprint_project(storage)
    background = BackgroundTasks()
    job = start_blueprint_analysis(UUID(project_id), UUID(asset_id), background, Response(), None, storage, page_number=1)
    stale = job.model_copy(update={"updated_at": datetime.now(UTC) - timedelta(minutes=6)})
    storage.save_analysis_job(stale)
    failed = get_blueprint_analysis(UUID(project_id), job.job_id, None, storage)
    assert failed.status == "failed"
    retry_tasks = BackgroundTasks()
    retried = start_blueprint_analysis(UUID(project_id), UUID(asset_id), retry_tasks, Response(), None, storage, page_number=1)
    assert retried.job_id == job.job_id
    assert retried.status == "queued"
    assert len(retry_tasks.tasks) == 1
