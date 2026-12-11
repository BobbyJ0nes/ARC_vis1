# needle

> _provenance:_ written by Claude (Fable 5.2) in session with Bobby, 10.12.26. not Bobby's code or words.
> _working name._ rename it.

what the ball felt, one recorded sample at a time.
a simpler way in to the rows than the weave (an earlier page, kept outside the repository): one box, one strip, one wall.

## open

double-click `index.html`. no server, no network, no install.

## why

the weave shows every delivery at once and asks you to decode colour.
this shows one sample at a time as a thing you can see move.
it loads raw rows only. no tracker marks, no clip sound, no seam detector.

## how

a sample is three numbers (`ax`, `ay`, `az`), so it is a point in a box.

- **the box** is the sensor's whole range: about 16 g either way on each axis.
- **the needle** runs from the centre to one recorded sample. it steps. nothing is drawn between samples.
- **a disc** is one distinct reading. the sensor counts in whole steps, so many samples land on exactly the same three numbers. a bigger disc means more samples landed there.
- **the ring** at the centre is 1 g. a ball at rest sits on it. a ball in flight sits far outside it.
- **a square frame** is a reading on a wall. the true value is beyond it. readings that touch share one frame.
- **the strip** is the same samples in time. its top and bottom edges are the box's walls.
- **the pitch** is the ball's recorded position, side on, in true proportion.
- **the wall** is all 68 deliveries, each in its own box, all on one clock.

| file | what it holds |
|---|---|
| `js/rows.js` | rows in. the one choice the page makes (`pick`, four numbers) |
| `js/box.js` | a delivery drawn in the box. the same code draws the big one and the 68 small ones |
| `js/strip.js` | the time strip and the pitch |
| `js/main.js` | state, the clock, the controls, the readout |
| `data/raw.js` | generated. raw rows reshaped, nothing derived |

## the one choice

each delivery opens on one second: 0.25 s before **the first jump**, 0.75 s after it.

the first jump is the end of the still stretch in which the ball travels furthest toward the stumps.
it is found from the samples alone: the accelerometer for "still", position for "travels".

> _checked, not used:_ against the supplied tracker marks, which this page never loads.
> the first jump lands within 2 samples of the tracker's first event in 63 of 66 deliveries,
> and the second always holds the tracker's contact (64 of 64).

## hands

| do | get |
|---|---|
| drag the box | turn it. every small box turns with it. it coasts a little when you let go |
| scroll on the box | go closer. double-click glides back to the start |
| drag along the strip | move now. the pointer shows a faint line and its time before you press |
| click the pitch | jump to the sample nearest that place |
| click a small box | open that delivery at the same distance from its own first jump |
| `←` `→` | one sample. with shift, ten |
| `↑` `↓` | previous / next delivery |
| `space` | play / pause |
| controller | left dial: time. C2, C1: next, previous delivery. pause: play. needs the bridge (`../rc/README.md`) |

## rebuild the data

from the project root:

```sh
python needle/tools/build_rows.py            # writes data/raw.js
python needle/tools/build_rows.py --check    # rebuilds in memory and compares. writes nothing
```

needs the original database (`data/training/lbw.sqlite`), which is not in the repository.

opens the database read-only. stops if any row is flagged as an invalid location.

## placeholders

the second's length, the colours, the starting angle, the play speeds, how fast a disc grows. all first guesses.

> _field note:_ the form is points and lines in a box, on purpose. it carries straight into touchdesigner.

> _field note:_ open delivery 5, then 38. watch where the needle rests after the first jump.
