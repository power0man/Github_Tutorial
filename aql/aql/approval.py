"""Telegram approval flow: preview + approve/reject/regenerate buttons.

Sending previews uses the plain Bot HTTP API (no SDK needed), so `generate`
works even where python-telegram-bot is unavailable. The long-running button
handler (`aql bot`) imports the SDK lazily.
"""

import json
from pathlib import Path

import requests

from .config import Settings
from .db import Database

LANG_NAMES = {"ar": "🇸🇦 عربي", "en": "🇬🇧 English"}


def _preview_caption(row) -> str:
    hashtags = " ".join(f"#{h}" for h in json.loads(row["hashtags"]))
    return (
        f"📦 #{row['id']} · {LANG_NAMES.get(row['lang'], row['lang'])} · {row['format']}\n"
        f"🎯 {row['topic']}\n\n"
        f"{row['caption']}\n\n{hashtags}"
    )[:1024]


def _keyboard(post_id: int) -> str:
    return json.dumps(
        {
            "inline_keyboard": [
                [
                    {"text": "✅ موافق", "callback_data": f"approve:{post_id}"},
                    {"text": "❌ رفض", "callback_data": f"reject:{post_id}"},
                    {"text": "🔄 إعادة توليد", "callback_data": f"regen:{post_id}"},
                ]
            ]
        }
    )


def send_for_approval(settings: Settings, db: Database, post_id: int) -> None:
    """Push a rendered post to Telegram with approval buttons."""
    row = db.get_post(post_id)
    if row is None:
        return
    if settings.dry_run:
        print(f"[approval] dry-run: would send post #{post_id} for approval")
        db.set_status(post_id, "pending_approval")
        return

    token = settings.require_secret("TELEGRAM_BOT_TOKEN")
    chat_id = settings.require_secret("TELEGRAM_CHAT_ID")
    media_path = Path(row["media_path"]) if row["media_path"] else None
    caption = _preview_caption(row)
    markup = _keyboard(post_id)

    base = f"https://api.telegram.org/bot{token}"
    if media_path and media_path.suffix == ".mp4":
        with open(media_path, "rb") as f:
            resp = requests.post(
                f"{base}/sendVideo",
                data={"chat_id": chat_id, "caption": caption, "reply_markup": markup},
                files={"video": f},
                timeout=300,
            )
    elif media_path:
        with open(media_path, "rb") as f:
            resp = requests.post(
                f"{base}/sendPhoto",
                data={"chat_id": chat_id, "caption": caption, "reply_markup": markup},
                files={"photo": f},
                timeout=300,
            )
    else:
        resp = requests.post(
            f"{base}/sendMessage",
            data={"chat_id": chat_id, "text": caption, "reply_markup": markup},
            timeout=60,
        )
    resp.raise_for_status()
    db.set_status(post_id, "pending_approval")


def send_text(settings: Settings, text: str) -> None:
    """Send a plain notification (reports, alerts) to the owner."""
    if settings.dry_run:
        print(f"[telegram] {text}")
        return
    token = settings.require_secret("TELEGRAM_BOT_TOKEN")
    chat_id = settings.require_secret("TELEGRAM_CHAT_ID")
    requests.post(
        f"https://api.telegram.org/bot{token}/sendMessage",
        data={"chat_id": chat_id, "text": text},
        timeout=60,
    ).raise_for_status()


def run_bot(settings: Settings) -> None:
    """Long-running approval bot (python-telegram-bot polling)."""
    from telegram import Update
    from telegram.ext import Application, CallbackQueryHandler, ContextTypes

    async def on_button(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        query = update.callback_query
        await query.answer()
        action, _, post_id_str = query.data.partition(":")
        post_id = int(post_id_str)

        db = Database(settings.db_file)
        try:
            row = db.get_post(post_id)
            if row is None:
                await query.edit_message_caption(caption="⚠️ منشور غير موجود")
                return

            if action == "approve":
                db.set_status(post_id, "approved")
                note = f"✅ تمت الموافقة على #{post_id} — سينشر في أقرب وقت مجدول"
            elif action == "reject":
                db.set_status(post_id, "rejected", reject_reason="rejected via telegram")
                note = f"❌ تم رفض #{post_id}"
            else:  # regen — reject and flag; next generate cycle produces a new idea
                db.set_status(post_id, "rejected", reject_reason="regenerate requested")
                note = f"🔄 سيُعاد توليد فكرة بديلة عن #{post_id} في الدورة القادمة"

            original = query.message.caption or query.message.text or ""
            new_text = f"{original}\n\n{note}"
            if query.message.caption is not None:
                await query.edit_message_caption(caption=new_text[:1024])
            else:
                await query.edit_message_text(text=new_text[:4096])
        finally:
            db.close()

    token = settings.require_secret("TELEGRAM_BOT_TOKEN")
    app = Application.builder().token(token).build()
    app.add_handler(CallbackQueryHandler(on_button))
    print("[approval] bot polling — press Ctrl+C to stop")
    app.run_polling()
