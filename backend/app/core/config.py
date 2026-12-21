from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Event Organizer API"
    app_env: str = "development"
    cors_origins: str = Field(
        default=(
            "http://127.0.0.1:5173,http://localhost:5173,"
            "http://127.0.0.1:5174,http://localhost:5174"
        ),
        description="Comma-separated exact browser origins allowed to call this API.",
    )
    aws_profile: str | None = "event-organizer"
    aws_region: str = "ap-south-1"
    s3_bucket_name: str | None = "event-organizer-dev"
    max_upload_file_bytes: int = Field(default=20 * 1024 * 1024, ge=1, le=20 * 1024 * 1024)
    max_blueprint_files: int = Field(default=4, ge=1, le=4)
    max_reference_photos: int = Field(default=10, ge=2, le=10)
    model_cache_dir: str = ".model-cache"
    google_places_api_key: str | None = None

    @field_validator("cors_origins")
    @classmethod
    def require_explicit_cors_origins(cls, value: str) -> str:
        origins = [origin.strip() for origin in value.split(",") if origin.strip()]
        if not origins or "*" in origins:
            raise ValueError("CORS_ORIGINS must contain explicit origins and cannot use '*'.")
        if any(not origin.startswith(("http://", "https://")) for origin in origins):
            raise ValueError("Each CORS origin must start with http:// or https://.")
        return value

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [origin.strip().rstrip("/") for origin in self.cors_origins.split(",")]
        return [origin for origin in origins if origin]


@lru_cache
def get_settings() -> Settings:
    return Settings()
