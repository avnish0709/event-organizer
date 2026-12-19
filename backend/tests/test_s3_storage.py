from __future__ import annotations

from io import BytesIO

import pytest
from botocore.exceptions import ClientError

from app.schemas.project import ProjectCreateRequest
from app.services.s3_storage import ProjectConflict, ProjectInvalid, S3ProjectStorage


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
