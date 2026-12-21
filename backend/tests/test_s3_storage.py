from __future__ import annotations

from io import BytesIO
from datetime import UTC, datetime, timedelta

import pytest
from pydantic import ValidationError
from botocore.exceptions import ClientError

from app.schemas.project import ProjectCreateRequest
from app.services.s3_storage import ProjectConflict, ProjectInvalid, S3ProjectStorage, StorageUnavailable, storage_error_detail


class FakeS3:
    def __init__(self):
        self.objects: dict[str, tuple[bytes, dict]] = {}

    def put_object(self, **kwargs):
        key = kwargs["Key"]
        if kwargs.get("IfNoneMatch") == "*" and key in self.objects:
            raise ClientError({"Error": {"Code": "PreconditionFailed"}}, "PutObject")
        self.objects[key] = (kwargs["Body"], kwargs)
        return {"ETag": '"etag"'}

    def get_object(self, *, Bucket, Key):
        if Key not in self.objects:
            raise ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject")
        data, _ = self.objects[Key]
        return {"Body": BytesIO(data)}

    def delete_object(self, *, Bucket, Key):
        self.objects.pop(Key, None)

    def list_objects_v2(self, *, Bucket, Prefix, MaxKeys=1000):
        keys = sorted(key for key in self.objects if key.startswith(Prefix))[-MaxKeys:]
        return {"Contents": [
            {"Key": key, "LastModified": datetime(2026, 1, 1, tzinfo=UTC) + timedelta(seconds=index)}
            for index, key in enumerate(keys)
        ]}


@pytest.fixture
def storage():
    return S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")


def project_payload(workflow="photos-only"):
    return ProjectCreateRequest.model_validate({
        "name": "Test venue",
        "type": "auditorium",
        "dimensions": {"length": 100, "width": 50, "unit": "m"},
        "expectedVisitors": 200,
        "workflow": workflow,
    })


def test_create_is_idempotent_and_metadata_is_scoped_under_project_prefix(storage):
    request = project_payload()
    created, duplicate = storage.create_project(request, "create-key-0001")
    repeated, replayed = storage.create_project(request, "create-key-0001")

    assert created.project_id == repeated.project_id
    assert not duplicate and replayed
    assert set(storage.client.objects) == {f"projects/{created.project_id}/project.json"}
    assert "storageKey" not in created.model_dump(by_alias=True)


def test_location_derived_photo_project_polygon_provenance_round_trips_as_json(storage):
    request = ProjectCreateRequest.model_validate({
        "name": "Community auditorium", "type": "auditorium",
        "dimensions": {"length": 42, "width": 28, "unit": "m"},
        "expectedVisitors": 700, "workflow": "photos-only",
        "locationIdentity": {"provider": "openstreetmap", "providerId": "way/42", "name": "Community auditorium", "address": "Ward 4", "latitude": 18.5, "longitude": 73.8},
        "locationSource": {"provider": "user_drawn", "providerId": "user-drawn", "latitude": 18.5, "longitude": 73.8, "sourceUrl": "user-drawn-on-openstreetmap", "boundaryCoordinatesM": [[0,0],[40,0],[40,25],[0,25],[0,0]], "boundaryPolygonsM": [[[0,0],[40,0],[40,25],[0,25],[0,0]], [[45,0],[50,0],[50,5],[45,5],[45,0]]], "areaM2": 1025, "perimeterM": 150, "reliability": "user_drawn_unverified"},
    })
    created, duplicate = storage.create_project(request, "location-create-0001")
    restored = storage.get_project(created.project_id)
    assert not duplicate
    assert restored.location_identity.provider_id == "way/42"
    assert restored.location_source.reliability == "user_drawn_unverified"
    assert restored.location_source.boundary_polygons_m[1][1] == (50, 0)
    raw = storage.client.objects[f"projects/{created.project_id}/project.json"][0]
    assert b'"boundaryPolygonsM"' in raw and b'user_drawn_unverified' in raw


@pytest.mark.parametrize(("code", "expected"), [
    ("ExpiredToken", "credentials expired"),
    ("AccessDenied", "denied access"),
    ("NoSuchBucket", "bucket or region"),
])
def test_storage_errors_are_actionable_and_do_not_echo_provider_details(code, expected):
    error = ClientError({"Error": {"Code": code, "Message": "sensitive provider response"}}, "PutObject")
    detail = storage_error_detail(error, "project metadata write")
    assert expected in detail
    assert "sensitive provider response" not in detail


def test_storage_initialization_reports_unconfigured_bucket():
    assert storage_error_detail(StorageUnavailable("S3 storage is not configured.")) == "S3 storage is not configured."


def test_location_project_schema_rejects_unclosed_or_non_finite_geometry_before_s3_write():
    payload = {
        "name": "Hall", "type": "auditorium", "dimensions": {"length": 40, "width": 25, "unit": "m"},
        "expectedVisitors": 200, "workflow": "photos-only",
        "locationSource": {"provider": "user_drawn", "providerId": "user-drawn", "latitude": 18.5, "longitude": 73.8, "sourceUrl": "user-drawn", "boundaryCoordinatesM": [[0,0],[40,0],[40,25],[0,25]], "areaM2": 1000, "perimeterM": 130, "reliability": "user_drawn_unverified"},
    }
    with pytest.raises(ValidationError, match="closed rings"):
        ProjectCreateRequest.model_validate(payload)


def test_upload_uses_unique_private_keys_and_duplicate_request_does_not_duplicate_asset(storage):
    project, _ = storage.create_project(project_payload(), "create-key-0002")
    args = dict(
        purpose="photograph",
        filename="hall.jpg",
        extension=".jpg",
        content_type="image/jpeg",
        data=b"\xff\xd8\xffactual photo bytes",
        idempotency_key="photo-key-0001",
        max_blueprints=4,
        max_photos=10,
    )
    asset, duplicate = storage.upload_asset(project.project_id, **args)
    replay, replayed = storage.upload_asset(project.project_id, **args)

    assert asset.asset_id == replay.asset_id
    assert not duplicate and replayed
    assert len(storage.get_project(project.project_id).assets) == 1
    asset_key = next(key for key in storage.client.objects if key.endswith(".jpg"))
    assert asset_key.startswith(f"projects/{project.project_id}/reference-photos/")
    assert storage.client.objects[asset_key][1]["ServerSideEncryption"] == "AES256"
    assert "storageKey" not in asset.model_dump(by_alias=True)


def test_reusing_upload_idempotency_key_for_other_bytes_is_rejected(storage):
    project, _ = storage.create_project(project_payload(), "create-key-0003")
    values = dict(
        purpose="photograph", filename="one.jpg", extension=".jpg", content_type="image/jpeg",
        idempotency_key="photo-key-0002", max_blueprints=4, max_photos=10,
    )
    storage.upload_asset(project.project_id, data=b"\xff\xd8\xffone", **values)
    with pytest.raises(ProjectConflict):
        storage.upload_asset(project.project_id, data=b"\xff\xd8\xfftwo", **values)


def test_complete_requires_workflow_files_and_confirms_only_uploaded_state(storage):
    project, _ = storage.create_project(project_payload(), "create-key-0004")
    with pytest.raises(ProjectInvalid, match="at least two"):
        storage.complete_project(project.project_id)
    for index in range(2):
        storage.upload_asset(
            project.project_id,
            purpose="photograph",
            filename=f"{index}.jpg",
            extension=".jpg",
            content_type="image/jpeg",
            data=b"\xff\xd8\xffphoto" + bytes([index]),
            idempotency_key=f"photo-key-{index:04d}",
            max_blueprints=4,
            max_photos=10,
        )
    completed = storage.complete_project(project.project_id)
    assert completed.status == "uploaded"
    assert len(completed.assets) == 2


def test_blueprint_workflow_rejects_photo_only_project(storage):
    project, _ = storage.create_project(project_payload("photos-only"), "create-key-0005")
    with pytest.raises(ProjectInvalid, match="not accepted"):
        storage.upload_asset(
            project.project_id,
            purpose="blueprint", filename="plan.pdf", extension=".pdf", content_type="application/pdf",
            data=b"%PDF-1.7 fake", idempotency_key="plan-key-0001", max_blueprints=4, max_photos=10,
        )


def test_blueprint_workflow_completes_only_with_plan_and_reference_photo(storage):
    project, _ = storage.create_project(project_payload("blueprint"), "create-key-0006")
    common = dict(max_blueprints=4, max_photos=10)
    with pytest.raises(ProjectInvalid, match="blueprint and one reference"):
        storage.complete_project(project.project_id)
    storage.upload_asset(
        project.project_id,
        purpose="blueprint", filename="plan.pdf", extension=".pdf", content_type="application/pdf",
        data=b"%PDF plan", idempotency_key="plan-key-0002", **common,
    )
    storage.upload_asset(
        project.project_id,
        purpose="photograph", filename="front.jpg", extension=".jpg", content_type="image/jpeg",
        data=b"\xff\xd8\xffphoto", idempotency_key="photo-key-0003", **common,
    )
    assert storage.complete_project(project.project_id).status == "uploaded"


def test_upload_count_limit_is_checked_against_project_metadata(storage):
    project, _ = storage.create_project(project_payload(), "create-key-0007")
    storage.upload_asset(
        project.project_id,
        purpose="photograph", filename="one.jpg", extension=".jpg", content_type="image/jpeg",
        data=b"\xff\xd8\xffphoto", idempotency_key="photo-key-0004", max_blueprints=4, max_photos=1,
    )
    with pytest.raises(ProjectInvalid, match="maximum number"):
        storage.upload_asset(
            project.project_id,
            purpose="photograph", filename="two.jpg", extension=".jpg", content_type="image/jpeg",
            data=b"\xff\xd8\xffphoto2", idempotency_key="photo-key-0005", max_blueprints=4, max_photos=1,
        )
