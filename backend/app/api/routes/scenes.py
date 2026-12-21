"""Local development scene generation, editing, revision and retrieval APIs."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.routes.projects import get_project_storage, raise_storage_http, require_local_development
from app.schemas.scene import SceneEditRequest, SceneGenerationRequest, VenueScene
from app.services.scene_generation import SceneGenerationError, StaleSceneError, generate_scene, validate_scene_edit
from app.services.s3_storage import ProjectConflict, ProjectInvalid, ProjectNotFound, S3ProjectStorage, StorageUnavailable

router = APIRouter(prefix="/projects", tags=["venue scenes"])


@router.post("/{project_id}/scenes/generate", response_model=VenueScene, status_code=status.HTTP_201_CREATED)
def generate_project_scene(
    project_id: UUID,
    request: SceneGenerationRequest,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> VenueScene:
    try:
        project = storage.get_project(str(project_id))
        if project.status != "uploaded":
            raise HTTPException(status_code=409, detail="Complete the project upload before generating a venue scene.")
        geometry = None
        if request.mode == "confirmed_blueprint":
            geometry = storage.get_geometry_revision(str(project_id), str(request.geometry_revision_id))
            if geometry.project_id != project_id:
                raise HTTPException(status_code=404, detail="Confirmed geometry revision is not part of this project.")
        architecture_review = None
        if request.photograph_architecture_review_revision_id is not None:
            architecture_review = storage.get_architecture_review(str(project_id), str(request.photograph_architecture_review_revision_id))
            if architecture_review.job_id != request.photograph_analysis_job_id:
                raise HTTPException(status_code=422, detail="The reviewed architecture does not match the selected photograph analysis job.")
        if request.photograph_analysis_job_id is not None:
            photo_job = storage.get_photograph_analysis_job(str(project_id), str(request.photograph_analysis_job_id))
            if photo_job.project_id != project_id or photo_job.status != "awaiting_review":
                raise HTTPException(status_code=409, detail="The selected photograph analysis is not ready for scene references.")
            annotations = {item.annotation_id: item for item in photo_job.annotations}
            for annotation_id in request.photograph_annotation_ids:
                annotation = annotations.get(annotation_id)
                if annotation is None or annotation.review_status == "rejected":
                    raise HTTPException(status_code=422, detail="Only saved, non-rejected photograph annotations can be referenced.")
        scene = generate_scene(project, request, geometry=geometry, architecture_review=architecture_review)
        try:
            storage.save_scene_revision(scene)
        except ProjectConflict:
            stored = storage.get_latest_scene(str(project_id), str(scene.scene_id))
            return stored
        return scene
    except HTTPException:
        raise
    except StaleSceneError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except SceneGenerationError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/scenes", response_model=list[VenueScene])
def list_project_scenes(project_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> list[VenueScene]:
    try:
        storage.get_project(str(project_id))
        return storage.get_latest_scenes(str(project_id))
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/scenes/{scene_id}", response_model=VenueScene)
def get_project_scene(project_id: UUID, scene_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> VenueScene:
    try:
        return storage.get_latest_scene(str(project_id), str(scene_id))
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/scenes/{scene_id}/revisions", response_model=list[dict[str, object]])
def list_project_scene_revisions(project_id: UUID, scene_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> list[dict[str, object]]:
    try:
        return storage.list_scene_revisions(str(project_id), str(scene_id))
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.get("/{project_id}/scenes/{scene_id}/revisions/{revision_id}", response_model=VenueScene)
def get_project_scene_revision(project_id: UUID, scene_id: UUID, revision_id: UUID, _: None = Depends(require_local_development), storage: S3ProjectStorage = Depends(get_project_storage)) -> VenueScene:
    try:
        return storage.get_scene_revision(str(project_id), str(scene_id), str(revision_id))
    except (ProjectNotFound, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)


@router.put("/{project_id}/scenes/{scene_id}", response_model=VenueScene)
def save_project_scene_edit(
    project_id: UUID,
    scene_id: UUID,
    request: SceneEditRequest,
    _: None = Depends(require_local_development),
    storage: S3ProjectStorage = Depends(get_project_storage),
) -> VenueScene:
    try:
        previous = storage.get_latest_scene(str(project_id), str(scene_id))
        if previous.project_id != project_id or previous.scene_id != scene_id:
            raise HTTPException(status_code=404, detail="Scene was not found in this project.")
        scene = validate_scene_edit(previous, request)
        storage.save_scene_revision(scene)
        return scene
    except HTTPException:
        raise
    except StaleSceneError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except SceneGenerationError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except (ProjectNotFound, ProjectConflict, ProjectInvalid, StorageUnavailable) as error:
        raise_storage_http(error)

