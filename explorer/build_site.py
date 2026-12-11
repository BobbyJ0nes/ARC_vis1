#!/usr/bin/env python3
"""ARC / Fieldnotes -- reproducible static site exporter.

Turns the local read-only explorer API into a self-contained GitHub Pages
build.  It reuses ``explorer/server.py`` *read-only* (``build_catalog`` and
``build_event``) and never modifies the original databases or application source files.

What it produces (default ``<repo>/docs``)::

    index.html styles.css app.js visuals.js theme.css theme.js favicon.svg
    site-config.js                     window.ARC_CONFIG={mode:"static"};
    .nojekyll
    data/health.json                   {"ok": true}
    data/catalog.json                  server.build_catalog()
    data/event/catches/<id>.json       one per catch (57)
    data/event/lbw/<id>.json           one per delivery (68)
    data/build-info.json               counts + site size + explanation
    media/catch-videos/<stem>.mp4
    media/lbw-videos/<stem>.mp4

Videos are re-encoded to web-friendly H.264/AAC MP4 (see ``VIDEO_PROFILE``).
Transcodes are cached in a manifest kept *outside* the published directory so
incremental rebuilds are cheap.  ``--skip-videos`` performs a fast data/UI-only
rebuild that keeps whatever media already exists.

Standard library only.  ``imageio_ffmpeg`` is used opportunistically to locate
an ffmpeg binary when ``--ffmpeg`` is not supplied.
"""

from __future__ import annotations

import argparse
import copy
import json
import os
import shutil
import subprocess
import sys
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path

EXPLORER_DIR = Path(__file__).resolve().parent
REPO_ROOT = EXPLORER_DIR.parent
if str(EXPLORER_DIR) not in sys.path:
    sys.path.insert(0, str(EXPLORER_DIR))

import server  # noqa: E402  (path set up above)

DATA_ROOT = server.DATA_ROOT
STATIC_DIR = server.STATIC_DIR
DEFAULT_OUTPUT = REPO_ROOT / "docs"
DEFAULT_CACHE = REPO_ROOT / ".build-cache" / "media-manifest.json"

# Top-level app assets copied verbatim into the published directory.
STATIC_SUFFIXES = {".html", ".css", ".js", ".svg"}
# The closer pages. Their source is the top-level folder of the same name; docs/<name>/ is a copy.
PIECES = ("needle", "bench", "pitch", "rc")
PIECE_SUFFIXES = {".html", ".css", ".js"}
PIECE_SKIP_DIRS = {"tests", "shots", "tools", "bin"}

# Public metadata keys allowed to leave the machine.  Call transcripts,
# session ids, delivery ids, tag identifiers and video columns stay private.
META_ALLOWED = (
    "label",
    "label_source",
    "session_type",
    "notes",
    "speed_mph",
    "release_index",
    "bounce_index",
    "contact_index",
)

# Bump when the encode parameters change so cached outputs are invalidated.
VIDEO_PROFILE = (
    "h264:libx264:crf=27:preset=veryfast:fit=1280x720:yuv420p:"
    "faststart:fps=passthrough:audio=aac96k:stripmeta:v1"
)

MAX_SITE_BYTES = 900 * 1024 * 1024  # 900 MiB
MAX_FILE_BYTES = 95 * 1024 * 1024   # 95 MiB

# fit within 1280x720, never upscale, always even dimensions
_SCALE_FILTER = (
    "scale='min(1280,iw)':'min(720,ih)':"
    "force_original_aspect_ratio=decrease:force_divisible_by=2"
)

SITE_CONFIG_JS = 'window.ARC_CONFIG={mode:"static"};\n'

FORBIDDEN_SUFFIXES = {".zip", ".pdf", ".sqlite", ".csv", ".log"}


class BuildError(RuntimeError):
    """A fatal, user-facing build failure."""


# --------------------------------------------------------------------------
# Small path / IO helpers
# --------------------------------------------------------------------------


def _is_within(child: Path, parent: Path) -> bool:
    try:
        child.relative_to(parent)
        return True
    except ValueError:
        return False


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp-{uuid.uuid4().hex[:10]}")
    try:
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def write_json(path: Path, payload) -> None:
    text = json.dumps(
        payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    )
    _atomic_write_text(path, text)


def validate_output(output) -> Path:
    """Reject output locations that would clobber the source tree."""
    resolved = Path(output).resolve()
    repo = REPO_ROOT.resolve()
    data = DATA_ROOT.resolve()
    static = STATIC_DIR.resolve()
    if resolved == repo:
        raise BuildError("output must not be the repository root")
    if resolved == data or _is_within(resolved, data):
        raise BuildError("output must not be inside the source data directory")
    if resolved == static or _is_within(resolved, static):
        raise BuildError("output must not be inside the source static directory")
    return resolved


def dir_size_and_largest(root: Path):
    """Return ``(total_bytes, file_count, (largest_bytes, largest_path))``."""
    total = 0
    files = 0
    largest = (0, None)
    for dirpath, _dirnames, filenames in os.walk(root):
        for name in filenames:
            path = Path(dirpath) / name
            try:
                size = path.stat().st_size
            except OSError:
                continue
            total += size
            files += 1
            if size > largest[0]:
                largest = (size, path)
    return total, files, largest


# --------------------------------------------------------------------------
# Data sanitising (never mutate the lru-cached server objects)
# --------------------------------------------------------------------------


def media_output_rel(url: str):
    """Map an API ``/media/<folder>/<file>`` URL to a relative MP4 path.

    Returns ``(folder, original_filename, "media/<folder>/<stem>.mp4")``.
    ``.webm`` app recordings are therefore converted to ``.mp4``.
    """
    prefix = "/media/"
    if not isinstance(url, str) or not url.startswith(prefix):
        raise BuildError(f"unexpected media url: {url!r}")
    rel = url[len(prefix):]
    parts = rel.split("/")
    if len(parts) != 2 or not all(parts):
        raise BuildError(f"unexpected media url: {url!r}")
    folder, filename = parts
    if folder not in server.MEDIA_FOLDERS:
        raise BuildError(f"unknown media folder in url: {url!r}")
    suffix = Path(filename).suffix.lower()
    if suffix not in server.VIDEO_EXTS:
        raise BuildError(f"unsupported media extension in url: {url!r}")
    stem = Path(filename).stem
    return folder, filename, f"media/{folder}/{stem}.mp4"


def sanitize_meta(meta) -> dict:
    """Keep only display-relevant metadata keys."""
    if not isinstance(meta, dict):
        return {}
    return {key: meta[key] for key in META_ALLOWED if key in meta}


def sanitize_event(event) -> dict:
    """Copy a cached event, strip private metadata, relativise videos.

    Only ``meta`` and ``videos`` are mutated, so those are deep-copied; the
    large read-only arrays (``samples``, ``markers``, ``quality``) are shared
    with the lru-cached server object.  Nothing here mutates the original.
    """
    out = dict(event)
    out["meta"] = copy.deepcopy(sanitize_meta(event.get("meta")))
    videos = []
    for video in event.get("videos", []):
        cloned = copy.deepcopy(video)
        cloned["url"] = media_output_rel(video["url"])[2]
        videos.append(cloned)
    out["videos"] = videos
    return out


# --------------------------------------------------------------------------
# Video job planning
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class VideoJob:
    folder: str
    source_name: str
    source_rel: str
    source_path: Path
    output_rel: str
    output_path: Path


def plan_video_jobs(raw_events: dict, data_root: Path, output_dir: Path):
    """Deduplicated ``output_rel -> VideoJob`` map from every event's videos.

    ``raw_events`` must be the unmodified ``server.build_event`` payloads (the
    original ``/media/...`` URLs), because the original filename extension is
    needed to locate the source ``.webm``/``.mp4`` file.
    """
    jobs: dict = {}
    output_sources: dict = {}
    for dataset in ("catches", "lbw"):
        for event in raw_events[dataset]:
            for video in event.get("videos", []):
                folder, filename, output_rel = media_output_rel(video["url"])
                source_rel = f"{folder}/{filename}"
                prior = output_sources.get(output_rel)
                if prior is not None and prior != source_rel:
                    raise BuildError(
                        f"media name collision: {output_rel!r} from "
                        f"{prior!r} and {source_rel!r}"
                    )
                output_sources[output_rel] = source_rel
                if output_rel in jobs:
                    continue
                jobs[output_rel] = VideoJob(
                    folder=folder,
                    source_name=filename,
                    source_rel=source_rel,
                    source_path=Path(data_root) / folder / filename,
                    output_rel=output_rel,
                    output_path=Path(output_dir) / output_rel,
                )
    return jobs


# --------------------------------------------------------------------------
# ffmpeg
# --------------------------------------------------------------------------


def resolve_ffmpeg(explicit=None) -> str:
    """Return an ffmpeg binary path.

    Order: explicit ``--ffmpeg`` -> ``imageio_ffmpeg.get_ffmpeg_exe()`` ->
    ``shutil.which("ffmpeg")``.
    """
    if explicit:
        candidate = Path(explicit)
        if candidate.is_file():
            return str(candidate)
        found = shutil.which(explicit)
        if found:
            return found
        raise BuildError(f"ffmpeg not found at {explicit!r}")
    try:  # optional dependency, never required
        import imageio_ffmpeg  # type: ignore

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).is_file():
            return str(exe)
    except Exception:  # noqa: BLE001 - optional import of any failure
        pass
    found = shutil.which("ffmpeg")
    if found:
        return found
    raise BuildError(
        "ffmpeg not found; pass --ffmpeg /path/to/ffmpeg or install imageio_ffmpeg"
    )


def build_ffmpeg_command(ffmpeg: str, source: Path, tmp_output: Path) -> list:
    """Web-friendly H.264/AAC encode.  No trimming, no forced frame rate."""
    command = [
        str(ffmpeg),
        "-nostdin",
        "-y",
        "-hide_banner",
        "-loglevel", "error",
        # Limit decoder/filter threads as well as the encoder. FFmpeg otherwise
        # creates one full CPU-sized pool per clip and oversubscribes Windows.
        "-threads", "1",
        "-filter_threads", "1",
        "-filter_complex_threads", "1",
        "-i", str(source),
        "-map", "0:v:0",
        "-map", "0:a?",
        "-c:v", "libx264",
        "-crf", "27",
        "-preset", "veryfast",
        "-vf", _SCALE_FILTER,
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "96k",
        "-movflags", "+faststart",
        "-fps_mode", "passthrough",
        "-threads", "2",
        "-map_metadata", "-1",
        "-map_chapters", "-1",
        str(tmp_output),
    ]
    if source.suffix.lower() == ".webm":
        # MediaRecorder WebM is variable-frame-rate. Preserve its millisecond
        # timestamp grid rather than snapping frames to its nominal 60fps rate.
        command[-1:-1] = ["-enc_time_base:v", "demux"]
    return command


def run_ffmpeg(cmd: list) -> None:
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode != 0:
        tail = proc.stderr.decode("utf-8", "replace")[-2000:].strip()
        raise BuildError(f"ffmpeg failed (exit {proc.returncode}): {tail}")


def transcode(ffmpeg: str, source: Path, output: Path, runner=run_ffmpeg) -> None:
    """Transcode ``source`` to ``output`` via a temp file, atomically."""
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_name(
        f".{output.stem}.tmp-{uuid.uuid4().hex[:10]}{output.suffix}"
    )
    try:
        runner(build_ffmpeg_command(ffmpeg, source, tmp))
        if not tmp.is_file() or tmp.stat().st_size <= 0:
            raise BuildError(
                f"ffmpeg produced no output for {source} (expected {tmp.name})"
            )
        os.replace(tmp, output)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


# --------------------------------------------------------------------------
# Incremental media cache
# --------------------------------------------------------------------------


def load_manifest(path: Path) -> dict:
    if not path.is_file():
        return {"version": 1, "entries": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"version": 1, "entries": {}}
    if not isinstance(data, dict):
        return {"version": 1, "entries": {}}
    data.setdefault("version", 1)
    if not isinstance(data.get("entries"), dict):
        data["entries"] = {}
    return data


def save_manifest(path: Path, manifest: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    write_json(path, manifest)


def source_signature(path: Path):
    stat = path.stat()
    return int(stat.st_size), int(stat.st_mtime_ns)


def is_reusable(entry, job: VideoJob, profile: str) -> bool:
    """True only when source, profile and existing output all still match."""
    if not isinstance(entry, dict):
        return False
    if entry.get("profile") != profile:
        return False
    if entry.get("output_rel") != job.output_rel:
        return False
    if not job.source_path.is_file():
        return False
    try:
        size, mtime_ns = source_signature(job.source_path)
    except OSError:
        return False
    if entry.get("source_size") != size or entry.get("source_mtime_ns") != mtime_ns:
        return False
    if not job.output_path.is_file():
        return False
    try:
        out_size = job.output_path.stat().st_size
    except OSError:
        return False
    return out_size > 0 and out_size == entry.get("output_size")


def ensure_video(job: VideoJob, ffmpeg: str, profile: str, manifest: dict,
                 runner=run_ffmpeg) -> str:
    """Transcode or reuse one clip.  Returns ``"transcoded"`` or ``"reused"``."""
    if job.source_path.suffix.lower() == ".webm":
        profile += ":webm_timebase=demux"
    entries = manifest.setdefault("entries", {})
    entry = entries.get(job.source_rel)
    if is_reusable(entry, job, profile):
        return "reused"
    transcode(ffmpeg, job.source_path, job.output_path, runner=runner)
    size, mtime_ns = source_signature(job.source_path)
    entries[job.source_rel] = {
        "source_rel": job.source_rel,
        "source_size": size,
        "source_mtime_ns": mtime_ns,
        "profile": profile,
        "output_rel": job.output_rel,
        "output_size": job.output_path.stat().st_size,
    }
    return "transcoded"


# --------------------------------------------------------------------------
# Static app files
# --------------------------------------------------------------------------


def piece_files(piece: str):
    """The files of one closer page that the browser needs, as (relative path, bytes with LF line ends)."""
    src = REPO_ROOT / piece
    for path in sorted(src.rglob("*")):
        rel = path.relative_to(src)
        if not path.is_file() or path.suffix.lower() not in PIECE_SUFFIXES:
            continue
        if any(part in PIECE_SKIP_DIRS for part in rel.parts[:-1]):
            continue
        yield rel, path.read_bytes().replace(b"\r\n", b"\n")


def copy_pieces(output: Path, check: bool = False) -> int:
    """Publish needle, bench, pitch and rc beside the explorer. With check, only compare and count differences."""
    differ = 0
    for piece in PIECES:
        if not (REPO_ROOT / piece).is_dir():
            continue
        dest = output / piece
        wanted = dict(piece_files(piece))
        have = {p.relative_to(dest) for p in dest.rglob("*") if p.is_file()} if dest.is_dir() else set()
        for rel in sorted(have - set(wanted)):
            differ += 1
            if check:
                print(f"extra in docs: {piece}/{rel.as_posix()}")
            else:
                (dest / rel).unlink()
        for rel, data in wanted.items():
            target = dest / rel
            if target.is_file() and target.read_bytes().replace(b"\r\n", b"\n") == data:
                continue
            differ += 1
            if check:
                print(f"differs from source: {piece}/{rel.as_posix()}")
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
    return differ


def copy_static(output: Path) -> None:
    output.mkdir(parents=True, exist_ok=True)
    for entry in sorted(STATIC_DIR.iterdir()):
        if entry.is_file() and entry.suffix.lower() in STATIC_SUFFIXES:
            shutil.copy2(entry, output / entry.name)
    _atomic_write_text(output / "site-config.js", SITE_CONFIG_JS)
    _atomic_write_text(output / ".nojekyll", "")


# --------------------------------------------------------------------------
# Orchestration
# --------------------------------------------------------------------------


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="build_site.py",
        description="Export the ARC / Fieldnotes explorer as a static site.",
    )
    parser.add_argument(
        "--output",
        default=str(DEFAULT_OUTPUT),
        help=f"published directory (default: {DEFAULT_OUTPUT})",
    )
    parser.add_argument(
        "--jobs", type=int, default=4, help="parallel transcode jobs (max 4)"
    )
    parser.add_argument(
        "--ffmpeg", default=None, help="explicit path to the ffmpeg binary"
    )
    parser.add_argument(
        "--skip-videos",
        action="store_true",
        help="fast data/UI-only rebuild using existing exported media",
    )
    parser.add_argument(
        "--app-only",
        action="store_true",
        help="republish the app and the closer pages only; needs no database, leaves data and media alone",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="with --app-only: change nothing, exit 1 if docs/ differs from the sources",
    )
    parser.add_argument(
        "--cache",
        default=str(DEFAULT_CACHE),
        help=f"media cache manifest (default: {DEFAULT_CACHE})",
    )
    return parser


def run(argv=None) -> int:
    args = _build_parser().parse_args(argv)
    output = validate_output(args.output)
    jobs = max(1, min(int(args.jobs), 4))

    output.mkdir(parents=True, exist_ok=True)

    if args.app_only:
        differ = copy_pieces(output, check=args.check)
        for entry in sorted(STATIC_DIR.iterdir()):
            if entry.is_file() and entry.suffix.lower() in STATIC_SUFFIXES and entry.name != "site-config.js":
                published = output / entry.name
                if not published.is_file() or published.read_bytes().replace(b"\r\n", b"\n") != entry.read_bytes().replace(b"\r\n", b"\n"):
                    differ += 1
                    if args.check:
                        print(f"differs from source: {entry.name}")
        if args.check:
            print("docs/ matches the sources" if not differ else f"{differ} file(s) in docs/ differ from the sources")
            return 1 if differ else 0
        copy_static(output)
        print(f"republished the app and {len(PIECES)} pages into {output} ({differ} file(s) changed)")
        return 0

    catalog = copy.deepcopy(server.build_catalog())
    raw_events: dict = {}
    for dataset in ("catches", "lbw"):
        raw_events[dataset] = []
        for summary in catalog["events"][dataset]:
            event = server.build_event(dataset, summary["id"])
            if event is None:
                raise BuildError(f"server returned no event for {dataset} {summary['id']}")
            raw_events[dataset].append(event)

    video_jobs = plan_video_jobs(raw_events, DATA_ROOT, output)

    sanitized = {
        dataset: [sanitize_event(event) for event in raw_events[dataset]]
        for dataset in ("catches", "lbw")
    }

    transcoded = 0
    reused = 0
    if args.skip_videos:
        print(f"[build] --skip-videos: leaving {len(video_jobs)} media job(s) untouched")
    else:
        missing = [job.source_rel for job in video_jobs.values()
                   if not job.source_path.is_file()]
        if missing:
            raise BuildError(
                "missing source video(s): " + ", ".join(sorted(missing)[:5])
            )
        ffmpeg = resolve_ffmpeg(args.ffmpeg)
        cache_path = Path(args.cache)
        manifest = load_manifest(cache_path)
        manifest["profile"] = VIDEO_PROFILE
        print(
            f"[build] media: {len(video_jobs)} job(s), {jobs} worker(s), "
            f"ffmpeg={ffmpeg}"
        )
        with ThreadPoolExecutor(max_workers=jobs) as pool:
            futures = {
                pool.submit(ensure_video, job, ffmpeg, VIDEO_PROFILE, manifest): job
                for job in video_jobs.values()
            }
            for future in as_completed(futures):
                job = futures[future]
                status = future.result()  # propagates failures -> fail build
                if status == "reused":
                    reused += 1
                    print(f"[video] reused    {job.output_rel}", flush=True)
                else:
                    transcoded += 1
                    size = job.output_path.stat().st_size if job.output_path.is_file() else 0
                    print(
                        f"[video] transcoded {job.output_rel} ({size} bytes)",
                        flush=True,
                    )
                if (transcoded + reused) % 20 == 0:
                    save_manifest(cache_path, {**manifest, "entries": dict(manifest["entries"])})
        save_manifest(cache_path, manifest)

    # -- data --------------------------------------------------------------
    write_json(output / "data" / "health.json", {"ok": True})
    write_json(output / "data" / "catalog.json", catalog)
    for dataset in ("catches", "lbw"):
        for event in sanitized[dataset]:
            write_json(
                output / "data" / "event" / dataset / f"{event['id']}.json", event
            )

    # -- static app and the closer pages -------------------------------------
    copy_static(output)
    copy_pieces(output)

    counts = {
        "datasets": len(sanitized),
        "events": sum(len(events) for events in sanitized.values()),
        "eventsByDataset": {ds: len(events) for ds, events in sanitized.items()},
        "videos": len(video_jobs),
        "videoJobs": len(video_jobs),
        "transcoded": transcoded,
        "reused": reused,
        "skippedVideos": bool(args.skip_videos),
    }

    total, file_count, largest = dir_size_and_largest(output)
    build_info = {
        "mode": "static",
        "exporter": "explorer/build_site.py",
        "counts": counts,
        "siteSizeBytes": total,
        "limits": {
            "maxSiteBytes": MAX_SITE_BYTES,
            "maxFileBytes": MAX_FILE_BYTES,
        },
        "videoProfile": VIDEO_PROFILE,
        "webmTimestampPolicy": "Retain the demuxer time base for variable-frame-rate app recordings.",
        "previewExplanation": (
            "Static export of the ARC / Fieldnotes training explorer. It carries "
            "the same derived catalog and per-event data as the local server, "
            "with video URLs rewritten to relative media paths. Clips are "
            "re-encoded to web-friendly H.264/AAC MP4; no original data is "
            "modified and no test-set data is included."
        ),
    }
    write_json(output / "data" / "build-info.json", build_info)

    total, file_count, largest = dir_size_and_largest(output)
    if largest[0] > MAX_FILE_BYTES:
        raise BuildError(
            f"file exceeds 95 MiB: {largest[1]} ({largest[0]} bytes)"
        )
    if total > MAX_SITE_BYTES:
        raise BuildError(f"site exceeds 900 MiB: {total} bytes")

    print(
        f"[build] events: {counts['events']} "
        f"(catches {counts['eventsByDataset']['catches']}, "
        f"lbw {counts['eventsByDataset']['lbw']})"
    )
    if not args.skip_videos:
        print(f"[build] media: {transcoded} transcoded, {reused} reused")
    print(
        f"[build] site: {total / 1048576.0:.1f} MiB across {file_count} files "
        f"-> {output}"
    )
    return 0


def main(argv=None) -> int:
    try:
        return run(argv)
    except BuildError as exc:
        print(f"build failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
