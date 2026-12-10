#!/usr/bin/env python3
"""Tests for the ARC / Fieldnotes backend (``explorer/server.py``).

Run from anywhere::

    python -m unittest discover -s explorer/tests -v

The tests read the real local training databases and start the real HTTP
server on an ephemeral loopback port.  They never write to the source data:
every SQLite connection is opened with a ``mode=ro`` URI and the write
attempts below are expected to fail.
"""

from __future__ import annotations

import http.client
import json
import sqlite3
import sys
import threading
import unittest
from pathlib import Path

TESTS_DIR = Path(__file__).resolve().parent
EXPLORER_DIR = TESTS_DIR.parent
if str(EXPLORER_DIR) not in sys.path:
    sys.path.insert(0, str(EXPLORER_DIR))

import server  # noqa: E402  (path set up above)

RAIL_LOW = -2.0
RAIL_HIGH = 1.9921875


# --------------------------------------------------------------------------
# Read-only data helpers
# --------------------------------------------------------------------------


def ro_connect(dataset: str) -> sqlite3.Connection:
    path = (server.DATA_ROOT / f"{dataset}.sqlite").resolve()
    con = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return con


def ro_query(dataset: str, sql: str, params=()):
    con = ro_connect(dataset)
    try:
        return con.execute(sql, params).fetchall()
    finally:
        con.close()


def sql_clipped(ax, ay, az) -> bool:
    return any(
        value is not None and (value <= RAIL_LOW or value >= RAIL_HIGH)
        for value in (ax, ay, az)
    )


def recompute_stats(dataset: str, event_id: int):
    """Independent re-derivation of per-event facts straight from SQLite."""
    key = server.DATASET_KEYS[dataset]
    if dataset == "catches":
        rows = ro_query(
            dataset,
            "SELECT * FROM samples WHERE catch = ? ORDER BY t_ms, rowid",
            (event_id,),
        )
    else:
        rows = ro_query(
            dataset,
            "SELECT * FROM samples WHERE delivery = ? ORDER BY idx",
            (event_id,),
        )
    seen = set()
    duplicates = 0
    invalid = 0
    clipped = 0
    gaps = 0
    max_gap = 0.0
    prev = None
    min_t = None
    max_t = None
    for row in rows:
        t = row["t_ms"]
        min_t = t if min_t is None else min(min_t, t)
        max_t = t if max_t is None else max(max_t, t)
        if t in seen:
            duplicates += 1
        else:
            seen.add(t)
        if row["is_valid_location"] != 1:
            invalid += 1
        if sql_clipped(row["ax"], row["ay"], row["az"]):
            clipped += 1
        if prev is not None:
            dt = t - prev
            if dt > server.GAP_MS:
                gaps += 1
            if dt > max_gap:
                max_gap = dt
        prev = t
    return {
        "sampleCount": len(rows),
        "invalidCount": invalid,
        "clippedCount": clipped,
        "gapCount": gaps,
        "duplicateTimeCount": duplicates,
        "maxGapMs": max_gap,
        "minT": min_t,
        "maxT": max_t,
    }


# --------------------------------------------------------------------------
# Read-only guarantees
# --------------------------------------------------------------------------


class ReadOnlyGuaranteeTests(unittest.TestCase):
    def test_training_databases_exist(self):
        for dataset in ("catches", "lbw"):
            self.assertTrue(
                server._db_path(dataset).is_file(),
                f"missing training database for {dataset}",
            )

    def test_connections_are_read_only_and_writes_fail(self):
        for dataset in ("catches", "lbw"):
            path = server._db_path(dataset)
            before = path.stat().st_mtime_ns
            con = ro_connect(dataset)
            try:
                with self.assertRaises(sqlite3.OperationalError):
                    con.execute("CREATE TABLE _should_not_exist (x)")
                with self.assertRaises(sqlite3.OperationalError):
                    con.execute("DELETE FROM samples")
                con.rollback()
            finally:
                con.close()
            self.assertEqual(path.stat().st_mtime_ns, before)
            # The forbidden table was never created.
            check = ro_connect(dataset)
            try:
                names = {
                    r[0]
                    for r in check.execute(
                        "SELECT name FROM sqlite_master WHERE type='table'"
                    )
                }
            finally:
                check.close()
            self.assertNotIn("_should_not_exist", names)


# --------------------------------------------------------------------------
# Catalog
# --------------------------------------------------------------------------


class CatalogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = server.build_catalog()

    def test_dataset_totals(self):
        by_id = {d["id"]: d for d in self.catalog["datasets"]}
        self.assertEqual(by_id["catches"]["count"], 57)
        self.assertEqual(by_id["catches"]["sampleCount"], 69669)
        self.assertEqual(by_id["catches"]["title"], "Catch detection")
        self.assertEqual(by_id["lbw"]["count"], 68)
        self.assertEqual(by_id["lbw"]["sampleCount"], 55848)
        self.assertEqual(by_id["lbw"]["title"], "Bat & pad contact")

    def test_label_counts(self):
        by_id = {d["id"]: d for d in self.catalog["datasets"]}
        self.assertEqual(
            by_id["catches"]["labelCounts"],
            {"catch": 10, "bounce": 13, "unsure": 6, "unlabelled": 28},
        )
        self.assertEqual(by_id["lbw"]["labelCounts"], {"unlabelled": 68})

    def test_event_counts_and_order(self):
        self.assertEqual(len(self.catalog["events"]["catches"]), 57)
        self.assertEqual(len(self.catalog["events"]["lbw"]), 68)
        catch_ids = [e["id"] for e in self.catalog["events"]["catches"]]
        self.assertEqual(catch_ids, sorted(catch_ids))
        lbw_ids = [e["id"] for e in self.catalog["events"]["lbw"]]
        self.assertEqual(lbw_ids, sorted(lbw_ids))

    def test_summary_required_fields(self):
        required = {
            "id",
            "title",
            "label",
            "sessionType",
            "note",
            "sampleCount",
            "videoCount",
            "duration",
            "invalidCount",
            "clippedCount",
            "gapCount",
            "duplicateTimeCount",
        }
        for dataset in ("catches", "lbw"):
            for summary in self.catalog["events"][dataset]:
                self.assertTrue(required.issubset(summary.keys()))
                self.assertIsInstance(summary["id"], int)
                self.assertIsInstance(summary["sampleCount"], int)

    def test_catch_summary_values(self):
        by_id = {e["id"]: e for e in self.catalog["events"]["catches"]}
        c27 = by_id[27]
        self.assertEqual(c27["title"], "Catch 27")
        self.assertEqual(c27["label"], "catch")
        self.assertIsNone(c27["sessionType"])
        self.assertEqual(c27["videoCount"], 3)
        self.assertEqual(c27["sampleCount"], 644)
        self.assertEqual(c27["invalidCount"], 0)
        self.assertEqual(c27["clippedCount"], 8)
        self.assertGreater(c27["duration"], 0)

    def test_lbw_summary_values(self):
        by_id = {e["id"]: e for e in self.catalog["events"]["lbw"]}
        d36 = by_id[36]
        self.assertEqual(d36["title"], "Delivery 36")
        self.assertIsNone(d36["label"])
        self.assertEqual(d36["sessionType"], "pad")
        self.assertEqual(d36["note"], "pad then bat")
        self.assertEqual(d36["videoCount"], 3)

    def test_all_sample_counts_match_sql(self):
        for dataset, key in (("catches", "catch"), ("lbw", "delivery")):
            sql = {
                r[key]: r["n"]
                for r in ro_query(
                    dataset, f"SELECT {key}, COUNT(*) AS n FROM samples GROUP BY {key}"
                )
            }
            for summary in self.catalog["events"][dataset]:
                self.assertEqual(
                    summary["sampleCount"],
                    sql.get(summary["id"], 0),
                    f"{dataset} {summary['id']} sampleCount",
                )

    def test_all_invalid_and_clipped_counts_match_sql(self):
        for dataset, key in (("catches", "catch"), ("lbw", "delivery")):
            rows = ro_query(
                dataset,
                f"SELECT {key}, is_valid_location, ax, ay, az FROM samples",
            )
            invalid = {}
            clipped = {}
            for row in rows:
                eid = row[key]
                if row["is_valid_location"] != 1:
                    invalid[eid] = invalid.get(eid, 0) + 1
                if sql_clipped(row["ax"], row["ay"], row["az"]):
                    clipped[eid] = clipped.get(eid, 0) + 1
            for summary in self.catalog["events"][dataset]:
                eid = summary["id"]
                self.assertEqual(
                    summary["invalidCount"], invalid.get(eid, 0),
                    f"{dataset} {eid} invalidCount",
                )
                self.assertEqual(
                    summary["clippedCount"], clipped.get(eid, 0),
                    f"{dataset} {eid} clippedCount",
                )

    def test_all_duplicate_counts_match_sql(self):
        for dataset, key in (("catches", "catch"), ("lbw", "delivery")):
            sql = {
                r[key]: r["n"]
                for r in ro_query(
                    dataset,
                    f"SELECT {key}, COUNT(*)-COUNT(DISTINCT t_ms) AS n "
                    f"FROM samples GROUP BY {key}",
                )
            }
            for summary in self.catalog["events"][dataset]:
                self.assertEqual(
                    summary["duplicateTimeCount"],
                    sql.get(summary["id"], 0),
                    f"{dataset} {summary['id']} duplicateTimeCount",
                )

    def test_video_counts_match_sql(self):
        catches = {
            r["catch"]: int(r["n"])
            for r in ro_query(
                "catches",
                "SELECT catch, (video_iphone15 IS NOT NULL) "
                "+ (video_iphone17 IS NOT NULL) + (video_pixel IS NOT NULL) AS n "
                "FROM catches",
            )
        }
        for summary in self.catalog["events"]["catches"]:
            self.assertEqual(summary["videoCount"], catches[summary["id"]])
        lbw = {
            r["delivery"]: r["n"]
            for r in ro_query(
                "lbw", "SELECT delivery, COUNT(*) AS n FROM videos GROUP BY delivery"
            )
        }
        for summary in self.catalog["events"]["lbw"]:
            self.assertEqual(summary["videoCount"], lbw.get(summary["id"], 0))

    def test_catalog_is_cached(self):
        self.assertIs(server.build_catalog(), server.build_catalog())


# --------------------------------------------------------------------------
# Catch event detail
# --------------------------------------------------------------------------


class CatchEventTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.event = server.build_event("catches", 27)

    def test_identity_and_reference(self):
        self.assertEqual(self.event["dataset"], "catches")
        self.assertEqual(self.event["id"], 27)
        self.assertEqual(self.event["title"], "Catch 27")
        self.assertEqual(self.event["reference"]["label"], "throw")
        expected = ro_query(
            "catches", "SELECT throw_t_ms FROM catches WHERE catch = 27"
        )[0]["throw_t_ms"]
        self.assertEqual(self.event["reference"]["t_ms"], expected)

    def test_meta_columns_present(self):
        for column in (
            "catch",
            "throw_t_ms",
            "label",
            "label_source",
            "call_pixel",
            "call_iphone17",
            "call_iphone15",
            "video_iphone15",
            "video_iphone17",
            "video_pixel",
        ):
            self.assertIn(column, self.event["meta"])

    def test_sample_count_and_order(self):
        expected = ro_query(
            "catches",
            "SELECT rowid AS rid, t_ms FROM samples WHERE catch = 27 "
            "ORDER BY t_ms, rowid",
        )
        self.assertEqual(len(self.event["samples"]), len(expected))
        # Catch samples have no original idx; the API exposes a stable
        # positional index and preserves the t_ms/rowid ordering.
        for position, (sample, row) in enumerate(zip(self.event["samples"], expected)):
            self.assertEqual(sample["idx"], position)
            self.assertEqual(sample["t_ms"], row["t_ms"])

    def test_t_relative_to_reference(self):
        ref = self.event["reference"]["t_ms"]
        for sample in self.event["samples"]:
            self.assertAlmostEqual(sample["t"], (sample["t_ms"] - ref) / 1000.0, places=9)

    def test_range_is_min_and_max_relative(self):
        times = [s["t_ms"] for s in self.event["samples"]]
        ref = self.event["reference"]["t_ms"]
        self.assertAlmostEqual(self.event["range"][0], (min(times) - ref) / 1000.0, places=9)
        self.assertAlmostEqual(self.event["range"][1], (max(times) - ref) / 1000.0, places=9)

    def test_focus_range_clipped_to_window(self):
        start, end = self.event["focusRange"]
        self.assertAlmostEqual(start, max(self.event["range"][0], -0.5), places=9)
        self.assertAlmostEqual(end, min(self.event["range"][1], 2.8), places=9)
        self.assertLessEqual(start, end)

    def test_t_nano_is_string_and_matches_db(self):
        db = {
            r["t_ms"]: r["t_nano"]
            for r in ro_query(
                "catches", "SELECT t_ms, t_nano FROM samples WHERE catch = 27"
            )
        }
        for sample in self.event["samples"]:
            self.assertIsInstance(sample["t_nano"], str)
            self.assertEqual(sample["t_nano"], str(db[sample["t_ms"]]))

    def test_clipped_and_valid_flags_match_db(self):
        db = {
            (r["t_ms"], r["seq"]): r
            for r in ro_query(
                "catches", "SELECT * FROM samples WHERE catch = 27"
            )
        }
        for sample in self.event["samples"]:
            row = db[(sample["t_ms"], sample["seq"])]
            self.assertEqual(
                sample["clipped"], sql_clipped(row["ax"], row["ay"], row["az"])
            )
            self.assertEqual(sample["valid"], row["is_valid_location"] == 1)

    def test_quality_matches_independent_recompute(self):
        stats = recompute_stats("catches", 27)
        quality = self.event["quality"]
        for field in (
            "sampleCount",
            "invalidCount",
            "clippedCount",
            "gapCount",
            "duplicateTimeCount",
        ):
            self.assertEqual(quality[field], stats[field], field)
        self.assertAlmostEqual(quality["maxGapMs"], stats["maxGapMs"], places=6)

    def test_gap_before_threshold(self):
        for previous, sample in zip(
            [None] + self.event["samples"][:-1], self.event["samples"]
        ):
            if previous is None:
                self.assertFalse(sample["gapBefore"])
            else:
                self.assertEqual(
                    sample["gapBefore"],
                    (sample["t_ms"] - previous["t_ms"]) > server.GAP_MS,
                )

    def test_catch_markers_are_not_invented(self):
        self.assertEqual(self.event["markers"], [])

    def test_catch_videos_are_manual(self):
        self.assertEqual(len(self.event["videos"]), 3)
        cameras = {v["camera"] for v in self.event["videos"]}
        self.assertEqual(cameras, {"iphone15", "iphone17", "pixel"})
        for video in self.event["videos"]:
            self.assertIsNone(video["offsetSeconds"])
            self.assertEqual(video["sync"], "manual")
            self.assertTrue(video["url"].startswith("/media/catch-videos/"))
            self.assertTrue(video["url"].endswith(".mp4"))

    def test_catch_without_video_is_honest(self):
        row = ro_query(
            "catches",
            "SELECT catch FROM catches WHERE video_iphone15 IS NULL "
            "AND video_iphone17 IS NULL AND video_pixel IS NULL LIMIT 1",
        )[0]
        event = server.build_event("catches", row["catch"])
        self.assertEqual(event["videos"], [])
        codes = {w["code"] for w in event["quality"]["warnings"]}
        self.assertIn("no-video", codes)

    def test_catch_33_invalid_locations(self):
        event = server.build_event("catches", 33)
        invalid = [s for s in event["samples"] if not s["valid"]]
        self.assertEqual(len(invalid), 8)
        self.assertEqual(event["quality"]["invalidCount"], 8)

    def test_catch_72_duplicate_timestamps(self):
        event = server.build_event("catches", 72)
        stats = recompute_stats("catches", 72)
        self.assertGreater(event["quality"]["duplicateTimeCount"], 0)
        self.assertEqual(
            event["quality"]["duplicateTimeCount"], stats["duplicateTimeCount"]
        )
        codes = {w["code"] for w in event["quality"]["warnings"]}
        self.assertIn("duplicate-timestamps", codes)


# --------------------------------------------------------------------------
# LBW event detail
# --------------------------------------------------------------------------


class LbwEventTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.event = server.build_event("lbw", 36)

    def test_identity_and_reference(self):
        self.assertEqual(self.event["dataset"], "lbw")
        self.assertEqual(self.event["id"], 36)
        self.assertEqual(self.event["title"], "Delivery 36")
        self.assertEqual(self.event["reference"]["label"], "release")
        release_index = ro_query(
            "lbw", "SELECT release_index FROM deliveries WHERE delivery = 36"
        )[0]["release_index"]
        expected = ro_query(
            "lbw",
            "SELECT t_ms FROM samples WHERE delivery = 36 AND idx = ?",
            (release_index,),
        )[0]["t_ms"]
        self.assertEqual(self.event["reference"]["t_ms"], expected)

    def test_sample_order_preserves_original_idx(self):
        expected = ro_query(
            "lbw", "SELECT idx FROM samples WHERE delivery = 36 ORDER BY idx"
        )
        self.assertEqual(
            [s["idx"] for s in self.event["samples"]],
            [r["idx"] for r in expected],
        )

    def test_meta_columns_and_context(self):
        for column in ("delivery", "session_type", "notes", "release_index",
                       "bounce_index", "contact_index", "events"):
            self.assertIn(column, self.event["meta"])
        self.assertEqual(self.event["meta"]["session_type"], "pad")
        self.assertEqual(self.event["meta"]["notes"], "pad then bat")
        self.assertIsNone(self.event["meta"]["label"])

    def test_markers_are_derived_from_tracker_events(self):
        raw = json.loads(self.event["meta"]["events"])
        db_times = {
            r["idx"]: r["t_ms"]
            for r in ro_query(
                "lbw", "SELECT idx, t_ms FROM samples WHERE delivery = 36"
            )
        }
        ref = self.event["reference"]["t_ms"]
        self.assertEqual(len(self.event["markers"]), len(raw))
        for marker, event in zip(self.event["markers"], raw):
            self.assertEqual(marker["idx"], event["point"])
            self.assertEqual(marker["type"], event["type"])
            self.assertEqual(marker["source"], "tracker")
            self.assertAlmostEqual(
                marker["t"], (db_times[event["point"]] - ref) / 1000.0, places=9
            )
        types = {m["type"] for m in self.event["markers"]}
        self.assertIn("release", types)
        self.assertIn("bounce", types)
        self.assertIn("contact", types)

    def test_focus_range_uses_contact_plus_offset(self):
        contact_index = self.event["meta"]["contact_index"]
        contact_t = ro_query(
            "lbw",
            "SELECT t_ms FROM samples WHERE delivery = 36 AND idx = ?",
            (contact_index,),
        )[0]["t_ms"]
        ref = self.event["reference"]["t_ms"]
        expected_end = min(self.event["range"][1], (contact_t - ref) / 1000.0 + 0.7)
        self.assertAlmostEqual(self.event["focusRange"][1], expected_end, places=9)
        self.assertAlmostEqual(
            self.event["focusRange"][0], max(self.event["range"][0], -0.25), places=9
        )

    def test_missing_contact_falls_back_and_warns(self):
        event = server.build_event("lbw", 47)
        self.assertIsNone(event["meta"]["contact_index"])
        self.assertAlmostEqual(
            event["focusRange"][1], min(event["range"][1], 2.5), places=9
        )
        codes = {w["code"] for w in event["quality"]["warnings"]}
        self.assertIn("missing-contact-index", codes)

    def test_video_offsets_follow_the_contract(self):
        rows = ro_query(
            "lbw",
            "SELECT camera, file, clip_start_t_ms, app_video_start_t_ms "
            "FROM videos WHERE delivery = 36",
        )
        ref = self.event["reference"]["t_ms"]
        by_camera = {v["camera"]: v for v in self.event["videos"]}
        self.assertEqual(set(by_camera), {r["camera"] for r in rows})
        for row in rows:
            video = by_camera[row["camera"]]
            self.assertEqual(video["url"], "/media/" + row["file"])
            chosen = (
                row["clip_start_t_ms"]
                if row["clip_start_t_ms"] is not None
                else row["app_video_start_t_ms"]
            )
            if row["camera"] == "app_behind_bowler":
                self.assertEqual(video["sync"], "manual")
                self.assertIsNone(video["offsetSeconds"])
                self.assertGreater(abs(video["clockDiscrepancySeconds"]), 60)
            else:
                self.assertEqual(video["sync"], "clock")
                self.assertAlmostEqual(
                    video["offsetSeconds"], (chosen - ref) / 1000.0, places=9
                )
        codes = {w["code"] for w in self.event["quality"]["warnings"]}
        self.assertIn("video-clock-disagreement", codes)

    def test_consistent_app_clock_is_retained(self):
        event = server.build_event("lbw", 38)
        video = next(v for v in event["videos"] if v["camera"] == "app_behind_bowler")
        self.assertEqual(video["sync"], "clock")
        self.assertIsNone(video["clockDiscrepancySeconds"])
        self.assertAlmostEqual(video["offsetSeconds"], -3.855359375, places=4)

    def test_delivery_without_video(self):
        event = server.build_event("lbw", 1)
        self.assertEqual(event["videos"], [])
        codes = {w["code"] for w in event["quality"]["warnings"]}
        self.assertIn("no-video", codes)

    def test_quality_matches_independent_recompute(self):
        stats = recompute_stats("lbw", 36)
        quality = self.event["quality"]
        for field in (
            "sampleCount",
            "invalidCount",
            "clippedCount",
            "gapCount",
            "duplicateTimeCount",
        ):
            self.assertEqual(quality[field], stats[field], field)
        self.assertAlmostEqual(quality["maxGapMs"], stats["maxGapMs"], places=6)

    def test_all_samples_have_string_t_nano(self):
        for sample in self.event["samples"]:
            self.assertIsInstance(sample["t_nano"], str)

    def test_event_cache_returns_same_object(self):
        self.assertIs(server.build_event("lbw", 36), server.build_event("lbw", 36))

    def test_missing_event_returns_none(self):
        self.assertIsNone(server.build_event("lbw", 10_000_000))
        self.assertIsNone(server.build_event("catches", 10_000_000))


# --------------------------------------------------------------------------
# Range parser
# --------------------------------------------------------------------------


class ParseRangeTests(unittest.TestCase):
    def test_no_header(self):
        self.assertIsNone(server.parse_range(None, 1000))
        self.assertIsNone(server.parse_range("", 1000))

    def test_full_and_open_ended(self):
        self.assertEqual(server.parse_range("bytes=0-999", 1000), (0, 999))
        self.assertEqual(server.parse_range("bytes=100-", 1000), (100, 999))
        self.assertEqual(server.parse_range("bytes=100-500", 1000), (100, 500))

    def test_end_is_clamped(self):
        self.assertEqual(server.parse_range("bytes=900-5000", 1000), (900, 999))

    def test_suffix(self):
        self.assertEqual(server.parse_range("bytes=-100", 1000), (900, 999))
        self.assertEqual(server.parse_range("bytes=-5000", 1000), (0, 999))

    def test_unsupported_unit_is_ignored(self):
        self.assertIsNone(server.parse_range("items=0-10", 1000))

    def test_multi_range_uses_first(self):
        self.assertEqual(server.parse_range("bytes=0-9,20-29", 1000), (0, 9))

    def test_invalid_ranges(self):
        for header in (
            "bytes=1000-",
            "bytes=abc-def",
            "bytes=-0",
            "bytes=500-100",
            "bytes=",
        ):
            self.assertIs(
                server.parse_range(header, 1000),
                server._INVALID_RANGE,
                header,
            )


# --------------------------------------------------------------------------
# HTTP endpoints
# --------------------------------------------------------------------------


class HttpTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.make_server("127.0.0.1", 0, quiet=True)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=5)

    def request(self, method, path, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        try:
            conn.request(method, path, headers=headers or {})
            response = conn.getresponse()
            body = response.read()
            return response.status, dict(response.getheaders()), body
        finally:
            conn.close()

    def json_request(self, method, path, headers=None):
        status, headers, body = self.request(method, path, headers)
        parsed = json.loads(body.decode("utf-8")) if body else None
        return status, headers, parsed

    # -- API --------------------------------------------------------------

    def test_health(self):
        status, headers, payload = self.json_request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(payload, {"ok": True})
        self.assertIn("application/json", headers["Content-Type"])

    def test_catalog_endpoint(self):
        status, _, payload = self.json_request("GET", "/api/catalog")
        self.assertEqual(status, 200)
        self.assertEqual(len(payload["datasets"]), 2)
        self.assertEqual(len(payload["events"]["catches"]), 57)
        self.assertEqual(len(payload["events"]["lbw"]), 68)

    def test_event_endpoint_catches(self):
        status, _, payload = self.json_request("GET", "/api/event/catches/27")
        self.assertEqual(status, 200)
        self.assertEqual(payload["dataset"], "catches")
        self.assertEqual(payload["id"], 27)
        self.assertEqual(payload["reference"]["label"], "throw")
        self.assertEqual(len(payload["videos"]), 3)
        self.assertEqual(payload["markers"], [])

    def test_event_endpoint_lbw(self):
        status, _, payload = self.json_request("GET", "/api/event/lbw/36")
        self.assertEqual(status, 200)
        self.assertEqual(payload["reference"]["label"], "release")
        self.assertTrue(payload["markers"])
        self.assertEqual(payload["quality"]["sampleCount"], len(payload["samples"]))

    def test_event_matches_cached_builder(self):
        _, _, payload = self.json_request("GET", "/api/event/catches/33")
        self.assertEqual(payload, server.build_event("catches", 33))

    def test_unknown_dataset_404(self):
        status, _, payload = self.json_request("GET", "/api/event/nope/1")
        self.assertEqual(status, 404)
        self.assertIn("error", payload)

    def test_bad_id_400(self):
        for bad in ("abc", "1.5", "-1", "1a"):
            status, _, payload = self.json_request("GET", f"/api/event/catches/{bad}")
            self.assertEqual(status, 400, bad)
            self.assertIn("error", payload)

    def test_missing_event_404(self):
        status, _, payload = self.json_request("GET", "/api/event/lbw/10000000")
        self.assertEqual(status, 404)
        self.assertIn("error", payload)

    def test_extra_path_segments_404(self):
        status, _, _ = self.json_request("GET", "/api/event/catches/27/extra")
        self.assertEqual(status, 404)

    def test_unknown_api_404_json(self):
        status, headers, payload = self.json_request("GET", "/api/does-not-exist")
        self.assertEqual(status, 404)
        self.assertIn("application/json", headers["Content-Type"])
        self.assertIn("error", payload)

    # -- static -----------------------------------------------------------

    def test_static_index(self):
        status, headers, body = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn("text/html", headers["Content-Type"])
        self.assertIn(b"ARC", body)

    def test_static_css(self):
        status, headers, body = self.request("GET", "/styles.css")
        self.assertEqual(status, 200)
        self.assertIn("text/css", headers["Content-Type"])
        self.assertGreater(len(body), 0)

    def test_static_missing_404(self):
        status, _, _ = self.request("GET", "/definitely-not-here.js")
        self.assertEqual(status, 404)

    def test_static_traversal_blocked(self):
        for path in ("/../server.py", "/%2e%2e/server.py", "/..%2fserver.py"):
            status, _, _ = self.request("GET", path)
            self.assertEqual(status, 404, path)

    def test_static_never_serves_sqlite(self):
        status, _, _ = self.request("GET", "/catches.sqlite")
        self.assertEqual(status, 404)

    # -- media ------------------------------------------------------------

    MEDIA_PATH = "/media/catch-videos/catch_27_iphone15.mp4"

    def setUp(self):
        self.media_file = (
            server.DATA_ROOT / "catch-videos" / "catch_27_iphone15.mp4"
        )
        if not self.media_file.is_file():
            self.skipTest("catch 27 iphone15 clip is not present")

    def test_media_full_get(self):
        status, headers, body = self.request("GET", self.MEDIA_PATH)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "video/mp4")
        self.assertEqual(headers["Accept-Ranges"], "bytes")
        self.assertEqual(int(headers["Content-Length"]), self.media_file.stat().st_size)
        self.assertEqual(len(body), self.media_file.stat().st_size)

    def test_media_head_has_no_body(self):
        status, headers, body = self.request("HEAD", self.MEDIA_PATH)
        self.assertEqual(status, 200)
        self.assertEqual(body, b"")
        self.assertEqual(int(headers["Content-Length"]), self.media_file.stat().st_size)

    def test_media_range(self):
        size = self.media_file.stat().st_size
        status, headers, body = self.request(
            "GET", self.MEDIA_PATH, {"Range": "bytes=0-99"}
        )
        self.assertEqual(status, 206)
        self.assertEqual(headers["Content-Range"], f"bytes 0-99/{size}")
        self.assertEqual(int(headers["Content-Length"]), 100)
        self.assertEqual(len(body), 100)
        with open(self.media_file, "rb") as handle:
            self.assertEqual(body, handle.read(100))

    def test_media_suffix_range(self):
        size = self.media_file.stat().st_size
        status, headers, body = self.request(
            "GET", self.MEDIA_PATH, {"Range": "bytes=-50"}
        )
        self.assertEqual(status, 206)
        self.assertEqual(headers["Content-Range"], f"bytes {size - 50}-{size - 1}/{size}")
        self.assertEqual(len(body), 50)

    def test_media_head_with_range(self):
        status, headers, body = self.request(
            "HEAD", self.MEDIA_PATH, {"Range": "bytes=10-19"}
        )
        self.assertEqual(status, 206)
        self.assertEqual(body, b"")
        self.assertEqual(int(headers["Content-Length"]), 10)
        self.assertTrue(headers["Content-Range"].startswith("bytes 10-19/"))

    def test_media_invalid_range_416(self):
        size = self.media_file.stat().st_size
        status, headers, _ = self.request(
            "GET", self.MEDIA_PATH, {"Range": f"bytes={size}-"}
        )
        self.assertEqual(status, 416)
        self.assertEqual(headers["Content-Range"], f"bytes */{size}")

    def test_media_traversal_blocked(self):
        for path in (
            "/media/catch-videos/../../catches.sqlite",
            "/media/../catches.sqlite",
            "/media/catch-videos/..%2f..%2fcatches.sqlite",
        ):
            status, _, _ = self.request("GET", path)
            self.assertEqual(status, 404, path)

    def test_media_unknown_folder_404(self):
        status, _, _ = self.request("GET", "/media/other-videos/foo.mp4")
        self.assertEqual(status, 404)

    def test_media_disallowed_extension_404(self):
        status, _, _ = self.request("GET", "/media/catch-videos/catches.sqlite")
        self.assertEqual(status, 404)

    def test_media_missing_file_404(self):
        status, _, _ = self.request("GET", "/media/catch-videos/no_such_clip.mp4")
        self.assertEqual(status, 404)

    def test_media_nested_path_404(self):
        status, _, _ = self.request("GET", "/media/catch-videos/sub/clip.mp4")
        self.assertEqual(status, 404)


if __name__ == "__main__":
    unittest.main(verbosity=2)
