#!/usr/bin/env python3
"""Tests for the ARC / Fieldnotes static exporter (``explorer/build_site.py``).

Run from anywhere::

    python -m unittest discover -s explorer/tests -p "test_static_build.py" -v

The integration suite performs a real ``--skip-videos`` export into a temporary
directory using the genuine read-only training databases.  Video/transcode and
cache behaviour is exercised with a fake ffmpeg runner so no encoder is needed.
"""

from __future__ import annotations

import copy
import hashlib
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

TESTS_DIR = Path(__file__).resolve().parent
EXPLORER_DIR = TESTS_DIR.parent
if str(EXPLORER_DIR) not in sys.path:
    sys.path.insert(0, str(EXPLORER_DIR))

import build_site  # noqa: E402
import server  # noqa: E402

SOURCE_NAMES = ("catches.sqlite", "lbw.sqlite")
VIDEO_URL_RE = re.compile(
    r"^media/(?:catch-videos|lbw-videos)/[^/]+\.mp4$"
)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


# ==========================================================================
# Integration: real data, --skip-videos, temporary output
# ==========================================================================


class StaticExportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="arc_static_build_")
        cls.out = Path(cls._tmp.name) / "site"
        cls.source_before = {
            name: sha256(server.DATA_ROOT / name) for name in SOURCE_NAMES
        }
        cls.rc = build_site.main(
            ["--skip-videos", "--output", str(cls.out)]
        )
        cls.source_after = {
            name: sha256(server.DATA_ROOT / name) for name in SOURCE_NAMES
        }
        cls.build_info = json.loads(
            (cls.out / "data" / "build-info.json").read_text(encoding="utf-8")
        )
        cls.catalog = json.loads(
            (cls.out / "data" / "catalog.json").read_text(encoding="utf-8")
        )

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    # -- build shape ------------------------------------------------------

    def test_build_succeeds(self):
        self.assertEqual(self.rc, 0)
        self.assertTrue((self.out / "index.html").is_file())

    def test_fidelity_counts_125_events_and_329_videos(self):
        counts = self.build_info["counts"]
        self.assertEqual(counts["events"], 125)
        self.assertEqual(counts["eventsByDataset"], {"catches": 57, "lbw": 68})
        self.assertEqual(counts["videos"], 329)
        self.assertEqual(counts["videoJobs"], 329)
        self.assertTrue(counts["skippedVideos"])
        self.assertEqual(counts["transcoded"], 0)
        self.assertEqual(counts["reused"], 0)

    def test_event_files_match_catalog(self):
        for dataset in ("catches", "lbw"):
            expected = {
                summary["id"] for summary in self.catalog["events"][dataset]
            }
            files = list((self.out / "data" / "event" / dataset).glob("*.json"))
            self.assertEqual(len(files), len(expected), dataset)
            got = {int(p.stem) for p in files}
            self.assertEqual(got, expected, dataset)

    def test_health_and_build_info_present(self):
        health = json.loads(
            (self.out / "data" / "health.json").read_text(encoding="utf-8")
        )
        self.assertEqual(health, {"ok": True})
        self.assertIsInstance(self.build_info["siteSizeBytes"], int)
        self.assertGreater(self.build_info["siteSizeBytes"], 0)
        self.assertIn("previewExplanation", self.build_info)
        self.assertTrue(self.build_info["previewExplanation"])

    def test_catalog_matches_server_builder(self):
        self.assertEqual(self.catalog, server.build_catalog())

    # -- data fidelity ----------------------------------------------------

    def test_catch_event_fidelity(self):
        raw = server.build_event("catches", 27)
        exported = json.loads(
            (self.out / "data" / "event" / "catches" / "27.json").read_text(
                encoding="utf-8"
            )
        )
        self.assertEqual(exported["dataset"], raw["dataset"])
        self.assertEqual(exported["id"], raw["id"])
        self.assertEqual(exported["title"], raw["title"])
        self.assertEqual(exported["reference"], raw["reference"])
        self.assertEqual(exported["range"], raw["range"])
        self.assertEqual(exported["focusRange"], raw["focusRange"])
        self.assertEqual(exported["samples"], raw["samples"])
        self.assertEqual(exported["markers"], raw["markers"])
        self.assertEqual(exported["quality"], raw["quality"])

    def test_lbw_event_fidelity(self):
        raw = server.build_event("lbw", 36)
        exported = json.loads(
            (self.out / "data" / "event" / "lbw" / "36.json").read_text(
                encoding="utf-8"
            )
        )
        self.assertEqual(exported["samples"], raw["samples"])
        self.assertEqual(exported["markers"], raw["markers"])
        self.assertEqual(exported["quality"], raw["quality"])
        for got, want in zip(exported["videos"], raw["videos"]):
            self.assertEqual(got["camera"], want["camera"])
            self.assertEqual(got["offsetSeconds"], want["offsetSeconds"])
            self.assertEqual(got["sync"], want["sync"])
            self.assertEqual(
                got.get("clockDiscrepancySeconds"),
                want.get("clockDiscrepancySeconds"),
            )
            self.assertEqual(got["note"], want["note"])

    def test_all_rows_and_t_nano_preserved(self):
        total_rows = 0
        for dataset, key in (("catches", "catch"), ("lbw", "delivery")):
            db_counts = {}
            con = server._connect(dataset)
            try:
                for row in con.execute(
                    f"SELECT {key}, COUNT(*) AS n FROM samples GROUP BY {key}"
                ):
                    db_counts[row[key]] = row["n"]
            finally:
                con.close()
            for path in (self.out / "data" / "event" / dataset).glob("*.json"):
                event = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(
                    len(event["samples"]), db_counts[event["id"]], path.name
                )
                total_rows += len(event["samples"])
                for sample in event["samples"]:
                    self.assertIsInstance(sample["t_nano"], str)
        self.assertEqual(total_rows, 69669 + 55848)

    def test_precision_is_round_tripped(self):
        raw = server.build_event("lbw", 38)
        exported = json.loads(
            (self.out / "data" / "event" / "lbw" / "38.json").read_text(
                encoding="utf-8"
            )
        )
        for got, want in zip(exported["samples"], raw["samples"]):
            self.assertEqual(got["t"], want["t"])
            self.assertEqual(got["t_ms"], want["t_ms"])
            self.assertEqual(got["t_nano"], want["t_nano"])
            self.assertEqual(got["x"], want["x"])
            self.assertEqual(got["variance"], want["variance"])
        # A concrete high-precision value from the tracking database.
        self.assertEqual(
            exported["reference"]["t_ms"], raw["reference"]["t_ms"]
        )

    # -- privacy ----------------------------------------------------------

    def test_metadata_only_exports_display_fields(self):
        allowed = set(build_site.META_ALLOWED)
        for dataset in ("catches", "lbw"):
            for path in (self.out / "data" / "event" / dataset).glob("*.json"):
                event = json.loads(path.read_text(encoding="utf-8"))
                meta = event["meta"]
                self.assertTrue(
                    set(meta).issubset(allowed), f"{path.name}: {sorted(meta)}"
                )
                blob = json.dumps(event)
                for forbidden in (
                    "call_pixel",
                    "call_iphone15",
                    "call_iphone17",
                    "session_id",
                    "delivery_id",
                    "created_at",
                    '"tag"',
                ):
                    self.assertNotIn(forbidden, blob, f"{path.name}: {forbidden}")

    def test_sanitize_does_not_mutate_cached_event(self):
        raw = server.build_event("catches", 27)
        before = copy.deepcopy(raw)
        build_site.sanitize_event(raw)
        self.assertEqual(raw, before)

    # -- URLs -------------------------------------------------------------

    def test_video_urls_are_relative_mp4(self):
        seen = 0
        for dataset in ("catches", "lbw"):
            for path in (self.out / "data" / "event" / dataset).glob("*.json"):
                event = json.loads(path.read_text(encoding="utf-8"))
                for video in event["videos"]:
                    url = video["url"]
                    self.assertFalse(url.startswith("/"), f"{path.name}: {url}")
                    self.assertRegex(url, VIDEO_URL_RE)
                    self.assertTrue(url.endswith(".mp4"))
                    seen += 1
        self.assertEqual(seen, 329)

    def test_webm_sources_become_mp4_urls(self):
        folder, name, out = build_site.media_output_rel(
            "/media/lbw-videos/abc123_app_behind_bowler.webm"
        )
        self.assertEqual(folder, "lbw-videos")
        self.assertEqual(name, "abc123_app_behind_bowler.webm")
        self.assertEqual(
            out, "media/lbw-videos/abc123_app_behind_bowler.mp4"
        )

    # -- static app -------------------------------------------------------

    def test_static_app_files_copied(self):
        for name in (
            "index.html",
            "styles.css",
            "app.js",
            "visuals.js",
            "theme.css",
            "theme.js",
            "favicon.svg",
            "data-source.js",
        ):
            self.assertTrue((self.out / name).is_file(), name)

    def test_site_config_written_for_static_mode(self):
        config = (self.out / "site-config.js").read_text(encoding="utf-8")
        self.assertIn('window.ARC_CONFIG={mode:"static"}', config)

    def test_nojekyll_present(self):
        self.assertTrue((self.out / ".nojekyll").is_file())

    def test_no_forbidden_artifacts(self):
        for path in self.out.rglob("*"):
            if path.is_file():
                self.assertNotIn(
                    path.suffix.lower(),
                    build_site.FORBIDDEN_SUFFIXES,
                    str(path),
                )

    # -- source safety ----------------------------------------------------

    def test_source_databases_unchanged(self):
        self.assertEqual(self.source_before, self.source_after)

    def test_incremental_rebuild_keeps_existing_media(self):
        media_dir = self.out / "media" / "catch-videos"
        media_dir.mkdir(parents=True, exist_ok=True)
        sentinel = media_dir / "keepme.bin"
        sentinel.write_bytes(b"already exported")
        rc = build_site.main(["--skip-videos", "--output", str(self.out)])
        self.assertEqual(rc, 0)
        self.assertTrue(sentinel.is_file())
        self.assertEqual(sentinel.read_bytes(), b"already exported")

    # -- path protection --------------------------------------------------

    def test_output_must_not_be_repo_root(self):
        with self.assertRaises(build_site.BuildError):
            build_site.validate_output(build_site.REPO_ROOT)

    def test_output_must_not_be_source_data(self):
        with self.assertRaises(build_site.BuildError):
            build_site.validate_output(server.DATA_ROOT)
        with self.assertRaises(build_site.BuildError):
            build_site.validate_output(server.DATA_ROOT / "catch-videos")


# ==========================================================================
# ffmpeg command construction
# ==========================================================================


class FfmpegCommandTests(unittest.TestCase):
    def setUp(self):
        self.cmd = build_site.build_ffmpeg_command(
            "ffmpeg", Path("in.webm"), Path("out.mp4")
        )

    def _value(self, flag):
        return self.cmd[self.cmd.index(flag) + 1]

    def _last_value(self, flag):
        return self.cmd[len(self.cmd) - 1 - self.cmd[::-1].index(flag) + 1]

    def test_encoder_settings(self):
        self.assertEqual(self._value("-c:v"), "libx264")
        self.assertEqual(self._value("-crf"), "27")
        self.assertEqual(self._value("-preset"), "veryfast")
        self.assertEqual(self._value("-pix_fmt"), "yuv420p")

    def test_web_friendly_movflags_and_fps(self):
        self.assertEqual(self._value("-movflags"), "+faststart")
        self.assertEqual(self._value("-fps_mode"), "passthrough")
        # The encoder thread count is the trailing ``-threads``; decoder/filter
        # thread limits may appear earlier as input options.
        self.assertEqual(self._last_value("-threads"), "2")

    def test_variable_frame_rate_webm_keeps_demuxer_timebase(self):
        self.assertEqual(self._value("-enc_time_base:v"), "demux")

    def test_scale_fits_and_never_upscales(self):
        vf = self._value("-vf")
        self.assertIn("min(1280,iw)", vf)
        self.assertIn("min(720,ih)", vf)
        self.assertIn("force_original_aspect_ratio=decrease", vf)
        self.assertIn("force_divisible_by=2", vf)

    def test_audio_is_optional_aac_96k(self):
        self.assertEqual(self._value("-c:a"), "aac")
        self.assertEqual(self._value("-b:a"), "96k")
        self.assertIn("0:a?", self.cmd)

    def test_metadata_is_stripped(self):
        self.assertEqual(self._value("-map_metadata"), "-1")

    def test_no_trimming_or_forced_frame_rate(self):
        for flag in ("-ss", "-t", "-to", "-r", "-vsync"):
            self.assertNotIn(flag, self.cmd)

    def test_output_is_last_argument(self):
        self.assertEqual(self.cmd[-1], "out.mp4")


# ==========================================================================
# Incremental media cache
# ==========================================================================


class VideoCacheTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="arc_cache_")
        self.root = Path(self._tmp.name)
        self.data = self.root / "data"
        self.out = self.root / "out"
        (self.data / "catch-videos").mkdir(parents=True)
        self.src = self.data / "catch-videos" / "clip.mp4"
        self.src.write_bytes(b"source-bytes" * 100)
        self.job = build_site.VideoJob(
            folder="catch-videos",
            source_name="clip.mp4",
            source_rel="catch-videos/clip.mp4",
            source_path=self.src,
            output_rel="media/catch-videos/clip.mp4",
            output_path=self.out / "media" / "catch-videos" / "clip.mp4",
        )
        self.calls = []

        def runner(cmd):
            self.calls.append(cmd)
            Path(cmd[-1]).write_bytes(b"encoded" * 64)

        self.runner = runner
        self.manifest = {"version": 1, "entries": {}}

    def tearDown(self):
        self._tmp.cleanup()

    def test_transcode_records_manifest(self):
        status = build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        self.assertEqual(status, "transcoded")
        self.assertTrue(self.job.output_path.is_file())
        entry = self.manifest["entries"]["catch-videos/clip.mp4"]
        self.assertEqual(entry["profile"], build_site.VIDEO_PROFILE)
        self.assertEqual(entry["output_rel"], "media/catch-videos/clip.mp4")
        self.assertEqual(entry["source_size"], self.src.stat().st_size)
        self.assertEqual(
            entry["source_mtime_ns"], self.src.stat().st_mtime_ns
        )
        self.assertEqual(
            entry["output_size"], self.job.output_path.stat().st_size
        )

    def test_second_run_reuses_without_invoking_ffmpeg(self):
        build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        calls_after_first = len(self.calls)
        status = build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        self.assertEqual(status, "reused")
        self.assertEqual(len(self.calls), calls_after_first)

    def test_corrupt_output_is_rebuilt(self):
        build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        self.job.output_path.write_bytes(b"truncated")
        status = build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        self.assertEqual(status, "transcoded")
        self.assertNotEqual(self.job.output_path.read_bytes(), b"truncated")

    def test_missing_output_is_rebuilt(self):
        build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        self.job.output_path.unlink()
        status = build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        self.assertEqual(status, "transcoded")

    def test_profile_change_invalidates_cache(self):
        build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        status = build_site.ensure_video(
            self.job, "ffmpeg", "different-profile", self.manifest, self.runner
        )
        self.assertEqual(status, "transcoded")

    def test_source_change_invalidates_cache(self):
        build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        self.src.write_bytes(b"changed-source" * 200)
        status = build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        self.assertEqual(status, "transcoded")

    def test_empty_output_raises(self):
        with self.assertRaises(build_site.BuildError):
            build_site.ensure_video(
                self.job,
                "ffmpeg",
                build_site.VIDEO_PROFILE,
                self.manifest,
                lambda cmd: None,
            )

    def test_transcode_leaves_no_temp_files(self):
        build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        leftovers = [
            p
            for p in self.job.output_path.parent.iterdir()
            if p.name.startswith(".")
        ]
        self.assertEqual(leftovers, [])

    def test_manifest_load_missing_and_corrupt(self):
        missing = self.root / "nope" / "manifest.json"
        self.assertEqual(build_site.load_manifest(missing)["entries"], {})
        bad = self.root / "bad.json"
        bad.write_text("{not json", encoding="utf-8")
        self.assertEqual(build_site.load_manifest(bad)["entries"], {})

    def test_manifest_round_trip(self):
        path = self.root / "cache" / "media-manifest.json"
        build_site.ensure_video(
            self.job, "ffmpeg", build_site.VIDEO_PROFILE, self.manifest, self.runner
        )
        build_site.save_manifest(path, self.manifest)
        self.assertEqual(build_site.load_manifest(path), self.manifest)


# ==========================================================================
# Sanitising helpers
# ==========================================================================


class SanitizeTests(unittest.TestCase):
    def test_media_output_rel_mp4_passthrough(self):
        self.assertEqual(
            build_site.media_output_rel(
                "/media/catch-videos/catch_27_iphone15.mp4"
            )[2],
            "media/catch-videos/catch_27_iphone15.mp4",
        )

    def test_media_output_rel_rejects_foreign_urls(self):
        for bad in (
            "http://example.com/x.mp4",
            "/other/x.mp4",
            "/media/unknown-folder/x.mp4",
            "/media/catch-videos/x.txt",
        ):
            with self.assertRaises(build_site.BuildError, msg=bad):
                build_site.media_output_rel(bad)

    def test_sanitize_meta_strips_private_fields(self):
        meta = {
            "label": "catch",
            "label_source": "iphone17",
            "call_pixel": "secret transcript",
            "call_iphone17": "another transcript",
            "video_pixel": "catch-videos/x.mp4",
            "throw_t_ms": 123.456,
        }
        cleaned = build_site.sanitize_meta(meta)
        self.assertEqual(
            cleaned, {"label": "catch", "label_source": "iphone17"}
        )

    def test_sanitize_meta_keeps_display_fields(self):
        meta = {
            "label": None,
            "session_type": "pad",
            "notes": "pad then bat",
            "speed_mph": 54.21,
            "release_index": 158,
            "bounce_index": 267,
            "contact_index": 290,
            "session_id": "private",
        }
        cleaned = build_site.sanitize_meta(meta)
        self.assertEqual(
            set(cleaned),
            {
                "label",
                "session_type",
                "notes",
                "speed_mph",
                "release_index",
                "bounce_index",
                "contact_index",
            },
        )
        self.assertNotIn("session_id", cleaned)


if __name__ == "__main__":
    unittest.main(verbosity=2)
