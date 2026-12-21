from io import BytesIO

import pytest
from fastapi import HTTPException, Response, UploadFile
from PIL import Image
from starlette.datastructures import Headers
from starlette.requests import Request

from app.api.routes.projects import (
    complete_project,
    create_project,
    get_project,
    upload_photograph,
    validate_filename,
)
from app.main import api_app
from app.schemas.project import ProjectCreateRequest
from app.services.s3_storage import S3ProjectStorage
from test_s3_storage import FakeS3


def make_request(host="127.0.0.1"):
    return Request({
        "type": "http", "method": "POST", "path": "/", "headers": [],
        "client": (host, 1234), "server": (host, 8000), "scheme": "http", "query_string": b"",
    })


def make_photo(name, index):
    image = BytesIO()
    Image.new("RGB", (3, 2), color=(index * 20, 60, 100)).save(image, format="JPEG")
    return UploadFile(
        BytesIO(image.getvalue()),
        filename=name,
        headers=Headers({"content-type": "image/jpeg"}),
    )


def test_project_endpoints_create_upload_complete_and_retrieve_confirmed_metadata():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    payload = ProjectCreateRequest.model_validate({
        "name": "Community hall", "type": "community-hall",
        "dimensions": {"length": 40, "width": 30, "unit": "m"},
        "expectedVisitors": 500, "workflow": "photos-only",
    })
    response = Response()
    project = create_project(payload, response, None, "api-create-0001", storage)
    replay = create_project(payload, Response(), None, "api-create-0001", storage)
    assert replay.project_id == project.project_id

    for index in range(2):
        uploaded = upload_photograph(
            project.project_id,
            make_request(),
            Response(),
            make_photo(f"angle-{index}.jpg", index),
            None,
            f"api-photo-{index:04d}",
            storage,
        )
        assert uploaded.asset.purpose == "photograph"
        assert not uploaded.duplicate

    completed = complete_project(project.project_id, None, storage)
    retrieved = get_project(project.project_id, None, storage)
    assert completed.status == "uploaded"
    assert retrieved.status == "uploaded"
    assert len(retrieved.assets) == 2
    assert all("storageKey" not in asset.model_dump(by_alias=True) for asset in retrieved.assets)
    assert "/api/v1/projects" in api_app.openapi()["paths"]
    assert f"/api/v1/projects/{{project_id}}/photographs" in api_app.openapi()["paths"]


def test_api_rejects_content_type_spoofing_path_traversal_and_non_local_peer():
    with pytest.raises(HTTPException) as spoof:
        validate_filename("fake.jpg", "image/jpeg", b"not a jpeg", 1024)
    with pytest.raises(HTTPException) as unsafe:
        validate_filename("../photo.jpg", "image/jpeg", b"\xff\xd8\xffphoto", 1024)
    with pytest.raises(HTTPException) as oversized:
        validate_filename("photo.jpg", "image/jpeg", b"\xff\xd8\xffphoto\xff\xd9", 4)
    assert spoof.value.status_code == 415
    assert unsafe.value.status_code == 400
    assert oversized.value.status_code == 413

    from app.api.routes.projects import require_local_development

    with pytest.raises(HTTPException) as remote:
        require_local_development(make_request("192.0.2.12"))
    assert remote.value.status_code == 403


def test_photograph_endpoint_rejects_pdf_even_with_a_pdf_filename():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    from app.api.routes.projects import create_project
    from app.schemas.project import ProjectCreateRequest

    project = create_project(
        ProjectCreateRequest.model_validate({
            "name": "Venue", "type": "auditorium",
            "dimensions": {"length": 30, "width": 20, "unit": "m"},
            "expectedVisitors": 100, "workflow": "photos-only",
        }),
        Response(), None, "api-create-0004", storage,
    )
    pdf = UploadFile(BytesIO(b"%PDF-1.7\n%%EOF"), filename="not-a-photo.pdf", headers=Headers({"content-type": "application/pdf"}))
    with pytest.raises(HTTPException) as error:
        upload_photograph(project.project_id, make_request(), Response(), pdf, None, "api-file-0004", storage)
    assert error.value.status_code == 415


def test_upload_restores_stream_position_and_stores_normalized_content_metadata():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    project = create_project(
        ProjectCreateRequest.model_validate({
            "name": "Venue", "type": "auditorium",
            "dimensions": {"length": 30, "width": 20, "unit": "m"},
            "expectedVisitors": 100, "workflow": "photos-only",
        }),
        Response(), None, "api-create-0005", storage,
    )
    photo = make_photo("photo.jpeg", 2)
    photo.file.seek(5)
    result = upload_photograph(project.project_id, make_request(), Response(), photo, None, "api-file-0005", storage)

    assert photo.file.tell() == 5
    assert result.asset.filename == "photo.jpg"
    assert result.asset.content_type == "image/jpeg"


def test_photograph_route_accepts_webp_bytes_with_a_jpeg_name_and_mime():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    project = create_project(
        ProjectCreateRequest.model_validate({
            "name": "Venue", "type": "auditorium",
            "dimensions": {"length": 30, "width": 20, "unit": "m"},
            "expectedVisitors": 100, "workflow": "photos-only",
        }),
        Response(), None, "api-create-0006", storage,
    )
    webp = BytesIO()
    Image.new("RGB", (4, 3), color=(20, 100, 80)).save(webp, format="WEBP")
    file = UploadFile(webp, filename="hall.jpeg", headers=Headers({"content-type": "image/jpeg"}))

    result = upload_photograph(project.project_id, make_request(), Response(), file, None, "api-webp-0001", storage)

    assert result.asset.filename == "hall.webp"
    assert result.asset.content_type == "image/webp"
    object_key = next(key for key in storage.client.objects if key.endswith(".webp"))
    assert object_key.startswith(f"projects/{project.project_id}/reference-photos/")


def test_photograph_route_accepts_supported_image_bytes_with_empty_browser_mime():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    project = create_project(
        ProjectCreateRequest.model_validate({
            "name": "Auditorium", "type": "auditorium",
            "dimensions": {"length": 42, "width": 28, "unit": "m"},
            "expectedVisitors": 700, "workflow": "photos-only",
        }), Response(), None, "api-empty-mime-create", storage,
    )
    photo = make_photo("auditorium.jpeg", 3)
    photo.headers = Headers({"content-type": ""})
    result = upload_photograph(project.project_id, make_request(), Response(), photo, None, "api-empty-mime-0001", storage)
    assert result.asset.filename == "auditorium.jpg"
    assert result.asset.content_type == "image/jpeg"
