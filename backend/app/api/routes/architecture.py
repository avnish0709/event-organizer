"""Private, versioned user review for photograph-derived architectural evidence."""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException

from app.api.routes.projects import get_project_storage, raise_storage_http, require_local_development
from app.schemas.architectural_review import ArchitecturalReviewRevision, ArchitecturalReviewSaveRequest
from app.services.s3_storage import ProjectConflict, ProjectInvalid, ProjectNotFound, S3ProjectStorage, StorageUnavailable

router = APIRouter(prefix="/projects", tags=["photograph architecture"])


@router.get("/{project_id}/photographs/architecture/latest", response_model=ArchitecturalReviewRevision | None)
def get_latest_review(project_id: UUID, job_id: UUID | None = None, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> ArchitecturalReviewRevision | None:
    try:
        storage.get_project(str(project_id))
        review = storage.get_latest_architecture_review(str(project_id), str(job_id) if job_id else None)
        if review and review.job_id != job_id and job_id:
            return None
        return review
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.post("/{project_id}/photographs/architecture/reviews", response_model=ArchitecturalReviewRevision, status_code=201)
def save_review(project_id: UUID, request: ArchitecturalReviewSaveRequest, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> ArchitecturalReviewRevision:
    try:
        job = storage.get_photograph_analysis_job(str(project_id), str(request.job_id))
        if job.project_id != project_id or job.status != "awaiting_review":
            raise HTTPException(status_code=409, detail="Complete photograph analysis before saving architectural review.")
        assets = {item.asset_id for item in job.asset_results if item.status == "complete"}
        if set(request.profile.source_asset_ids) != assets:
            raise HTTPException(status_code=422, detail="The reviewed profile must reference every successfully analyzed photograph exactly once.")
        latest = storage.get_latest_architecture_review(str(project_id), str(request.job_id))
        revision = ArchitecturalReviewRevision(projectId=project_id, jobId=request.job_id,
            revisionId=request.request_id, revision=(latest.revision + 1 if latest else 1), profile=request.profile, createdAt=datetime.now(UTC))
        try:
            storage.save_architecture_review(revision)
            return revision
        except ProjectConflict:
            prior = storage.get_architecture_review(str(project_id), str(request.request_id))
            if prior.job_id == request.job_id and prior.profile == request.profile:
                return prior
            raise
    except HTTPException:
        raise
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)
