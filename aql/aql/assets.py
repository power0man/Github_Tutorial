"""Asset factory: slide images (AI or local gradients) and TTS voiceover."""

import math
import random
from pathlib import Path

import requests
from PIL import Image, ImageDraw, ImageFilter, ImageFont, features

from .config import Settings

PROJECT_FONTS = Path(__file__).resolve().parent.parent / "fonts"

FONT_CANDIDATES_AR = [
    str(PROJECT_FONTS / "NotoNaskhArabic-Bold.ttf"),
    str(PROJECT_FONTS / "NotoNaskhArabic-Regular.ttf"),
    "/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf",
    "/System/Library/Fonts/Supplemental/GeezaPro.ttc",
]
FONT_CANDIDATES_EN = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
]


def _load_font(lang: str, size: int, bold: bool = True) -> ImageFont.FreeTypeFont:
    candidates = list(FONT_CANDIDATES_AR if lang == "ar" else FONT_CANDIDATES_EN)
    if lang == "ar" and not bold:
        candidates[0], candidates[1] = candidates[1], candidates[0]
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default(size)


HAS_RAQM = features.check("raqm")


def _direction(lang: str) -> str | None:
    """Raqm shapes and reorders RTL text natively; only hint the direction."""
    return "rtl" if lang == "ar" and HAS_RAQM else None


def _shape_line(line: str, lang: str) -> str:
    """Fallback shaping for a single wrapped line when libraqm is absent."""
    if lang != "ar" or HAS_RAQM:
        return line
    try:
        import arabic_reshaper
        from bidi.algorithm import get_display

        return get_display(arabic_reshaper.reshape(line))
    except ImportError:
        return line


def _wrap(
    draw: ImageDraw.ImageDraw, text: str, lang: str, font, max_width: int
) -> list[str]:
    """Wrap logical-order text; shaping happens per line at draw time."""
    direction = _direction(lang)
    words, lines, current = text.split(), [], ""
    for word in words:
        trial = f"{current} {word}".strip()
        measured = _shape_line(trial, lang)
        if draw.textlength(measured, font=font, direction=direction) <= max_width or not current:
            current = trial
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines


def _gradient_background(width: int, height: int, seed: int) -> Image.Image:
    """Deep two-tone gradient with soft glow orbs — the no-API fallback look."""
    rng = random.Random(seed)
    palettes = [
        ((16, 20, 45), (72, 34, 115)),
        ((10, 32, 40), (14, 92, 110)),
        ((40, 16, 30), (140, 45, 70)),
        ((20, 24, 28), (60, 70, 90)),
    ]
    top, bottom = rng.choice(palettes)
    img = Image.new("RGB", (width, height))
    for y in range(height):
        t = y / height
        img.paste(
            tuple(int(a + (b - a) * t) for a, b in zip(top, bottom)),
            (0, y, width, y + 1),
        )
    glow = Image.new("RGB", (width, height), (0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    for _ in range(3):
        cx, cy = rng.randint(0, width), rng.randint(0, height)
        r = rng.randint(width // 4, width // 2)
        gdraw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(35, 25, 60))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=width // 6))
    return Image.blend(img, Image.composite(glow, img, glow.convert("L")), 0.5)


def _fal_background(settings: Settings, prompt: str, width: int, height: int) -> Image.Image | None:
    key = settings.secret("FAL_KEY")
    if not key or settings.get("images", "provider", default="local") != "fal":
        return None
    model = settings.get("images", "fal_model", default="fal-ai/flux/schnell")
    resp = requests.post(
        f"https://fal.run/{model}",
        headers={"Authorization": f"Key {key}"},
        json={
            "prompt": prompt,
            "image_size": {"width": width, "height": height},
            "num_images": 1,
        },
        timeout=120,
    )
    resp.raise_for_status()
    url = resp.json()["images"][0]["url"]
    image_bytes = requests.get(url, timeout=120).content
    from io import BytesIO

    return Image.open(BytesIO(image_bytes)).convert("RGB").resize((width, height))


def render_slides(
    settings: Settings,
    out_dir: Path,
    lang: str,
    topic: str,
    slides: list[dict],
) -> list[Path]:
    """Render each slide as a 9:16 image with the text baked in."""
    width = settings.get("content", "video", "width", default=1080)
    height = settings.get("content", "video", "height", default=1920)
    out_dir.mkdir(parents=True, exist_ok=True)

    background = None
    if not settings.dry_run:
        try:
            background = _fal_background(
                settings,
                f"Abstract cinematic background for a psychology video about: {topic}. "
                "Dark moody tones, soft light, no text, no people.",
                width,
                height,
            )
        except requests.RequestException as exc:
            print(f"[assets] image API failed, using local background: {exc}")

    paths: list[Path] = []
    title_font = _load_font(lang, 88)
    body_font = _load_font(lang, 56, bold=False)
    counter_font = _load_font("en", 42)

    for i, slide in enumerate(slides):
        img = (background.copy() if background else _gradient_background(width, height, hash(topic) & 0xFFFF))
        # Dark overlay keeps text readable on any background.
        overlay = Image.new("RGB", (width, height), (0, 0, 0))
        img = Image.blend(img, overlay, 0.35)
        draw = ImageDraw.Draw(img)

        max_text_width = int(width * 0.84)
        direction = _direction(lang)
        title_lines = _wrap(draw, slide["title"], lang, title_font, max_text_width)
        body_lines = _wrap(draw, slide["body"], lang, body_font, max_text_width)

        line_heights = [110] * len(title_lines) + [40] + [78] * len(body_lines)
        total = sum(line_heights)
        y = (height - total) // 2

        for line in title_lines:
            shaped = _shape_line(line, lang)
            w = draw.textlength(shaped, font=title_font, direction=direction)
            draw.text(((width - w) / 2, y), shaped, font=title_font,
                      fill=(255, 255, 255), direction=direction)
            y += 110
        y += 40
        for line in body_lines:
            shaped = _shape_line(line, lang)
            w = draw.textlength(shaped, font=body_font, direction=direction)
            draw.text(((width - w) / 2, y), shaped, font=body_font,
                      fill=(220, 222, 235), direction=direction)
            y += 78

        counter = f"{i + 1} / {len(slides)}"
        w = draw.textlength(counter, font=counter_font)
        draw.text(((width - w) / 2, height - 140), counter, font=counter_font, fill=(160, 160, 180))

        path = out_dir / f"slide_{lang}_{i + 1:02d}.jpg"
        img.save(path, quality=90)
        paths.append(path)
    return paths


def synthesize_voiceover(settings: Settings, out_dir: Path, lang: str, script: str) -> Path | None:
    """ElevenLabs TTS. Returns None when unavailable (silent video fallback)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"voiceover_{lang}.mp3"
    key = settings.secret("ELEVENLABS_API_KEY")
    voice_id = settings.get("tts", "voices", lang, default="")

    if settings.dry_run or not key or not voice_id:
        if not settings.dry_run:
            print(f"[assets] TTS skipped for {lang}: missing ELEVENLABS_API_KEY or voice id")
        return None

    resp = requests.post(
        f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}",
        headers={"xi-api-key": key, "Content-Type": "application/json"},
        json={
            "text": script,
            "model_id": settings.get("tts", "model_id", default="eleven_multilingual_v2"),
            "voice_settings": {"stability": 0.45, "similarity_boost": 0.8},
        },
        timeout=300,
    )
    resp.raise_for_status()
    path.write_bytes(resp.content)
    return path
