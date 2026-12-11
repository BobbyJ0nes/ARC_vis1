# rc

> _provenance:_ written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code or words.
> the route is ANIMA.interact-rc's (10.11.26). this folder brings it into ARC and adds the dials and buttons.

the DJI RC (RM330) as a pair of hands for the pages.

## start

controller awake, on the same wifi as the laptop, aircraft off. then, from the project folder:

```sh
node rc/bridge.mjs
```

open `http://127.0.0.1:5198/pitch/` (or `pitch/index.html` from disk). the dot at the top right goes green when frames arrive.
`http://127.0.0.1:5198/rc/` shows every control live.

the bridge is also the local server for the whole project: `http://127.0.0.1:5198/` is the overview.
with no controller it still serves the pages, and mouse and keys do everything the controller does.

## how it connects

```text
RM330 on the wifi (TCP 40007, last seen at 172.20.10.2)
  -> dji-rc-joystick.exe events      (a third-party CLI. not in the repository: put it in rc/bin/)
  -> bridge.mjs                      one frame = one Server-Sent Event
  -> http://127.0.0.1:5198/events    this laptop only
  -> rc.js                           window.RC in the page
```

nothing is installed on the controller. the bridge only reads it.

a page looks for the bridge by itself when it is opened from disk or from the bridge. on the published site it
does not, unless the address ends in `?rc=on`: a browser asks its visitor before a public page may reach a laptop.
`?rc=off` keeps a page deaf to the controller.

## what the hands do

| control | overview, needle, bench (`keys.js`) | pitch |
|---|---|---|
| left dial | time: one sample at a time, faster the further it is pushed | the same, as a smooth rate |
| C2, C1 | next, previous jump (bench). held, or where there are no jumps: next, previous delivery | the same |
| pause | play, pause | the same. held: the usual view |
| record | the page's views in turn (bench 1 2 3, the overview's side, top, perspective) | the lens. held: the small box |
| right dial, sticks, shutter | not used | closer and further, swing, slide, all 68 |
| C · N · S | how fast the dial acts | the same, and on C one sample per touch |

| file | what it holds |
|---|---|
| `bridge.mjs` | starts the CLI, re-serves its frames, restarts it if it stops. node built-ins only |
| `rc.js` | the page's side: sticks and dials as -1..+1, button presses and holds, rest when frames stop |
| `keys.js` | the controller as a page's own keys, for the overview, needle and bench: dial to arrows, buttons to `j` `k` `space` |
| `tests/way.cjs` | walks the whole site through the bridge, then feeds controller frames to each page |
| `index.html` | every control, live, with the furthest each has been seen to go |
| `seen.json` | written by the bridge: ranges, button names, frames a second at rest and in motion |

## what the controller reports

| | names | |
|---|---|---|
| sticks | `left_h` `left_v` `right_h` `right_v` | -32767 .. +32767 |
| dials | `left_wheel` `right_wheel` | the same range, any value in between |
| switch | `mode` | `cinema` `normal` `sport` (`unknown` for the odd frame) |
| buttons | `C1` `C2` `REC` `RTH` `CAMh` `CAMf` | the names held down. `rc.js` hands them on as `c1` `c2` `record` `rth` `camera_half` `camera_full` |

> _measured, 11.12.26:_ the controller sends its sticks about 9 times a second, moving or not, even on a
> connection that stays open. that is its ceiling over wifi: a tenth of a second between what the hand does and
> what the page hears. on top of that it closes every connection after about 0.1 s and now and then accepts one
> and stays silent. the bridge starts the CLI with `--handshake --connections 2`, which measured best: the worst
> gap fell from 1.0 s to 0.4-0.7 s (24 s samples, twice). the silences still take up about a fifth of the time.
> so the pages treat a stick as a rate that holds until the next frame, and ease it off after 0.25 s of silence.

> _corrected after the first real use, 11.12.26:_ I had assumed ±660 (ANIMA's adapter does) and lower-case button
> names. with ±660 any touch read as full travel, and no button matched. `seen_11.12.26_first_use.json` is the evidence.

> _still not seen:_ `C1`, `REC`, `RTH`, `CAMf`, and the switch in C or S. which way each control counts is a guess.
> `seen.json` keeps adding to what it knows across restarts. a control that reads backwards is one number in `RC.sign`.

## if it does not connect

- the address is DHCP. find the RC's in its wifi details, then `node rc/bridge.mjs --ip <address>`, or `--ip auto`.
- `port 5198 is taken`: a bridge is already running (this one, or ANIMA's). use it or stop it.
- FlyShare off. it changes the network.
- the CLI's own flags pass through. `--plain` gives the CLI's own defaults (no `--handshake`, one connection).
- `no controller: dji-rc-joystick was not found`: the CLI (`dji-rc-joystick` v0.2.0, a third-party program) is not in the repository.
  put your copy in `rc/bin/`, or point `DJI_RC_BIN` or `--bin` at it. the bridge says so if its SHA-256 is not the one recorded here.
- the pages only, controller left alone: `node rc/bridge.mjs --no-controller`.
- a bridge on another port (`RC_BRIDGE_PORT`): tell the page with `?rc=127.0.0.1:<port>`.
- no controller to hand: `node rc/bridge.mjs --replay <recorded.ndjson>` plays a recorded stream.

## stop

Ctrl+C in its terminal. it stops the CLI with it.
