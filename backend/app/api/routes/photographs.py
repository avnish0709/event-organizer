"""Local-only, private-S3-backed reference photograph analysis."""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from datetime import UTC, datetime
from uuid import UUID, uuid5

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response, status

from app.api.routes.projects import get_project_storage, raise_storage_http, require_local_development
from app.core.config import get_settings
from app.schemas.photograph_analysis import (
    PhotographAnalysisJob,
    PhotographAnalysisRequest,
    PhotographAnnotationSaveRequest,
    PhotographAssetResult,
    PhotographDetection,
    PhotographMatch,
)
from app.services.object_detector import MODEL_NAME, MODEL_VERSION
from app.services.photograph_analysis import PhotographAnalysisError, StoredPhotograph, analyze_photographs, prepare_photograph
from app.services.s3_storage import ProjectConflict, ProjectInvalid, ProjectNotFound, S3ProjectStorage, StorageUnavailable

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/projects", tags=["photograph analysis"])
_submission_lock = threading.Lock()
_processing_slots = threading.BoundedSemaphore(1)
_JOB_NAMESPACE = UUID("4eb46cec-6b42-4890-9b94-2075e0b5e2bc")


def _update(storage: S3ProjectStorage, job: PhotographAnalysisJob, **changes: object) -> PhotographAnalysisJob:
    updated = job.model_copy(update={"updated_at": datetime.now(UTC), **changes})
    storage.save_photograph_analysis_job(updated)
    return updated


def process_photograph_job(project_id: UUID, job_id: UUID, storage: S3ProjectStorage) -> None:
    if not _processing_slots.acquire(timeout=30):
        try:
            job = storage.get_photograph_analysis_job(str(project_id), str(job_id))
            _update(storage, job, status="failed", error="Another photograph-analysis job is active. Retry when it finishes.")
        except Exception:
            logger.exception("Could not mark the queued photograph job as failed")
        return
    try:
        job = storage.get_photograph_analysis_job(str(project_id), str(job_id))
        if job.status == "awaiting_review":
            return
        job = _update(storage, job, status="processing", error=None, asset_results=[
            item.model_copy(update={"status": "processing", "error": None}) if item.status != "complete" else item
            for item in job.asset_results
        ])
        settings = get_settings()
        to_process = [item for item in job.asset_results if item.status != "complete"]
        stored: list[StoredPhotograph] = []
        results = {str(item.asset_id): item for item in job.asset_results}
        for item in to_process:
            try:
                asset, data = storage.get_photograph_file(str(project_id), str(item.asset_id), max_bytes=settings.max_upload_file_bytes)
                stored.append(StoredPhotograph(asset_id=asset.asset_id, filename=asset.filename, data=data))
            except (ProjectInvalid, ProjectNotFound, StorageUnavailable) as error:
                results[str(item.asset_id)] = item.model_copy(update={"status": "failed", "error": str(error)[:300]})
        matches = list(job.matches)
        omitted_pairs = job.omitted_pair_count
        if stored:
            started = time.perf_counter()
            try:
                output = analyze_photographs(stored)
                for raw in output.results:
                    asset_id = str(raw["assetId"])
                    if raw["status"] == "complete":
                        raw["analysisPreviewUrl"] = f"/api/v1/projects/{project_id}/photographs/analysis/{job_id}/photographs/{asset_id}/preview"
                        storage.save_photograph_preview(str(project_id), str(job_id), asset_id, output.photo_previews[asset_id])
                    results[asset_id] = PhotographAssetResult.model_validate(raw)
                for pair in output.matches:
                    if pair["pairId"] not in {str(existing.pair_id) for existing in matches}:
                        matches.append(PhotographMatch.model_validate(pair))
                    if pair["pairId"] in output.previews:
                        storage.save_photograph_match_preview(str(project_id), str(job_id), pair["pairId"], output.previews[pair["pairId"]])
                omitted_pairs = max(omitted_pairs, output.omitted_pairs)
            except Exception as error:
                logger.exception("Photograph CV inference failed")
                for photo in stored:
                    old = results[photo.asset_id]
                    results[photo.asset_id] = old.model_copy(update={"status": "failed", "error": (str(error) or "Detector inference failed.")[:300], "processing_duration_ms": round((time.perf_counter() - started) * 1000)})
        asset_results = [results[str(item.asset_id)] for item in job.asset_results]
        complete_count = sum(item.status == "complete" for item in asset_results)
        next_status = "awaiting_review" if complete_count else "failed"
        error = None if complete_count == len(asset_results) else ("Some photographs failed and can be retried." if complete_count else "Photograph analysis failed for every selected image. Retry the failed files.")
        _update(storage, job, status=next_status, asset_results=asset_results, matches=matches, omitted_pair_count=omitted_pairs, error=error)
    except Exception:
        logger.exception("Photograph analysis job could not be completed")
        try:
            job = storage.get_photograph_analysis_job(str(project_id), str(job_id))
            _update(storage, job, status="failed", error="Photograph analysis could not finish because storage or model processing failed. Retry the failed photographs.")
        except Exception:
            logger.exception("Could not persist photograph-analysis failure state")
    finally:
        _processing_slots.release()


@router.post("/{project_id}/photographs/analysis", response_model=PhotographAnalysisJob, status_code=status.HTTP_202_ACCEPTED)
def start_photograph_analysis(
    project_id: UUID,
    request: PhotographAnalysisRequest,
    background_tasks: BackgroundTasks,
    response: Response,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> PhotographAnalysisJob:
    try:
        project = storage.get_project(str(project_id))
        asset_map = {item.asset_id: item for item in project.assets if item.purpose == "photograph"}
        requested = [str(asset_id) for asset_id in request.asset_ids]
        if any(asset_id not in asset_map for asset_id in requested):
            raise HTTPException(status_code=404, detail="One or more photographs are not stored in this project.")
        ordered_ids = sorted(requested)
        fingerprint = hashlib.sha256(("|".join(ordered_ids) + "|" + MODEL_NAME + "|" + MODEL_VERSION).encode()).hexdigest()
        job_id = uuid5(_JOB_NAMESPACE, f"{project_id}:{fingerprint}")
        with _submission_lock:
            try:
                job = storage.get_photograph_analysis_job(str(project_id), str(job_id))
                if job.status == "failed":
                    job = _update(storage, job, status="queued", error=None)
                    background_tasks.add_task(process_photograph_job, project_id, job.job_id, storage)
                    response.headers["Idempotent-Replay"] = "true"
            except ProjectNotFound:
                job = PhotographAnalysisJob(
                    jobId=job_id, projectId=project_id, status="queued",
                    assetResults=[PhotographAssetResult(assetId=item, status="queued") for item in ordered_ids],
                    matches=[], annotations=[], modelName=MODEL_NAME, modelVersion=MODEL_VERSION,
                    configurationFingerprint=fingerprint, createdAt=datetime.now(UTC), updatedAt=datetime.now(UTC),
                )
                storage.save_photograph_analysis_job(job, create=True)
                background_tasks.add_task(process_photograph_job, project_id, job.job_id, storage)
        return job
    except HTTPException:
        raise
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/photographs/{asset_id}/source")
def get_stored_photograph_source(project_id: UUID, asset_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> Response:
    try:
        asset, data = storage.get_photograph_file(str(project_id), str(asset_id), max_bytes=get_settings().max_upload_file_bytes)
        prepared = prepare_photograph(StoredPhotograph(asset_id=asset.asset_id, filename=asset.filename, data=data))
        return Response(prepared.preview_jpeg, media_type="image/jpeg", headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
    except PhotographAnalysisError as error:
        raise HTTPException(status_code=415, detail=str(error)) from error
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/photographs/analysis/latest", response_model=PhotographAnalysisJob | None)
def get_latest_photograph_analysis(project_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> PhotographAnalysisJob | None:
    try:
        return storage.get_latest_photograph_analysis_job(str(project_id))
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/photographs/analysis/{job_id}", response_model=PhotographAnalysisJob)
def get_photograph_analysis(project_id: UUID, job_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> PhotographAnalysisJob:
    try:
        return storage.get_photograph_analysis_job(str(project_id), str(job_id))
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/photographs/analysis/{job_id}/photographs/{asset_id}", response_model=PhotographAssetResult)
def get_photograph_result(project_id: UUID, job_id: UUID, asset_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> PhotographAssetResult:
    try:
        job = storage.get_photograph_analysis_job(str(project_id), str(job_id))
        result = next((item for item in job.asset_results if item.asset_id == asset_id), None)
        if result is None:
            raise ProjectNotFound
        return result
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/photographs/analysis/{job_id}/detections", response_model=list[PhotographDetection])
def get_photograph_detections(project_id: UUID, job_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> list[PhotographDetection]:
    try:
        job = storage.get_photograph_analysis_job(str(project_id), str(job_id))
        return [detection for result in job.asset_results for detection in result.detections]
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/photographs/analysis/{job_id}/matches")
def get_photograph_matches(project_id: UUID, job_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> list[dict[str, object]]:
    try:
        return [item.model_dump(mode="json", by_alias=True) for item in storage.get_photograph_analysis_job(str(project_id), str(job_id)).matches]
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/photographs/analysis/{job_id}/photographs/{asset_id}/preview")
def get_photograph_analysis_preview(project_id: UUID, job_id: UUID, asset_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> Response:
    try:
        return Response(storage.get_photograph_preview(str(project_id), str(job_id), str(asset_id)), media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/photographs/analysis/{job_id}/matches/{pair_id}/preview")
def get_photograph_match_preview(project_id: UUID, job_id: UUID, pair_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> Response:
    try:
        return Response(storage.get_photograph_match_preview(str(project_id), str(job_id), str(pair_id)), media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.put("/{project_id}/photographs/analysis/{job_id}/annotations", response_model=PhotographAnalysisJob)
def save_photograph_annotations(project_id: UUID, job_id: UUID, request: PhotographAnnotationSaveRequest, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> PhotographAnalysisJob:
    try:
        job = storage.get_photograph_analysis_job(str(project_id), str(job_id))
        dimensions = {item.asset_id: (item.source_width, item.source_height) for item in job.asset_results}
        allowed_detection_ids = {detection.detection_id for item in job.asset_results for detection in item.detections}
        for item in request.annotations:
            bounds = dimensions.get(item.source_asset_id)
            if not bounds or bounds[0] is None or bounds[1] is None:
                raise HTTPException(status_code=422, detail="Annotation source photo is not available in this analysis.")
            if item.bounding_box.x2 > bounds[0] or item.bounding_box.y2 > bounds[1]:
                raise HTTPException(status_code=422, detail="Annotation coordinates must be inside the source photograph.")
            if item.detection_id is not None and item.detection_id not in allowed_detection_ids:
                raise HTTPException(status_code=422, detail="Annotation detection ID does not belong to this analysis.")
            if item.confirmed_blueprint_element_id is not None:
                geometry = storage.get_confirmed_geometry(str(project_id))
                if item.confirmed_blueprint_element_id not in {element.id for element in geometry.elements}:
                    raise HTTPException(status_code=422, detail="Blueprint association must refer to confirmed geometry in this project.")
        payload = json.dumps({"requestId": str(request.request_id), "annotations": [item.model_dump(mode="json", by_alias=True) for item in request.annotations]}, separators=(",", ":")).encode()
        storage.save_photograph_annotations(str(project_id), str(job_id), str(request.request_id), payload)
        if job.annotation_revision_id == request.request_id:
            return job
        return _update(storage, job, annotations=request.annotations, annotation_revision=job.annotation_revision + 1, annotation_revision_id=request.request_id)
    except HTTPException:
        raise
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.post("/{project_id}/photographs/analysis/{job_id}/retry", response_model=PhotographAnalysisJob, status_code=status.HTTP_202_ACCEPTED)
def retry_photograph_analysis(project_id: UUID, job_id: UUID, background_tasks: BackgroundTasks, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> PhotographAnalysisJob:
    try:
        job = storage.get_photograph_analysis_job(str(project_id), str(job_id))
        failed = [item for item in job.asset_results if item.status == "failed"]
        if not failed:
            raise HTTPException(status_code=409, detail="There are no failed photographs to retry.")
        reset = [item.model_copy(update={"status": "queued", "error": None}) if item.status == "failed" else item for item in job.asset_results]
        job = _update(storage, job, status="queued", error=None, asset_results=reset)
        background_tasks.add_task(process_photograph_job, project_id, job.job_id, storage)
        return job
    except HTTPException:
        raise
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)
