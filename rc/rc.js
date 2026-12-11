/* written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code.
   after src/term/rc.js in ANIMA.interact-rc (Claude, 10.11.26).

   rc ~ the DJI RC (RM330) as a pair of hands for a page. feed: bridge.mjs in this folder.
   a classic script: it makes window.RC and does nothing until a page calls RC.connect().

   what the controller reports (seen in its live stream, 11.12.26):
     axes      left_h left_v right_h right_v left_wheel right_wheel     each -32767 .. +32767, 0 at rest
     mode      'cinema' | 'normal' | 'sport'                            the three-way switch ('unknown' now and then)
     buttons   'C1' 'C2' 'REC' 'RTH' 'CAMh' 'CAMf'                      the names held down right now
   the buttons are handed on under plain names: c1 c2 record rth camera_half camera_full.

   what a page gets:
     RC.state            { bridge, live, lx, ly, rx, ry, lw, rw, mode, buttons, hz, battery, name, raw }
                         sticks and wheels as -1 .. +1 with a dead centre; live = frames are arriving
     RC.on('frame', fn)  every frame                      RC.on('mode', fn(mode))
     RC.on('down', fn(name))   a button goes down         RC.on('up', fn(name, { ms, held, lost }))
     RC.on('press', fn(name))  it came up before holdMs   RC.on('hold', fn(name))  it has been down for holdMs
     RC.on('live', fn(bool))   the controller's frames started or stopped
     RC.on('start', fn(key, value))   a stick or dial ('lx' 'ly' 'rx' 'ry' 'lw' 'rw') has just left rest
     RC.age()            milliseconds since the last frame

   the controller sends its sticks about 9 times a second at best, moving or not, and every few seconds it
   goes silent for 0.3 to 1 s (measured 11.12.26: that is the controller's wifi service, not this code).
   so a page should treat a stick as a rate that holds until the next frame, ease it off when RC.age() runs
   past a quarter of a second, and expect a tap shorter than a frame to be missed. if frames stop for
   quietMs every control goes back to rest and held buttons are let go without firing: a lost link never
   leaves a stick pushed over. */
(function () {
  const RC = (window.RC = window.RC || {});
  const TRAVEL = 32767;             // full travel, as the CLI's stream gives it. (ANIMA's adapter assumed 660.)
  const NAMES = { C1: 'c1', C2: 'c2', REC: 'record', RTH: 'rth', CAMh: 'camera_half', CAMf: 'camera_full' };

  RC.url = 'http://127.0.0.1:5198/events';
  RC.dead = { stick: 0.05, wheel: 0.03 };                            // the dead centre, as a share of full travel (at rest the RC reads exactly 0)
  RC.sign = { lx: 1, ly: 1, rx: 1, ry: 1, lw: 1, rw: 1 };            // flip one to -1 if that control reads backwards
  RC.holdMs = 450;
  RC.quietMs = 1500;

  const S = (RC.state = { bridge: false, live: false, lx: 0, ly: 0, rx: 0, ry: 0, lw: 0, rw: 0, mode: '', buttons: [],
    hz: 0, battery: null, name: '', phase: '', frames: 0, raw: null });
  const subs = {};
  RC.on = function (type, fn) { (subs[type] = subs[type] || []).push(fn); return RC; };
  function emit(type, a, b) { for (const fn of subs[type] || []) { try { fn(a, b); } catch (e) { console.error(e); } } }

  function norm(v, dead) {
    const n = Math.max(-1, Math.min(1, (v || 0) / TRAVEL)), a = Math.abs(n);
    return a < dead ? 0 : Math.sign(n) * (a - dead) / (1 - dead);
  }

  const KEYS = ['lx', 'ly', 'rx', 'ry', 'lw', 'rw'];
  RC.age = function () { return lastAt ? clock() - lastAt : Infinity; };
  const down = new Map();          // name -> { at, held }
  let lastAt = 0;
  const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function rest(why) {
    S.lx = S.ly = S.rx = S.ry = S.lw = S.rw = 0;
    for (const [name, b] of down) emit('up', name, { ms: clock() - b.at, held: b.held, lost: true });
    down.clear(); S.buttons = [];
    if (S.live) { S.live = false; emit('live', false, why); }
  }

  /* one frame in. also the way a test, or another source, can stand in for the controller. */
  RC.feed = function (raw) {
    const now = clock(), a = raw.axes || {};
    const was = [S.lx, S.ly, S.rx, S.ry, S.lw, S.rw];
    lastAt = now; S.raw = raw; S.frames++;
    S.lx = RC.sign.lx * norm(a.left_h, RC.dead.stick); S.ly = RC.sign.ly * norm(a.left_v, RC.dead.stick);
    S.rx = RC.sign.rx * norm(a.right_h, RC.dead.stick); S.ry = RC.sign.ry * norm(a.right_v, RC.dead.stick);
    S.lw = RC.sign.lw * norm(a.left_wheel, RC.dead.wheel); S.rw = RC.sign.rw * norm(a.right_wheel, RC.dead.wheel);
    if (!S.live) { S.live = true; emit('live', true); }
    KEYS.forEach((key, i) => { if (!was[i] && S[key]) emit('start', key, S[key]); });
    // the CLI says 'unknown' for the odd frame it could not read the switch from: keep the last real answer
    const mode = raw.mode && raw.mode !== 'unknown' ? raw.mode : S.mode;
    if (mode !== S.mode) { S.mode = mode; emit('mode', mode); }
    const names = (raw.buttons || []).map((b) => NAMES[b] || b);
    for (const name of names) if (!down.has(name)) { down.set(name, { at: now, held: false }); emit('down', name); }
    for (const [name, b] of down) if (!names.includes(name)) {
      down.delete(name);
      emit('up', name, { ms: now - b.at, held: b.held, lost: false });
      if (!b.held) emit('press', name);
    }
    S.buttons = names.slice();
    emit('frame', S);
  };

  function tick() {
    const now = clock();
    for (const [name, b] of down) if (!b.held && now - b.at >= RC.holdMs) { b.held = true; emit('hold', name); }
    if (S.live && now - lastAt > RC.quietMs) rest('quiet');
  }

  let es = null, retry = 0, timer = 0, ticker = 0, wanted = false;
  function open() {
    if (!wanted) return;
    try { es = new EventSource(RC.url); } catch (e) { es = null; return; }
    es.onopen = () => { retry = 0; S.bridge = true; emit('bridge', true); };
    es.onmessage = (m) => { let raw; try { raw = JSON.parse(m.data); } catch (e) { return; } RC.feed(raw); };
    es.addEventListener('status', (m) => {
      let o; try { o = JSON.parse(m.data); } catch (e) { return; }
      S.hz = o.hz || 0; S.phase = o.cli === false ? 'no cli' : o.phase || '';
      emit('status', o);
    });
    es.addEventListener('info', (m) => {
      let o; try { o = JSON.parse(m.data); } catch (e) { return; }
      S.battery = o.battery; S.name = o.name || '';
      emit('info', o);
    });
    es.onerror = () => {
      // the bridge is not there (or went away): rest, close, and look again a little later, more slowly each time
      if (es) es.close();
      es = null;
      if (S.bridge) { S.bridge = false; emit('bridge', false); }
      rest('bridge');
      retry = Math.min(8000, retry ? retry * 1.6 : 1500);
      timer = setTimeout(open, retry);
    };
  }

  /* should this page look for the bridge without being asked? a page on disk, or one served from this laptop: yes.
     a page on the public site: only with ?rc=on (or ?rc=host:port), because a browser asks its visitor before a
     public page may reach into this laptop. ?rc=off always means no. RC.asked() is the address given, if any. */
  RC.asked = function () {
    const v = new URLSearchParams(location.search).get('rc');
    return v && v !== 'on' && v !== 'off' ? v : '';
  };
  RC.wanted = function () {
    const v = new URLSearchParams(location.search).get('rc');
    if (v === 'off') return false;
    if (v) return true;
    return location.protocol === 'file:' || /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
  };

  /* start listening. url: 'host:port', a full url, or nothing for the usual one. safe to call when no bridge runs. */
  RC.connect = function (url) {
    if (url) RC.url = /^https?:/.test(url) ? url : 'http://' + url + '/events';
    wanted = true;
    if (!ticker) ticker = setInterval(tick, 60);
    if (!es) open();
    return RC;
  };
  RC.close = function () {
    wanted = false; clearTimeout(timer); clearInterval(ticker); ticker = 0;
    if (es) es.close();
    es = null; S.bridge = false; rest('closed');
  };
  /* for a page that feeds frames itself (tests): run the hold and quiet clocks without a bridge */
  RC.run = function () { if (!ticker) ticker = setInterval(tick, 60); return RC; };
})();
