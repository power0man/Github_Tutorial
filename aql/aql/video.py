"""Video assembler: slide images + optional voiceover -> 9:16 MP4 via FFmpeg."""

import shutil
import subprocess
from pathlib import Path

from .config import Settings


def ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


def assemble_reel(
    settings: Settings,
    out_path: Path,
    slide_paths: list[Path],
    voiceover: Path | None,
) -> Path:
    """Concatenate slides into a video, overlaying the voiceover if present."""
    if not ffmpeg_available():
        raise RuntimeError("ffmpeg not found on PATH — install it to render videos")

    seconds = float(settings.get("content", "video", "seconds_per_slide", default=4.5))
    fps = int(settings.get("content", "video", "fps", default=30))
    out_path.parent.mkdir(parents=True, exist_ok=True)

    concat_file = out_path.with_suffix(".slides.txt")
    lines = []
    for p in slide_paths:
        lines.append(f"file '{p.resolve()}'")
        lines.append(f"duration {seconds}")
    # ffmpeg concat demuxer needs the last file repeated without a duration.
    lines.append(f"file '{slide_paths[-1].resolve()}'")
    concat_file.write_text("\n".join(lines), encoding="utf-8")

    cmd = [
        "ffmpeg", "-y",
        "-f", "concat", "-safe", "0", "-i", str(concat_file),
    ]
    if voiceover is not None:
        cmd += ["-i", str(voiceover)]
    cmd += [
        "-vf", f"fps={fps},format=yuv420p",
        "-c:v", "libx264", "-preset", "medium", "-crf", "20",
    ]
    if voiceover is not None:
        cmd += ["-c:a", "aac", "-b:a", "192k", "-shortest"]
    cmd += [str(out_path)]

    result = subprocess.run(cmd, capture_output=True, text=True)
    concat_file.unlink(missing_ok=True)
    if result.returncode != 0:
        raise RuntimeError(f"ffmpeg failed:\n{result.stderr[-2000:]}")
    return out_path
