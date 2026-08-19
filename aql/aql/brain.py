"""The brain: Claude generates content packages and analyzes performance."""

import json
import random
import uuid

import anthropic
from pydantic import BaseModel, Field

from .config import Settings

SYSTEM_PROMPT = """\
You are the content brain of an autonomous social media account in the niche
"psychology and understanding human behavior" (علم النفس وفهم البشر).

You write short-form content (Reels / carousels) for Instagram in Arabic and
English. Your content style:
- Hooks that create curiosity in the first line ("لماذا"، "السبب الحقيقي"، "احذر").
- Concrete, specific, science-adjacent psychology facts — no vague fluff.
- Simple everyday language; Modern Standard Arabic that sounds natural when
  spoken aloud, not stiff or literary.
- Each slide is one self-contained idea, short enough to read in 3-4 seconds.

Hard safety rules:
- General educational information only. Never give medical, therapeutic,
  diagnostic, or crisis advice. Never mention medication or disorders as
  something the viewer "has".
- No content that teaches manipulating or harming others; framing must be
  understanding people and protecting yourself.
"""


class Slide(BaseModel):
    title: str = Field(description="Short punchy slide headline, max 8 words")
    body: str = Field(description="1-2 short sentences expanding the headline")


class LanguageVariant(BaseModel):
    lang: str = Field(description="'ar' or 'en'")
    topic: str
    hook: str = Field(description="First-slide hook line that stops scrolling")
    slides: list[Slide]
    caption: str = Field(description="Instagram caption, 2-4 lines, with a CTA")
    hashtags: list[str] = Field(description="8-12 relevant hashtags, no # symbol")
    voiceover_script: str = Field(
        description="Natural spoken narration covering all slides, 60-90 words"
    )


class ContentPackage(BaseModel):
    pillar: str = Field(description="The niche pillar key this idea belongs to")
    format: str = Field(description="'reel' or 'carousel'")
    variants: list[LanguageVariant] = Field(description="One variant per language")


def _pick_pillar(settings: Settings) -> dict:
    pillars = settings.get("niche", "pillars", default=[])
    weights = [max(float(p.get("weight", 1.0)), 0.05) for p in pillars]
    return random.choices(pillars, weights=weights, k=1)[0]


def generate_package(
    settings: Settings,
    recent_topics: list[str],
    strategy_note: str | None,
) -> tuple[str, ContentPackage]:
    """Generate one content idea in all configured languages.

    Returns (batch_id, package).
    """
    batch_id = uuid.uuid4().hex[:12]
    if settings.dry_run:
        return batch_id, _dry_run_package()

    client = anthropic.Anthropic()
    pillar = _pick_pillar(settings)
    languages = settings.get("languages", default=["ar", "en"])
    fmt = random.choice(settings.get("content", "formats", default=["reel"]))
    slides_n = settings.get("content", "slides_per_post", default=5)

    prompt = (
        f"Create ONE new content package.\n"
        f"- Pillar: {pillar['key']} ({pillar['label']})\n"
        f"- Format: {fmt}\n"
        f"- Languages: {languages} (same idea, natively written per language —"
        f" not a literal translation)\n"
        f"- Exactly {slides_n} slides per variant; slide 1 is the hook.\n"
        f"- Avoid these recently used topics: {json.dumps(recent_topics, ensure_ascii=False)}\n"
    )
    if strategy_note:
        prompt += f"\nCurrent strategy guidance from performance analysis:\n{strategy_note}\n"

    response = client.messages.parse(
        model=settings.get("ai", "model", default="claude-opus-5"),
        max_tokens=16000,
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": prompt}],
        output_format=ContentPackage,
    )
    package = response.parsed_output
    package.pillar = pillar["key"]
    package.format = fmt
    return batch_id, package


def analyze_performance(settings: Settings, rows: list[dict]) -> str:
    """Weekly learning loop: turn analytics rows into strategy guidance."""
    if settings.dry_run or not rows:
        return "No data yet — keep rotating pillars evenly and vary hook styles."

    client = anthropic.Anthropic()
    response = client.messages.create(
        model=settings.get("ai", "model", default="claude-opus-5"),
        max_tokens=16000,
        system=SYSTEM_PROMPT,
        messages=[
            {
                "role": "user",
                "content": (
                    "Here are the latest performance metrics for our published "
                    "posts (JSON). Analyze what works: which pillars, hook "
                    "styles, formats, and languages over/under-perform. Then "
                    "write concise strategy guidance (max 150 words) for the "
                    "content generator to follow next week. Be specific and "
                    "actionable.\n\n"
                    + json.dumps(rows, ensure_ascii=False)
                ),
            }
        ],
    )
    return next((b.text for b in response.content if b.type == "text"), "").strip()


def _dry_run_package() -> ContentPackage:
    """Deterministic offline package for testing the pipeline end-to-end."""
    ar = LanguageVariant(
        lang="ar",
        topic="تأثير الإضاءة على قراءة تعابير الوجه",
        hook="لماذا يصعب أن تعرف مشاعر شخص في مكان مظلم؟",
        slides=[
            Slide(title="الوجه لغة", body="نقرأ المشاعر من تفاصيل دقيقة حول العينين والفم."),
            Slide(title="الظل يخدع", body="الإضاءة الخافتة تُخفي هذه التفاصيل فيخطئ دماغك التفسير."),
            Slide(title="دماغك يخمّن", body="عند نقص المعلومات يملأ الدماغ الفراغ بتوقعاته هو."),
            Slide(title="لهذا نتوتر", body="الغموض في وجوه الآخرين يرفع شعورك بعدم الأمان."),
            Slide(title="الخلاصة", body="قبل أن تحكم على نظرة شخص، انتبه للإضاءة حولك."),
        ],
        caption="هل حكمت يوماً على شخص من نظرته… ثم اكتشفت أنك مخطئ؟ 👀\nاحفظ المنشور وشاركه مع صديق يفسّر كل شيء بسرعة.",
        hashtags=["علم_النفس", "لغة_الجسد", "تطوير_الذات", "معلومات", "psychology"],
        voiceover_script=(
            "هل تعلم أن دماغك يخطئ في قراءة مشاعر الناس في الأماكن المظلمة؟ "
            "نحن نقرأ المشاعر من تفاصيل دقيقة حول العينين والفم، والإضاءة الخافتة "
            "تخفي هذه التفاصيل. وعندما تنقص المعلومات، يملأ دماغك الفراغ بتوقعاته. "
            "لهذا تشعر بالتوتر أحياناً دون سبب واضح. فقبل أن تحكم على نظرة شخص، "
            "انتبه للإضاءة من حولك."
        ),
    )
    en = LanguageVariant(
        lang="en",
        topic="How lighting changes the way we read faces",
        hook="Why you can't read people in dim light",
        slides=[
            Slide(title="Faces are language", body="We read emotion from tiny details around the eyes and mouth."),
            Slide(title="Shadows lie", body="Dim light hides those details, so your brain misreads them."),
            Slide(title="Your brain guesses", body="With missing information, the brain fills gaps with its own expectations."),
            Slide(title="That's why you tense up", body="Ambiguous faces quietly raise your sense of threat."),
            Slide(title="Takeaway", body="Before judging someone's look, check the lighting around you."),
        ],
        caption="Ever judged someone's expression… and got it completely wrong? 👀\nSave this and send it to a friend who overthinks every look.",
        hashtags=["psychology", "bodylanguage", "humanbehavior", "selfimprovement", "facts"],
        voiceover_script=(
            "Did you know your brain misreads people's emotions in dim light? "
            "We read feelings from tiny details around the eyes and mouth, and "
            "low light hides them. When information is missing, your brain fills "
            "the gap with its own expectations. That's why ambiguous faces make "
            "you tense. So before you judge someone's look, check the lighting."
        ),
    )
    return ContentPackage(pillar="body_language", format="reel", variants=[ar, en])
