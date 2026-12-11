# ARC / Fieldnotes

> _provenance:_ this page was written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's words.
> the last section says who did what.

a cricket ball with a sensor inside.
this repository treats what it recorded as a material: raw rows to pick up, turn over and look at closely.

the question (LBW review): **from the accelerometer and the ball's position alone, did the ball hit the bat or the pad?**

**[open it](https://bobbyj0nes.github.io/ARC_vis1/)** · nothing to install.

## four pages, one set of data

68 recorded LBW deliveries. 55,848 samples, one every 5 ms.
each page goes a step closer. a link carries the delivery you are looking at from one page to the next.
in the overview the three closer pages sit as cards under the delivery: hover one to render it there, click to open it.

| | page | for | folder |
|---|---|---|---|
| 1 | [overview](https://bobbyj0nes.github.io/ARC_vis1/) | every event: the path, the sensor traces, the video | `explorer/` |
| 2 | [needle](https://bobbyj0nes.github.io/ARC_vis1/needle/) | one delivery, sample by sample: what the ball felt | `needle/` |
| 3 | [bench](https://bobbyj0nes.github.io/ARC_vis1/bench/) | every jump in the accelerometer, measured and compared | `bench/` |
| 4 | [pitch](https://bobbyj0nes.github.io/ARC_vis1/pitch/) | the path in 3D, the accelerometer as a lens on it. made to be held | `pitch/` |
| | [hands](https://bobbyj0nes.github.io/ARC_vis1/rc/) | a DJI RC controller as the interface: dials for time and zoom, sticks for the view | `rc/` |

## run it

- **online:** the links above.
- **from a clone, no server:** double-click `needle/index.html`, `bench/index.html` or `pitch/index.html`.
- **everything, locally** (Node 18 or later, nothing to install):

  ```sh
  node rc/bridge.mjs
  ```

  then open <http://127.0.0.1:5198/>. that is the overview, with the pages at `/needle/` `/bench/` `/pitch/` `/rc/`.
  it works with or without a controller.
- **without Node:** `python -m http.server 8080 --directory docs`, then <http://localhost:8080/>.

mouse and keys do everything. `?` on bench and on pitch lists them.

**the controller.** a DJI RC (RM330) on the same wifi as the laptop, aircraft off. run the bridge, open any page from it.
on every page: left dial is time, the back buttons are the next jump or delivery, pause plays and pauses.
pitch adds the rest: right dial closer and further, right stick swings round, left stick slides, the C · N · S switch sets how fast the hands act.
it needs a third-party CLI that is not in this repository. [`rc/README.md`](rc/README.md) has the route and what was measured.
the published site never looks for a controller unless its address ends in `?rc=on`.

## the accelerometer as a signal

- **it turns with the ball.** its three axes are never a direction on the pitch. what can be read is how big the reading is and how fast it changes.
- **it has walls.** 0.125 in its own units is 1 g, and it stops near 16 g. needle draws that range as a box. a sample on a wall is marked: the true value is beyond.
- **in flight it holds steady.** our reading: the size of that steady hold is the spin, the sensor being carried round the ball's centre. it is not speed. speed comes from position.
- **a contact is a jump.** the reading leaps from one hold to another inside a few samples.
  bench finds every jump with one rule and two numbers: a run of sample-to-sample changes all at least 0.8 g, with one at least 2.4 g.
  914 jumps in the 68 deliveries. both numbers are sliders on the page.
- **the contact near the batter** is chosen from recorded position alone: the first jump within 2.6 m of the stumps.
  the supplied tracker calls that same jump "contact" in 59 of the 64 deliveries where it marks one. the tracker is never an input.
- **what a jump carries:** how long it lasted, how many samples sat on a wall, the hold before and after, whether another jump follows it, and from position the speed in, the speed out and the turn.

## data as a material

- raw rows only. nothing is smoothed, filled or dropped. lost samples stay as gaps. rows with the same timestamp stay separate.
- what another reader said is kept apart and stamped as theirs: the tracker's marks, the sound in the clips, the coach's notes, the session type.
- anything worked out is stamped `derived` or `fitted`, and says how it was made.
- the reading happens in the page, with its numbers in view. the same rows give the same numbers every time.
- you tag what you can tell. tags stay in your browser and can be saved as a file.

## what it shows so far

this is an instrument, not a classifier. no model was trained. nothing here has been run on the held-out test set.

what the measures say on the 68 training deliveries, inside one band of bowling speed (45 to 56 mph):

| after the contact (median) | "pad" sessions, 14 balls | "batpad" session, 33 balls |
|---|---|---|
| speed kept | 38 % (quartiles 30 to 49) | 23 % (18 to 35) |
| moved along the pitch in 0.2 s | 0.43 m on, toward the stumps | 0.08 m back |
| turned | 73° | 104° |

`node bench/tools/after_contact.cjs` prints it, with every delivery's row.

read it with care:

- session type is context, not a label of what touched each ball. the pad sessions are "mostly onto the pads".
- the sessions differ in bowler and in speed. 68 deliveries is few.
- recorded positions wobble by about 10 cm, and the fitted speeds carry that. the turn depends on the window fitted (60 to 260 ms after the contact here).
- the next step is a rule built from these measures on the 68, then run once on the held-out set.

## where things are

```text
explorer/   page 1. its source, a read-only Python API over the original data, the site builder
needle/     page 2. also the rows every page reads (data/raw.js) and the script that makes them
bench/      page 3. the reading (js/read.js): jumps, holds, their measures
pitch/      page 4
rc/         the controller: bridge.mjs (also the local server), rc.js and keys.js (the page's side), a live check page
docs/       the published site. generated, do not edit
```

each folder has its own README. pitch uses bench's reading, and bench uses needle's rows: one set of rows, one reading.
after changing a page, `python explorer/build_site.py --app-only` copies it into `docs/`.

## check it

```sh
node bench/tests/read.test.cjs                      # the reading, in node. needs nothing else
node bench/tools/after_contact.cjs                  # the table above
python explorer/build_site.py --app-only --check    # docs/ matches the sources

node rc/tests/way.cjs                               # walks overview, needle, bench, pitch with one delivery, then the controller on each
node needle/tests/check.cjs <folder for pictures>   # each page in a headless browser
node pitch/tests/check.cjs
node bench/tests/smoke.cjs && node bench/tests/two.cjs && node bench/tests/all.cjs

python needle/tools/build_rows.py --check           # the rows rebuild identically from the database
python bench/tools/build_others.py --check
python -m unittest discover -s explorer/tests -p "test_*.py"
```

the browser checks need `playwright-core` and Chrome or Edge. the last three need the original database, which is not here.

## what is not here

the original recordings and databases, the test set, the confidential brief and local logs.
`data/`, `references/`, `analysis/` and the like are kept off the repository on purpose.
a clone runs everything above except the checks that read the database.

## how AI was used

- **the overview** (`explorer/`) was built with a Codex planning agent and DeepSeek v4.1 Flash workers, 10.12.26.
- **needle, bench, pitch and rc** were written by Claude (Fable 5.2; bench by Opus 5.5 workers to Fable's briefs), in session with Bobby, 10 to 11.12.26. every file says so in its first lines.
- **the direction was Bobby's:** the question each page answers, what to keep, what to drop. two turns from the log: he found bench "somewhat overwhelming", which led to pitch; and the controller's first real use showed two of the model's assumptions were wrong (stick range, button names), which were corrected from what the controller itself reported.
- **no model reads the data to decide anything.** the pages run fixed arithmetic in the browser. the findings above are stated with their limits.
