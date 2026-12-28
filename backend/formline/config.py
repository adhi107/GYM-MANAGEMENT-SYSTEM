from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def local_database_url() -> str:
    backend = Path(__file__).resolve().parents[1]
    database = backend / "formline.sqlite3"
    legacy_database = backend.parent / database.name
    if not database.exists() and legacy_database.is_file():
        database = legacy_database
    return f"sqlite:///{database.as_posix()}"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FORMLINE_", env_file=".env", extra="ignore")
    environment: Literal["development", "test", "production"] = "development"
    database_url: str = Field(default_factory=local_database_url)
    database_name: str = "formline"
    redis_url: str = ""
    jwt_secret: str = ""
    demo: bool = False
    seed_fitness_zone: bool | None = None
    access_minutes: int = 10
    refresh_days: int = 14
    allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080"
    bootstrap_user: str = ""
    bootstrap_password: str = ""
    payment_provider: Literal["mock", "razorpay"] | None = None
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""
    mock_webhook_secret: str = ""

    @property
    def should_seed_fitness_zone(self) -> bool:
        if self.seed_fitness_zone is not None:
            return self.seed_fitness_zone
        return self.environment == "production"

    @model_validator(mode="after")
    def require_production_settings(self):
        if self.environment == "production":
            if self.demo or self.payment_provider == "mock" or not self.database_url.startswith(("mongodb://", "mongodb+srv://")):
                raise ValueError("Production requires MongoDB and prohibits demonstration accounts and payments")
            if len(self.jwt_secret) < 32 or not self.redis_url:
                raise ValueError("Production requires a strong signing secret and Redis")
            if self.bootstrap_user and len(self.bootstrap_password) < 14:
                raise ValueError("Bootstrap password must contain at least 14 characters")
        if self.payment_provider == "razorpay" and not all((self.razorpay_key_id, self.razorpay_key_secret, self.razorpay_webhook_secret)):
            raise ValueError("Razorpay requires API and webhook credentials")
        return self


@lru_cache
def settings() -> Settings:
    return Settings()

