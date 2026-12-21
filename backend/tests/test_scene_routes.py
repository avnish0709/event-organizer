from __future__ import annotations

from uuid import UUID

import pytest
from fastapi import HTTPException

from app.api.routes.scenes import (
    generate_project_scene,
    get_project_scene,
    get_project_scene_revision,
    list_project_scene_revisions,
    save_project_scene_edit,
)
from app.schemas.project import ProjectCreateRequest
from app.schemas.scene import SceneEditRequest, SceneGenerationRequest
from app.services.s3_storage import S3ProjectStorage
from test_s3_storage import FakeS3


def make_completed_project(storage: S3ProjectStorage) -> str:
    project, _ = storage.create_project(
        ProjectCreateRequest.model_validate({
            "name": "Scene route test", "type": "auditorium",
            "dimensions": {"length": 40, "width": 30, "unit": "m"},
            "expectedVisitors": 200, "workflow": "photos-only",
        }),
        "scene-route-project-001",
    )
    for index in range(2):
        storage.upload_asset(
            project.project_id, purpose="photograph", filename=f"view-{index}.jpg",
            extension=".jpg", content_type="image/jpeg", data=b"jpeg-content" + bytes([index]),
            idempotency_key=f"scene-route-photo-{index:03d}", max_blueprints=4, max_photos=10,
        )
    storage.complete_project(project.project_id)
    return project.project_id


def request() -> SceneGenerationRequest:
    return SceneGenerationRequest.model_validate({
        "mode": "dimensions", "structureHeightM": 5, "structureHeightProvenance": "assumed",
        "stage": {"widthM": 8, "depthM": 4, "heightM": 1, "positionXM": 0, "provenance": "assumed"},
        "seating": {"rows": 5, "seatsPerRow": 12, "aisleCount": 1, "rowSpacingM": 0.85, "seatSpacingM": 0.55},
    })


def test_scene_http_handler_flow_restores_latest_revision_and_rejects_stale_edits():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="scene-route-test")
    project_id = UUID(make_completed_project(storage))
    first = generate_project_scene(project_id, request(), None, storage)
    duplicate = generate_project_scene(project_id, request(), None, storage)
    assert duplicate.scene_id == first.scene_id
    assert get_project_scene(project_id, first.scene_id, None, storage) == first
    assert get_project_scene_revision(project_id, first.scene_id, first.revision_id, None, storage) == first
    assert [item["revision"] for item in list_project_scene_revisions(project_id, first.scene_id, None, storage)] == [1]

    moved = first.objects[0].model_copy(update={"position": first.objects[0].position.model_copy(update={"x": 1.5})})
    edit = SceneEditRequest(expectedRevisionId=first.revision_id, objects=[moved, *first.objects[1:]], locks=first.locks)
    saved = save_project_scene_edit(project_id, first.scene_id, edit, None, storage)
    assert saved.revision == 2
    assert get_project_scene(project_id, first.scene_id, None, storage) == saved
    assert [item["revision"] for item in list_project_scene_revisions(project_id, first.scene_id, None, storage)] == [1, 2]

    with pytest.raises(HTTPException) as stale:
        save_project_scene_edit(project_id, first.scene_id, edit, None, storage)
    assert stale.value.status_code == 409


def test_scene_route_rejects_incomplete_project():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="scene-route-test")
    project, _ = storage.create_project(
        ProjectCreateRequest.model_validate({
            "name": "Incomplete", "type": "auditorium",
            "dimensions": {"length": 40, "width": 30, "unit": "m"},
            "expectedVisitors": 200, "workflow": "photos-only",
        }),
        "scene-route-project-002",
    )
    with pytest.raises(HTTPException) as response:
        generate_project_scene(UUID(project.project_id), request(), None, storage)
    assert response.value.status_code == 409
