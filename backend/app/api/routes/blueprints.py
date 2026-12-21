"""Local-only blueprint analysis and user-confirmed geometry endpoints."""

from __future__ import annotations

import logging
import hashlib
import math
import threading
import time
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4, uuid5

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response, status
from shapely.geometry import LineString, Polygon

from app.api.routes.projects import get_project_storage, raise_storage_http, require_local_development
from app.core.config import get_settings
from app.schemas.geometry import (
    BlueprintAnalysisJob,
    GeometryConfirmationRequest,
    GeometryDocument,
    GeometryElement,
    GeometryMeasurement,
    MeterPoint,
)
from app.services.blueprint_analysis import PROCESSING_VERSION, BlueprintAnalysisError, analyze_blueprint
from app.services.s3_storage import ProjectConflict, ProjectInvalid, ProjectNotFound, S3ProjectStorage, StorageUnavailable

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/projects", tags=["blueprint analysis"])
_submission_lock = threading.Lock()
_processing_slots = threading.BoundedSemaphore(1)
_JOB_NAMESPACE = UUID("0e88f112-364b-4a58-9358-64892984c8d4")


def _set_job(storage: S3ProjectStorage, job: BlueprintAnalysisJob, **changes: object) -> BlueprintAnalysisJob:
    updated = job.model_copy(update={"updated_at": datetime.now(UTC), **changes})
    storage.save_analysis_job(updated)
    return updated


def process_blueprint_job(project_id: UUID, job_id: UUID, storage: S3ProjectStorage) -> None:
    """Background work writes each state only when that work actually begins/completes."""
    if not _processing_slots.acquire(blocking=False):
        time.sleep(0.25)
        _processing_slots.acquire()
    try:
        for attempt in range(3):
            try:
                job = storage.get_analysis_job(str(project_id), str(job_id))
                if job.status == "awaiting_confirmation":
                    return
                job = _set_job(storage, job, status="processing", error=None)
                asset, data = storage.get_blueprint_file(
                    str(project_id), str(job.asset_id), max_bytes=get_settings().max_upload_file_bytes,
                )
                project = storage.get_project(str(project_id))
                output = analyze_blueprint(
                    data, asset.filename, UUID(asset.asset_id), page_number=job.page_number,
                    max_bytes=get_settings().max_upload_file_bytes, venue_type=project.type.value,
                )
                storage.save_analysis_preview(str(project_id), str(job_id), output.preview_png)
                _set_job(
                    storage, job, status="awaiting_confirmation", page_count=output.page_count,
                    page_number=output.page_number, image_width=output.width, image_height=output.height,
                    candidates=output.candidates, label_observations=output.label_observations,
                    processing_steps=output.processing_steps,
                    preview_url=f"/api/v1/projects/{project_id}/analysis/{job_id}/preview", error=None,
                )
                return
            except StorageUnavailable:
                if attempt == 2:
                    raise
                time.sleep(0.25 * (attempt + 1))
    except ProjectNotFound:
        try:
            job = storage.get_analysis_job(str(project_id), str(job_id))
            _set_job(storage, job, status="failed", error="The project or uploaded blueprint could not be found.")
        except Exception:
            logger.exception("Blueprint analysis failed while recording missing input")
    except (ProjectInvalid, BlueprintAnalysisError) as error:
        try:
            job = storage.get_analysis_job(str(project_id), str(job_id))
            _set_job(storage, job, status="failed", error=str(error)[:300])
        except Exception:
            logger.exception("Blueprint analysis failed while recording an input error")
    except Exception:
        logger.exception("Blueprint analysis processing failed")
        try:
            job = storage.get_analysis_job(str(project_id), str(job_id))
            _set_job(storage, job, status="failed", error="Analysis could not finish because project storage or processing was unavailable. Retry the analysis.")
        except Exception:
            logger.exception("Blueprint analysis failure state could not be saved")
    finally:
        _processing_slots.release()


@router.post("/{project_id}/blueprints/{asset_id}/analysis", response_model=BlueprintAnalysisJob, status_code=status.HTTP_202_ACCEPTED)
def start_blueprint_analysis(
    project_id: UUID,
    asset_id: UUID,
    background_tasks: BackgroundTasks,
    response: Response,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
    page_number: int = Query(default=1, ge=1, le=20, alias="pageNumber"),
) -> BlueprintAnalysisJob:
    try:
        project = storage.get_project(str(project_id))
        if project.status != "uploaded":
            raise HTTPException(status_code=409, detail="Complete file uploads before analyzing a blueprint.")
        asset = next((item for item in project.assets if item.asset_id == str(asset_id) and item.purpose == "blueprint"), None)
        if asset is None:
            raise HTTPException(status_code=404, detail="This blueprint is not part of the project.")
        config_fingerprint = hashlib.sha256(
            f"{asset_id}:{page_number}:{PROCESSING_VERSION}:{project.type.value}".encode()
        ).hexdigest()
        job_id = uuid5(_JOB_NAMESPACE, f"{project_id}:{config_fingerprint}")
        with _submission_lock:
            try:
                job = storage.get_analysis_job(str(project_id), str(job_id))
                if job.status == "failed":
                    job = job.model_copy(update={"status": "queued", "error": None, "updated_at": datetime.now(UTC)})
                    storage.save_analysis_job(job)
                    background_tasks.add_task(process_blueprint_job, project_id, job.job_id, storage)
            except ProjectNotFound:
                job = BlueprintAnalysisJob(
                    jobId=job_id, projectId=project_id, assetId=asset_id, status="queued",
                    pageNumber=page_number, candidates=[], processingSteps=[], configurationFingerprint=config_fingerprint,
                    createdAt=datetime.now(UTC), updatedAt=datetime.now(UTC),
                )
                storage.save_analysis_job(job, create=True)
                background_tasks.add_task(process_blueprint_job, project_id, job.job_id, storage)
        response.headers["Cache-Control"] = "no-store"
        return job
    except HTTPException:
        raise
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/analysis/{job_id}", response_model=BlueprintAnalysisJob)
def get_blueprint_analysis(
    project_id: UUID,
    job_id: UUID,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> BlueprintAnalysisJob:
    try:
        job = storage.get_analysis_job(str(project_id), str(job_id))
        if job.status in {"processing", "queued"} and job.updated_at and datetime.now(UTC) - job.updated_at > timedelta(minutes=5):
            job = _set_job(storage, job, status="failed", error="Analysis was interrupted. Use Retry analysis to restart it.")
        return job
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/analysis/{job_id}/preview")
def get_blueprint_preview(
    project_id: UUID,
    job_id: UUID,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> Response:
    try:
        job = storage.get_analysis_job(str(project_id), str(job_id))
        if job.status != "awaiting_confirmation":
            raise HTTPException(status_code=409, detail="The source preview is available after analysis completes.")
        preview = storage.get_analysis_preview(str(project_id), str(job_id))
        return Response(preview, media_type="image/png", headers={"Cache-Control": "private, no-store"})
    except HTTPException:
        raise
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


def _to_geometry_document(project_id: UUID, job: BlueprintAnalysisJob, request: GeometryConfirmationRequest) -> GeometryDocument:
    if job.status != "awaiting_confirmation" or job.image_width is None or job.image_height is None:
        raise HTTPException(status_code=409, detail="Wait for blueprint analysis to finish before confirming geometry.")
    if request.calibration.mode == "verified_segment":
        reference = next((item for item in request.elements if item.id == request.calibration.reference_element_id), None)
        if reference is None or reference.pixel_geometry != "LineString" or reference.kind not in {"wall", "boundary"}:
            raise HTTPException(status_code=422, detail="Choose a line explicitly corrected as a wall or boundary for dimension calibration.")
        first, second = reference.pixel_coordinates[0], reference.pixel_coordinates[-1]
    else:
        first, second = request.calibration.first_point, request.calibration.second_point
    if first is None or second is None or request.calibration.distance_meters is None:
        raise HTTPException(status_code=422, detail="Scale calibration is incomplete.")
    if second.x > job.image_width or second.y > job.image_height or first.x > job.image_width or first.y > job.image_height:
        raise HTTPException(status_code=422, detail="Scale reference points must lie within the blueprint preview.")
    pixel_distance = math.hypot(second.x - first.x, second.y - first.y)
    if pixel_distance < 2:
        raise HTTPException(status_code=422, detail="Choose reference points at least two pixels apart.")
    meters_per_pixel = request.calibration.distance_meters / pixel_distance
    elements = []
    ids = set()
    for item in request.elements:
        if item.id in ids:
            raise HTTPException(status_code=422, detail="Geometry element IDs must be unique.")
        ids.add(item.id)
        if item.source_asset_id != job.asset_id or item.source_page != job.page_number:
            raise HTTPException(status_code=422, detail="An element's source does not match this analysis.")
        for point in item.pixel_coordinates:
            if point.x > job.image_width or point.y > job.image_height:
                raise HTTPException(status_code=422, detail="Element coordinates must lie within the blueprint preview.")
        coords = [(point.x * meters_per_pixel, point.y * meters_per_pixel) for point in item.pixel_coordinates]
        if item.pixel_geometry == "LineString":
            shape = LineString(coords)
            if not shape.is_valid or shape.length <= 0:
                raise HTTPException(status_code=422, detail="A wall or line needs distinct valid points.")
            measurement = GeometryMeasurement(lengthMeters=shape.length)
        else:
            if coords[0] != coords[-1]:
                raise HTTPException(status_code=422, detail="A corrected region must be explicitly closed before confirmation.")
            shape = Polygon(coords)
            if not shape.is_valid or shape.area <= 0:
                raise HTTPException(status_code=422, detail="A region must form a valid non-zero area.")
            measurement = GeometryMeasurement(areaSquareMeters=shape.area)
        elements.append(GeometryElement(
            id=item.id, kind=item.kind, label=item.label, geometry=item.pixel_geometry,
            coordinates=[MeterPoint(x=x, z=y) for x, y in coords], measurements=measurement,
            sourceAssetId=job.asset_id, sourcePage=job.page_number, confidence=item.confidence,
            uncertaintyMeters=max(meters_per_pixel, item.uncertainty_pixels * meters_per_pixel),
            verificationStatus=item.verification_status,
        ))
    return GeometryDocument(
        projectId=project_id, sourceAssetId=job.asset_id, sourcePage=job.page_number,
        calibratedBy="user_dimensions" if request.calibration.mode == "verified_segment" else "reference_points",
        metersPerPixel=meters_per_pixel, elements=elements,
        analysisJobId=job.job_id,
        calibrationReference={"mode": request.calibration.mode, "firstPoint": {"x": first.x, "y": first.y},
                             "secondPoint": {"x": second.x, "y": second.y}, "distanceMeters": request.calibration.distance_meters,
                             "referenceElementId": str(request.calibration.reference_element_id) if request.calibration.reference_element_id else None,
                             "measurementReliability": request.calibration.measurement_reliability,
                             "sourceDescription": request.calibration.source_description},
    )


@router.put("/{project_id}/analysis/{job_id}/confirm", response_model=GeometryDocument)
def confirm_blueprint_geometry(
    project_id: UUID,
    job_id: UUID,
    request: GeometryConfirmationRequest,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> GeometryDocument:
    try:
        if request.analysis_job_id != job_id:
            raise HTTPException(status_code=422, detail="The confirmation references a different analysis job.")
        job = storage.get_analysis_job(str(project_id), str(job_id))
        geometry = _to_geometry_document(project_id, job, request)
        return storage.save_confirmed_geometry(
            geometry,
            confirmation_id=str(request.confirmation_id) if request.confirmation_id else None,
        )
    except HTTPException:
        raise
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/geometry/confirmed", response_model=GeometryDocument)
def get_confirmed_blueprint_geometry(
    project_id: UUID,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> GeometryDocument:
    try:
        return storage.get_confirmed_geometry(str(project_id))
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/geometry/revisions")
def list_blueprint_geometry_revisions(
    project_id: UUID,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> list[dict[str, object]]:
    try:
        return storage.list_geometry_revisions(str(project_id))
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/geometry/revisions/{revision_id}", response_model=GeometryDocument)
def get_blueprint_geometry_revision(
    project_id: UUID,
    revision_id: UUID,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> GeometryDocument:
    try:
        return storage.get_geometry_revision(str(project_id), str(revision_id))
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.post("/{project_id}/geometry/revisions/{revision_id}/restore", response_model=GeometryDocument)
def restore_blueprint_geometry_revision(
    project_id: UUID,
    revision_id: UUID,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> GeometryDocument:
    try:
        return storage.restore_geometry_revision(str(project_id), str(revision_id))
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)
