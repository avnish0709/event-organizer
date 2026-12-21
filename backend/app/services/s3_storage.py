"""Private S3-backed project metadata and asset storage."""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import uuid
from datetime import UTC, datetime
from typing import Any

from botocore.config import Config
from botocore.exceptions import (
    BotoCoreError, ClientError, ConnectTimeoutError, CredentialRetrievalError,
    EndpointConnectionError, NoCredentialsError, ProfileNotFound, ReadTimeoutError,
)

from app.core.config import get_settings
from app.schemas.geometry import BlueprintAnalysisJob, GeometryDocument
from app.schemas.architectural_review import ArchitecturalReviewRevision
from app.schemas.photograph_analysis import PhotographAnalysisJob
from app.schemas.project import ProjectAsset, ProjectCreateRequest, ProjectResponse
from app.schemas.scene import VenueScene

logger = logging.getLogger(__name__)


class ProjectNotFound(Exception):
    pass


class ProjectConflict(Exception):
    pass


class ProjectInvalid(Exception):
    pass


class StorageUnavailable(Exception):
    pass


def storage_error_detail(error: Exception, operation: str = "S3 request") -> str:
    """Return actionable storage diagnostics without reflecting provider secrets."""
    if isinstance(error, StorageUnavailable):
        return str(error)
    if isinstance(error, ClientError):
        code = str(error.response.get("Error", {}).get("Code", "UnknownError"))
        if code in {"ExpiredToken", "InvalidToken", "InvalidClientTokenId", "RequestExpired", "TokenRefreshRequired"}:
            return "AWS session credentials expired or are invalid. Reauthenticate the configured AWS profile and retry."
        if code in {"AccessDenied", "AllAccessDisabled", "AccountProblem"}:
            return "AWS denied access to the configured private bucket. Check the existing profile's bucket access; no permission changes were made."
        if code in {"NoSuchBucket", "PermanentRedirect", "AuthorizationHeaderMalformed"}:
            return "The configured S3 bucket or region does not match the storage endpoint. Check S3_BUCKET_NAME and AWS_REGION."
        if code in {"SlowDown", "ServiceUnavailable", "RequestTimeout", "InternalError"}:
            return "Amazon S3 is temporarily unavailable. Retry the operation with the same request key."
        return f"Amazon S3 rejected the {operation} (AWS error code: {code}). Check the configured bucket and AWS profile, then retry."
    if isinstance(error, (NoCredentialsError, CredentialRetrievalError, ProfileNotFound)):
        return "AWS credentials for the configured profile are unavailable. Reauthenticate that profile and retry."
    if isinstance(error, (EndpointConnectionError, ConnectTimeoutError, ReadTimeoutError)):
        return "The backend could not reach Amazon S3 before the request timed out. Check network access and retry with the same request key."
    return f"The {operation} could not be completed. Check AWS profile, bucket, region and network connectivity, then retry."


def _now() -> datetime:
    return datetime.now(UTC)


def _json_bytes(value: dict[str, Any]) -> bytes:
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


class S3ProjectStorage:
    """Synchronous storage adapter; FastAPI runs its blocking calls in worker threads."""

    def __init__(self, *, client: Any | None = None, bucket_name: str | None = None):
        settings = get_settings()
        self.bucket = bucket_name or settings.s3_bucket_name
        if not self.bucket:
            raise StorageUnavailable("S3 storage is not configured.")
        if client is None:
            import boto3

            session = boto3.Session(profile_name=settings.aws_profile, region_name=settings.aws_region)
            client = session.client(
                "s3",
                config=Config(
                    connect_timeout=3,
                    read_timeout=20,
                    retries={"max_attempts": 3, "mode": "standard"},
                ),
            )
        self.client = client

    @staticmethod
    def _project_key(project_id: str) -> str:
        return f"projects/{uuid.UUID(project_id)}/project.json"

    def _get_raw_project(self, project_id: str) -> dict[str, Any]:
        try:
            result = self.client.get_object(Bucket=self.bucket, Key=self._project_key(project_id))
            return json.loads(result["Body"].read())
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            logger.exception("S3 project metadata read failed")
            raise StorageUnavailable("Project storage could not be reached.") from error
        except (BotoCoreError, json.JSONDecodeError, UnicodeDecodeError, KeyError) as error:
            logger.exception("S3 project metadata read failed")
            raise StorageUnavailable("Project storage returned invalid metadata.") from error

    def _put_project(self, document: dict[str, Any], *, create: bool = False) -> None:
        try:
            body = _json_bytes(document)
        except (TypeError, ValueError, OverflowError) as error:
            logger.exception("Project metadata serialization failed")
            raise ProjectInvalid("Project metadata contains values that cannot be serialized as JSON.") from error
        args: dict[str, Any] = {
            "Bucket": self.bucket,
            "Key": self._project_key(document["projectId"]),
            "Body": body,
            "ContentType": "application/json",
            "ServerSideEncryption": "AES256",
        }
        if create:
            args["IfNoneMatch"] = "*"
        try:
            self.client.put_object(**args)
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"PreconditionFailed", "412", "ConditionalRequestConflict"}:
                raise ProjectConflict from error
            logger.exception("S3 project metadata write failed (AWS code %s)", error.response.get("Error", {}).get("Code", "UnknownError"))
            raise StorageUnavailable(storage_error_detail(error, "project metadata write")) from error
        except BotoCoreError as error:
            logger.exception("S3 project metadata write failed")
            raise StorageUnavailable(storage_error_detail(error, "project metadata write")) from error

    @staticmethod
    def _response(document: dict[str, Any]) -> ProjectResponse:
        public = {key: value for key, value in document.items() if not key.startswith("_")}
        public["assets"] = [
            {key: value for key, value in asset.items() if key not in {"storageKey", "sha256"}}
            for asset in public.get("assets", [])
        ]
        return ProjectResponse.model_validate(public)

    def create_project(self, request: ProjectCreateRequest, idempotency_key: str) -> tuple[ProjectResponse, bool]:
        project_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"event-organizer:{idempotency_key}"))
        now = _now().isoformat()
        request_data = request.model_dump(mode="json", by_alias=True)
        fingerprint = hashlib.sha256(_json_bytes(request_data)).hexdigest()
        document = {
            **request_data,
            "projectId": project_id,
            "createdAt": now,
            "updatedAt": now,
            "status": "draft",
            "assets": [],
            "_createFingerprint": fingerprint,
            "_uploadRequests": {},
        }
        try:
            self._put_project(document, create=True)
            return self._response(document), False
        except ProjectConflict:
            existing = self._get_raw_project(project_id)
            if existing.get("_createFingerprint") != fingerprint:
                raise ProjectConflict("This idempotency key was already used for different project details.")
            return self._response(existing), True

    def get_project(self, project_id: str) -> ProjectResponse:
        return self._response(self._get_raw_project(project_id))

    @staticmethod
    def _scene_revision_key(project_id: str, scene_id: str, revision: int, revision_id: str) -> str:
        return f"projects/{uuid.UUID(project_id)}/scenes/{uuid.UUID(scene_id)}/revisions/{revision:06d}-{uuid.UUID(revision_id)}.json"

    def save_scene_revision(self, scene: VenueScene) -> None:
        project_id, scene_id, revision_id = str(scene.project_id), str(scene.scene_id), str(scene.revision_id)
        self._get_raw_project(project_id)
        key = self._scene_revision_key(project_id, scene_id, scene.revision, revision_id)
        try:
            self.client.put_object(
                Bucket=self.bucket, Key=key, Body=scene.model_dump_json(by_alias=True).encode(),
                ContentType="application/json", ServerSideEncryption="AES256", IfNoneMatch="*",
            )
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"PreconditionFailed", "412", "ConditionalRequestConflict"}:
                raise ProjectConflict("This scene revision already exists.") from error
            logger.exception("S3 scene revision write failed")
            raise StorageUnavailable("The scene revision could not be saved.") from error
        except BotoCoreError as error:
            logger.exception("S3 scene revision write failed")
            raise StorageUnavailable("The scene revision could not be saved.") from error

    def get_scene_revision(self, project_id: str, scene_id: str, revision_id: str) -> VenueScene:
        project_id, scene_id, revision_id = str(uuid.UUID(project_id)), str(uuid.UUID(scene_id)), str(uuid.UUID(revision_id))
        prefix = f"projects/{project_id}/scenes/{scene_id}/revisions/"
        try:
            listing = self.client.list_objects_v2(Bucket=self.bucket, Prefix=prefix, MaxKeys=1000)
            match = next((item["Key"] for item in listing.get("Contents", []) if str(item.get("Key", "")).endswith(f"-{revision_id}.json")), None)
            if match is None or not str(match).startswith(prefix):
                raise ProjectNotFound
            response = self.client.get_object(Bucket=self.bucket, Key=match)
            body = response["Body"]
            try:
                data = body.read(20 * 1024 * 1024 + 1)
            finally:
                body.close()
            if len(data) > 20 * 1024 * 1024:
                raise ProjectInvalid("Scene revision exceeds the 20 MiB read limit.")
            return VenueScene.model_validate_json(data)
        except ProjectNotFound:
            raise
        except ProjectInvalid:
            raise
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            logger.exception("S3 scene revision read failed")
            raise StorageUnavailable("The scene revision could not be retrieved.") from error
        except (BotoCoreError, ValueError, KeyError) as error:
            logger.exception("S3 scene revision read failed")
            raise StorageUnavailable("The scene revision could not be retrieved.") from error

    def get_latest_scene(self, project_id: str, scene_id: str) -> VenueScene:
        project_id, scene_id = str(uuid.UUID(project_id)), str(uuid.UUID(scene_id))
        prefix = f"projects/{project_id}/scenes/{scene_id}/revisions/"
        try:
            listing = self.client.list_objects_v2(Bucket=self.bucket, Prefix=prefix, MaxKeys=1000)
            keys = [str(item["Key"]) for item in listing.get("Contents", []) if str(item.get("Key", "")).startswith(prefix) and str(item.get("Key", "")).endswith(".json")]
            if not keys:
                raise ProjectNotFound
            return self.get_scene_revision(project_id, scene_id, max(keys)[-41:-5])
        except ProjectNotFound:
            raise
        except ClientError as error:
            logger.exception("S3 latest scene lookup failed")
            raise StorageUnavailable("The latest scene could not be retrieved.") from error
        except (BotoCoreError, ValueError, KeyError) as error:
            logger.exception("S3 latest scene lookup failed")
            raise StorageUnavailable("The latest scene could not be retrieved.") from error

    def get_latest_scenes(self, project_id: str) -> list[VenueScene]:
        project_id = str(uuid.UUID(project_id))
        prefix = f"projects/{project_id}/scenes/"
        try:
            listing = self.client.list_objects_v2(Bucket=self.bucket, Prefix=prefix, MaxKeys=1000)
            highest: dict[str, str] = {}
            for item in listing.get("Contents", []):
                key = str(item.get("Key", ""))
                parts = key.split("/")
                if len(parts) == 6 and parts[:3] == ["projects", project_id, "scenes"] and parts[4] == "revisions" and parts[5].endswith(".json"):
                    scene_id = str(uuid.UUID(parts[3]))
                    if scene_id not in highest or key > highest[scene_id]:
                        highest[scene_id] = key
            return [self.get_scene_revision(project_id, scene_id, key[-41:-5]) for scene_id, key in sorted(highest.items())]
        except (ProjectNotFound, ProjectInvalid):
            raise
        except ClientError as error:
            logger.exception("S3 scene listing failed")
            raise StorageUnavailable("Scenes could not be listed.") from error

    def list_scene_revisions(self, project_id: str, scene_id: str) -> list[dict[str, Any]]:
        project_id, scene_id = str(uuid.UUID(project_id)), str(uuid.UUID(scene_id))
        prefix = f"projects/{project_id}/scenes/{scene_id}/revisions/"
        try:
            listing = self.client.list_objects_v2(Bucket=self.bucket, Prefix=prefix, MaxKeys=1000)
            output: list[dict[str, Any]] = []
            for item in listing.get("Contents", []):
                key = str(item.get("Key", ""))
                if not key.startswith(prefix) or not key.endswith(".json"):
                    continue
                scene = self.get_scene_revision(project_id, scene_id, key[-41:-5])
                output.append({"revisionId": str(scene.revision_id), "revision": scene.revision, "modifiedAt": scene.modified_at})
            return sorted(output, key=lambda item: item["revision"])
        except (ProjectNotFound, ProjectInvalid):
            raise
        except ClientError as error:
            logger.exception("S3 scene revision list failed")
            raise StorageUnavailable("Scene revisions could not be listed.") from error
        except (BotoCoreError, ValueError, KeyError) as error:
            logger.exception("S3 scene revision list failed")
            raise StorageUnavailable("Scene revisions could not be listed.") from error
        except (BotoCoreError, ValueError, KeyError) as error:
            logger.exception("S3 scene listing failed")
            raise StorageUnavailable("Scenes could not be listed.") from error

    def get_blueprint_file(self, project_id: str, asset_id: str, *, max_bytes: int) -> tuple[ProjectAsset, bytes]:
        """Fetch only an asset recorded as a blueprint under this project prefix."""
        project_id = str(uuid.UUID(project_id))
        asset_id = str(uuid.UUID(asset_id))
        document = self._get_raw_project(project_id)
        record = next((item for item in document.get("assets", []) if item.get("assetId") == asset_id), None)
        if record is None or record.get("purpose") != "blueprint":
            raise ProjectNotFound
        expected_prefix = f"projects/{project_id}/blueprints/"
        key = record.get("storageKey", "")
        if not isinstance(key, str) or not key.startswith(expected_prefix) or key.count("/") != 3:
            raise ProjectInvalid("Blueprint storage metadata is invalid.")
        if int(record.get("sizeBytes", 0)) > max_bytes:
            raise ProjectInvalid("The stored blueprint exceeds the analysis size limit.")
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=key)
            body = response["Body"]
            try:
                data = body.read(max_bytes + 1)
            finally:
                body.close()
            if len(data) > max_bytes or len(data) != int(record.get("sizeBytes", -1)):
                raise ProjectInvalid("The stored blueprint is incomplete or exceeds the analysis size limit.")
            public = {k: v for k, v in record.items() if k not in {"storageKey", "sha256"}}
            return ProjectAsset.model_validate(public), data
        except ProjectInvalid:
            raise
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            logger.exception("S3 blueprint read failed")
            raise StorageUnavailable("The uploaded blueprint could not be read from private storage.") from error
        except (BotoCoreError, KeyError) as error:
            logger.exception("S3 blueprint read failed")
            raise StorageUnavailable("The uploaded blueprint could not be read from private storage.") from error

    def get_photograph_file(self, project_id: str, asset_id: str, *, max_bytes: int) -> tuple[ProjectAsset, bytes]:
        """Fetch a recorded reference photo only from its project's private prefix."""
        project_id = str(uuid.UUID(project_id))
        asset_id = str(uuid.UUID(asset_id))
        document = self._get_raw_project(project_id)
        record = next((item for item in document.get("assets", []) if item.get("assetId") == asset_id), None)
        if record is None or record.get("purpose") != "photograph":
            raise ProjectNotFound
        expected_prefix = f"projects/{project_id}/reference-photos/"
        key = record.get("storageKey", "")
        if not isinstance(key, str) or not key.startswith(expected_prefix) or key.count("/") != 3:
            raise ProjectInvalid("Photograph storage metadata is invalid.")
        size = int(record.get("sizeBytes", 0))
        if size <= 0 or size > max_bytes:
            raise ProjectInvalid("The stored photograph exceeds the analysis size limit.")
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=key)
            body = response["Body"]
            try:
                data = body.read(max_bytes + 1)
            finally:
                body.close()
            if len(data) > max_bytes or len(data) != size:
                raise ProjectInvalid("The uploaded photograph is incomplete or exceeds the analysis size limit.")
            public = {k: v for k, v in record.items() if k not in {"storageKey", "sha256"}}
            return ProjectAsset.model_validate(public), data
        except ProjectInvalid:
            raise
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            logger.exception("S3 photograph read failed")
            raise StorageUnavailable("The uploaded photograph could not be read from private storage.") from error
        except (BotoCoreError, KeyError) as error:
            logger.exception("S3 photograph read failed")
            raise StorageUnavailable("The uploaded photograph could not be read from private storage.") from error

    @staticmethod
    def _photograph_analysis_key(project_id: str, job_id: str) -> str:
        return f"projects/{uuid.UUID(project_id)}/photo-analysis/{uuid.UUID(job_id)}.json"

    def save_photograph_analysis_job(self, job: PhotographAnalysisJob, *, create: bool = False) -> None:
        project_id = str(job.project_id)
        key = self._photograph_analysis_key(project_id, str(job.job_id))
        self._get_raw_project(project_id)
        args: dict[str, Any] = {
            "Bucket": self.bucket, "Key": key,
            "Body": job.model_dump_json(by_alias=True).encode(),
            "ContentType": "application/json", "ServerSideEncryption": "AES256",
        }
        if create:
            args["IfNoneMatch"] = "*"
        try:
            self.client.put_object(**args)
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"PreconditionFailed", "412", "ConditionalRequestConflict"}:
                raise ProjectConflict("A photograph-analysis job already exists for these inputs.") from error
            logger.exception("S3 photograph analysis write failed")
            raise StorageUnavailable("Photograph analysis status could not be saved.") from error
        except BotoCoreError as error:
            logger.exception("S3 photograph analysis write failed")
            raise StorageUnavailable("Photograph analysis status could not be saved.") from error

    def get_photograph_analysis_job(self, project_id: str, job_id: str) -> PhotographAnalysisJob:
        project_id = str(uuid.UUID(project_id))
        self._get_raw_project(project_id)
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=self._photograph_analysis_key(project_id, job_id))
            body = response["Body"]
            try:
                return PhotographAnalysisJob.model_validate_json(body.read(8 * 1024 * 1024 + 1))
            finally:
                body.close()
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            logger.exception("S3 photograph analysis read failed")
            raise StorageUnavailable("Photograph analysis could not be retrieved.") from error
        except (BotoCoreError, ValueError, KeyError) as error:
            logger.exception("S3 photograph analysis read failed")
            raise StorageUnavailable("Photograph analysis could not be retrieved.") from error

    def get_latest_photograph_analysis_job(self, project_id: str) -> PhotographAnalysisJob | None:
        project_id = str(uuid.UUID(project_id))
        self._get_raw_project(project_id)
        prefix = f"projects/{project_id}/photo-analysis/"
        try:
            response = self.client.list_objects_v2(Bucket=self.bucket, Prefix=prefix, MaxKeys=1000)
            direct_jobs = [
                item for item in response.get("Contents", [])
                if str(item.get("Key", "")).startswith(prefix)
                and str(item.get("Key", "")).endswith(".json")
                and str(item.get("Key", ""))[len(prefix):].count("/") == 0
            ]
            if not direct_jobs:
                return None
            latest = max(direct_jobs, key=lambda item: item.get("LastModified") or datetime.min.replace(tzinfo=UTC))
            job_id = str(latest["Key"])[len(prefix):-5]
            return self.get_photograph_analysis_job(project_id, job_id)
        except ClientError as error:
            logger.exception("S3 photograph analysis listing failed")
            raise StorageUnavailable("Saved photograph analysis could not be listed.") from error
        except (BotoCoreError, ValueError, KeyError) as error:
            logger.exception("S3 photograph analysis listing failed")
            raise StorageUnavailable("Saved photograph analysis could not be listed.") from error

    def save_photograph_preview(self, project_id: str, job_id: str, asset_id: str, data: bytes) -> None:
        project_id, job_id, asset_id = str(uuid.UUID(project_id)), str(uuid.UUID(job_id)), str(uuid.UUID(asset_id))
        if not data.startswith(b"\xff\xd8\xff") or len(data) > 3 * 1024 * 1024:
            raise ProjectInvalid("The bounded photograph preview is invalid or too large.")
        self.get_photograph_analysis_job(project_id, job_id)
        key = f"projects/{project_id}/photo-analysis/{job_id}/previews/{asset_id}.jpg"
        self._put_immutable_image(key, data, "image/jpeg", self.get_photograph_preview, project_id, job_id, asset_id)

    def get_photograph_preview(self, project_id: str, job_id: str, asset_id: str) -> bytes:
        return self._get_photo_artifact(project_id, job_id, f"previews/{uuid.UUID(asset_id)}.jpg", b"\xff\xd8\xff")

    def save_photograph_match_preview(self, project_id: str, job_id: str, pair_id: str, data: bytes) -> None:
        project_id, job_id, pair_id = str(uuid.UUID(project_id)), str(uuid.UUID(job_id)), str(uuid.UUID(pair_id))
        if not data.startswith(b"\xff\xd8\xff") or len(data) > 4 * 1024 * 1024:
            raise ProjectInvalid("The photograph match preview is invalid or too large.")
        self.get_photograph_analysis_job(project_id, job_id)
        key = f"projects/{project_id}/photo-analysis/{job_id}/matches/{pair_id}.jpg"
        self._put_immutable_image(key, data, "image/jpeg", self.get_photograph_match_preview, project_id, job_id, pair_id)

    def get_photograph_match_preview(self, project_id: str, job_id: str, pair_id: str) -> bytes:
        return self._get_photo_artifact(project_id, job_id, f"matches/{uuid.UUID(pair_id)}.jpg", b"\xff\xd8\xff")

    def _put_immutable_image(self, key: str, data: bytes, content_type: str, reader: Any, project_id: str, job_id: str, asset_or_pair_id: str) -> None:
        try:
            self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type, ServerSideEncryption="AES256", IfNoneMatch="*")
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"PreconditionFailed", "412", "ConditionalRequestConflict"}:
                existing = reader(project_id, job_id, asset_or_pair_id)
                if hashlib.sha256(existing).digest() == hashlib.sha256(data).digest():
                    return
                raise ProjectConflict("This analysis artifact already exists with different content.") from error
            logger.exception("S3 photograph artifact write failed")
            raise StorageUnavailable("Photograph analysis artifact could not be saved.") from error
        except BotoCoreError as error:
            logger.exception("S3 photograph artifact write failed")
            raise StorageUnavailable("Photograph analysis artifact could not be saved.") from error

    def _get_photo_artifact(self, project_id: str, job_id: str, suffix: str, magic: bytes) -> bytes:
        project_id, job_id = str(uuid.UUID(project_id)), str(uuid.UUID(job_id))
        self.get_photograph_analysis_job(project_id, job_id)
        key = f"projects/{project_id}/photo-analysis/{job_id}/{suffix}"
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=key)
            body = response["Body"]
            try:
                data = body.read(4 * 1024 * 1024 + 1)
            finally:
                body.close()
            if len(data) > 4 * 1024 * 1024 or not data.startswith(magic):
                raise ProjectInvalid("Stored photograph analysis artifact is invalid or too large.")
            return data
        except ProjectInvalid:
            raise
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            logger.exception("S3 photograph artifact read failed")
            raise StorageUnavailable("Photograph analysis artifact could not be retrieved.") from error
        except BotoCoreError as error:
            logger.exception("S3 photograph artifact read failed")
            raise StorageUnavailable("Photograph analysis artifact could not be retrieved.") from error

    def save_photograph_annotations(self, project_id: str, job_id: str, request_id: str, payload: bytes) -> None:
        project_id, job_id, request_id = str(uuid.UUID(project_id)), str(uuid.UUID(job_id)), str(uuid.UUID(request_id))
        key = f"projects/{project_id}/photo-analysis/{job_id}/annotations/{request_id}.json"
        self.get_photograph_analysis_job(project_id, job_id)
        try:
            self.client.put_object(Bucket=self.bucket, Key=key, Body=payload, ContentType="application/json", ServerSideEncryption="AES256", IfNoneMatch="*")
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"PreconditionFailed", "412", "ConditionalRequestConflict"}:
                response = self.client.get_object(Bucket=self.bucket, Key=key)
                try:
                    existing = response["Body"].read(1024 * 1024 + 1)
                finally:
                    response["Body"].close()
                if existing == payload:
                    return
                raise ProjectConflict("This annotation retry ID was already used with different contents.") from error
            logger.exception("S3 reviewed annotations write failed")
            raise StorageUnavailable("Reviewed photograph annotations could not be saved.") from error
        except BotoCoreError as error:
            logger.exception("S3 reviewed annotations write failed")
            raise StorageUnavailable("Reviewed photograph annotations could not be saved.") from error

    @staticmethod
    def _architecture_review_key(project_id: str, revision_id: str) -> str:
        return f"projects/{uuid.UUID(project_id)}/photograph-architecture/revisions/{uuid.UUID(revision_id)}.json"

    def save_architecture_review(self, review: ArchitecturalReviewRevision) -> None:
        project_id = str(review.project_id)
        self._get_raw_project(project_id)
        key = self._architecture_review_key(project_id, str(review.revision_id))
        try:
            self.client.put_object(Bucket=self.bucket, Key=key, Body=review.model_dump_json(by_alias=True).encode(),
                ContentType="application/json", ServerSideEncryption="AES256", IfNoneMatch="*")
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"PreconditionFailed", "412", "ConditionalRequestConflict"}:
                raise ProjectConflict("This architectural review revision already exists.") from error
            logger.exception("S3 architectural review write failed")
            raise StorageUnavailable("Reviewed architectural profile could not be saved privately.") from error
        except BotoCoreError as error:
            logger.exception("S3 architectural review write failed")
            raise StorageUnavailable("Reviewed architectural profile could not be saved privately.") from error

    def get_architecture_review(self, project_id: str, revision_id: str) -> ArchitecturalReviewRevision:
        project_id = str(uuid.UUID(project_id))
        self._get_raw_project(project_id)
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=self._architecture_review_key(project_id, revision_id))
            body = response["Body"]
            try:
                data = body.read(2 * 1024 * 1024 + 1)
            finally:
                body.close()
            if len(data) > 2 * 1024 * 1024:
                raise ProjectInvalid("Architectural review exceeds the bounded storage limit.")
            return ArchitecturalReviewRevision.model_validate_json(data)
        except ProjectInvalid:
            raise
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            logger.exception("S3 architectural review read failed")
            raise StorageUnavailable("Saved architectural review could not be retrieved.") from error
        except (BotoCoreError, ValueError, KeyError) as error:
            logger.exception("S3 architectural review read failed")
            raise StorageUnavailable("Saved architectural review could not be retrieved.") from error

    def get_latest_architecture_review(self, project_id: str, job_id: str | None = None) -> ArchitecturalReviewRevision | None:
        project_id = str(uuid.UUID(project_id))
        self._get_raw_project(project_id)
        prefix = f"projects/{project_id}/photograph-architecture/revisions/"
        try:
            response = self.client.list_objects_v2(Bucket=self.bucket, Prefix=prefix, MaxKeys=1000)
            keys = [str(item["Key"]) for item in response.get("Contents", []) if str(item.get("Key", "")).startswith(prefix) and str(item.get("Key", "")).endswith(".json")]
            reviews = [self.get_architecture_review(project_id, key[len(prefix):-5]) for key in keys]
            if job_id:
                reviews = [item for item in reviews if str(item.job_id) == str(uuid.UUID(job_id))]
            return max(reviews, key=lambda item: item.revision, default=None)
        except (ClientError, BotoCoreError, ValueError, KeyError) as error:
            logger.exception("S3 architectural review listing failed")
            raise StorageUnavailable("Saved architectural review could not be listed.") from error
    @staticmethod
    def _analysis_key(project_id: str, job_id: str) -> str:
        return f"projects/{uuid.UUID(project_id)}/analysis/{uuid.UUID(job_id)}.json"

    def save_analysis_job(self, job: BlueprintAnalysisJob, *, create: bool = False) -> None:
        key = self._analysis_key(str(job.project_id), str(job.job_id))
        self._get_raw_project(str(job.project_id))
        args = {"Bucket": self.bucket, "Key": key, "Body": job.model_dump_json(by_alias=True).encode(), "ContentType": "application/json", "ServerSideEncryption": "AES256"}
        if create:
            args["IfNoneMatch"] = "*"
        try:
            self.client.put_object(**args)
        except ClientError as error:
            logger.exception("S3 analysis job write failed")
            raise StorageUnavailable("Analysis status could not be saved.") from error
        except BotoCoreError as error:
            logger.exception("S3 analysis job write failed")
            raise StorageUnavailable("Analysis status could not be saved.") from error

    def get_analysis_job(self, project_id: str, job_id: str) -> BlueprintAnalysisJob:
        project_id = str(uuid.UUID(project_id))
        self._get_raw_project(project_id)
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=self._analysis_key(project_id, job_id))
            return BlueprintAnalysisJob.model_validate_json(response["Body"].read())
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            logger.exception("S3 analysis job read failed")
            raise StorageUnavailable("Analysis status could not be retrieved.") from error
        except (BotoCoreError, ValueError, KeyError) as error:
            logger.exception("S3 analysis job read failed")
            raise StorageUnavailable("Analysis status could not be retrieved.") from error

    def save_analysis_preview(self, project_id: str, job_id: str, data: bytes) -> None:
        project_id = str(uuid.UUID(project_id))
        job_id = str(uuid.UUID(job_id))
        self._get_raw_project(project_id)
        try:
            self.client.put_object(Bucket=self.bucket, Key=f"projects/{project_id}/analysis/{job_id}.png", Body=data, ContentType="image/png", ServerSideEncryption="AES256", IfNoneMatch="*")
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"PreconditionFailed", "412", "ConditionalRequestConflict"}:
                existing = self.get_analysis_preview(project_id, job_id)
                if hashlib.sha256(existing).digest() == hashlib.sha256(data).digest():
                    return
                raise ProjectConflict("This analysis job already has a different preview.") from error
            logger.exception("S3 preview write failed")
            raise StorageUnavailable("The source preview could not be saved.") from error
        except BotoCoreError as error:
            logger.exception("S3 preview write failed")
            raise StorageUnavailable("The source preview could not be saved.") from error

    def get_analysis_preview(self, project_id: str, job_id: str, *, max_bytes: int = 15 * 1024 * 1024) -> bytes:
        project_id = str(uuid.UUID(project_id))
        job_id = str(uuid.UUID(job_id))
        self._get_raw_project(project_id)
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=f"projects/{project_id}/analysis/{job_id}.png")
            body = response["Body"]
            try:
                data = body.read(max_bytes + 1)
            finally:
                body.close()
            if len(data) > max_bytes or not data.startswith(b"\x89PNG\r\n\x1a\n"):
                raise ProjectInvalid("The stored blueprint preview is invalid or too large.")
            return data
        except ProjectInvalid:
            raise
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            logger.exception("S3 preview read failed")
            raise StorageUnavailable("The blueprint preview could not be retrieved.") from error
        except BotoCoreError as error:
            logger.exception("S3 preview read failed")
            raise StorageUnavailable("The blueprint preview could not be retrieved.") from error

    def save_confirmed_geometry(
        self,
        geometry: GeometryDocument,
        *,
        confirmation_id: str | None = None,
    ) -> GeometryDocument:
        project_id = str(geometry.project_id)
        if confirmation_id is not None:
            try:
                confirmation_id = str(uuid.UUID(confirmation_id))
            except (ValueError, TypeError, AttributeError) as error:
                raise ProjectInvalid("The confirmation identifier is invalid.") from error
        request_hash = hashlib.sha256(
            geometry.model_dump_json(exclude={"revision_id", "revision_number"}).encode()
        ).hexdigest()
        lock = _project_lock(project_id)
        with lock:
            document = self._get_raw_project(project_id)
            if not any(item.get("assetId") == str(geometry.source_asset_id) and item.get("purpose") == "blueprint" for item in document.get("assets", [])):
                raise ProjectInvalid("The geometry source must be a blueprint stored in this project.")
            previous = document.get("_geometryConfirmationRequests", {}).get(confirmation_id) if confirmation_id else None
            if previous:
                if previous.get("requestHash") != request_hash:
                    raise ProjectConflict("This confirmation retry key was already used for different geometry.")
                return self.get_geometry_revision(project_id, previous["revisionId"])
            geometry_id = str(uuid.uuid4())
            key = f"projects/{project_id}/geometry/{geometry_id}.json"
            revision_number = len(document.get("_geometryRevisions", [])) + 1
            saved = geometry.model_copy(update={"revision_id": uuid.UUID(geometry_id), "revision_number": revision_number})
            try:
                self.client.put_object(Bucket=self.bucket, Key=key, Body=saved.model_dump_json(by_alias=True).encode(), ContentType="application/json", ServerSideEncryption="AES256", IfNoneMatch="*")
                now = _now().isoformat()
                document["_geometryRevisions"] = [*document.get("_geometryRevisions", []), {"revisionId": geometry_id, "revisionNumber": revision_number, "storageKey": key, "createdAt": now}]
                document["_confirmedGeometryKey"] = key
                document["_confirmedGeometryId"] = geometry_id
                if confirmation_id:
                    document.setdefault("_geometryConfirmationRequests", {})[confirmation_id] = {
                        "requestHash": request_hash,
                        "revisionId": geometry_id,
                    }
                document["updatedAt"] = now
                try:
                    self._put_project(document)
                except Exception:
                    try:
                        self.client.delete_object(Bucket=self.bucket, Key=key)
                    except Exception:
                        logger.exception("S3 confirmed geometry rollback failed")
                    raise
            except ClientError as error:
                logger.exception("S3 confirmed geometry write failed")
                raise StorageUnavailable("Confirmed geometry could not be saved.") from error
            except BotoCoreError as error:
                logger.exception("S3 confirmed geometry write failed")
                raise StorageUnavailable("Confirmed geometry could not be saved.") from error
            return saved

    def get_confirmed_geometry(self, project_id: str) -> GeometryDocument:
        document = self._get_raw_project(project_id)
        key = document.get("_confirmedGeometryKey")
        if not key or not isinstance(key, str) or not key.startswith(f"projects/{uuid.UUID(project_id)}/geometry/"):
            raise ProjectNotFound
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=key)
            return GeometryDocument.model_validate_json(response["Body"].read())
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            logger.exception("S3 geometry read failed")
            raise StorageUnavailable("Confirmed geometry could not be retrieved.") from error
        except (BotoCoreError, ValueError, KeyError) as error:
            logger.exception("S3 geometry read failed")
            raise StorageUnavailable("Confirmed geometry could not be retrieved.") from error

    def list_geometry_revisions(self, project_id: str) -> list[dict[str, Any]]:
        document = self._get_raw_project(project_id)
        active = document.get("_confirmedGeometryId")
        return [{"revisionId": item["revisionId"], "revisionNumber": item["revisionNumber"], "createdAt": item["createdAt"], "active": item["revisionId"] == active}
                for item in document.get("_geometryRevisions", [])]

    def get_geometry_revision(self, project_id: str, revision_id: str) -> GeometryDocument:
        project_id = str(uuid.UUID(project_id))
        revision_id = str(uuid.UUID(revision_id))
        document = self._get_raw_project(project_id)
        revision = next((item for item in document.get("_geometryRevisions", []) if item.get("revisionId") == revision_id), None)
        if not revision or not str(revision.get("storageKey", "")).startswith(f"projects/{project_id}/geometry/"):
            raise ProjectNotFound
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=revision["storageKey"])
            return GeometryDocument.model_validate_json(response["Body"].read())
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {"NoSuchKey", "404", "NotFound"}:
                raise ProjectNotFound from error
            raise StorageUnavailable("Geometry revision could not be retrieved.") from error
        except (BotoCoreError, ValueError, KeyError) as error:
            raise StorageUnavailable("Geometry revision could not be retrieved.") from error

    def restore_geometry_revision(self, project_id: str, revision_id: str) -> GeometryDocument:
        project_id = str(uuid.UUID(project_id))
        geometry = self.get_geometry_revision(project_id, revision_id)
        lock = _project_lock(project_id)
        with lock:
            document = self._get_raw_project(project_id)
            revision = next((item for item in document.get("_geometryRevisions", []) if item.get("revisionId") == revision_id), None)
            if not revision:
                raise ProjectNotFound
            document["_confirmedGeometryKey"] = revision["storageKey"]
            document["_confirmedGeometryId"] = revision_id
            document["updatedAt"] = _now().isoformat()
            self._put_project(document)
        return geometry

    def upload_asset(
        self,
        project_id: str,
        *,
        purpose: str,
        filename: str,
        extension: str,
        content_type: str,
        data: bytes,
        idempotency_key: str,
        max_blueprints: int,
        max_photos: int,
    ) -> tuple[ProjectAsset, bool]:
        project_id = str(uuid.UUID(project_id))
        request_hash = hashlib.sha256(idempotency_key.encode()).hexdigest()
        project_namespace = uuid.UUID(project_id)
        asset_id = str(uuid.uuid5(project_namespace, request_hash))
        key = f"projects/{project_id}/{ 'blueprints' if purpose == 'blueprint' else 'reference-photos'}/{asset_id}{extension}"
        content_hash = hashlib.sha256(data).hexdigest()

        try:
            # Local API access is loopback-only. The lock also prevents lost metadata updates
            # when the same development process receives simultaneous file requests.
            lock = _project_lock(project_id)
            with lock:
                document = self._get_raw_project(project_id)
                previous = document.get("_uploadRequests", {}).get(request_hash)
                if previous:
                    if previous.get("sha256") != content_hash:
                        raise ProjectConflict("This upload retry key was already used for different file content.")
                    return ProjectAsset.model_validate({k: v for k, v in previous.items() if k not in {"storageKey", "sha256"}}), True
                if document.get("status") == "uploaded":
                    raise ProjectConflict("This project is already complete.")
                if purpose == "blueprint":
                    if document["workflow"] != "blueprint":
                        raise ProjectInvalid("Blueprint files are not accepted for the selected workflow.")
                    current_count = sum(item["purpose"] == "blueprint" for item in document.get("assets", []))
                    if current_count >= max_blueprints:
                        raise ProjectInvalid("The project already has the maximum number of blueprint files.")
                else:
                    current_count = sum(item["purpose"] == "photograph" for item in document.get("assets", []))
                    if current_count >= max_photos:
                        raise ProjectInvalid("The project already has the maximum number of reference photographs.")

                uploaded_at = _now().isoformat()
                asset = {
                    "assetId": asset_id,
                    "purpose": purpose,
                    "filename": filename,
                    "contentType": content_type,
                    "sizeBytes": len(data),
                    "uploadedAt": uploaded_at,
                    "storageKey": key,
                    "sha256": content_hash,
                }
                try:
                    self.client.put_object(
                        Bucket=self.bucket,
                        Key=key,
                        Body=data,
                        ContentType=content_type,
                        ServerSideEncryption="AES256",
                        Metadata={"sha256": content_hash},
                        IfNoneMatch="*",
                    )
                except ClientError as error:
                    if error.response.get("Error", {}).get("Code") in {"PreconditionFailed", "412", "ConditionalRequestConflict"}:
                        raise ProjectConflict("This asset identifier already exists.") from error
                    logger.exception("S3 asset upload failed")
                    raise StorageUnavailable("The file could not be stored.") from error
                except BotoCoreError as error:
                    logger.exception("S3 asset upload failed")
                    raise StorageUnavailable("The file could not be stored.") from error

                document.setdefault("assets", []).append(asset)
                document.setdefault("_uploadRequests", {})[request_hash] = asset
                document["updatedAt"] = uploaded_at
                try:
                    self._put_project(document)
                except Exception:
                    try:
                        self.client.delete_object(Bucket=self.bucket, Key=key)
                    except Exception:
                        logger.exception("S3 asset rollback failed after metadata write failure")
                    raise
                return ProjectAsset.model_validate({k: v for k, v in asset.items() if k not in {"storageKey", "sha256"}}), False
        except (ClientError, BotoCoreError) as error:
            logger.exception("S3 asset upload failed")
            raise StorageUnavailable("The file could not be stored.") from error

    def complete_project(self, project_id: str) -> ProjectResponse:
        project_id = str(uuid.UUID(project_id))
        lock = _project_lock(project_id)
        with lock:
            document = self._get_raw_project(project_id)
            if document.get("status") == "uploaded":
                return self._response(document)
            blueprints = sum(item["purpose"] == "blueprint" for item in document.get("assets", []))
            photographs = sum(item["purpose"] == "photograph" for item in document.get("assets", []))
            if document["workflow"] == "blueprint" and (blueprints < 1 or photographs < 1):
                raise ProjectInvalid("Upload at least one blueprint and one reference photograph before completing the project.")
            if document["workflow"] == "photos-only" and photographs < 2:
                raise ProjectInvalid("Upload at least two reference photographs before completing the project.")
            document["status"] = "uploaded"
            document["updatedAt"] = _now().isoformat()
            self._put_project(document)
            return self._response(document)


_locks: dict[str, threading.RLock] = {}
_locks_guard = threading.Lock()


def _project_lock(project_id: str) -> threading.RLock:
    with _locks_guard:
        return _locks.setdefault(project_id, threading.RLock())
