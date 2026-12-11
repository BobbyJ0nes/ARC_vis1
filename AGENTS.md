# ARC / Fieldnotes — agent entry point

## Start here
1. Read `README.md`. It is the map: four pages over one set of rows, and how to run them.
2. In a **full local workspace**, read `START_HERE.md`, then `context/INDEX.md`, `context/PROJECT_STATE.md`, `context/PARALLEL_LOG_CORRECTIONS.md`, and `context/NEXT_SESSION.md`.
3. If those private files are absent, this is a public-only clone. Ask for the private Bebop handoff/full project folder before assuming you have the original data or conversation context.
4. Check `git status` before editing. `docs/` is the published site, NOT the source of anything.

## Scope
The current research focus is **LBW-related bat-versus-pad contact from raw position and accelerometer samples**, including contact order. This is NOT a complete legal LBW adjudicator. The repository is an instrument for inspecting the recorded data; no classifier has been trained or evaluated.

`deliveries.events`, `contact_index`, `bounce_index`, and `contact_*` are existing tracker outputs/derived metadata, not raw measurements or verified contact-material labels. Do not use them as hidden prediction inputs and then claim raw-signal detection. In LBW coordinates, **x is along the pitch, y is height, z is lateral**. All 68 training LBW `label` fields were NULL at handoff.

The accelerometer's axes turn with the ball: never draw or use them as a direction on the pitch. 0.125 raw is 1 g; it clips near 16 g. Speed comes from position, not from the accelerometer.

## The pieces
| folder | page | holds |
|---|---|---|
| `explorer/` | 1 overview | `static/` (UI source), `server.py` (read-only local API), `build_site.py` (builds `docs/`) |
| `needle/` | 2 one delivery | the page; `data/raw.js` (the rows every page reads); `js/rows.js`, `js/box.js`, `js/links.js` (shared); `tools/build_rows.py` |
| `bench/` | 3 every jump | the page; `js/read.js` (the reading: jumps, holds, measures); `data/others.js` (other readers' marks, kept apart); `tools/` |
| `pitch/` | 4 3D + controller | the page; uses needle's rows, bench's reading and `rc/rc.js` |
| `rc/` | the controller | `bridge.mjs` (controller bridge and the local server for the whole site), `rc.js` (`window.RC`), `keys.js` (the controller as a page's own keys: overview, needle, bench), `index.html` (live check) |
| `docs/` | published copy | generated. `docs/needle`, `docs/bench`, `docs/pitch`, `docs/rc` are copies of the top-level folders |

Dependencies run one way: pitch → bench → needle. `needle/js/links.js` carries the delivery between pages as `?d=<id>`; the overview uses `#/lbw/<id>`.

## Source and data boundaries
- Edit the top-level folders (`explorer/static/`, `needle/`, `bench/`, `pitch/`, `rc/`). Never edit `docs/`: run `python explorer/build_site.py --app-only` to refresh it, and `--app-only --check` to confirm it matches.
- `needle/data/raw.js` and `bench/data/others.js` are generated. Change the scripts in `tools/`, not the files.
- Original training data: `data/training/`; optional `ARC_DATA_DIR` override. `explorer/project_paths.py` also supports old extraction layouts.
- `docs/` is generated/public and served by GitHub Pages from `main:/docs`.
- `data/`, `references/`, `context/`, `logs/`, `analysis/`, `artifacts/`, `handoff/`, `START_HERE.md`, and `.build-cache/` are local/private, deliberately gitignored. **Never force-add these to the public repository.** `analysis/` is the private workshop: a finished piece moves out of it to the top level, as the four pieces did.
- Do not change original databases, extract/tune on held-out test labels, publish the confidential brief, or upload local conversations.
- Historical logs may contain incorrect technical claims and obsolete paths/PIDs. Curated corrections and the supplied data README take precedence. Never act on another machine's saved PID.
- Keep duplicate timestamp rows; never bridge missing-data intervals or invalid positions as if observed. Do not silently alter signal/video timing.
- What another reader said (tracker marks, clip sound, coach notes, session type) stays apart from the recorded samples and is stamped as theirs. Anything computed is stamped `derived` or `fitted` and says how.
- `rc/bridge.mjs` serves only `docs/` and the four piece folders, on 127.0.0.1. Keep it that way: the repository root also holds private data.
- The controller's CLI (`dji-rc-joystick`) is third-party and is not committed. It goes in `rc/bin/` (ignored).
- A page looks for the bridge by itself only from disk or from 127.0.0.1 (`RC.wanted()`). On the public site it needs `?rc=on`: do not make a public page probe a visitor's laptop unasked.
- Checks that drive a page by hand open it with `?rc=off`, so a controller that happens to be on cannot move it.

## Run / publish
- Everything, locally: `node rc/bridge.mjs` → `http://127.0.0.1:5198/` (overview) and `/needle/` `/bench/` `/pitch/` `/rc/`. Works with no controller.
- From disk, no server: `needle/index.html`, `bench/index.html`, `pitch/index.html`.
- Static preview: `python -m http.server 8080 --bind 127.0.0.1 --directory docs`
- Original-data explorer: `python explorer/server.py` → `http://127.0.0.1:8765/` (also serves the four pieces)
- Republish pages and app only (no database needed): `python explorer/build_site.py --app-only`
- Fast data/UI export reusing videos: `python explorer/build_site.py --output docs --skip-videos`
- Full media export: `uv run --with imageio-ffmpeg python explorer/build_site.py --output docs --jobs 3`

Avoid a full transcode for UI-only work. WebM sources need the demuxer time base; comparing nominal FPS alone is insufficient for variable-frame-rate clips.

## Checks
- The reading, in node: `node bench/tests/read.test.cjs`
- Pages, headless (need `playwright-core`; `PLAYWRIGHT_CORE` can point at a copy): `node needle/tests/check.cjs <folder>`, `node pitch/tests/check.cjs`, `node bench/tests/smoke.cjs`, `two.cjs`, `all.cjs`
- The way between pages: `node rc/tests/way.cjs`
- `docs/` matches the sources: `python explorer/build_site.py --app-only --check`
- Data rebuilds identically (needs the database): `python needle/tools/build_rows.py --check`, `python bench/tools/build_others.py --check`
- Python tests: `python -m unittest discover -s explorer/tests -p "test_*.py"`
- Explorer browser tests: `explorer/tests/*smoke.cjs`; reports go to `artifacts/validation/`.

## Model routing and attribution
When using Pi subagents, preserve the user's chosen connections: heavy planning via `openai-codex / gpt-6-astra`; workhorse via `openrouter / deepseek/deepseek-v4.1-flash`, thinking `high`. Verify live availability/auth on the new machine. Do not substitute OpenRouter's Astra listing for the Codex connection. Attribute model contributions and keep file ownership disjoint when parallelising.

Every model-written file says so in its first lines (which model, which date, "not Bobby's code"). Keep that when you add or change files, and label a model's reading of the data as the model's.
