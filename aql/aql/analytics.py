"""Analytics collector: pull Instagram insights for published posts."""

import requests

from .config import Settings
from .db import Database
from .publisher import GRAPH

# Metric names per IG media product (Graph API v21 insights).
REEL_METRICS = "plays,likes,comments,shares,saved,reach"
POST_METRICS = "impressions,likes,comments,shares,saved,reach"

METRIC_MAP = {
    "plays": "views",
    "impressions": "views",
    "likes": "likes",
    "comments": "comments",
    "shares": "shares",
    "saved": "saves",
    "reach": "reach",
}


def collect(settings: Settings, db: Database) -> int:
    """Fetch a fresh insights snapshot for every published post."""
    published = db.posts_by_status("published")
    if not published:
        return 0
    if settings.dry_run:
        for row in published:
            db.insert_analytics(row["id"], {"views": 100, "likes": 10, "reach": 90})
        return len(published)

    token = settings.require_secret("IG_ACCESS_TOKEN")
    collected = 0
    for row in published:
        media_id = row["ig_media_id"]
        if not media_id or media_id == "dry-run":
            continue
        metrics = REEL_METRICS if row["format"] == "reel" else POST_METRICS
        try:
            resp = requests.get(
                f"{GRAPH}/{media_id}/insights",
                params={"metric": metrics, "access_token": token},
                timeout=60,
            )
            resp.raise_for_status()
            snapshot: dict[str, int] = {}
            for item in resp.json().get("data", []):
                key = METRIC_MAP.get(item["name"])
                if key and item.get("values"):
                    snapshot[key] = int(item["values"][0].get("value", 0) or 0)
            db.insert_analytics(row["id"], snapshot)
            collected += 1
        except requests.RequestException as exc:
            print(f"[analytics] failed for post #{row['id']}: {exc}")
    return collected
