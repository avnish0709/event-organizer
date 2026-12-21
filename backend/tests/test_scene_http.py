"""Focused HTTP regression for VCA scene generation and CORS-visible errors."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from app.api.routes.projects import get_project_storage
from app.main import api_app
from app.schemas.project import ProjectCreateRequest
from app.schemas.photograph_analysis import PhotographAnalysisJob, PhotographAnnotation, PhotographAssetResult, PhotographQuality, PixelBoundingBox
from app.services.s3_storage import S3ProjectStorage
from test_blueprint_http import running_http_app
from test_scene_generation import confirmed_geometry
from test_s3_storage import FakeS3


VCA_REQUEST = {
    "structureHeightM": 5,
    "structureHeightProvenance": "assumed",
    "stage": {
        "widthM": 8, "depthM": 4, "heightM": 1.2, "positionXM": 0,
        "positionZM": None, "rotationYRadians": 0, "provenance": "assumed",
    },
    "seating": {
        "rows": 8, "seatsPerRow": 16, "aisleCount": 1,
        "rowSpacingM": 0.85, "seatSpacingM": 0.55, "pattern": "bowl",
    },
    "includeStadiumTiers": True,
    "photographAnnotationIds": [],
}
ORIGIN = "http://127.0.0.1:5174"


def vca_fixture(storage: S3ProjectStorage) -> tuple[str, UUID]:
    project, _ = storage.create_project(
        ProjectCreateRequest.model_validate({
            "name": "VCA scene regression fixture", "type": "cricket-stadium",
            "dimensions": {"length": 73, "width": 77, "height": 291, "unit": "m"},
            "expectedVisitors": 30_000, "workflow": "blueprint",
        }),
        "scene-http-vca-project-01",
    )
    blueprint, _ = storage.upload_asset(
        project.project_id, purpose="blueprint", filename="plan.pdf", extension=".pdf",
        content_type="application/pdf", data=b"synthetic blueprint bytes",
        idempotency_key="scene-http-blueprint-01", max_blueprints=4, max_photos=10,
    )
    storage.upload_asset(
        project.project_id, purpose="photograph", filename="view.jpg", extension=".jpg",
        content_type="image/jpeg", data=b"synthetic photograph bytes",
        idempotency_key="scene-http-photo-01", max_blueprints=4, max_photos=10,
    )
    storage.complete_project(project.project_id)

    geometry = confirmed_geometry(UUID(project.project_id), include_wall=True, reliability="legacy_unverified")
    source_id = UUID(blueprint.asset_id)
    geometry = geometry.model_copy(update={
        "source_asset_id": source_id,
        "elements": [element.model_copy(update={"source_asset_id": source_id}) for element in geometry.elements],
    })
    confirmed = storage.save_confirmed_geometry(geometry)
    return project.project_id, confirmed.revision_id


def test_vca_dimension_and_confirmed_blueprint_post_workflows_have_cors_and_actionable_unhandled_errors():
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="scene-http-private")
    project_id, geometry_revision_id = vca_fixture(storage)
    api_app.dependency_overrides[get_project_storage] = lambda: storage

    with running_http_app() as client:
        preflight = client.options(
            f"/api/v1/projects/{project_id}/scenes/generate",
            headers={
                "Origin": ORIGIN,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers["access-control-allow-origin"] == ORIGIN

        for mode, extra in (
            ("dimensions", {}),
            ("confirmed_blueprint", {"geometryRevisionId": str(geometry_revision_id)}),
        ):
            response = client.post(
                f"/api/v1/projects/{project_id}/scenes/generate",
                headers={"Origin": ORIGIN},
                json={**VCA_REQUEST, "mode": mode, **extra},
            )
            assert response.status_code == 201, response.text
            assert response.headers["access-control-allow-origin"] == ORIGIN
            assert response.json()["status"] == "ready"
            assert response.json()["generatedSeatCount"] == 120
            assert response.json()["sourceMode"] == mode
            assert response.json()["venueDimensions"]["lengthM"] == 73

        assert len(storage.get_latest_scenes(project_id)) == 2

    class UnexpectedSaveFailure(S3ProjectStorage):
        def save_scene_revision(self, scene):
            raise RuntimeError("synthetic regression failure")

    failing_storage = UnexpectedSaveFailure(client=FakeS3(), bucket_name="scene-http-private")
    failed_project_id, _ = vca_fixture(failing_storage)
    api_app.dependency_overrides[get_project_storage] = lambda: failing_storage
    with running_http_app() as client:
        failed = client.post(
            f"/api/v1/projects/{failed_project_id}/scenes/generate",
            headers={"Origin": ORIGIN},
            json={**VCA_REQUEST, "mode": "dimensions"},
        )
    assert failed.status_code == 500
    assert failed.headers["access-control-allow-origin"] == ORIGIN
    assert failed.json()["detail"] == "The API hit an unexpected error. Check the backend traceback and retry after resolving it."
    assert not failing_storage.get_latest_scenes(failed_project_id)


def test_dimension_scene_accepts_saved_manual_photo_annotation_and_persists_provenance():
    """Reproduce the browser path where a reviewed manual photo annotation is selected."""
    storage = S3ProjectStorage(client=FakeS3(), bucket_name="scene-http-private")
    project_id, _ = vca_fixture(storage)
    project = storage.get_project(project_id)
    photo = next(asset for asset in project.assets if asset.purpose == "photograph")
    now = datetime.now(UTC)
    job_id, annotation_id = uuid4(), uuid4()
    job = PhotographAnalysisJob(
        jobId=job_id, projectId=UUID(project_id), status="awaiting_review",
        assetResults=[PhotographAssetResult(
            assetId=UUID(photo.asset_id), status="complete", sourceWidth=1280, sourceHeight=720,
            quality=PhotographQuality(
                width=1280, height=720, brightnessMean=120, contrastStdDev=40,
                laplacianVariance=100, overexposedPercent=0, underexposedPercent=0,
                suitabilityScore=0.8, orbKeypointCount=100, featureMatchingSuitability=0.7,
            ),
        )],
        annotations=[PhotographAnnotation(
            annotationId=annotation_id, sourceAssetId=UUID(photo.asset_id),
            className="manual venue feature", boundingBox=PixelBoundingBox(x1=10, y1=20, x2=80, y2=60),
            provenance="manual", reviewStatus="manual",
        )],
        modelName="test-detector", modelVersion="1", configurationFingerprint="synthetic-test",
        createdAt=now, updatedAt=now,
    )
    storage.save_photograph_analysis_job(job, create=True)
    api_app.dependency_overrides[get_project_storage] = lambda: storage
    request = {
        **VCA_REQUEST,
        "mode": "dimensions",
        "photographAnalysisJobId": str(job_id),
        "photographAnnotationIds": [str(annotation_id)],
    }
    from app.api.routes.scenes import generate_project_scene
    from app.schemas.scene import SceneGenerationRequest

    generated = generate_project_scene(
        UUID(project_id), SceneGenerationRequest.model_validate(request), None, storage,
    )
    saved = storage.get_latest_scene(project_id, str(generated.scene_id))
    assert saved.source_photograph_analysis_job_id == job_id
    assert saved.source_photograph_annotation_ids == [annotation_id]

