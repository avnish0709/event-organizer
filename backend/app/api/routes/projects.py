"""Local-development-only project and private S3 asset endpoints."""

from __future__ import annotations

import ipaddress
import re
from functools import lru_cache
from uuid import UUID

from fastapi import APIRouter, Depends, File, Header, HTTPException, Request, Response, UploadFile, status

from app.core.config import get_settings
from app.schemas.project import AssetUploadResponse, ProjectCreateRequest, ProjectResponse
from app.services.file_validation import UploadFileValidationError, validate_upload
from app.services.s3_storage import (
    ProjectConflict,
    ProjectInvalid,
    ProjectNotFound,
    S3ProjectStorage,
    StorageUnavailable,
    storage_error_detail,
)

router = APIRouter(prefix="/projects", tags=["projects"])


@lru_cache
def get_project_storage() -> S3ProjectStorage:
    try:
        return S3ProjectStorage()
    except Exception as error:
        raise HTTPException(status_code=503, detail=storage_error_detail(error, "S3 client initialization")) from error


def require_local_development(request: Request) -> None:
    settings = get_settings()
    peer = request.client.host if request.client else ""
    try:
        is_loopback = ipaddress.ip_address(peer).is_loopback
    except ValueError:
        is_loopback = False
    if settings.app_env != "development" or not is_loopback:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Project uploads are available only from local development.")


def require_idempotency_key(value: str = Header(alias="Idempotency-Key", min_length=8, max_length=200)) -> str:
    if not re.fullmatch(r"[A-Za-z0-9._:-]{8,200}", value):
        raise HTTPException(status_code=400, detail="Idempotency-Key has an invalid format.")
    return value


def raise_storage_http(error: Exception) -> None:
    if isinstance(error, ProjectNotFound):
        raise HTTPException(status_code=404, detail="Project not found.") from error
    if isinstance(error, ProjectConflict):
        raise HTTPException(status_code=409, detail=str(error) or "The request conflicts with the current project.") from error
    if isinstance(error, ProjectInvalid):
        raise HTTPException(status_code=422, detail=str(error)) from error
    if isinstance(error, StorageUnavailable):
        raise HTTPException(status_code=503, detail=str(error)) from error
    raise error


@router.post("", response_model=ProjectResponse, status_code=201)
def create_project(
    payload: ProjectCreateRequest,
    response: Response,
    _: None = Depends(require_local_development),
    idempotency_key: str = Depends(require_idempotency_key),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> ProjectResponse:
    try:
        project, duplicate = storage.create_project(payload, idempotency_key)
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)
    if duplicate:
        response.status_code = 200
        response.headers["Idempotent-Replay"] = "true"
    return project


def validate_filename(
    filename: str | None,
    content_type: str | None,
    data: bytes,
    max_bytes: int,
    purpose: str = "blueprint",
) -> tuple[str, str, str]:
    """Compatibility wrapper for route-level validation tests and file metadata."""
    try:
        validated = validate_upload(filename, content_type, data, purpose=purpose, max_bytes=max_bytes)
    except UploadFileValidationError as error:
        raise HTTPException(status_code=error.status_code, detail=str(error)) from error
    return validated.filename, validated.extension, validated.content_type


def upload_one(
    project_id: str,
    purpose: str,
    file: UploadFile,
    idempotency_key: str,
    request: Request,
    storage: S3ProjectStorage,
) -> AssetUploadResponse:
    require_local_development(request)
    settings = get_settings()
    stream = file.file
    original_position = stream.tell()
    try:
        stream.seek(0)
        data = stream.read(settings.max_upload_file_bytes + 1)
        validated = validate_upload(
            file.filename,
            file.content_type,
            data,
            purpose=purpose,
            max_bytes=settings.max_upload_file_bytes,
        )
    except UploadFileValidationError as error:
        raise HTTPException(status_code=error.status_code, detail=str(error)) from error
    finally:
        stream.seek(original_position)
    try:
        asset, duplicate = storage.upload_asset(
            project_id,
            purpose=purpose,
            filename=validated.filename,
            extension=validated.extension,
            content_type=validated.content_type,
            data=validated.data,
            idempotency_key=idempotency_key,
            max_blueprints=settings.max_blueprint_files,
            max_photos=settings.max_reference_photos,
        )
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)
    return AssetUploadResponse(projectId=project_id, asset=asset, duplicate=duplicate)


@router.post("/{project_id}/blueprints", response_model=AssetUploadResponse, status_code=201)
def upload_blueprint(
    project_id: UUID,
    request: Request,
    response: Response,
    file: UploadFile = File(...),
    _: None = Depends(require_local_development),
    idempotency_key: str = Depends(require_idempotency_key),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> AssetUploadResponse:
    result = upload_one(str(project_id), "blueprint", file, idempotency_key, request, storage)
    if result.duplicate:
        response.status_code = 200
    return result


@router.post("/{project_id}/photographs", response_model=AssetUploadResponse, status_code=201)
def upload_photograph(
    project_id: UUID,
    request: Request,
    response: Response,
    file: UploadFile = File(...),
    _: None = Depends(require_local_development),
    idempotency_key: str = Depends(require_idempotency_key),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> AssetUploadResponse:
    result = upload_one(str(project_id), "photograph", file, idempotency_key, request, storage)
    if result.duplicate:
        response.status_code = 200
    return result


@router.post("/{project_id}/complete", response_model=ProjectResponse)
def complete_project(
    project_id: UUID,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> ProjectResponse:
    try:
        return storage.complete_project(str(project_id))
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}", response_model=ProjectResponse)
def get_project(
    project_id: UUID,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> ProjectResponse:
    try:
        return storage.get_project(str(project_id))
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)
