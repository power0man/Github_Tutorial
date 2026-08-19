"""Configuration loading: config.yaml + .env environment variables."""

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent


@dataclass
class Settings:
    raw: dict[str, Any]
    dry_run: bool = False
    env: dict[str, str] = field(default_factory=dict)

    def __getitem__(self, key: str) -> Any:
        return self.raw[key]

    def get(self, *keys: str, default: Any = None) -> Any:
        node: Any = self.raw
        for key in keys:
            if not isinstance(node, dict) or key not in node:
                return default
            node = node[key]
        return node

    @property
    def data_dir(self) -> Path:
        return self._path("data_dir", "data")

    @property
    def db_file(self) -> Path:
        return self._path("db_file", "data/aql.db")

    @property
    def media_dir(self) -> Path:
        return self._path("media_dir", "data/media")

    def _path(self, key: str, default: str) -> Path:
        p = Path(self.get("paths", key, default=default))
        if not p.is_absolute():
            p = PROJECT_ROOT / p
        p.parent.mkdir(parents=True, exist_ok=True)
        if key.endswith("_dir"):
            p.mkdir(parents=True, exist_ok=True)
        return p

    def secret(self, name: str) -> str:
        value = self.env.get(name) or os.environ.get(name, "")
        return value.strip()

    def require_secret(self, name: str) -> str:
        value = self.secret(name)
        if not value:
            raise RuntimeError(
                f"Missing required environment variable {name!r} — "
                f"set it in {PROJECT_ROOT / '.env'} (see .env.example)"
            )
        return value


def load_settings(dry_run: bool = False) -> Settings:
    load_dotenv(PROJECT_ROOT / ".env")
    config_path = PROJECT_ROOT / "config.yaml"
    with open(config_path, encoding="utf-8") as f:
        raw = yaml.safe_load(f)
    return Settings(raw=raw, dry_run=dry_run)
