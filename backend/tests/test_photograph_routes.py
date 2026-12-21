from __future__ import annotations

from datetime import UTC, datetime
from io import BytesIO
from uuid import UUID, uuid4

from fastapi import BackgroundTasks, Response
from PIL import Image

from app.api.routes.photographs import (
    get_photograph_analysis,
    get_photograph_analysis_preview,
    get_photograph_detections,
    retry_photograph_analysis,
    save_photograph_annotations,
    start_photograph_analysis,
)
from app.api.routes.architecture import get_latest_review, save_review
from app.schemas.architectural_review import ArchitecturalReviewSaveRequest, ReviewedArchitectureProfile
from app.schemas.photograph_analysis import (
    PhotographAnalysisRequest,
    PhotographAnnotation,
    PhotographAnnotationSaveRequest,
    PixelBoundingBox,
)
from app.schemas.project import ProjectCreateRequest
from app.services.s3_storage import S3ProjectStorage
from test_s3_storage import FakeS3


class EmptyDetector:
    def predict(self, image):
        return []


class FailingDetector:
    def predict(self, image):
        raise RuntimeError("Temporary inference problem")


def stored_photo_project() -> tuple[S3ProjectStorage, str, list[str]]:
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="test-private-bucket")
    project, _ = storage.create_project(ProjectCreateRequest.model_validate({
        "name": "Photo-only test venue", "type": "garden-lawns",
        "dimensions": {"length": 30, "width": 20, "unit": "m"},
        "expectedVisitors": 100, "workflow": "photos-only",
    }), "phase62-create-01")
    ids = []
    for index, color in enumerate(((30, 120, 80), (80, 40, 160))):
        stream = BytesIO()
        Image.new("RGB", (160, 120), color).save(stream, format="JPEG")
        asset, _ = storage.upload_asset(
            project.project_id, purpose="photograph", filename=f"angle-{index}.jpg", extension=".jpg",
            content_type="image/jpeg", data=stream.getvalue(), idempotency_key=f"phase62-photo-{index:04d}",
            max_blueprints=4, max_photos=10,
        )
        ids.append(asset.asset_id)
    storage.complete_project(project.project_id)
    return storage, project.project_id, ids


def run_background(background: BackgroundTasks) -> None:
    for task in background.tasks:
        task.func(*task.args, **task.kwargs)


def test_photo_analysis_lifecycle_persists_results_and_previews_with_mocked_s3(monkeypatch):
    import app.services.photograph_analysis as analysis
    monkeypatch.setattr(analysis, "get_detector", lambda: EmptyDetector())
    storage, project_id, asset_ids = stored_photo_project()
    background = BackgroundTasks()
    queued = start_photograph_analysis(
        UUID(project_id), PhotographAnalysisRequest(assetIds=asset_ids), background, Response(), None, storage,
    )
    assert queued.status == "queued"
    run_background(background)
    saved = get_photograph_analysis(UUID(project_id), queued.job_id, None, storage)
    assert saved.status == "awaiting_review"
    assert len(saved.asset_results) == 2
    assert all(item.quality is not None and item.status == "complete" for item in saved.asset_results)
    assert get_photograph_detections(UUID(project_id), saved.job_id, None, storage) == []
    preview = get_photograph_analysis_preview(UUID(project_id), saved.job_id, saved.asset_results[0].asset_id, None, storage)
    assert preview.media_type == "image/jpeg"
    assert len([key for key in storage.client.objects if "/photo-analysis/" in key]) >= 3


def test_annotation_review_is_saved_with_provenance_and_idempotent_request_id(monkeypatch):
    import app.services.photograph_analysis as analysis
    monkeypatch.setattr(analysis, "get_detector", lambda: EmptyDetector())
    storage, project_id, asset_ids = stored_photo_project()
    background = BackgroundTasks()
    job = start_photograph_analysis(UUID(project_id), PhotographAnalysisRequest(assetIds=asset_ids), background, Response(), None, storage)
    run_background(background)
    source = get_photograph_analysis(UUID(project_id), job.job_id, None, storage).asset_results[0]
    request_id = uuid4()
    annotation = PhotographAnnotation(
        annotationId=uuid4(), sourceAssetId=source.asset_id, className="manual venue feature",
        boundingBox=PixelBoundingBox(x1=10, y1=20, x2=80, y2=60), provenance="manual", reviewStatus="manual",
    )
    request = PhotographAnnotationSaveRequest(requestId=request_id, annotations=[annotation])
    saved = save_photograph_annotations(UUID(project_id), job.job_id, request, None, storage)
    replay = save_photograph_annotations(UUID(project_id), job.job_id, request, None, storage)
    assert saved.annotation_revision == 1
    assert replay.annotation_revision == 1
    assert replay.annotations[0].source_asset_id == source.asset_id
    assert any(key.endswith(f"/annotations/{request_id}.json") for key in storage.client.objects)


def test_failed_photo_analysis_can_retry_without_reprocessing_successful_job(monkeypatch):
    import app.services.photograph_analysis as analysis
    monkeypatch.setattr(analysis, "get_detector", lambda: FailingDetector())
    storage, project_id, asset_ids = stored_photo_project()
    background = BackgroundTasks()
    job = start_photograph_analysis(UUID(project_id), PhotographAnalysisRequest(assetIds=asset_ids), background, Response(), None, storage)
    run_background(background)
    failed = get_photograph_analysis(UUID(project_id), job.job_id, None, storage)
    assert failed.status == "failed"
    monkeypatch.setattr(analysis, "get_detector", lambda: EmptyDetector())
    retry_tasks = BackgroundTasks()
    queued = retry_photograph_analysis(UUID(project_id), job.job_id, retry_tasks, None, storage)
    assert queued.status == "queued"
    run_background(retry_tasks)
    retried = get_photograph_analysis(UUID(project_id), job.job_id, None, storage)
    assert retried.status == "awaiting_review"
    assert all(item.status == "complete" for item in retried.asset_results)


def test_duplicate_start_request_reuses_job_and_does_not_enqueue_again(monkeypatch):
    import app.services.photograph_analysis as analysis
    monkeypatch.setattr(analysis, "get_detector", lambda: EmptyDetector())
    storage, project_id, asset_ids = stored_photo_project()
    first_tasks = BackgroundTasks()
    first = start_photograph_analysis(UUID(project_id), PhotographAnalysisRequest(assetIds=asset_ids), first_tasks, Response(), None, storage)
    second_tasks = BackgroundTasks()
    second = start_photograph_analysis(UUID(project_id), PhotographAnalysisRequest(assetIds=list(reversed(asset_ids))), second_tasks, Response(), None, storage)
    assert second.job_id == first.job_id
    assert not second_tasks.tasks


def test_reviewed_architecture_profile_is_immutable_and_restores_from_mocked_s3(monkeypatch):
    import app.services.photograph_analysis as analysis
    monkeypatch.setattr(analysis, "get_detector", lambda: EmptyDetector())
    storage, project_id, asset_ids = stored_photo_project()
    tasks = BackgroundTasks()
    job = start_photograph_analysis(UUID(project_id), PhotographAnalysisRequest(assetIds=asset_ids), tasks, Response(), None, storage)
    run_background(tasks)
    profile = ReviewedArchitectureProfile.model_validate({
        "stageWidthM": 9, "stageDepthM": 5, "stageHeightM": 1, "stageXM": 0, "stageZM": -8,
        "stageShape": "elliptical", "seatingRows": 12, "seatsPerRow": 20, "aisleCount": 2,
        "rowSpacingM": 0.9, "seatSpacingM": 0.55, "rowRiseM": 0.1, "tierCount": 3,
        "balconyCount": 1, "ceilingShape": "vaulted", "wallColor": "#DDD5C9", "floorColor": "#809080",
        "stageColor": "#663322", "seatingColor": "#456789", "sourceAssetIds": asset_ids,
        "viewpoints": [{"sourceAssetId": asset_id, "viewpoint": "side", "reviewed": True} for asset_id in asset_ids],
        "observations": [{"observationId": str(uuid4()), "feature": "stage", "description": "Raised stage at the front",
            "sourceAssetIds": [asset_ids[0]], "evidence": "User marked a photo region.", "confidence": 0.5,
            "uncertainty": "No metric scale.", "provenance": "manual_review", "reviewStatus": "accepted"}],
    })
    saved = save_review(UUID(project_id), ArchitecturalReviewSaveRequest(requestId=uuid4(), jobId=job.job_id, profile=profile), None, storage)
    restored = get_latest_review(UUID(project_id), job.job_id, None, storage)
    assert restored == saved
    assert restored.profile.stage_shape == "elliptical"
    assert restored.profile.viewpoints[0].source_asset_id == UUID(asset_ids[0])
    assert any("photograph-architecture/revisions/" in key for key in storage.client.objects)
