# pitch

> _provenance:_ written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code or words.
> _working name._ rename it.

where the ball went, and what it felt there.
one stage: the recorded positions over the pitch in three dimensions, looping. made to be held.

## open

double-click `index.html`. no server, no network.
for the controller, start `node analysis/rc/bridge.mjs` first (see `../rc/README.md`).
mouse and keys do everything the controller does.

## why

needle and bench put the accelerometer first and flatten position to a strip.
this turns it round: position is the space, the accelerometer is a lens on it.
the question it is built for is the plain one: what does the ball do after it is hit?

## how

- **a dot** is one recorded position, 5 ms after the one before. the tracker's. they wobble by about 10 cm.
- **a hairline** joins neighbours. never across lost samples.
- **the white ring** is now. **the white tail** is the last tenth of a second, so its length is the ball's speed.
- **a number** is a jump in the accelerometer's reading (bench's reading, unchanged).
- **dashed arrows** are fitted: a tenth of a second of travel before a jump and after it. the same fit bench makes.
- **the small box** is needle's: what the ball felt over the same stretch.
- **the strip** is the same stretch in time: size of the reading, and its change.
- **the pitch's lines** come from the laws' sizes. only "stumps at x = 0" is the data's.

the accelerometer's axes turn with the ball, so they are never drawn as a direction on the pitch.
what is placed is how big the reading is (**spin** lens) and how far it moved (**shock** lens).

| file | what it holds |
|---|---|
| `js/space.js` | the camera and the drawing. metres in, pixels out |
| `js/main.js` | clock, loop, hands, words. the two choices the page makes |
| `../needle/js/rows.js`, `../needle/js/box.js` | rows in; the small box |
| `../bench/js/read.js` | jumps, holds and their measures |
| `../rc/rc.js` | the controller |

## the two choices

**contact** = from jump 1 on, the first jump that starts within 2.6 m of the stumps. it is time zero.
recorded position only. it is bench's "near the batter".

> _checked, not used:_ it is the jump the tracker calls contact in 59 of the 64 deliveries that have a contact mark.
> in the other nine the tracker calls that jump a bounce (24, 28, 47, 59, 63, 68) or the net (6, 27, 55).
> the tracker is not loaded here.

**stretch** = from the start of the flight to 0.75 s after the contact. the loop is 0.25 s before to 0.5 s after.

## hands

| controller | keys, mouse | |
|---|---|---|
| left dial | `←` `→`, drag the strip | time. further is faster, let go and it stops |
| right dial | wheel | closer, further |
| right stick | drag | swing round the point you are looking at, lift over it |
| left stick | shift-drag | slide that point over the ground |
| C2, C1 | `j`, `k` | next, previous jump. held (or `↓` `↑`): next, previous delivery |
| record | `l` | the lens. held (or `b`): the small box |
| shutter | `a` | half: all 68 while held. full: keep them, then move them to one point, then off |
| pause | `space` | play, pause. held (or `h`): the usual view. `f`: the whole pitch |
| C · N · S | | how fast the dials and sticks act. on C each touch of the left dial is exactly one sample |

`,` and `.` slow and quicken the loop. Escape lets go of a jump. `?d=5` in the address opens delivery 5.

## all 68

every delivery at the same moment after its own contact: a dot where it is, a line back to where it was.
"moved to one point" slides each so its contact sits on this delivery's. then the lines are a fan.

> _field note:_ open it, press `a` twice, run time forward. the blue lines grow longer than the orange.
> blue is the pad sessions, orange the batpad session. that is session, not surface, and the batpad session was bowled faster.

## check

```sh
node analysis/pitch/tests/check.cjs
```

31 checks: the clock, the keys, the camera, the controller fed by hand, then a recorded stream through the real bridge.

## placeholders

the 2.6 m, the stretch, the starting angle, the ring's 1 cm per g, how fast each control acts. all first guesses.
the control signs and the dials' behaviour are unverified until the controller is moved.
