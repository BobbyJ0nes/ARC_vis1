# ARC / Fieldnotes

A local, read-only explorer for understanding the ARC × UAL CCI hackathon ball data. It connects physical ball trajectories, raw sensor traces, supplied annotations and available video. **It does not classify catches, identify bat/pad contacts, or make LBW decisions.**

## Run

From the project folder:

```sh
python explorer/server.py
```

Open **http://127.0.0.1:8765**. On Windows you can also run `explorer/start.cmd`.

Python's standard library is sufficient: no pip install, npm install, bundler or internet connection is needed at runtime. Keep the original dataset in `data/training/`, or set `ARC_DATA_DIR` to the folder containing both databases and video folders. Legacy extraction locations are still recognised. Stop the server with Ctrl+C. The server binds to loopback, not the local network.

## A useful first walkthrough

1. Start with **Catch 27**, labelled `catch` by a spoken call. Play slowly and watch the side-view position, height and acceleration together. A gap means no readings were observed, not that the ball moved in a straight line between the endpoints.
2. Switch to **Catch 32**, labelled `bounce`. Ask what changes in the observations—not just whether a spike is larger.
3. Inspect **Catch 33**. Some location readings jump far away and are explicitly invalid. They should not produce a fictional flight path. The accelerometer can still have a reading when the location is invalid.
4. Switch to **Bat & pad**, then **Delivery 36** and **Delivery 38**. Their coach notes say `pad then bat` and `bat then pad`. Those notes are context to verify against video, not classifier results. Notice that the supplied contact marker only identifies a tracked event; it does not identify the surface hit.
5. Use the full-window view to see how handling, returns and long recording gaps differ from the short region surrounding the interaction.

### Video discovery, mouse controls and theme

- Dataset tabs now start on **Catch 27** and **Delivery 36**, both with supplied footage. Use **With video only** to filter the library. Catches 1–7 and delivery 1 genuinely have no clips in this package; the empty state lets you jump to an event that does.
- The selected camera preloads a real preview frame. **Play video / Play synced replay**, **Reload clip**, and **Open video** are always available for supplied clips. Opening a clip directly also helps distinguish a browser playback issue from absent footage.
- In **Perspective**, left-drag to orbit, scroll to zoom, and Shift-drag or right-drag to pan. Double-click or **Reset view** restores the camera. Camera drags do not move the sensor cursor. A short click on a recorded point still seeks that observation.
- With the perspective canvas focused, arrows rotate, `+`/`-` zoom, and `0` resets. Standard Ctrl/Cmd browser shortcuts remain available.
- The header's **Dark mode / Light mode** button toggles the entire interface. Your choice persists locally; without an explicit choice, it follows your system theme. Video and graph colours are not inverted.

### Reading the views

- **Side:** along-net/pitch position `x` against height `y`, in metres.
- **Top:** `x` against lateral position `z`, in metres.
- **Perspective:** a schematic projection of those same measured coordinates, not a calibrated camera reconstruction.
- **Traces:** recorded height and acceleration magnitude, or individual accelerometer axes. Clicking a trace moves the shared time cursor.
- **Quality:** samples missing for over 50 ms, invalid locations, repeated timestamps and acceleration saturation. These flags describe data quality; they are not event decisions.
- **Playback:** moves through recording time; stepping selects actual recorded samples. A displayed ball position is a recorded observation, not a physics simulation.

### Video alignment

For LBW phone clips, the SQLite database gives `clip_start_t_ms`. The app camera instead supplies `app_video_start_t_ms`. Where the metadata is consistent, the mapping is:

```
video time (seconds) = sensor timeline time - video offset
video offset = (video start timestamp - reference timestamp) / 1000
```

Some behind-bowler app timestamps disagree with `app_delivery_start_s` by over a minute. If those two fields place the delivery start more than one second apart, the explorer flags the discrepancy and requires manual alignment for that camera instead of pretending it is synchronised. Phone clips are selected by default. This is a consistency guard, not proof that other clock mappings are perfect. Outside a clip's time coverage, the UI says no video frame is available rather than presenting a frozen endpoint as synced.

For catch clips, there is **no explicit first-frame timestamp in the metadata**. They initially play independently. Find the same physical moment in the clip and sensor timeline, then use manual alignment. That is an alignment estimate—not verified synchronisation. Camera offsets are not interchangeable.

Video is a reference for understanding/annotation. The challenge restricts prediction inputs to location and accelerometer data.

## What the data means

- Positions are metres; `y` is height. Catches use a site frame, catcher approximately `x = 0`. LBW uses a pitch frame, stumps at `x = 0`.
- Accelerometer readings are raw units. The README says approximately `0.125` units per g. They are not already m/s² or g, and rotating-ball readings should not be interpreted as simple world-axis motion.
- `mag = sqrt(ax² + ay² + az²)`; it is not a fourth independent sensor.
- At least one axis is flagged saturated when it reaches the observed digital rails, `-2` or `+1.9921875`. A saturated reading cannot reveal how far the physical signal exceeded that limit.
- Timestamp spacing is often around 5 ms, but repeats and gaps remain in the data. No interpolation, smoothing, deduplication or relabelling is applied by the API.
- `t_nano` is returned as a string so JavaScript cannot silently lose integer precision.
- `catch` / `bounce` labels come from spoken-call transcriptions; `unsure` and missing labels are not negative classes.
- `pad` / `batpad` are **session descriptions**, not reliable per-delivery contact labels. All 68 training LBW `label` fields are empty. Tracked release/bounce/contact markers are existing system outputs, not independently verified ground truth.
- Catch windows can include subsequent handling and return throws. Some LBW full windows contain long timestamp gaps. Focused viewing does not remove those original readings.

## Scope and privacy

Only the two original **training SQLite databases** are browsable. The test archive is not served or used by this explorer. SQLite connections are read-only; no annotations are saved to the original data. Media is streamed locally with range requests so the browser can seek without downloading every clip up front. There is no analytics or external runtime asset loading.

## Files

- `server.py` — local API, static files and video streaming.
- `static/index.html`, `styles.css`, `app.js` — interface and shared playback state.
- `static/visuals.js` — trajectory and signal drawing, mouse orbit/pan/zoom.
- `static/theme.css`, `theme.js` — full dark palette and persistent theme selection.
- `tests/` — automated checks.
- `BUILD_CONTRACT.md` — component/API contract used by the implementation agents.
- `project_paths.py` — canonical/legacy dataset discovery and `ARC_DATA_DIR` override.
- `../logs/agent-runs/` — local historical workhorse launch scripts, attribution, summaries and initial checksums; not part of the public repository.
- `../artifacts/validation/` — local test reports and screenshots.
- `../START_HERE.md` and `../context/` — full-workspace agent handoff, when supplied.

## Checks

```sh
python -m unittest discover -s explorer/tests -p "test_*.py"
```

The backend suite has **74 passing tests**, including read-only SQLite, all-event counts, original indices, numeric precision, video clocks, HTTP ranges and traversal protection.

With the already-installed Playwright package and local Chrome/Edge, run the server and then:

```sh
node explorer/tests/browser_smoke.cjs
```

This exercises **32 browser checks** including playback, manual sync, inconsistent clocks, missing observations, stepping tied timestamps, missing video, filters, responsive layout and no external runtime requests. Screenshots and results go to `../artifacts/validation/`. Playwright is a testing dependency only, not required to run the app.

The follow-up suite `node explorer/tests/refinements_smoke.cjs` checks decoded, non-black video frames, actual playback, all three catch cameras, the delivery 6 iPhone 17 clip, video discovery, camera movement without timeline changes, reset, dark-mode persistence and mobile layout.

The API/exporter opens SQLite read-only, and tests compare source-file fingerprints before and after export. Training-table values were also checked against the original archive. Initial local SHA-256 references are kept in the untracked `../logs/agent-runs/source_checksums.json`.

## Implementation attribution

Three parallel Pi processes were explicitly launched through **OpenRouter / `deepseek/deepseek-v4.1-flash`**, thinking **high**, with separate ownership for backend, interface and visualisation. The **Codex connection / `gpt-6-astra`** coordinator specified the shared contract, integrated and corrected the work, and performed end-to-end verification. See `../logs/agent-runs/runs.json` in the full local workspace for the actual process/model records. The mouse-camera and dark-theme follow-up used two further parallel DeepSeek v4.1 Flash Pi agents; their run records are in `../logs/agent-runs/refinement-runs.json`. The coordinator handled video discovery/playback fixes and integration tests.
