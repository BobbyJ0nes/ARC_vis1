<!-- built by Claude (Opus 5.5) workers to briefs by Claude (Fable 5.2), in session with Bobby, 10 to 11.12.26. this README was finished by Fable. not Bobby's code or words. -->

# bench

> _provenance:_ built by Claude (Opus 5.5) workers to briefs written by Claude (Fable 5.2), in session with Bobby, 10 to 11.12.26. not Bobby's code or words.
> _working name._ rename it.

what touched the ball, and in what order?

an analysis tool built around `../needle/`: the same rows and the same box, with each delivery's parts named and measured.
nothing here says what touched the ball. there is no classifier. "definite" exists only where you tag it.

## open

double-click `index.html`. no server, no install.

it loads the needle page's rows and core (`../needle/data/raw.js`, `../needle/js/rows.js`, `../needle/js/box.js`).
rename or move needle and those three paths in `index.html` need changing.
only "watch in the explorer" needs the network.

## how it is laid out

every view has the same shape.

- **the stage** is the top window: recorded data only, playing in a loop.
- **below it**: what was derived from the data, in words and tables, and your tags.
- **the list** of deliveries is down the left.
- **every boundary is a divider.** drag it. double-click it to reset. double-click a window's title to fill the view; Escape puts it back. sizes are remembered.

whatever you isolate loops at once. with nothing isolated, the delivery's second loops.
the loop sets its own speed, so a 40 ms jump and a whole second both take a few seconds. the pace slider changes that.
the needle steps from sample to sample. it is never eased.

## the three views

| key | view | for |
|---|---|---|
| `1` | one delivery | read one ball closely, part by part, and tag what you can tell |
| `2` | side by side | hold two moments against each other on one clock |
| `3` | all jumps | see one jump from every delivery at once, on any two measures |

### 1 · one delivery

the box loops on the stage. under it: the timeline (parts, ax, ay, az, size, step), the pitch side on, then the card beside the parts table.
the card states the isolated part in sentences and holds its tag. the table shows six columns; "all measures" shows the rest.

| do | get |
|---|---|
| click a numbered jump or a hold bar on the timeline, a table row, or a jump's number on the pitch | that part is isolated and loops |
| drag across the timeline | that stretch is isolated and loops |
| click elsewhere on the timeline | now moves there |
| double-click the timeline, or `Escape` | let go: back to the delivery's second |
| wheel on the timeline | zoom. "whole recording" at its right end zooms right out |
| `j` `k` | the next / previous jump |
| left / right arrow keys | one sample (shift: ten). stepping pauses the loop |
| up / down arrow keys | the next / previous delivery in the list |
| `space` | play / pause |
| drag / wheel / double-click the box | turn / closer / glide home. `t` turns it slowly |

### 2 · side by side

two clips, A and B, each a delivery and a moment (usually a jump). zero is each clip's own moment, and both needles step together.

- each box's title is its picker: coach notes, the closest in speed from the other session type, every delivery, then that delivery's jumps.
- `x`, or the button between the titles, swaps them.
- "one box, B turned to match A" draws B in A's box, rotated as a whole so its held readings before and after the jump line up with A's. nothing else is changed.
- the timeline overlays size and step for both. the wheel changes how much time is shown; a double-click resets it.
- the pitch shows both paths. below, the sentences sit beside the measures table with B minus A.

raw axis values do not compare across deliveries: each ball is turned differently. sizes, steps, angles, durations, positions and speeds do.

### 3 · all jumps

a scatter of any two measures, one chosen jump per delivery, beside a small box that loops the point you click.

- "which jumps": the first jump near the batter, jump 1 to 3, every jump in the second, the tracker's contact or bounce, or your tagged jumps.
- "grouped by": session type, what the tracker calls it, or your tags.
- each axis title is its measure picker. log scale is at the foot of that menu.
- a click selects a point or a table row and loops it. resting the pointer on another point shows that one for a moment. a double-click or Enter opens it in view one.
- below: one dot strip per measure with each group's median ("most different first" orders them), and a sortable table of the same jumps.
- the plot always follows the list's filter, including its speed band.

## the parts and their measures

found by one rule with two numbers (settings, "how it reads": calm 0.10, break 0.30). stamped `derived`.

- a **jump** is a run of sample-to-sample steps all at least calm, with one at least break.
- a **hold** is a stretch where every step is under calm.

| measure | means |
|---|---|
| lasted | from the last sample before the jump to the last of its big steps, in ms and in rows |
| swing | degrees between the held reading before and the held reading after |
| size before, after; kept | how big each held reading is, in g, and after as a percent of before |
| walls | how many axes touched the sensor's limit. the peak is then "at least" |
| where | the ball's recorded position at the jump: metres from the stumps, metres up |
| speed before, after; kept speed | from a straight-line fit of position against time over the neighbouring hold, in mph |
| deflect | degrees between those two fitted directions |
| gap to next | ms from this jump to the next |

> _checked:_ the 914 jumps match the weave's seams one for one. the fitted speed before jump 1 is 0.93 of the recorded speed (median), within 20 percent for all 68.

## what kind of thing it is

small boxed stamps say so wherever it matters.

| stamp | means |
|---|---|
| `recorded` | the sensor's samples and the tracked position. never smoothed, filled or bridged |
| `derived` | found by the rule: jumps, holds and every measure |
| `tracker`, `clip` | other readers, off until you turn them on in settings. the clip clocks are unverified, and the clip filed under delivery 36 shows a different ball |
| `notes` | session type and coach notes. context |
| `yours` | your tags: pitch / pad / bat / other, sure or unsure, a note |

## keep in mind

- **session type is context, not a label.** the data's own README says pad sessions were "mostly onto the pads". delivery 36 is from a pad session and its coach note reads "pad then bat".
- **the sessions were bowled at different speeds.** median recorded speed: 44.2 mph over the 33 pad-session balls, 52.8 mph over the 35 batpad balls. speed-linked measures differ for that reason alone. the list's speed band and view two's "closest in speed" are there for this.
- **"near the batter" is position only.** the first jump within 2.6 m of the stumps is the jump the tracker calls contact in 59 of the 64 deliveries that have one.
- **tags live in this browser** (`localStorage`, `arc.bench.tags.v1`). export them from settings to keep them; import reads a file back.
- **tagging needs video.** "watch in the explorer" opens the project's public explorer on the same delivery.

## files

| file | holds |
|---|---|
| `index.html`, `bench.css` | the page and its skin |
| `js/read.js` | the reading: jumps, holds and their measures. pure, runs in node too |
| `js/others.js`, `data/others.js` | other readers' marks, kept apart from the samples. `data/` is generated by `analysis/scripts/build_bench_data.py` |
| `js/store.js` | shared state, the loop, windows, tags, number formatting |
| `js/main.js` | the top bar, settings, keys, showing one view at a time |
| `js/list.js` | the deliveries down the left |
| `js/boxview.js`, `js/timeline.js`, `js/place.js` | the box, the lanes, the pitch: shared by the views |
| `js/view-one.js`, `js/view-two.js`, `js/view-all.js` | the three views |
| `css/two.css`, `css/all.css` | views two and three |
| `tests/` | the checks below |

`../needle/js/box.js` gained one optional argument for bench (`opt`: inks, bare, focus, turn). the needle page passes none and draws as before.

a zipped copy of the first version (denser, more controls) is at `analysis/outputs/bench_v1_2026-12-11.zip`.

## checks

from the project root. each prints one line per check.

```sh
node analysis/bench/tests/read.test.cjs   # the reading, in node
node analysis/bench/tests/smoke.cjs       # the frame and view one, headless
node analysis/bench/tests/two.cjs         # view two
node analysis/bench/tests/all.cjs         # view three
```

## placeholders

the rule's two numbers, how long a loop takes, the default window sizes, the colours, 2.6 m for "near the batter". all first guesses.

> _field note:_ the box draws each distinct reading as a centre and a size. that is already the shape of a splat.

## for whoever adds a view

_v2 (11.12.26): the loop, resizable windows, filling, shared view options and the stage rules are new; everything
else below still works as in v1._ register the view, build inside the element you are given, and listen for changes.
each file's top comment has its full API.

```js
B.registerView('two', { mount(el) {}, show() {}, hide() {}, key(e) { return false; } });
B.on((state, why, patch) => {});      // why: 'pos' 'loop' 'play' 'pace' 'pick' 'delivery' 'view' 'rule' 'tags' 'layers'
                                      //      'mode' 'a' 'b' 'win' 'filter' 'sort' 'opts' 'layout' 'fill' 'ready'
B.set({ a: B.clipOf(pick) }, 'a');    // state: mode, di, pos, view, pick, a, b, win, layers, filter, sort,
                                      //        playing, pace, loop, opts
// a clip is { di, at, label, kind: 'jump' | 'hold' | 'range', i }; a range has i null and carries k0, k1
// filter is { session, noted, tagged, speed: { lo, hi } } (mph, null = no limit); B.listPasses(d) is the list's own test
```

### the loop (one for every view; the frame runs it, a view only says what to loop)

- `state.loop = { s0, s1 }` is a stretch of slots **on your view's own clock**; `state.pos` is now on that clock.
  view one uses the delivery's slots; a view with clips on a shared clock can use slots from each clip's moment.
- `B.setLoop(s0, s1, at)` sets it and moves now to `s0` (or to `at` when it lies inside). call it in `show()` and
  whenever what your view isolates changes: another view may have looped its own stretch meanwhile.
- `state.playing` (true on open, unless the system asks for less motion), `B.toggle(on)`; space is wired for you.
  `state.pace` (0.25 to 4), `B.setPace(p)`. one pass takes `clamp(2.5 + 3.5 × length in s, 2.5, 8) / pace` seconds
  (`B.passSeconds()`), then now rests 0.5 s on the last slot and starts again. it steps in whole slots, never eased.
- you hear `'pos'` only when the whole slot changes, so redraw on `'pos'` and `'loop'`, never on a frame of your own.
  `B.set({ pos }, 'pos')` moves now and the loop carries on from there (a click on a timeline); to step and stop,
  `B.toggle(false)` first.
- on the stage, `B.playControl()` (play / pause and pace), `B.loopBar(stageEl)` (the progress line along its bottom
  edge) and `B.stageHint(stageEl, key, text)` (the one-time hint) do the rest. the timeline draws the loop as a bracket
  on its time axis: pass `loop: [t0, t1]` to `tl.set`.

### windows

- `B.split(el, { dir: 'row' | 'col', key, sizes: [fractions], min: px | [px each], fold })`: el's children become
  windows with a gutter between each pair. 'row' sets them side by side, 'col' stacks them. sizes are remembered in
  localStorage (`arc.bench.layout.v1`) by `key`, so give each split its own (view one uses `one.rows`, `one.lower`;
  the frame uses `frame`). a drag never takes a window under its `min`; double-click a gutter for the defaults;
  `B.resetLayout()` (in settings) resets them all. pick mins that still fit at 1366 x 700.
- `B.fillable(panel, titleEl)`: double-click the title and the panel fills its view; Escape or another double-click
  puts it back (`B.unfill()`). make every window title fillable.
- canvases (`B.BoxView`, `B.Timeline`, `B.Place`) redraw themselves when their element changes size.

### the stage (the top window of a view)

recorded data only, with almost nothing on it: a title line (top left), a small readout (bottom left), play / pause
and pace (bottom right), that window's "?", and at most one switch that changes what the stage itself shows.
derived numbers, sentences, tags and tables go below. view one's stage is the pattern: `.ov` overlays over a canvas
host, the canvas behind them taking the pointer everywhere else.

### view options

`state.opts = { twoAxes: false, near: 2.6 }`, set from the settings drawer with why = `'opts'`. `twoAxes`: view two
shows each clip's own ax, ay, az; `near`: view three's "near the batter", metres from the stumps. read them; add a
new one in `index.html` (the drawer's "view options") and `main.js`.

| part | call |
|---|---|
| the box | `B.BoxView(el).set({ items: [{ d, k0, k1, now, focus, ink: 'recorded' \| 'a' \| 'b', turn }] })`. two items share one box |
| the timeline | `B.Timeline(el, { lanes, zeroLabel, top, partOnly, onNow, onBrush, onView, onReset, onPart }).set({ tracks: [{ d, anchor, ink, label, key }], t0, t1, now, shade, pick, loop })`. a lane with `of` (`B.lane('parts', { of: 'a' })`, `B.lane('size', { of: 'both', weight: 3 })`) is drawn exactly where listed; without `of`, per-track lanes repeat per track and overlays draw every track. a tagged jump's marker carries its tag (colour and two letters), so no tags lane is needed. `partOnly`: a click on a jump marker or hold bar calls `onPart` alone |
| the pitch | `B.Place(el, { onRow, onJump, title }).set({ tracks: [{ d, k0, k1, now, focus, ink, label }] })`. `onJump(ti, i)`: a click on a jump's number |
| tags | `B.tagControl(d, jump, { compact })`, `B.swatch(tag)`, `B.tags.get / set / all / forDelivery / find / export / import` |
| words | `B.fmt.g / ms / deg / mph / m / pct / signed / num` (a centred dot for a missing value), `B.jumpLabel(d, jump)`, `B.partLabel(pick)` |
| picks and clips | `B.pickOf(di, kind, i)`, `B.rangePick(di, k0, k1)`, `B.partOf(pick)`, `B.clipOf(pick)`, `B.clipOfJump1(di)`, `B.choose(di)` |
| canvas | `B.fit(canvas)`, `B.schedule(key, fn)` (once, next frame), `B.INK` colours, `B.camera.setTurning(on)` |
| help and links | `B.helpButton(title, lines)` (a "?" that opens 4 to 6 lines), `B.explorerUrl(d)` with `B.EXPLORER_TIP` for its tooltip |
| the loop and windows | `B.setLoop`, `B.toggle`, `B.setPace`, `B.passSeconds`, `B.playControl()`, `B.loopBar(el)`, `B.stageHint(el, key, text)`, `B.split`, `B.splitOf(key)`, `B.resetLayout()`, `B.fillable`, `B.unfill()` |
