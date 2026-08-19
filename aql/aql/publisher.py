"""Instagram publisher via the official Graph API.

Reels use the resumable binary upload (no public hosting needed).
Carousels require publicly hosted image URLs — configure `publishing.media_base_url`
to a host serving the media dir, otherwise carousels are skipped with a warning.
"""

import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

from .config import Settings
from .db import Database

GRAPH = "https://graph.facebook.com/v21.0"


def _due_now(settings: Settings) -> bool:
    """True when current local time is within 10 minutes after a posting slot."""
    tz = ZoneInfo(settings.get("publishing", "timezone", default="UTC"))
    now = datetime.now(tz)
    for slot in settings.get("publishing", "times", default=[]):
        hour, minute = map(int, slot.split(":"))
        slot_minutes = hour * 60 + minute
        now_minutes = now.hour * 60 + now.minute
        if 0 <= now_minutes - slot_minutes < 10:
            return True
    return False


def _wait_until_ready(token: str, container_id: str, timeout_s: int = 600) -> None:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        status = requests.get(
            f"{GRAPH}/{container_id}",
            params={"fields": "status_code", "access_token": token},
            timeout=60,
        ).json()
        code = status.get("status_code")
        if code == "FINISHED":
            return
        if code == "ERROR":
            raise RuntimeError(f"IG container {container_id} failed: {status}")
        time.sleep(10)
    raise TimeoutError(f"IG container {container_id} not ready after {timeout_s}s")


def _publish_reel(settings: Settings, token: str, ig_user: str, row) -> str:
    video_path = Path(row["media_path"])
    caption = _full_caption(row)

    create = requests.post(
        f"{GRAPH}/{ig_user}/media",
        data={
            "media_type": "REELS",
            "upload_type": "resumable",
            "caption": caption,
            "access_token": token,
        },
        timeout=60,
    )
    create.raise_for_status()
    payload = create.json()
    container_id, upload_uri = payload["id"], payload["uri"]

    size = video_path.stat().st_size
    with open(video_path, "rb") as f:
        upload = requests.post(
            upload_uri,
            headers={
                "Authorization": f"OAuth {token}",
                "offset": "0",
                "file_size": str(size),
            },
            data=f,
            timeout=1800,
        )
    upload.raise_for_status()

    _wait_until_ready(token, container_id)
    publish = requests.post(
        f"{GRAPH}/{ig_user}/media_publish",
        data={"creation_id": container_id, "access_token": token},
        timeout=60,
    )
    publish.raise_for_status()
    return publish.json()["id"]


def _publish_carousel(settings: Settings, token: str, ig_user: str, row) -> str:
    base_url = settings.get("publishing", "media_base_url", default="")
    if not base_url:
        raise RuntimeError(
            "carousel publishing needs publishing.media_base_url (public host "
            "for the media dir) in config.yaml"
        )
    import json as _json

    asset_paths = [Path(p) for p in _json.loads(row["asset_paths_json"] or "[]")]
    image_paths = [p for p in asset_paths if p.suffix in (".jpg", ".png")]
    children = []
    for p in image_paths:
        rel = p.relative_to(settings.media_dir)
        item = requests.post(
            f"{GRAPH}/{ig_user}/media",
            data={
                "image_url": f"{base_url.rstrip('/')}/{rel.as_posix()}",
                "is_carousel_item": "true",
                "access_token": token,
            },
            timeout=120,
        )
        item.raise_for_status()
        children.append(item.json()["id"])

    container = requests.post(
        f"{GRAPH}/{ig_user}/media",
        data={
            "media_type": "CAROUSEL",
            "children": ",".join(children),
            "caption": _full_caption(row),
            "access_token": token,
        },
        timeout=120,
    )
    container.raise_for_status()
    container_id = container.json()["id"]
    _wait_until_ready(token, container_id)
    publish = requests.post(
        f"{GRAPH}/{ig_user}/media_publish",
        data={"creation_id": container_id, "access_token": token},
        timeout=60,
    )
    publish.raise_for_status()
    return publish.json()["id"]


def _full_caption(row) -> str:
    import json as _json

    hashtags = " ".join(f"#{h}" for h in _json.loads(row["hashtags"]))
    return f"{row['caption']}\n.\n.\n{hashtags}"


def publish_due_posts(settings: Settings, db: Database, force: bool = False) -> int:
    """Publish approved posts when a posting slot is due. Returns count."""
    approved = db.posts_by_status("approved")
    if not approved:
        return 0
    if not force and not _due_now(settings):
        print("[publisher] no posting slot due right now")
        return 0

    if settings.dry_run:
        for row in approved:
            print(f"[publisher] dry-run: would publish #{row['id']} ({row['lang']})")
            db.set_status(row["id"], "published", ig_media_id="dry-run")
        return len(approved)

    token = settings.require_secret("IG_ACCESS_TOKEN")
    ig_user = settings.require_secret("IG_USER_ID")
    published = 0
    # One post per slot keeps a natural cadence; oldest approved goes first.
    row = approved[0]
    try:
        if row["format"] == "reel" and row["media_path"]:
            media_id = _publish_reel(settings, token, ig_user, row)
        else:
            media_id = _publish_carousel(settings, token, ig_user, row)
        db.set_status(row["id"], "published", ig_media_id=media_id)
        published += 1
        print(f"[publisher] published #{row['id']} as IG media {media_id}")
    except (requests.RequestException, RuntimeError, TimeoutError) as exc:
        print(f"[publisher] failed to publish #{row['id']}: {exc}")
    return published
