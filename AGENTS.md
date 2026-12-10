# ARC / Fieldnotes — agent entry point

## Start here
1. Read `README.md`.
2. In a **full local workspace**, read `START_HERE.md`, then `context/INDEX.md`, `context/PROJECT_STATE.md`, `context/PARALLEL_LOG_CORRECTIONS.md`, and `context/NEXT_SESSION.md`.
3. If those private files are absent, this is a public-only clone. Ask for the private Bebop handoff/full project folder before assuming you have the original data or conversation context.
4. Check `git status` before editing. `docs/` is the published site, NOT the primary UI source.

## Scope
The current research focus is **LBW-related bat-versus-pad contact from raw position and accelerometer samples**, including contact order. This is NOT a complete legal LBW adjudicator. The existing product is an explorer; no classifier has been trained or evaluated.

`deliveries.events`, `contact_index`, `bounce_index`, and `contact_*` are existing tracker outputs/derived metadata, not raw measurements or verified contact-material labels. Do not use them as hidden prediction inputs and then claim raw-signal detection. In LBW coordinates, **x is along the pitch, y is height, z is lateral**. All 68 training LBW `label` fields were NULL at handoff.

## Source and data boundaries
- Edit `explorer/static/` for UI changes; `explorer/server.py` is the read-only local API.
- Original training data: `data/training/`; optional `ARC_DATA_DIR` override. `explorer/project_paths.py` also supports old extraction layouts.
- `docs/` is generated/public and served by GitHub Pages from `main:/docs`.
- `data/`, `references/`, `context/`, `logs/`, `analysis/`, `artifacts/`, `handoff/`, `START_HERE.md`, and `.build-cache/` are local/private, deliberately gitignored. **Never force-add these to the public repository.**
- Do not change original databases, extract/tune on held-out test labels, publish the confidential brief, or upload local conversations.
- Historical logs may contain incorrect technical claims and obsolete paths/PIDs. Curated corrections and the supplied data README take precedence. Never act on another machine's saved PID.
- Keep duplicate timestamp rows; never bridge missing-data intervals or invalid positions as if observed. Do not silently alter signal/video timing.

## Run / publish
- Static preview: `python -m http.server 8080 --bind 127.0.0.1 --directory docs`
- Original-data explorer: `python explorer/server.py` → `http://127.0.0.1:8765/`
- Fast data/UI export reusing videos: `python explorer/build_site.py --output docs --skip-videos`
- Full media export: `uv run --with imageio-ffmpeg python explorer/build_site.py --output docs --jobs 3`
- Python tests: `python -m unittest discover -s explorer/tests -p "test_*.py"`
- Browser tests: `explorer/tests/*smoke.cjs`; reports go to `artifacts/validation/`.

Avoid a full transcode for UI-only work. WebM sources need the demuxer time base; comparing nominal FPS alone is insufficient for variable-frame-rate clips.

## Model routing
When using Pi subagents, preserve the user's chosen connections: heavy planning via `openai-codex / gpt-6-astra`; workhorse via `openrouter / deepseek/deepseek-v4.1-flash`, thinking `high`. Verify live availability/auth on the new machine. Do not substitute OpenRouter's Astra listing for the Codex connection. Attribute model contributions and keep file ownership disjoint when parallelising.
