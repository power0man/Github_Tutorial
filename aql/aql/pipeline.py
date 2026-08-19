"""Pipeline orchestrator: idea -> assets -> video -> approval -> publish."""

import json
from datetime import datetime, timedelta, timezone

from . import analytics as analytics_mod
from . import approval, brain, publisher, video
from .assets import render_slides, synthesize_voiceover
from .config import Settings
from .db import Database


def generate_batch(settings: Settings, db: Database) -> list[int]:
    """Generate one content package (all languages), render it, queue approval."""
    batch_id, package = brain.generate_package(
        settings,
        recent_topics=db.recent_topics(),
        strategy_note=db.latest_strategy_note(),
    )
    post_ids: list[int] = []

    for variant in package.variants:
        slides = [s.model_dump() for s in variant.slides]
        post_id = db.insert_post(
            batch_id=batch_id,
            lang=variant.lang,
            format=package.format,
            pillar=package.pillar,
            topic=variant.topic,
            hook=variant.hook,
            slides_json=json.dumps(slides, ensure_ascii=False),
            caption=variant.caption,
            hashtags=json.dumps(variant.hashtags, ensure_ascii=False),
            voiceover_script=variant.voiceover_script,
            status="draft",
        )
        post_dir = settings.media_dir / f"{batch_id}_{variant.lang}"

        slide_paths = render_slides(settings, post_dir, variant.lang, variant.topic, slides)
        asset_paths = [str(p) for p in slide_paths]
        media_path = str(slide_paths[0])

        if package.format == "reel":
            voice = synthesize_voiceover(settings, post_dir, variant.lang, variant.voiceover_script)
            if voice:
                asset_paths.append(str(voice))
            if video.ffmpeg_available():
                reel_path = video.assemble_reel(
                    settings, post_dir / f"reel_{variant.lang}.mp4", slide_paths, voice
                )
                asset_paths.append(str(reel_path))
                media_path = str(reel_path)
            else:
                print("[pipeline] ffmpeg missing — keeping slides only, no video render")

        db.update_post(
            post_id,
            media_path=media_path,
            asset_paths_json=json.dumps(asset_paths),
        )

        if settings.get("autopilot", default=False):
            db.set_status(post_id, "approved")
            print(f"[pipeline] autopilot: #{post_id} auto-approved")
        else:
            approval.send_for_approval(settings, db, post_id)
        post_ids.append(post_id)

    print(f"[pipeline] batch {batch_id}: created posts {post_ids}")
    return post_ids


def publish_approved(settings: Settings, db: Database, force: bool = False) -> int:
    return publisher.publish_due_posts(settings, db, force=force)


def collect_analytics(settings: Settings, db: Database) -> int:
    return analytics_mod.collect(settings, db)


def weekly_report(settings: Settings, db: Database) -> str:
    """Learning loop: analyze performance, store guidance, notify the owner."""
    lookback = settings.get("ai", "learning_lookback_days", default=28)
    since = (datetime.now(timezone.utc) - timedelta(days=lookback)).isoformat(
        timespec="seconds"
    )
    rows = db.performance_rows(since)
    guidance = brain.analyze_performance(settings, rows)
    db.add_strategy_note(guidance)

    top = rows[:3]
    top_lines = "\n".join(
        f"• {r['topic']} ({r['lang']}) — {r['views']} views" for r in top
    ) or "لا توجد منشورات منشورة بعد"
    report = (
        "📊 تقرير الأداء الأسبوعي\n\n"
        f"منشورات ضمن الفترة: {len(rows)}\n"
        f"الأفضل أداءً:\n{top_lines}\n\n"
        f"🧭 توجيه الاستراتيجية القادم:\n{guidance}"
    )
    approval.send_text(settings, report)
    return report
