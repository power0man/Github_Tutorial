"""SQLite persistence: content items, their lifecycle, and analytics snapshots.

Content lifecycle: draft -> pending_approval -> approved -> published
                                    \\-> rejected
"""

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id TEXT NOT NULL,          -- groups AR+EN variants of one idea
    lang TEXT NOT NULL,              -- ar | en
    format TEXT NOT NULL,            -- reel | carousel
    pillar TEXT NOT NULL,            -- niche pillar key
    topic TEXT NOT NULL,
    hook TEXT NOT NULL,
    slides_json TEXT NOT NULL,       -- list of {title, body}
    caption TEXT NOT NULL,
    hashtags TEXT NOT NULL,
    voiceover_script TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    media_path TEXT,                 -- rendered video / first image
    asset_paths_json TEXT,           -- all generated asset files
    ig_media_id TEXT,                -- Instagram media ID after publish
    reject_reason TEXT,
    created_at TEXT NOT NULL,
    approved_at TEXT,
    published_at TEXT
);

CREATE TABLE IF NOT EXISTS analytics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES posts(id),
    fetched_at TEXT NOT NULL,
    views INTEGER DEFAULT 0,
    likes INTEGER DEFAULT 0,
    comments INTEGER DEFAULT 0,
    shares INTEGER DEFAULT 0,
    saves INTEGER DEFAULT 0,
    reach INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS strategy_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    note TEXT NOT NULL               -- learning-loop guidance fed to the brain
);
"""


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Database:
    def __init__(self, path: Path):
        self.conn = sqlite3.connect(path)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(SCHEMA)

    def close(self) -> None:
        self.conn.close()

    # -- posts ---------------------------------------------------------------

    def insert_post(self, **fields: Any) -> int:
        fields.setdefault("created_at", utcnow())
        cols = ", ".join(fields)
        marks = ", ".join("?" for _ in fields)
        cur = self.conn.execute(
            f"INSERT INTO posts ({cols}) VALUES ({marks})", list(fields.values())
        )
        self.conn.commit()
        return cur.lastrowid

    def update_post(self, post_id: int, **fields: Any) -> None:
        sets = ", ".join(f"{k} = ?" for k in fields)
        self.conn.execute(
            f"UPDATE posts SET {sets} WHERE id = ?", [*fields.values(), post_id]
        )
        self.conn.commit()

    def get_post(self, post_id: int) -> sqlite3.Row | None:
        return self.conn.execute(
            "SELECT * FROM posts WHERE id = ?", (post_id,)
        ).fetchone()

    def posts_by_status(self, status: str) -> list[sqlite3.Row]:
        return self.conn.execute(
            "SELECT * FROM posts WHERE status = ? ORDER BY created_at", (status,)
        ).fetchall()

    def recent_topics(self, limit: int = 40) -> list[str]:
        rows = self.conn.execute(
            "SELECT DISTINCT topic FROM posts ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
        return [r["topic"] for r in rows]

    def set_status(self, post_id: int, status: str, **extra: Any) -> None:
        if status == "approved":
            extra.setdefault("approved_at", utcnow())
        if status == "published":
            extra.setdefault("published_at", utcnow())
        self.update_post(post_id, status=status, **extra)

    # -- analytics -----------------------------------------------------------

    def insert_analytics(self, post_id: int, metrics: dict[str, int]) -> None:
        self.conn.execute(
            "INSERT INTO analytics (post_id, fetched_at, views, likes, comments,"
            " shares, saves, reach) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                post_id,
                utcnow(),
                metrics.get("views", 0),
                metrics.get("likes", 0),
                metrics.get("comments", 0),
                metrics.get("shares", 0),
                metrics.get("saves", 0),
                metrics.get("reach", 0),
            ),
        )
        self.conn.commit()

    def performance_rows(self, since_iso: str) -> list[dict[str, Any]]:
        """Latest analytics snapshot per published post since a date."""
        rows = self.conn.execute(
            """
            SELECT p.id, p.lang, p.format, p.pillar, p.topic, p.hook,
                   a.views, a.likes, a.comments, a.shares, a.saves, a.reach
            FROM posts p
            JOIN analytics a ON a.post_id = p.id
            WHERE p.published_at >= ?
              AND a.id = (SELECT MAX(id) FROM analytics WHERE post_id = p.id)
            ORDER BY a.views DESC
            """,
            (since_iso,),
        ).fetchall()
        return [dict(r) for r in rows]

    # -- strategy ------------------------------------------------------------

    def add_strategy_note(self, note: str) -> None:
        self.conn.execute(
            "INSERT INTO strategy_notes (created_at, note) VALUES (?, ?)",
            (utcnow(), note),
        )
        self.conn.commit()

    def latest_strategy_note(self) -> str | None:
        row = self.conn.execute(
            "SELECT note FROM strategy_notes ORDER BY id DESC LIMIT 1"
        ).fetchone()
        return row["note"] if row else None


def slides_from_row(row: sqlite3.Row) -> list[dict[str, str]]:
    return json.loads(row["slides_json"])
