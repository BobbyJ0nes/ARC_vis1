# ARC Fieldnotes — local ball-data explorer

## Goal
Build an intuitive, polished, local-only visual explorer connecting raw SQLite ball tracking, sensor signals, and available video. This is an understanding tool, NOT a classifier or umpiring system. Do not train models, modify original data, inspect test labels, or upload data. All runtime assets local; no CDN.

## Ownership
- Backend agent: `explorer/server.py`, `explorer/tests/test_server.py` ONLY.
- Interface agent: `explorer/static/index.html`, `explorer/static/styles.css`, `explorer/static/app.js` ONLY.
- Visualization agent: `explorer/static/visuals.js` ONLY.
- Coordinator handles integration, README, browser testing, and shared contract. Do not edit other owners' files. Read the actual data README and analysis audit for context.

## Runtime
Python standard-library HTTP server (ThreadingHTTPServer, bind 127.0.0.1, default port 8765), SQLite read-only. Vanilla modern JS ES modules, CSS and HTML; no bundler or external packages. `python explorer/server.py` runs from any working directory. Database root is `data/training/` relative to repository root, resolved by `project_paths.py`; `ARC_DATA_DIR` overrides it and legacy extraction locations remain supported. Only training datasets.

## HTTP API (fixed shared contract)
`GET /api/health` -> {"ok": true}

`GET /api/catalog` ->
```
{
  "datasets": [
    {"id":"catches","title":"Catch detection","count":57,"sampleCount":69669,"labelCounts":{"catch":10,"bounce":13,"unsure":6,"unlabelled":28}},
    {"id":"lbw","title":"Bat & pad contact","count":68,"sampleCount":55848,"labelCounts":{"unlabelled":68}}
  ],
  "events": {"catches":[SUMMARY,...], "lbw":[SUMMARY,...]}
}
```
SUMMARY = {id:integer, title:string, label:string|null, sessionType:string|null, note:string|null, sampleCount:integer, videoCount:integer, duration:number(seconds), invalidCount:integer, clippedCount:integer, gapCount:integer, duplicateTimeCount:integer}

`GET /api/event/{dataset}/{integer-id}` ->
```
{
 "dataset":"catches"|"lbw", "id":27, "title":"Catch 27",
 "meta": {original metadata columns},
 "reference":{"t_ms":number, "label":"throw"|"release"},
 "range":[minRelativeSeconds,maxRelativeSeconds],
 "focusRange":[startSeconds,endSeconds],
 "samples":[{"idx":integer,"t":relativeSeconds,"t_ms":number,"t_nano":string,"seq":integer,"x":number,"y":number,"z":number,"ax":number,"ay":number,"az":number,"mag":number,"variance":number,"valid":boolean,"clipped":boolean,"gapBefore":boolean},...],
 "markers":[{"t":number,"type":"release"|"throw"|"bounce"|"contact"|otherTrackedType,"label":string,"source":"tracker"|"metadata","idx":integer|null},...],
 "videos":[{"camera":string,"url":"/media/catch-videos/filename.mp4","offsetSeconds":number|null,"sync":"clock"|"manual","note":string},...],
 "quality":{"sampleCount":integer,"invalidCount":integer,"clippedCount":integer,"duplicateTimeCount":integer,"gapCount":integer,"maxGapMs":number,"warnings":[{"code":string,"message":string},...]}
}
```
- `t = (t_ms - reference.t_ms)/1000`. Catches use supplied throw_t_ms. LBW use sample at release_index.
- `video.currentTime = timelineTime - offsetSeconds`. For LBW offset = ((clip_start_t_ms or app_video_start_t_ms) - reference.t_ms)/1000. App delivery_start_s is not an extra offset to add. Integration discovery: if app offset + app_delivery_start_s differs from zero by >1s, the fields are inconsistent; return sync=manual, offsetSeconds=null, clockDiscrepancySeconds=that difference and a warning. Keep the raw source metadata unchanged. Default to iphone15, not the app camera. Outside clip coverage, explicitly show no video frame rather than clamp and claim sync. Catches do NOT have explicit video start clocks: offsetSeconds=null, sync=manual; UI must clearly say manual alignment, not claim exact sync. User can align the current video frame to current sensor cursor, edit offset, or use independent playback. Disable automatic sync for unaligned manual clips.
- Sample ordering: LBW original idx; catches t_ms with stable rowid tie break. Preserve all samples, repeated timestamps, and original idx; represent t_nano as string (JS precision).
- clipped = any ax/ay/az <= -2 or >= 1.9921875. gapBefore = previous sample interval > 50 ms. No smoothing/interpolation.
- focusRange: catches roughly [-0.5, 2.8] relative to throw, clipped to range; LBW [-0.25, contact time + 0.7] relative to release (fallback 2.5s), clipped to range. Full window available; don't silently discard background samples.
- Marker indices from original events. No invented catch/contact markers.
- Missing labels are unknown. LBW session_type is context, NOT contact truth. Coach notes are unverified.
- Return JSON 400/404 for bad routes/IDs; no stack traces. Static files confined to `static/`. Media confined to known video folders; correct MIME and HTTP Range/HEAD support. Do not serve .sqlite or arbitrary paths.

## Shared visualization module interface
`import { createTrajectory, createSignals } from './visuals.js'`

`createTrajectory(canvas, onSeek)` returns:
- `setEvent(event)`
- `setRange([start,end])`
- `setTime(t)`
- `setView('side'|'top'|'perspective')`
- `resize()`
- `destroy()`

`createSignals(canvas, onSeek)` returns:
- `setEvent(event)`
- `setRange([start,end])`
- `setTime(t)`
- `setMode('overview'|'axes')`
- `resize()`
- `destroy()`

Integration extension: `setTime(t, sampleIdx?)` may receive an original sample idx to select an exact row when timestamps are tied. Both visuals and readouts use the same actual row. All rows remain step-accessible. When the cursor is strictly inside a >50ms gap, readouts show no current observation.

Each canvas owns its resize observer / DPR backing size. Parent sets CSS dimensions / container height. onSeek(relativeSeconds) synchronizes app cursor. Trajectory clicking a visible sample seeks its time; signals pointerdown/drag seeks. Break trajectories at invalid locations and >50ms gaps; do not draw bogus outlier jumps. Axes/grid use physical units. Position marker is an actual recorded sample, not interpolated; hide/dim during missing-data gaps and label no observation. Show honest gap shading and clipping in signals, readable event markers and a shared cursor. Signal rows overview = height y + mag; axes mode = ax/ay/az + mag (separate stacked rows or suitable clear rendering). Signals retain original sensor readings even where position invalid. Distinguish location-invalid from missing sensor samples.

## UX direction
Product name ARC / FIELDNOTES. Warm off-white / ink shell, restrained teal + burnt orange accents, dark rich trajectory stage, typography system sans with monospace numeric accents. Elegant technical sports analysis, not generic dashboard cards. Desktop sidebar event library, main story header, movement/video side by side, transport and traces with readouts. Responsive to mobile stacked layout. No external fonts. Clear hierarchy, fine rules, generous spacing, intentional loading/error/empty states. Keyboard accessible labels/focus, space play/pause only when not editing inputs, arrow keys step actual recorded samples.

- Dataset segmented tabs (Catches / Bat & pad), event search/filter, label pills, numbered event cards.
- Default catch 27 if available; featured buttons for 27/32/33/34 and LBW 36/38 are educational examples, never classifier results.
- Shared scrubber, play/pause, rates .25x/.5x/1x, prev/next sample, focus/full-window toggle, time readout relative to reference.
- Trajectory view tabs side/top/perspective and clear legend. Side x-y, top x-z. Ground y=0, catcher at x~0 vs stumps x=0; do not imply exact camera reconstruction.
- Video dropdown; missing camera empty state; readable manual-sync vs tracking-clock badges; camera codec failures graceful with open-original link. Use no autoplay sound.
- Show current position, magnitude raw (~8 raw-unit multiplier to g per README, if converting label approximate), clipped state, location validity, sample index / sequence.
- Context / learning drawer or panel: what question this event addresses, supplied label provenance or coach note, caveat that no final decision is inferred. Explain axes, saturation, time gaps, and weak ground truth in plain language.
- Quality strip: gap count (>50ms), clipping, invalid locations, tied timestamps. A label of catch/bounce is spoken-call annotation, not measured output. Full-data window may include returns/handling.
- Avoid graphs which visually connect across missing data. Do not autoscale to invalid position outliers.
- No test-set browsing or editing annotations in this first version.

## Facts
57 catches: 10 catch,13 bounce,6 unsure,28 missing; 50 with video,137 clips. 68 LBW:33 pad,35 batpad across3 sessions; all label NULL;67 with video,192 clips. Notes36='pad then bat',38='bat then pad',39='bat stmps',40='pb'. Typical cadence5ms but gaps/ties. Accelerometer scale about0.125/g; rails -2,+1.9921875; ~20.34% LBW rows clip at least one axis. mag=sqrt(ax²+ay²+az²). Catches x along net/catcher≈0; LBW x along pitch/stumps=0; y height. Video/metadata aid understanding, not allowed prediction inputs per brief.
