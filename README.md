# ARC / Fieldnotes

An interactive ball-data explorer for the **ARC × UAL CCI hackathon**. Connect recorded ball movement to sensor traces and reference video without treating noisy readings or weak labels as a final decision.

## Open in your browser

**[Launch Fieldnotes](https://bobbyj0nes.github.io/ARC_vis1/)**

The published site is self-contained: no Python server, account, API key, analytics or external asset CDN is required.

### Explore

- **Catch 27 vs 32:** inspect a supplied catch label alongside a bounce label.
- **Deliveries 36 vs 38:** coach notes say “pad then bat” and “bat then pad”; neither is a model prediction.
- Scrub through raw signals and recorded positions; step through individual samples, including timestamp ties.
- Switch side/top/perspective views. Drag the perspective to orbit, scroll to zoom, Shift/right-drag to pan, and double-click to reset.
- Switch cameras, play video or synced replay, and manually align clips without reliable clocks.
- Use **With video only** to filter out tracking-only events.
- Toggle a persistent dark/light theme.

## What's published

The `docs/` directory contains the browser app, training-event JSON exports, and compressed **video previews**. Video previews fit within 1280×720, use H.264/AAC, and retain the source clip timing without intentional frame-rate reduction or trimming. They are intended for inspection, not precision adjudication.

The export preserves raw sensor samples and supplied annotations. It does **not** smooth missing intervals, invent trajectories, infer contact surfaces or classify events. Catch labels are spoken calls; LBW session types are context rather than per-contact truth. Inconsistent video-clock metadata is flagged instead of silently repaired.

The confidential presentation, original recordings/databases, raw CSV exports, test archive, local logs and credentials are **not included in this repository**.

## Run the published version locally

```sh
python -m http.server 8080 --directory docs
```

Open `http://localhost:8080/`. This uses only the committed static files.

## Develop against the original local dataset

If you have the original training data at `data/training/`:

```sh
python explorer/server.py
```

Open `http://127.0.0.1:8765/`. SQLite is opened read-only. An optional `ARC_DATA_DIR` environment variable can point to the folder containing both databases and video folders; legacy extraction paths still work. See [`explorer/README.md`](explorer/README.md) for details.

New agents should read [`AGENTS.md`](AGENTS.md). A full local transfer also includes `START_HERE.md`, `context/` and `logs/conversations/`; these private handoff materials and the original data are deliberately absent from this public repository. A Git clone alone is not the complete research workspace.

## Rebuild the browser edition

With the original local data available:

```sh
uv run --with imageio-ffmpeg python explorer/build_site.py --output docs
```

This exports data and creates compressed browser previews. Subsequent builds reuse unchanged media. For a frontend/data-only update that reuses existing previews:

```sh
python explorer/build_site.py --output docs --skip-videos
```

GitHub Pages serves the committed `docs/` directory on `main`. Publishing does not require running the SQLite server on GitHub.

## Tests

```sh
python -m unittest discover -s explorer/tests -p "test_*.py"
```

Database-dependent tests require the original local dataset. Browser checks in `explorer/tests/` use Playwright and Chrome/Edge; neither is needed to use the published app.

## Implementation

Built with a Codex-connected planning/integration agent and parallel **Pi / OpenRouter / DeepSeek v4.1 Flash** workhorses. All application runtime code is local HTML, CSS and JavaScript, with a standard-library Python API/exporter for development.
