#!/usr/bin/env python3
"""ARC / Fieldnotes -- local, read-only ball-data explorer backend.

Standard library only.  Serves:

  * ``/api/health``                        -- liveness probe
  * ``/api/catalog``                       -- dataset + per-event summaries
  * ``/api/event/<dataset>/<integer-id>``  -- one fully derived event
  * ``/media/<folder>/<file>``             -- video with Range/HEAD support
  * everything else                        -- files under ``explorer/static/``

The two training SQLite databases are opened **read-only** through a
``mode=ro`` URI.  Nothing in this process ever writes to the source data.
Derived catalog and event responses are cached in memory with
``functools.lru_cache``.

Run from any working directory::

    python explorer/server.py
"""

from __future__ import annotations

import functools
import json
import mimetypes
import os
import re
import sqlite3
import sys
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

from project_paths import training_data_dir

# --------------------------------------------------------------------------
# Paths / constants
# --------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_ROOT = training_data_dir()
STATIC_DIR = Path(__file__).resolve().parent / "static"
# The closer pages live beside explorer/ and are served read-only at /needle/, /bench/, /pitch/, /rc/.
PIECE_DIRS = ("needle", "bench", "pitch", "rc")

DATASET_ORDER = ("catches", "lbw")
DATASET_TITLES = {
    "catches": "Catch detection",
    "lbw": "Bat & pad contact",
}
# Per-dataset primary key column and the metadata table name.
DATASET_KEYS = {"catches": "catch", "lbw": "delivery"}
DATASET_TABLES = {"catches": "catches", "lbw": "deliveries"}

# Accelerometer digital rails: at or beyond either rail the axis is saturated.
RAIL_LOW = -2.0
RAIL_HIGH = 1.9921875

# A gap is a positive interval between consecutive samples larger than this.
GAP_MS = 50.0

# Video folders that may be streamed, and the extensions we accept.
MEDIA_FOLDERS = ("catch-videos", "lbw-videos")
VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v", ".ogv", ".ogg"}

# Canonical ordering for labelCounts (unknown labels sorted, unlabelled last).
_LABEL_ORDER = ["catch", "bounce", "unsure", "pad", "batpad", "pad_hit", "defensive"]
_UNLABELLED = "unlabelled"

_ID_RE = re.compile(r"^[0-9]+$")

# Sentinel used by the range parser.
_INVALID_RANGE = object()

_JSON_HEADERS = (
    ("Content-Type", "application/json; charset=utf-8"),
    ("Cache-Control", "no-store"),
    ("X-Content-Type-Options", "nosniff"),
)


# --------------------------------------------------------------------------
# Read-only SQLite helpers
# --------------------------------------------------------------------------


def _db_path(dataset: str) -> Path:
    return (DATA_ROOT / f"{dataset}.sqlite").resolve()


def _connect(dataset: str) -> sqlite3.Connection:
    """Open one of the training databases read-only.

    The ``mode=ro`` URI guarantees SQLite itself refuses every write, so the
    originals can never be modified even by a bug in this server.
    """
    path = _db_path(dataset)
    con = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return con


def _fetchall(dataset: str, sql: str, params=()):
    con = _connect(dataset)
    try:
        return con.execute(sql, params).fetchall()
    finally:
        con.close()


# --------------------------------------------------------------------------
# Derived sample facts
# --------------------------------------------------------------------------


def _axis_clipped(*axes) -> bool:
    for value in axes:
        if value is None:
            continue
        if value <= RAIL_LOW or value >= RAIL_HIGH:
            return True
    return False


def _row_clipped(row) -> bool:
    return _axis_clipped(row["ax"], row["ay"], row["az"])


def _ordered_samples(dataset: str):
    """Return every sample for a dataset in canonical display order.

    LBW is ordered by its original ``idx``.  Catches have no ``idx`` column,
    so they are ordered by ``t_ms`` with a stable implicit-``rowid`` tie break.
    """
    if dataset == "catches":
        return _fetchall(
            dataset,
            "SELECT rowid AS _rid, * FROM samples ORDER BY catch, t_ms, rowid",
        )
    return _fetchall(dataset, "SELECT * FROM samples ORDER BY delivery, idx")


@functools.lru_cache(maxsize=2)
def sample_stats(dataset: str) -> dict:
    """Per-event aggregate sample statistics, computed once and cached.

    Returns ``{event_id: {sampleCount, minT, maxT, invalidCount, clippedCount,
    gapCount, duplicateTimeCount, maxGapMs}}``.
    """
    key = DATASET_KEYS[dataset]
    stats: dict = {}
    seen_times: dict = {}
    prev_id = None
    prev_t = None

    for row in _ordered_samples(dataset):
        event_id = row[key]
        t_ms = row["t_ms"]
        entry = stats.get(event_id)
        if entry is None:
            entry = {
                "sampleCount": 0,
                "minT": t_ms,
                "maxT": t_ms,
                "invalidCount": 0,
                "clippedCount": 0,
                "gapCount": 0,
                "duplicateTimeCount": 0,
                "maxGapMs": 0.0,
            }
            stats[event_id] = entry
            seen_times[event_id] = set()

        entry["sampleCount"] += 1
        if t_ms < entry["minT"]:
            entry["minT"] = t_ms
        if t_ms > entry["maxT"]:
            entry["maxT"] = t_ms
        if row["is_valid_location"] != 1:
            entry["invalidCount"] += 1
        if _row_clipped(row):
            entry["clippedCount"] += 1

        if t_ms in seen_times[event_id]:
            entry["duplicateTimeCount"] += 1
        else:
            seen_times[event_id].add(t_ms)

        if prev_id == event_id and prev_t is not None:
            dt = t_ms - prev_t
            if dt > GAP_MS:
                entry["gapCount"] += 1
            if dt > entry["maxGapMs"]:
                entry["maxGapMs"] = dt

        prev_id = event_id
        prev_t = t_ms

    return stats


@functools.lru_cache(maxsize=2)
def video_counts(dataset: str) -> dict:
    """Number of available video clips per event."""
    if dataset == "catches":
        rows = _fetchall(
            dataset,
            "SELECT catch, "
            "(video_iphone15 IS NOT NULL) + (video_iphone17 IS NOT NULL) "
            "+ (video_pixel IS NOT NULL) AS n FROM catches",
        )
        return {r["catch"]: int(r["n"]) for r in rows}
    rows = _fetchall(dataset, "SELECT delivery, COUNT(*) AS n FROM videos GROUP BY delivery")
    return {r["delivery"]: int(r["n"]) for r in rows}


def _empty_stats() -> dict:
    return {
        "sampleCount": 0,
        "minT": 0.0,
        "maxT": 0.0,
        "invalidCount": 0,
        "clippedCount": 0,
        "gapCount": 0,
        "duplicateTimeCount": 0,
        "maxGapMs": 0.0,
    }


# --------------------------------------------------------------------------
# Catalog
# --------------------------------------------------------------------------


def _metadata_summary_rows(dataset: str):
    if dataset == "catches":
        rows = _fetchall(
            dataset,
            "SELECT catch AS id, label FROM catches ORDER BY catch",
        )
        return [
            {
                "id": r["id"],
                "title": f"Catch {r['id']}",
                "label": r["label"],
                "sessionType": None,
                "note": None,
            }
            for r in rows
        ]
    rows = _fetchall(
        dataset,
        "SELECT delivery AS id, label, session_type, notes FROM deliveries ORDER BY delivery",
    )
    return [
        {
            "id": r["id"],
            "title": f"Delivery {r['id']}",
            "label": r["label"],
            "sessionType": r["session_type"],
            "note": r["notes"],
        }
        for r in rows
    ]


def _ordered_label_counts(counts: dict) -> dict:
    ordered = {}
    for label in _LABEL_ORDER:
        if label in counts:
            ordered[label] = counts[label]
    for label in sorted(counts):
        if label not in ordered and label != _UNLABELLED:
            ordered[label] = counts[label]
    if _UNLABELLED in counts:
        ordered[_UNLABELLED] = counts[_UNLABELLED]
    return ordered


@functools.lru_cache(maxsize=1)
def build_catalog() -> dict:
    datasets = []
    events: dict = {}

    for dataset in DATASET_ORDER:
        meta_rows = _metadata_summary_rows(dataset)
        stats = sample_stats(dataset)
        vids = video_counts(dataset)

        summaries = []
        label_counts: dict = {}
        total_samples = 0

        for meta in meta_rows:
            event_id = meta["id"]
            st = stats.get(event_id, _empty_stats())
            total_samples += st["sampleCount"]

            label = meta["label"]
            bucket = label if label is not None else _UNLABELLED
            label_counts[bucket] = label_counts.get(bucket, 0) + 1

            summaries.append(
                {
                    "id": event_id,
                    "title": meta["title"],
                    "label": label,
                    "sessionType": meta["sessionType"],
                    "note": meta["note"],
                    "sampleCount": st["sampleCount"],
                    "videoCount": vids.get(event_id, 0),
                    "duration": round((st["maxT"] - st["minT"]) / 1000.0, 6),
                    "invalidCount": st["invalidCount"],
                    "clippedCount": st["clippedCount"],
                    "gapCount": st["gapCount"],
                    "duplicateTimeCount": st["duplicateTimeCount"],
                }
            )

        datasets.append(
            {
                "id": dataset,
                "title": DATASET_TITLES[dataset],
                "count": len(meta_rows),
                "sampleCount": total_samples,
                "labelCounts": _ordered_label_counts(label_counts),
            }
        )
        events[dataset] = summaries

    return {"datasets": datasets, "events": events}


# --------------------------------------------------------------------------
# Event detail
# --------------------------------------------------------------------------

_MARKER_LABELS = {
    "release": "Release",
    "throw": "Throw",
    "bounce": "Bounce",
    "contact": "Contact",
    "hit_net": "Hit net",
    "post_hit_net": "Post hit net",
    "bounce_after": "Bounce after",
    "hit_wicket": "Hit wicket",
    "post_hit_wicket": "Post hit wicket",
}


def _marker_label(event_type: str) -> str:
    if event_type in _MARKER_LABELS:
        return _MARKER_LABELS[event_type]
    return event_type.replace("_", " ").strip().title() or event_type


def _sample_objects(dataset: str, rows, reference_t_ms: float):
    """Build the API sample list plus derived per-event quality facts."""
    samples = []
    seen_times: set = set()
    duplicate_time_count = 0
    invalid_count = 0
    clipped_count = 0
    gap_count = 0
    max_gap_ms = 0.0
    prev_t = None
    min_t = None
    max_t = None

    for position, row in enumerate(rows):
        t_ms = row["t_ms"]
        if min_t is None or t_ms < min_t:
            min_t = t_ms
        if max_t is None or t_ms > max_t:
            max_t = t_ms

        gap_before = prev_t is not None and (t_ms - prev_t) > GAP_MS
        if gap_before:
            gap_count += 1
        if prev_t is not None:
            dt = t_ms - prev_t
            if dt > max_gap_ms:
                max_gap_ms = dt

        if t_ms in seen_times:
            duplicate_time_count += 1
        else:
            seen_times.add(t_ms)

        valid = row["is_valid_location"] == 1
        if not valid:
            invalid_count += 1
        clipped = _row_clipped(row)
        if clipped:
            clipped_count += 1

        if dataset == "lbw":
            idx = row["idx"]
        else:
            idx = position

        t_nano = row["t_nano"]
        samples.append(
            {
                "idx": idx,
                "t": (t_ms - reference_t_ms) / 1000.0,
                "t_ms": t_ms,
                "t_nano": str(t_nano) if t_nano is not None else None,
                "seq": row["seq"],
                "x": row["x"],
                "y": row["y"],
                "z": row["z"],
                "ax": row["ax"],
                "ay": row["ay"],
                "az": row["az"],
                "mag": row["mag"],
                "variance": row["variance"],
                "valid": valid,
                "clipped": clipped,
                "gapBefore": gap_before,
            }
        )
        prev_t = t_ms

    if min_t is None:
        min_t = reference_t_ms
        max_t = reference_t_ms

    quality = {
        "sampleCount": len(samples),
        "invalidCount": invalid_count,
        "clippedCount": clipped_count,
        "duplicateTimeCount": duplicate_time_count,
        "gapCount": gap_count,
        "maxGapMs": max_gap_ms,
    }
    return samples, quality, min_t, max_t


def _clamp_focus(start: float, end: float, rng) -> list:
    start = max(rng[0], start)
    end = min(rng[1], end)
    if end < start:
        end = start
    return [start, end]


def _build_warnings(dataset, quality, videos, meta, reference_fallback, missing_markers):
    warnings = []
    if quality["gapCount"]:
        warnings.append(
            {
                "code": "time-gaps",
                "message": (
                    f"{quality['gapCount']} interval(s) between readings exceed "
                    f"{int(GAP_MS)} ms; no interpolation is applied."
                ),
            }
        )
    if quality["duplicateTimeCount"]:
        warnings.append(
            {
                "code": "duplicate-timestamps",
                "message": (
                    f"{quality['duplicateTimeCount']} reading(s) share a timestamp "
                    "with an earlier reading; every row is preserved."
                ),
            }
        )
    if quality["invalidCount"]:
        warnings.append(
            {
                "code": "invalid-locations",
                "message": (
                    f"{quality['invalidCount']} reading(s) are flagged with an "
                    "invalid location and are not a physical ball path."
                ),
            }
        )
    if quality["clippedCount"]:
        warnings.append(
            {
                "code": "acceleration-clipping",
                "message": (
                    f"{quality['clippedCount']} reading(s) touch the accelerometer "
                    f"rails ({RAIL_LOW:g} / {RAIL_HIGH:g}); the true peak is unknown."
                ),
            }
        )
    if not videos:
        warnings.append(
            {
                "code": "no-video",
                "message": "No video was recorded for this event.",
            }
        )
    if dataset == "catches":
        warnings.append(
            {
                "code": "manual-sync",
                "message": (
                    "Catch metadata has no first-frame clock, so any video "
                    "alignment is a manual estimate, not verified synchronisation."
                ),
            }
        )
    else:
        if any(v.get("clockDiscrepancySeconds") is not None for v in videos):
            warnings.append({
                "code": "video-clock-disagreement",
                "message": "The behind-bowler video clock disagrees with its documented delivery start. That camera requires manual alignment; phone clips retain their supplied clock mapping.",
            })
        if meta["contact_index"] is None:
            warnings.append(
                {
                    "code": "missing-contact-index",
                    "message": (
                        "No tracked contact index is supplied; the focused window "
                        "uses a 2.5 s fallback instead."
                    ),
                }
            )
        if meta["bounce_index"] is None:
            warnings.append(
                {
                    "code": "missing-bounce-index",
                    "message": "No tracked bounce index is supplied for this delivery.",
                }
            )
        if reference_fallback:
            warnings.append(
                {
                    "code": "reference-fallback",
                    "message": (
                        "The release sample was not found; the earliest reading is "
                        "used as the timeline reference."
                    ),
                }
            )
        if missing_markers:
            warnings.append(
                {
                    "code": "missing-marker-samples",
                    "message": (
                        f"{missing_markers} tracked event(s) point at a sample index "
                        "that is not present and were omitted from the markers."
                    ),
                }
            )
    return warnings


def _catch_videos(meta) -> list:
    videos = []
    for column, camera in (
        ("video_iphone15", "iphone15"),
        ("video_iphone17", "iphone17"),
        ("video_pixel", "pixel"),
    ):
        rel = meta[column]
        if rel:
            rel = rel.replace("\\", "/")
            videos.append(
                {
                    "camera": camera,
                    "url": "/media/" + rel,
                    "offsetSeconds": None,
                    "sync": "manual",
                    "note": (
                        "No first-frame timestamp in catch metadata; align this "
                        "clip to the sensor cursor manually."
                    ),
                }
            )
    return videos


def _lbw_videos(dataset, event_id, reference_t_ms) -> list:
    rows = _fetchall(
        dataset,
        "SELECT camera, file, clip_start_t_ms, app_delivery_start_s, "
        "app_video_start_t_ms FROM videos WHERE delivery = ? ORDER BY camera",
        (event_id,),
    )
    videos = []
    for row in rows:
        rel = (row["file"] or "").replace("\\", "/")
        if row["clip_start_t_ms"] is not None:
            chosen = row["clip_start_t_ms"]
            note = (
                "Aligned to the tracking clock using clip_start_t_ms, the "
                "tracking time of the clip's first frame."
            )
        elif row["app_video_start_t_ms"] is not None:
            chosen = row["app_video_start_t_ms"]
            note = (
                "Aligned to the tracking clock using app_video_start_t_ms. "
                "app_delivery_start_s is contextual and is not an extra offset."
            )
        else:
            chosen = None
            note = "No first-frame timestamp in metadata; align this clip manually."
        offset = None if chosen is None else (chosen - reference_t_ms) / 1000.0
        discrepancy = None
        if (row["camera"] == "app_behind_bowler" and offset is not None
                and row["app_delivery_start_s"] is not None):
            delta = offset + row["app_delivery_start_s"]
            # Independent clock fields should place release near the documented
            # delivery start. Do not silently repair minute-scale discrepancies.
            if abs(delta) > 1.0:
                discrepancy = delta
                offset = None
                note = (
                    f"Clock metadata disagrees with documented delivery start by {abs(delta):.2f} s. "
                    f"Align manually; the app places delivery start at {row['app_delivery_start_s']:.2f} s into this clip."
                )
        videos.append(
            {
                "camera": row["camera"],
                "url": "/media/" + rel,
                "offsetSeconds": offset,
                "sync": "clock" if offset is not None else "manual",
                "clockDiscrepancySeconds": discrepancy,
                "note": note,
            }
        )
    return videos


@functools.lru_cache(maxsize=512)
def build_event(dataset: str, event_id: int):
    """Return the full derived event payload, or ``None`` if it does not exist."""
    key = DATASET_KEYS[dataset]
    table = DATASET_TABLES[dataset]
    rows = _fetchall(dataset, f"SELECT * FROM {table} WHERE {key} = ?", (event_id,))
    # The table name is one of two fixed constants; metadata is a single row.
    if not rows:
        return None
    meta_row = rows[0]
    meta = dict(meta_row)

    sample_rows = _ordered_samples_for(dataset, event_id)

    if dataset == "catches":
        reference_t_ms = meta_row["throw_t_ms"]
        reference_label = "throw"
        reference_fallback = reference_t_ms is None
        if reference_fallback and sample_rows:
            reference_t_ms = sample_rows[0]["t_ms"]
        elif reference_fallback:
            reference_t_ms = 0.0
    else:
        release_index = meta_row["release_index"]
        release_row = None
        for row in sample_rows:
            if row["idx"] == release_index:
                release_row = row
                break
        reference_fallback = release_row is None
        if release_row is not None:
            reference_t_ms = release_row["t_ms"]
        elif sample_rows:
            reference_t_ms = sample_rows[0]["t_ms"]
        else:
            reference_t_ms = 0.0
        reference_label = "release"

    samples, quality, min_t, max_t = _sample_objects(
        dataset, sample_rows, reference_t_ms
    )
    rng = [(min_t - reference_t_ms) / 1000.0, (max_t - reference_t_ms) / 1000.0]

    if dataset == "catches":
        focus = _clamp_focus(-0.5, 2.8, rng)
        markers = []
        videos = _catch_videos(meta_row)
        missing_markers = 0
    else:
        markers, missing_markers = _lbw_markers(meta_row, sample_rows, reference_t_ms)
        contact_row = None
        contact_index = meta_row["contact_index"]
        if contact_index is not None:
            for row in sample_rows:
                if row["idx"] == contact_index:
                    contact_row = row
                    break
        if contact_row is not None:
            focus_end = (contact_row["t_ms"] - reference_t_ms) / 1000.0 + 0.7
        else:
            focus_end = 2.5
        focus = _clamp_focus(-0.25, focus_end, rng)
        videos = _lbw_videos(dataset, event_id, reference_t_ms)

    warnings = _build_warnings(
        dataset, quality, videos, meta_row, reference_fallback, missing_markers
    )
    quality = dict(quality)
    quality["warnings"] = warnings

    return {
        "dataset": dataset,
        "id": event_id,
        "title": f"Catch {event_id}" if dataset == "catches" else f"Delivery {event_id}",
        "meta": meta,
        "reference": {"t_ms": reference_t_ms, "label": reference_label},
        "range": rng,
        "focusRange": focus,
        "samples": samples,
        "markers": markers,
        "videos": videos,
        "quality": quality,
    }


def _ordered_samples_for(dataset: str, event_id: int):
    if dataset == "catches":
        return _fetchall(
            dataset,
            "SELECT rowid AS _rid, * FROM samples WHERE catch = ? ORDER BY t_ms, rowid",
            (event_id,),
        )
    return _fetchall(
        dataset,
        "SELECT * FROM samples WHERE delivery = ? ORDER BY idx",
        (event_id,),
    )


def _lbw_markers(meta_row, sample_rows, reference_t_ms):
    by_idx = {row["idx"]: row["t_ms"] for row in sample_rows}
    markers = []
    missing = 0
    raw = meta_row["events"]
    if raw:
        try:
            parsed = json.loads(raw)
        except (TypeError, ValueError):
            parsed = []
        for event in parsed:
            point = event.get("point")
            if point in by_idx:
                markers.append(
                    {
                        "t": (by_idx[point] - reference_t_ms) / 1000.0,
                        "type": event.get("type"),
                        "label": _marker_label(str(event.get("type"))),
                        "source": "tracker",
                        "idx": point,
                    }
                )
            else:
                missing += 1
    return markers, missing


# --------------------------------------------------------------------------
# HTTP range parsing / file serving
# --------------------------------------------------------------------------


def parse_range(header, size: int):
    """Parse a single-range ``Range`` header.

    Returns ``(start, end)`` inclusive, ``None`` when the header should be
    ignored (unsupported unit / multi-range), or ``_INVALID_RANGE`` when the
    requested range cannot be satisfied.
    """
    if not header:
        return None
    header = header.strip()
    if not header.lower().startswith("bytes="):
        return None
    spec = header[len("bytes="):]
    if "," in spec:
        # We only honour the first range rather than emitting a multipart body.
        spec = spec.split(",", 1)[0]
    spec = spec.strip()
    if "-" not in spec:
        return _INVALID_RANGE
    first, last = spec.split("-", 1)
    try:
        if first == "":
            suffix = int(last)
            if suffix <= 0 or size == 0:
                return _INVALID_RANGE
            start = max(0, size - suffix)
            end = size - 1
        else:
            start = int(first)
            end = int(last) if last != "" else size - 1
            if start < 0 or start >= size:
                return _INVALID_RANGE
            if end >= size:
                end = size - 1
            if end < start:
                return _INVALID_RANGE
    except ValueError:
        return _INVALID_RANGE
    return (start, end)


def _is_within(child: Path, parent: Path) -> bool:
    try:
        child.relative_to(parent)
        return True
    except ValueError:
        return False


def _guess_type(path: Path) -> str:
    ctype, encoding = mimetypes.guess_type(str(path))
    if ctype is None:
        ctype = "application/octet-stream"
    if ctype.startswith("text/") or ctype in (
        "application/javascript",
        "application/json",
        "image/svg+xml",
    ):
        ctype += "; charset=utf-8"
    return ctype


# --------------------------------------------------------------------------
# Request handler
# --------------------------------------------------------------------------


class ExplorerHandler(BaseHTTPRequestHandler):
    server_version = "ARCFieldnotes/1.0"
    protocol_version = "HTTP/1.1"

    # -- plumbing ---------------------------------------------------------

    def log_message(self, fmt, *args):  # noqa: A003 - stdlib signature
        if getattr(self.server, "quiet", False):
            return
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def do_GET(self):  # noqa: N802 - stdlib signature
        self._dispatch(head=False)

    def do_HEAD(self):  # noqa: N802 - stdlib signature
        self._dispatch(head=True)

    def _dispatch(self, head: bool):
        try:
            parsed = urlparse(self.path)
            path = unquote(parsed.path)
            if "\x00" in path:
                self._send_json(400, {"error": "bad request"}, head)
                return
            if path.startswith("/api/"):
                self._handle_api(path, head)
            elif path.startswith("/media/"):
                self._handle_media(path, head)
            else:
                self._handle_static(path, head)
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception:  # noqa: BLE001 - never leak a stack trace to clients
            traceback.print_exc()
            try:
                self._send_json(500, {"error": "internal server error"}, head)
            except Exception:  # noqa: BLE001
                pass

    # -- responses --------------------------------------------------------

    def _send_json(self, status: int, payload, head: bool):
        body = json.dumps(
            payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        ).encode("utf-8")
        self.send_response(status)
        for name, value in _JSON_HEADERS:
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def _send_file(self, path: Path, head: bool, content_type: str):
        size = path.stat().st_size
        parsed = parse_range(self.headers.get("Range"), size)
        if parsed is _INVALID_RANGE:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.send_header("Content-Length", "0")
            self.send_header("Accept-Ranges", "bytes")
            self.end_headers()
            return

        if parsed is None:
            status = 200
            start, end = 0, size - 1
        else:
            status = 206
            start, end = parsed

        length = max(0, end - start + 1)
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        try:
            self.send_header("Last-Modified", self.date_time_string(path.stat().st_mtime))
        except OSError:
            pass
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if head or length == 0:
            return
        with open(path, "rb") as handle:
            handle.seek(start)
            remaining = length
            while remaining > 0:
                chunk = handle.read(min(65536, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    # -- API --------------------------------------------------------------

    def _handle_api(self, path: str, head: bool):
        parts = [segment for segment in path.split("/") if segment]
        if parts == ["api", "health"]:
            self._send_json(200, {"ok": True}, head)
            return
        if parts == ["api", "catalog"]:
            self._send_json(200, build_catalog(), head)
            return
        if len(parts) == 4 and parts[0] == "api" and parts[1] == "event":
            dataset, raw_id = parts[2], parts[3]
            if dataset not in DATASET_TITLES:
                self._send_json(404, {"error": "unknown dataset"}, head)
                return
            if not _ID_RE.match(raw_id):
                self._send_json(400, {"error": "event id must be an integer"}, head)
                return
            event = build_event(dataset, int(raw_id))
            if event is None:
                self._send_json(404, {"error": "event not found"}, head)
                return
            self._send_json(200, event, head)
            return
        self._send_json(404, {"error": "not found"}, head)

    # -- static -----------------------------------------------------------

    def _handle_static(self, path: str, head: bool):
        rel = path.lstrip("/")
        if rel == "":
            rel = "index.html"
        parts = rel.split("/")
        if any(part in ("", ".", "..") for part in parts):
            self._send_json(404, {"error": "not found"}, head)
            return
        base = STATIC_DIR.resolve()
        if len(parts) > 1 and parts[0] in PIECE_DIRS:
            base = (STATIC_DIR.parent.parent / parts[0]).resolve()
            rel = "/".join(parts[1:])
        target = (base / rel).resolve()
        if not _is_within(target, base) or not target.is_file():
            self._send_json(404, {"error": "not found"}, head)
            return
        self._send_file(target, head, _guess_type(target))

    # -- media ------------------------------------------------------------

    def _handle_media(self, path: str, head: bool):
        rel = path[len("/media/"):]
        parts = rel.split("/")
        if len(parts) != 2 or any(part in ("", ".", "..") for part in parts):
            self._send_json(404, {"error": "not found"}, head)
            return
        folder, filename = parts
        if folder not in MEDIA_FOLDERS:
            self._send_json(404, {"error": "not found"}, head)
            return
        if Path(filename).suffix.lower() not in VIDEO_EXTS:
            self._send_json(404, {"error": "not found"}, head)
            return
        base = (DATA_ROOT / folder).resolve()
        target = (base / filename).resolve()
        if not _is_within(target, base) or not target.is_file():
            self._send_json(404, {"error": "not found"}, head)
            return
        self._send_file(target, head, _guess_type(target))


# --------------------------------------------------------------------------
# Server entry points
# --------------------------------------------------------------------------


def make_server(host: str = "127.0.0.1", port: int = 8765, quiet: bool = False):
    httpd = ThreadingHTTPServer((host, port), ExplorerHandler)
    httpd.daemon_threads = True
    httpd.quiet = quiet
    return httpd


def _parse_args(argv):
    host = os.environ.get("ARC_FIELDNOTES_HOST", "127.0.0.1")
    port = int(os.environ.get("ARC_FIELDNOTES_PORT", "8765"))
    args = list(argv or [])
    i = 0
    while i < len(args):
        if args[i] == "--host" and i + 1 < len(args):
            host = args[i + 1]
            i += 2
        elif args[i] == "--port" and i + 1 < len(args):
            port = int(args[i + 1])
            i += 2
        else:
            i += 1
    return host, port


def main(argv=None) -> int:
    host, port = _parse_args(argv)
    httpd = make_server(host, port)
    url_host = "127.0.0.1" if host in ("", "0.0.0.0") else host
    print(f"ARC / Fieldnotes serving {DATA_ROOT}")
    print(f"Open http://{url_host}:{port}/ in a browser. Press Ctrl+C to stop.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping.")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
