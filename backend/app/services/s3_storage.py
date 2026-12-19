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
from botocore.exceptions import ClientError, BotoCoreError

from app.core.config import get_settings
from app.schemas.project import ProjectAsset, ProjectCreateRequest, ProjectResponse

logger = logging.getLogger(__name__)


class ProjectNotFound(Exception):
    pass


class ProjectConflict(Exception):
    pass


class ProjectInvalid(Exception):
    pass


class StorageUnavailable(Exception):
    pass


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
        args: dict[str, Any] = {
            "Bucket": self.bucket,
            "Key": self._project_key(document["projectId"]),
            "Body": _json_bytes(document),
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
            logger.exception("S3 project metadata write failed")
            raise StorageUnavailable("Project metadata could not be saved.") from error
        except BotoCoreError as error:
            logger.exception("S3 project metadata write failed")
            raise StorageUnavailable("Project metadata could not be saved.") from error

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
