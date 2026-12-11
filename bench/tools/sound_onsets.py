#!/usr/bin/env python3
"""sound onsets ~ where the sharp sounds fall in each side-on phone clip.

written by Claude (Fable 5.2) in session with Bobby, 10.12.26. moved into bench/ 11.12.26. not Bobby's code.

why    the crack of a bat and the thud of a pad are how people tell them apart.
       the phone clips carry that sound. this lists it, per delivery, as review evidence.
how    pull mono audio out of each clip, difference it (clicks are broadband), take the
       level in 2 ms hops, keep hops that rise sharply above the 40 ms before them.
limits sound is NOT a prediction input (the challenge allows location + accelerometer only).
       times are mapped to the tracking clock with the supplied clip_start_t_ms, and that
       clock is unverified per clip: delivery 36's clip shows a different ball entirely.

run from the project root (ffmpeg comes with imageio-ffmpeg):
    uv run --with imageio-ffmpeg python bench/tools/sound_onsets.py
writes bench/tools/sound_onsets.json. reads the database and clips; changes neither.
needs the original clips, which are not in the repository: the list it made is kept beside it.
"""
from __future__ import annotations

import argparse
import datetime
import json
import sqlite3
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "explorer"))
from project_paths import training_data_dir  # noqa: E402

RATE = 48000
HOP = 96                 # 2 ms
RISE = 4.0               # a hop must be this many times the median of the 40 ms before it
OVER_FLOOR = 5.0         # and this many times the clip's own noise floor
KEEP = 12                # strongest onsets kept per clip


def find_ffmpeg(explicit: str | None) -> str:
    if explicit:
        return explicit
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception as error:  # noqa: BLE001
        raise SystemExit("no ffmpeg: run with `uv run --with imageio-ffmpeg`, or pass --ffmpeg") from error


def clip_audio(ffmpeg: str, clip: Path) -> np.ndarray:
    raw = subprocess.run(
        [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(clip), "-vn", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"],
        capture_output=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def onsets_in(audio: np.ndarray) -> tuple[float, list[dict]]:
    sharp = np.diff(audio, prepend=audio[0])
    hops = len(sharp) // HOP
    level = np.sqrt(np.mean(sharp[: hops * HOP].reshape(hops, HOP) ** 2, axis=1))
    floor = float(np.median(level)) + 1e-12
    found: list[dict] = []
    for i in np.argsort(-level):
        i = int(i)
        if level[i] < OVER_FLOOR * floor or len(found) >= KEEP:
            break
        if any(abs(i - other["hop"]) <= 4 for other in found):
            continue                                   # within 8 ms of a louder one
        before = float(np.median(level[max(i - 20, 0): max(i - 2, 1)]))
        if level[i] < RISE * before:
            continue                                   # a loud stretch, not an onset
        start = max(i - 1, 0) * HOP
        piece = audio[start: start + int(0.012 * RATE)]
        spectrum = np.abs(np.fft.rfft(piece * np.hanning(len(piece))))
        freqs = np.fft.rfftfreq(len(piece), 1 / RATE)
        j = i
        while j + 1 < hops and level[j + 1] > 0.25 * level[i] and j - i < 100:
            j += 1
        found.append({
            "hop": i,
            "t_s": round(i * HOP / RATE, 4),
            "level": round(float(level[i] / floor), 1),              # times the clip's noise floor
            "centroid_hz": round(float((spectrum * freqs).sum() / (spectrum.sum() + 1e-12))),
            "decay_ms": (j - i + 1) * 2,                             # until it falls under a quarter of its peak
        })
    for item in found:
        del item["hop"]
    return floor, sorted(found, key=lambda item: item["t_s"])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--camera", default="iphone15")
    parser.add_argument("--ffmpeg", default=None)
    parser.add_argument("--output", default=str(ROOT / "bench/tools/sound_onsets.json"))
    args = parser.parse_args()

    data = training_data_dir()
    ffmpeg = find_ffmpeg(args.ffmpeg)
    con = sqlite3.connect((data / "lbw.sqlite").resolve().as_uri() + "?mode=ro", uri=True)
    clips = con.execute(
        "SELECT delivery, file, clip_start_t_ms FROM videos WHERE camera=? AND clip_start_t_ms IS NOT NULL ORDER BY delivery",
        (args.camera,),
    ).fetchall()
    con.close()

    deliveries = {}
    for delivery, file, clip_start in clips:
        audio = clip_audio(ffmpeg, data / file)
        if len(audio) < RATE:
            deliveries[str(delivery)] = {"clip": Path(file).name, "audio": False}
            continue
        floor, found = onsets_in(audio)
        for item in found:
            item["t_ms"] = round(clip_start + item["t_s"] * 1000.0, 1)      # tracking clock, by the supplied mapping
        deliveries[str(delivery)] = {
            "clip": Path(file).name,
            "audio": True,
            "seconds": round(len(audio) / RATE, 2),
            "clip_start_t_ms": clip_start,
            "onsets": found,
        }

    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({
        "made": datetime.date.today().isoformat(),
        "camera": args.camera,
        "what": "sharp sound onsets per side-on clip. review evidence, never a prediction input.",
        "clock": "t_ms uses the supplied clip_start_t_ms. unverified per clip.",
        "rule": {"hop_ms": 2, "rise_over_previous_40ms": RISE, "over_clip_floor": OVER_FLOOR, "kept_per_clip": KEEP},
        "deliveries": deliveries,
    }, indent=1), encoding="utf-8")
    with_sound = sum(1 for d in deliveries.values() if d.get("onsets"))
    print(f"{len(deliveries)} {args.camera} clips read, {with_sound} with at least one sharp onset -> {out.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
