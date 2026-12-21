"""Socket-level HTTP integration tests with mocked S3 dependencies."""

from __future__ import annotations

import socket
import threading
import time
from contextlib import contextmanager
from io import BytesIO
from uuid import uuid4

import httpx
import uvicorn
from botocore.exceptions import ClientError
from PIL import Image

from app.api.routes.blueprints import get_project_storage
from app.api.routes.projects import require_local_development
from app.main import api_app, app
from app.services.s3_storage import S3ProjectStorage
from test_blueprint_analysis import vector_pdf_fixture
from test_s3_storage import FakeS3


@contextmanager
def running_http_app():
    """Run the actual ASGI app on an ephemeral loopback socket with a hard timeout."""
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind(("127.0.0.1", 0))
    listener.listen(128)
    listener.setblocking(False)
    host, port = listener.getsockname()
    server = uvicorn.Server(uvicorn.Config(app, log_level="critical", access_log=False, lifespan="off"))
    failure: list[BaseException] = []

    def serve() -> None:
        try:
            import asyncio

            asyncio.run(server.serve(sockets=[listener]))
        except BaseException as error:  # surface failures raised in the server thread
            failure.append(error)

    thread = threading.Thread(target=serve, name="event-organizer-http-test", daemon=True)
    thread.start()
    deadline = time.monotonic() + 3
    while not server.started and thread.is_alive() and time.monotonic() < deadline:
        time.sleep(0.01)
    if failure:
        raise failure[0]
    if not server.started:
        server.should_exit = True
        thread.join(timeout=1)
        raise TimeoutError("Uvicorn did not start within 3 seconds.")
    try:
        with httpx.Client(base_url=f"http://{host}:{port}", timeout=httpx.Timeout(3)) as client:
            yield client
    finally:
        server.should_exit = True
        thread.join(timeout=3)
        listener.close()
        api_app.dependency_overrides.clear()
        if thread.is_alive():
            raise TimeoutError("Uvicorn did not stop within 3 seconds.")


def test_http_blueprint_analysis_confirmation_and_revision_restore():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="http-test-private")
    api_app.dependency_overrides[get_project_storage] = lambda: storage
    api_app.dependency_overrides[require_local_development] = lambda: None
    with running_http_app() as client:
        project = client.post(
            "/api/v1/projects",
            headers={"Idempotency-Key": "http-blueprint-project-01"},
            json={
                "name": "HTTP blueprint fixture",
                "type": "auditorium",
                "dimensions": {"length": 30, "width": 20, "unit": "m"},
                "expectedVisitors": 100,
                "workflow": "blueprint",
            },
        )
        assert project.status_code == 201, project.text
        project_id = project.json()["projectId"]
        pdf_upload = client.post(
            f"/api/v1/projects/{project_id}/blueprints",
            headers={"Idempotency-Key": "http-blueprint-file-001"},
            files={"file": ("hall.pdf", vector_pdf_fixture(), "application/pdf")},
        )
        assert pdf_upload.status_code == 201, pdf_upload.text
        image = BytesIO()
        Image.new("RGB", (12, 8), (40, 60, 80)).save(image, format="JPEG")
        photo_upload = client.post(
            f"/api/v1/projects/{project_id}/photographs",
            headers={"Idempotency-Key": "http-blueprint-photo-01"},
            files={"file": ("angle.jpg", image.getvalue(), "image/jpeg")},
        )
        assert photo_upload.status_code == 201, photo_upload.text
        completed = client.post(f"/api/v1/projects/{project_id}/complete")
        assert completed.status_code == 200, completed.text
        metadata = client.get(f"/api/v1/projects/{project_id}")
        assert metadata.status_code == 200
        assert metadata.json()["status"] == "uploaded"

        asset_id = pdf_upload.json()["asset"]["assetId"]
        analysis_url = f"/api/v1/projects/{project_id}/blueprints/{asset_id}/analysis?pageNumber=1"
        started = client.post(analysis_url)
        assert started.status_code == 202, started.text
        job_id = started.json()["jobId"]
        duplicate = client.post(analysis_url)
        assert duplicate.status_code == 202
        assert duplicate.json()["jobId"] == job_id
        deadline = time.monotonic() + 3
        while True:
            job = client.get(f"/api/v1/projects/{project_id}/analysis/{job_id}")
            assert job.status_code == 200
            if job.json()["status"] in {"awaiting_confirmation", "failed"} or time.monotonic() >= deadline:
                break
            time.sleep(0.02)
        assert job.json()["status"] == "awaiting_confirmation"
        assert job.json()["candidates"]
        preview = client.get(f"/api/v1/projects/{project_id}/analysis/{job_id}/preview")
        assert preview.status_code == 200
        assert preview.headers["content-type"].startswith("image/png")
        assert preview.content.startswith(b"\x89PNG\r\n\x1a\n")

        candidate = next(item for item in job.json()["candidates"] if item["pixelGeometry"] == "LineString")
        element = {**candidate, "kind": "wall", "verificationStatus": "confirmed"}
        confirmation = {
            "confirmationId": str(uuid4()),
            "analysisJobId": job_id,
            "calibration": {
                "firstPoint": {"x": 0, "y": 0},
                "secondPoint": {"x": 100, "y": 0},
                "distanceMeters": 10,
            },
            "elements": [element],
        }
        saved = client.put(f"/api/v1/projects/{project_id}/analysis/{job_id}/confirm", json=confirmation)
        assert saved.status_code == 200, saved.text
        revision_id = saved.json()["revisionId"]
        repeated = client.put(f"/api/v1/projects/{project_id}/analysis/{job_id}/confirm", json=confirmation)
        assert repeated.status_code == 200
        assert repeated.json()["revisionId"] == revision_id
        revisions = client.get(f"/api/v1/projects/{project_id}/geometry/revisions")
        assert revisions.status_code == 200
        assert len(revisions.json()) == 1
        assert revisions.json()[0]["revisionId"] == revision_id
        revision = client.get(f"/api/v1/projects/{project_id}/geometry/revisions/{revision_id}")
        assert revision.status_code == 200
        restored = client.post(f"/api/v1/projects/{project_id}/geometry/revisions/{revision_id}/restore")
        assert restored.status_code == 200
        confirmed = client.get(f"/api/v1/projects/{project_id}/geometry/confirmed")
        assert confirmed.status_code == 200
        assert confirmed.json()["revisionId"] == revision_id

        assert client.get("/api/v1/projects/not-a-uuid").status_code == 422
        assert client.get(f"/api/v1/projects/{uuid4()}").status_code == 404
        bad_calibration = {
            **confirmation,
            "calibration": {
                "firstPoint": {"x": 0, "y": 0},
                "secondPoint": {"x": 0, "y": 0},
                "distanceMeters": 10,
            },
        }
        assert client.put(
            f"/api/v1/projects/{project_id}/analysis/{job_id}/confirm", json=bad_calibration
        ).status_code == 422


def test_http_storage_failure_is_returned_as_service_unavailable():
    class FailingS3(FakeS3):
        def get_object(self, *, Bucket, Key):
            raise ClientError({"Error": {"Code": "AccessDenied", "Message": "denied"}}, "GetObject")

    storage = S3ProjectStorage(client=FailingS3(), bucket_name="http-test-private")
    api_app.dependency_overrides[get_project_storage] = lambda: storage
    api_app.dependency_overrides[require_local_development] = lambda: None
    with running_http_app() as client:
        response = client.get(f"/api/v1/projects/{uuid4()}")
        assert response.status_code == 503
        assert "storage" in response.json()["detail"].lower()


def test_http_photo_analysis_real_quality_match_preview_and_annotation_persistence(monkeypatch):
    from app.services import photograph_analysis

    class EmptyDetector:
        def predict(self, image):
            return []

    monkeypatch.setattr(photograph_analysis, "get_detector", lambda: EmptyDetector())
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="http-test-private")
    api_app.dependency_overrides[get_project_storage] = lambda: storage
    api_app.dependency_overrides[require_local_development] = lambda: None
    with running_http_app() as client:
        project = client.post(
            "/api/v1/projects",
            headers={"Idempotency-Key": "http-photo-project-0001"},
            json={"name": "HTTP photo fixture", "type": "garden-lawns", "dimensions": {"length": 30, "width": 20, "unit": "m"}, "expectedVisitors": 100, "workflow": "photos-only"},
        )
        assert project.status_code == 201, project.text
        project_id = project.json()["projectId"]
        asset_ids = []
        for index, color in enumerate(((30, 120, 80), (80, 40, 160))):
            image = BytesIO()
            Image.new("RGB", (160, 120), color).save(image, format="JPEG")
            uploaded = client.post(
                f"/api/v1/projects/{project_id}/photographs",
                headers={"Idempotency-Key": f"http-photo-asset-{index:04d}"},
                files={"file": (f"angle-{index}.jpg", image.getvalue(), "image/jpeg")},
            )
            assert uploaded.status_code == 201, uploaded.text
            asset_ids.append(uploaded.json()["asset"]["assetId"])
        assert client.post(f"/api/v1/projects/{project_id}/complete").status_code == 200
        source = client.get(f"/api/v1/projects/{project_id}/photographs/{asset_ids[0]}/source")
        assert source.status_code == 200 and source.headers["content-type"].startswith("image/jpeg")
        started = client.post(f"/api/v1/projects/{project_id}/photographs/analysis", json={"assetIds": asset_ids})
        assert started.status_code == 202, started.text
        job_id = started.json()["jobId"]
        deadline = time.monotonic() + 3
        job = client.get(f"/api/v1/projects/{project_id}/photographs/analysis/{job_id}")
        while job.status_code == 200 and job.json()["status"] in {"queued", "processing"} and time.monotonic() < deadline:
            time.sleep(0.02)
            job = client.get(f"/api/v1/projects/{project_id}/photographs/analysis/{job_id}")
        assert job.status_code == 200, job.text
        assert job.json()["status"] == "awaiting_review"
        assert all(item["quality"]["scoreKind"] == "heuristic" for item in job.json()["assetResults"])
        assert client.get(f"/api/v1/projects/{project_id}/photographs/analysis/{job_id}/detections").status_code == 200
        preview_url = job.json()["assetResults"][0]["analysisPreviewUrl"]
        assert client.get(preview_url).status_code == 200
        pair = job.json()["matches"][0]
        if pair["previewPath"]:
            match_preview = client.get(f"/api/v1/projects/{project_id}/photographs/analysis/{job_id}/matches/{pair['pairId']}/preview")
            assert match_preview.status_code == 200
        review = client.put(
            f"/api/v1/projects/{project_id}/photographs/analysis/{job_id}/annotations",
            json={"requestId": str(uuid4()), "annotations": []},
        )
        assert review.status_code == 200, review.text
        assert review.json()["annotationRevision"] == 1
        latest = client.get(f"/api/v1/projects/{project_id}/photographs/analysis/latest")
        assert latest.status_code == 200 and latest.json()["jobId"] == job_id
