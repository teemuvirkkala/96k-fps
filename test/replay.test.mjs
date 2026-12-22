import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createInput} from '../src/input.js';

// Headless replay of the authoritative weapon rules in dist/game.wasm. No DOM
// or WebGL: a script of timestamped actions goes straight to the Rust exports,
// and every frame records what Rust decided at that simulation time.
const module = new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)));
const instance = () => new WebAssembly.Instance(module).exports;

// Same bit layout as Weapon::update in src/gameplay.rs: ammo is the shared
// energy and cooling the reload state.
const decode = bits => ({slot: bits >>> 29, ammo: bits >>> 22 & 127, shot: !!(bits & 1 << 21),
  power: (bits >>> 11 & 1023) / 1000, cooling: !!(bits & 1 << 10)});

// Actions: ['event', kind, at], ['select', slot, at], ['frame', at]. A frame
// also records weapon_hud: displayed shots and capacity of the active mode.
// An event records Rust's answer: 0 ignored, 1 accepted, 2 charging,
// 3 cancelled, 4 insufficient energy.
function replay(script, w = instance()) {
  return script.map(([op, a, b]) => op == 'frame'
    ? {at: a, ...decode(w.weapon_update(a)), hud: [w.weapon_hud() & 255, w.weapon_hud() >> 8]}
    : {op, a, at: b, ok: op == 'event' ? w.weapon_event(a, b) : +w.weapon_select(a, b)});
}
const frames = log => log.filter(row => 'ammo' in row);

// The ammo rule from issue #159: a full pool, one normal round, then an
// attachment switch that must not refill or deduct the shared energy.
const SCRIPT = [
  ['frame', 0],
  ['event', 1, 10], ['event', 0, 20], ['frame', 30],
  ['frame', 31],
  ['select', 1, 40], ['frame', 40], ['frame', 800],
  ['select', 0, 900], ['frame', 900], ['frame', 2000],
];
function checkOneRound(log) {
  const [full, fired, after, ...rest] = frames(log);
  const capacity = instance().weapon_rule(0, 0);
  assert.equal(full.ammo, capacity, 'starts with a full pool');
  assert.deepEqual([fired.shot, fired.ammo, fired.power], [true, capacity - 1, 0], 'one normal round');
  assert.equal(after.shot, false, 'a held trigger does not repeat');
  assert.deepEqual(rest.map(f => f.slot), [1, 1, 0, 0], 'attachment switches apply');
  for (const f of [after, ...rest]) assert.equal(f.ammo, capacity - 1, `energy kept at ${f.at} ms`);
  assert.ok(rest.every(f => !f.shot), 'switching never fires');
}

test('replay: one normal round costs one unit and switching attachments keeps it', () => {
  const log = replay(SCRIPT);
  checkOneRound(log);
  // Replays are deterministic: a fresh instance gives the same events at the same times.
  assert.deepEqual(replay(SCRIPT), log);
});

test('replay check fails on a skipped input or a duplicate deduction', () => {
  const without = (i) => SCRIPT.filter((_, k) => k != i);
  // Skipped press: no round leaves the pool.
  assert.throws(() => checkOneRound(replay(without(1))), /one normal round/);
  // Skipped switch: the slot never changes.
  assert.throws(() => checkOneRound(replay(without(5))), /attachment switches apply/);
  // Duplicate press and frame after the cycle time: a second unit is deducted.
  const doubled = [...SCRIPT.slice(0, 5), ['event', 1, 35], ['frame', 36], ...SCRIPT.slice(5)];
  assert.throws(() => checkOneRound(replay(doubled)));
});

// Browser boundary: drive the real handlers in src/input.js against the real
// Wasm, record every call JS makes into Rust, and replay that record into a
// fresh instance. JS must forward each device edge once, unchanged and with
// its timestamp; it must not drop, add or alter actions.
function browser(t, w = instance()) {
  let time = 0;
  const fields = {};
  const element = () => ({
    children: [], append(...nodes) { this.children.push(...nodes); },
    focus() {}, setAttribute(k, v) { this[k] = String(v); },
    getBoundingClientRect() { return {left: 80, right: 140, top: 10, bottom: 54}; },
    style: {}, cloneNode: element, querySelector: k => fields[k] ??= element(), setPointerCapture() {},
    showModal() { this.open = true; }, close() { this.open = false; }, blur() {},
  });
  const canvas = element();
  const env = {
    window: {}, performance: {now: () => time}, localStorage: {}, navigator: {maxTouchPoints: 0}, innerWidth: 1280,
    document: {createElement: element, body: {append() {}}, fullscreenElement: canvas, pointerLockElement: canvas},
  };
  for (const [key, value] of Object.entries(env)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const record = [], log = [];
  const exports = {...w, interact() {},
    look: (x, y, at) => (record.push(['look', x, y, at]), w.look(x, y, at)),
    weapon_event: (kind, at) => (record.push(['event', kind, at]), w.weapon_event(kind, at)),
    weapon_select: (slot, at) => (record.push(['select', slot, at]), w.weapon_select(slot, at))};
  const input = createInput(canvas, exports, '0', '', '');
  // The frame loop in src/game.js reads weapon_update once per frame.
  const frame = () => {
    record.push(['frame', time]);
    log.push({at: time, ...decode(w.weapon_update(time)), hud: [w.weapon_hud() & 255, w.weapon_hud() >> 8]});
  };
  return {canvas, record, log, frame, at: ms => time = ms, w};
}

test('browser boundary: mouse and keys reach Rust unchanged and replay identically', t => {
  const {canvas, record, log, frame, at} = browser(t);
  frame();
  at(10); canvas.onmousedown({button: 0});
  at(20); window.onmouseup({button: 0});
  at(30); frame();
  at(31); frame();
  at(40); window.onkeydown({code: 'Digit2'}); frame();
  at(41); window.onkeydown({code: 'Digit2', repeat: true});
  at(800); frame();
  at(900); window.onkeydown({code: 'Digit1'}); frame();
  at(2000); frame();
  // The tap between frames and both switches arrive once, with their own times.
  assert.deepEqual(record.filter(r => r[0] != 'frame'),
    [['event', 1, 10], ['event', 0, 20], ['select', 1, 40], ['select', 0, 900]]);
  checkOneRound(log);
  // Replaying what JS sent gives the same authoritative events at the same times.
  assert.deepEqual(frames(replay(record)), log);
});

test('browser boundary: blur cancels a held trigger through Rust, not the HUD', t => {
  const {canvas, record, log, frame, at} = browser(t);
  frame();
  at(10); canvas.onmousedown({button: 2});
  at(500); window.onblur();
  at(4000); window.onmouseup({button: 2}); frame();
  assert.deepEqual(record.filter(r => r[0] == 'event'), [['event', 3, 10], ['event', 8, 500]]);
  assert.deepEqual([log[1].shot, log[1].ammo], [false, log[0].ammo]);
  assert.deepEqual(frames(replay(record)), log);
});

// Issue #149: modes share one pool at their own costs. Longrail 3, launcher
// 15, High Power 10, Normal 1. Leftover energy waits for a cheaper mode.
const MIXED = [
  ['select', 1, 0], ['event', 1, 700], ['event', 0, 700], ['frame', 701],
  ['select', 2, 800], ['event', 1, 1700], ['event', 0, 1700], ['frame', 1701],
  ['event', 1, 3200], ['event', 0, 3200], ['frame', 3201],
  ['select', 0, 3300], ['frame', 3300],
  ['event', 3, 4000], ['event', 2, 7000], ['frame', 7001],
  ['event', 3, 7100], ['event', 2, 7200], ['frame', 7200],
  ['event', 1, 7300], ['event', 0, 7300], ['frame', 7301],
  ['event', 1, 7400], ['event', 0, 7400], ['frame', 7401],
];
function checkMixed(log) {
  const view = log.filter(row => 'ammo' in row).map(f => [f.ammo, ...f.hud, f.cooling]);
  assert.deepEqual(view, [
    [27, 9, 10, false], [12, 0, 2, false], [12, 0, 2, false], [12, 12, 30, false],
    [2, 2, 30, false], [2, 2, 30, false], [1, 1, 30, false], [0, 0, 30, true]]);
  const answers = log.filter(row => row.op == 'event' && row.a & 1).map(row => row.ok);
  assert.deepEqual(answers, [1, 1, 4, 2, 4, 1, 1], 'accepted, refused short, charging, refused charge');
}

test('replay: mixed modes spend one pool and refuse what it cannot pay', () => {
  const log = replay(MIXED);
  checkMixed(log);
  assert.deepEqual(replay(MIXED), log);
});

test('browser boundary: mixed modes through mouse input replay identically', t => {
  const {canvas, record, log, frame, at} = browser(t);
  const click = (ms, button = 0, hold = 0) => {
    at(ms); canvas.onmousedown({button});
    at(ms + hold); window.onmouseup({button});
    at(ms + hold + 1);
  };
  at(0); window.onkeydown({code: 'Digit2'});
  click(700); frame();
  at(800); window.onkeydown({code: 'Digit3'});
  click(1700); frame();
  click(3200); frame();
  at(3300); window.onkeydown({code: 'Digit1'}); frame();
  click(4000, 2, 3000); frame();
  click(7100, 2, 100); frame();
  click(7300); frame();
  click(7400); frame();
  assert.deepEqual(record.filter(r => r[0] != 'frame'), MIXED.filter(r => r[0] != 'frame'));
  assert.deepEqual(frames(replay(record)), log);
  checkMixed(replay(record));
});

// Movement from issue #148: Rust owns the Z-up feet and derives the camera.
// Frames of [dt, keys] walk forward, then right into the crate beside spawn.
const WALK = [...Array(2).fill([.1, 1 << 2]), ...Array(8).fill([.1, 1 << 0])];
function walk(script, w = instance()) {
  w.init(0);
  const f = new Float32Array(w.memory.buffer, w.ptr(3), 96);
  return script.map(([dt, keys]) => (w.frame(dt, keys, 0, 0, 0, 0, 1), [...f.subarray(16, 19)]));
}

test('replay: walking keeps the eye 1.65 m over the deck and stops at cargo', () => {
  const eyes = walk(WALK);
  for (const [, y] of eyes) assert.equal(y, Math.fround(1.65), 'flat level, eye over feet');
  assert.ok(Math.abs(eyes.at(-1)[0] - 2.95) < .001, 'stopped by the crate');
  assert.deepEqual(walk(WALK), eyes, 'deterministic');
});

// Issue #151: the lift slab's solid rises with it. Hold forward into the
// closed lift, open it, and keep walking: the body passes in the first frame
// whose slab underside clears its 1.8 m height, and not before. The slab
// travels 1.5 lift units per second, eased by smoothstep up to 3.94 m.
test('replay: the rising lift door blocks until its underside clears the head', () => {
  const w = instance();
  w.init(0);
  const f = new Float32Array(w.memory.buffer, w.ptr(3), 96);
  const step = () => (w.frame(.05, 1 << 2, 0, 0, 0, 0, 1), f[18]);
  for (let i = 0; i < 120; i++) step();
  assert.ok(Math.abs(f[18] + 11.75) < .001, 'stopped at the closed slab');
  w.interact();
  const z = Array.from({length: 30}, step);
  const underside = k => { const t = Math.min(1, .075 * (k + 1)); return t * t * (3 - 2 * t) * 3.94; };
  const clear = z.findIndex((_, k) => underside(k) > 1.8);
  assert.ok(z.slice(0, clear).every(v => Math.abs(v + 11.75) < .001), 'held while the slab was lower');
  assert.ok(z[clear] < -11.76, `passes at ${underside(clear).toFixed(2)} m`);
});

// Issue #158: Rust owns the scope, its zoom and aim sensitivity. Look deltas
// arrive unscaled with their timestamps, so the camera, zoom, aim and hits
// depend on the action times alone, never on when frames are drawn.
// Tolerance: yaw, pitch, zoom, eye and aim distance match exactly; hit points
// within 1e-5 m (a bolt is swept in different segment lengths per schedule).
// Longrail is slot 1: 10x, 700 ms equip, the scope rises in 1/7 s.
// Issue #230: no schedule draws a frame at the time of a shot.
const AIM = [
  ['select', 1, 0],
  ['event', 3, 600],                        // scope held during the equip
  ...[700, 720, 740, 760, 780, 800, 820, 840, 860].map(at => ['look', .02, .01, at]),
  ['event', 1, 901], ['event', 0, 901],     // full zoom
  ['look', .02, 0, 950],                    // 10x: turns .002 rad
  ['event', 2, 1000],                       // release, back toward 1x
  ['look', .02, 0, 1050],
  ['event', 3, 1900],
  ['look', -.03, 0, 1940],
  ['event', 1, 1961], ['event', 0, 1961],   // mid-transition shot
  ['event', 2, 1980], ['event', 3, 1990], ['event', 2, 1995], // rapid toggles
  ['select', 0, 2100],                      // switch lowers the scope
  ['look', .02, 0, 2200],                   // 1x again
];
const MATCHED = [0, 700, 760, 843, 900, 950, 1000, 1100, 1960, 2000, 2100, 2200, 2400];
const schedule = step => [...new Set([...MATCHED,
  ...Array.from({length: Math.floor(2400 / step)}, (_, i) => i * step)])].sort((a, b) => a - b);
const STEPS = [5, 7, 16, 33, 50];

// legacy replays the coupling this issue removed: deltas accumulate between
// frames and are divided by the zoom drawn at frame time. Besides the matched
// rows it returns Rust's answer to each press, every impact and every launch:
// the bolt's first position and its direction, read while it flies alone.
function aim(script, frameTimes, legacy = false) {
  const w = instance();
  w.init(256);
  const F = new Float32Array(w.memory.buffer, w.ptr(3), 96);
  const actions = [...script], rows = {}, hits = [], answers = [], launches = [];
  let last = 0, yaw = 0, pitch = 0, energy, reports = 0, from;
  const advance = dt => {
    w.projectile_advance(dt);
    for (let i = 0; i < w.projectile_event_count() * 5; i += 5)
      hits.push([...new Float32Array(w.memory.buffer, w.projectile_event_ptr() + i * 4, 5)]);
    if (w.projectile_count() != 1) return from = null;
    const row = [...new Float32Array(w.memory.buffer, w.projectile_ptr(), 6)];
    if (!from) from = row;
    else if (!from.done) {
      from.done = true;
      launches.push([...from.slice(0, 3), ...[0, 1, 2].map(k => (row[k] - from[k]) / (row[5] - from[5]))]);
    }
  };
  for (const now of frameTimes) {
    while (actions.length && actions[0].at(-1) <= now) {
      const [op, a, b, c] = actions.shift();
      if (op == 'event') {
        const answer = w.weapon_event(a, b);
        if (a & 1) answers.push(answer);
        if (answer == 1) assert.ok(!frameTimes.includes(b), 'no frame at the shot at ' + b);
      } else if (op == 'select') w.weapon_select(a, b);
      else if (legacy) yaw += a, pitch += b;
      else w.look(a, b, c);
    }
    const zoom = w.weapon_scope(now, 1);
    w.frame((now - last) / 1000, 0, 0, 0, yaw / zoom, pitch / zoom, 16 / 9);
    yaw = pitch = 0;
    advance((now - last) / 1000);
    w.aim_pose(false);
    const state = decode(w.weapon_update(now));
    energy = state.ammo;
    reports += state.shot;
    last = now;
    if (MATCHED.includes(now)) rows[now] = {forward: [F[3], F[7], F[11]], eye: [...F.subarray(16, 19)],
      zoom, scope: w.weapon_scope(now, 0), range: w.aim_distance(), energy};
  }
  for (let k = 0; k < 200; k++) advance(.01);
  return {rows, hits, answers, launches, energy, reports};
}
function sameAim(a, b) {
  assert.deepEqual(a.rows, b.rows);
  assert.deepEqual([a.answers, a.energy], [b.answers, b.energy], 'same answers and energy');
  const near = (what, tolerance) => {
    assert.equal(a[what].length, b[what].length, 'same ' + what);
    a[what].forEach((h, i) => h.forEach((v, j) => assert.ok(Math.abs(v - b[what][i][j]) < tolerance, `${what} ${i}.${j}`)));
  };
  near('hits', 1e-5);
  near('launches', 1e-4); // directions come from two rounded positions
}

test('replay: scoped aim, zoom and hits are the same for every render schedule', () => {
  const [reference, ...others] = STEPS.map(step => aim(AIM, schedule(step)));
  for (const other of others) sameAim(other, reference);
  const {rows, hits, launches} = reference;
  assert.deepEqual([rows[700].zoom, rows[843].zoom, rows[950].zoom], [1, 10, 10], 'interrupted equip, then full zoom');
  assert.ok(rows[1960].scope > 0 && rows[1960].scope < 1, 'a shot mid-transition');
  assert.deepEqual([rows[2200].zoom, rows[2400].zoom], [1, 1], 'restored to 1x after the switch');
  assert.deepEqual([900, 950, 1960, 2000].map(at => rows[at].energy), [30, 27, 27, 24]);
  assert.deepEqual([hits.length, launches.length], [2, 2], 'both Longrail shots land');
  // Inverse response: .02 rad at 1x turns .02, at 10x .002.
  const turn = (from, to) => Math.atan2(rows[to].forward[0], -rows[to].forward[2]) - Math.atan2(rows[from].forward[0], -rows[from].forward[2]);
  // The forward vector goes through src/math.rs's fast sine, within 2% here.
  assert.ok(Math.abs(turn(900, 950) / .002 - 1) < .02, '10x');
  assert.ok(Math.abs(turn(2100, 2200) / .02 - 1) < .02, '1x');
  assert.ok(Math.abs(turn(2100, 2200) / turn(900, 950) - 10) < .01, 'ten times slower at 10x');
});

test('replay check catches look scaled by the zoom drawn at frame time', () => {
  const legacy = aim(AIM, MATCHED, true);
  assert.throws(() => sameAim(aim(AIM, schedule(16), true), legacy), 'frame timing moved the aim');
});

// Issue #230: an accepted shot leaves at its own timestamp. Frames start at
// 1 ms, so that none falls on a shot below.
const every = (step, end) => Array.from({length: Math.floor(end / step)}, (_, i) => 1 + i * step);
const onEverySchedule = (script, end) => {
  const [reference, ...others] = STEPS.map(step => ({...aim(script, every(step, end)), rows: null}));
  for (const other of others) sameAim(other, reference);
  return reference;
};

test('replay: a shot leaves from the aim at the press, not at the next frame', () => {
  const {launches, hits, energy, reports} = onEverySchedule(
    [['event', 1, 905], ['look', .2, 0, 910], ['event', 0, 960]], 1300);
  assert.deepEqual([launches.length, hits.length, energy, reports], [1, 1, 29, 1]);
  // The bolt converges from the muzzle on the crosshair's target, 22 m ahead.
  const [, , , x, , z] = launches[0];
  assert.ok(Math.abs(Math.atan2(x, -z)) < .01, 'yaw 0');
  assert.ok(Math.abs(hits[0][0]) < .001, 'on the crosshair of the press');
});

test('replay: a charged shot leaves from the aim at the release', () => {
  const {launches, hits, energy} = onEverySchedule(
    [['event', 3, 100], ['look', .1, 0, 200], ['event', 2, 3108], ['look', .2, 0, 3112]], 3700);
  assert.deepEqual([launches.length, hits.length, energy], [1, 1, 20]);
  const [, , , x, , z] = launches[0];
  assert.ok(Math.abs(Math.atan2(x, -z) - .1) < .01, 'the turn during the charge counts, the later one does not');
});

test('replay: the cooldown runs from the press', () => {
  const {answers, energy, hits} = onEverySchedule(
    [['select', 1, 0], ...[700, 1599, 1600].flatMap(at => [['event', 1, at], ['event', 0, at]])], 2000);
  assert.deepEqual(answers, [1, 0, 1], 'accepted, ignored, accepted');
  assert.deepEqual([energy, hits.length], [24, 2]);
});

test('replay: two taps within one frame fire two bolts from their own aims', () => {
  const {answers, hits, energy, reports} = aim([['event', 1, 901], ['event', 0, 902], ['look', .02, 0, 903],
    ['event', 1, 904], ['event', 0, 905]], [890, 920, 940]);
  assert.deepEqual([answers, energy, reports], [[1, 1], 28, 1], 'two units, reported once for sound and recoil');
  assert.equal(hits.length, 2);
  assert.ok(Math.abs(hits[0][0]) < .001 && hits[1][0] > .3, 'each at its own aim');
});

test('replay: a press just after the reload deadline needs no frame', () => {
  const w = instance();
  const taps = Array.from({length: 30}, (_, i) => ['event', 1, 10 + i]);
  const log = replay([['frame', 0], ...taps, ['frame', 50],
    ['event', 1, 3038], ['event', 1, 3040], ['frame', 3050]], w);
  assert.deepEqual(log.filter(row => row.op).map(row => row.ok), [...Array(30).fill(1), 4, 1]);
  assert.deepEqual(frames(log).map(f => [f.ammo, f.cooling]), [[30, false], [0, true], [29, false]]);
});

test('replay: a switch, reload or blur cancels a charge but not an accepted shot', () => {
  const run = (...script) => {
    const w = instance();
    w.init(0);
    w.frame(0, 0, 0, 0, 0, 0, 1);
    const [state] = frames(replay([...script, ['frame', 3300]], w));
    for (let i = 0; i < 2; i++) w.projectile_advance(.01); // the first holds it at the muzzle
    const [, , , power, , distance] = new Float32Array(w.memory.buffer, w.projectile_ptr(), 6);
    return {shot: state.shot, ammo: state.ammo, bolts: w.projectile_count(), power, moved: distance > 0};
  };
  for (const [name, op, kind, left] of [['switch', 'select', 1], ['reload', 'event', 16, 0], ['blur', 'event', 8]]) {
    assert.deepEqual(run(['event', 1, 3200], [op, kind, 3201]),
      {shot: true, ammo: left ?? 29, bolts: 1, power: 0, moved: true}, 'normal, then ' + name);
    assert.deepEqual(run(['event', 3, 100], ['event', 2, 3200], [op, kind, 3201]),
      {shot: true, ammo: left ?? 20, bolts: 1, power: 1, moved: true}, 'High Power, then ' + name);
    assert.deepEqual(run(['event', 3, 100], [op, kind, 3199], ['event', 2, 3200]),
      {shot: false, ammo: 30, bolts: 0, power: 0, moved: false}, name + ' during a charge');
  }
});

test('replay: a new bolt waits at the muzzle for its first advance', () => {
  const w = instance();
  w.init(0);
  w.frame(0, 0, 0, 0, 0, 0, 1);
  const distance = () => new Float32Array(w.memory.buffer, w.projectile_ptr(), 6)[5];
  w.weapon_event(1, 10);
  w.projectile_advance(.016);
  assert.equal(distance(), 0);
  w.projectile_advance(.016);
  assert.ok(Math.abs(distance() - 2) < 1e-5, '16 ms at 125 m/s');
});

// The browser path: the real handlers in src/input.js and the page's frame
// order, with reduced motion on and off. Reduced motion only changes the scope
// pose handed to the overlay; Rust never sees it.
function scopedSession(t, {reduced, step, touch}) {
  globalThis.matchMedia = () => ({matches: reduced});
  t.after(() => delete globalThis.matchMedia);
  const page = instance();
  page.init(256);
  const {canvas, record, at, w} = browser(t, page);
  const F = new Float32Array(w.memory.buffer, w.ptr(3), 96);
  const shown = [], launches = [];
  let last = 0;
  const frame = now => {
    at(now);
    page.frame((now - last) / 1000, 0, 0, 0, 0, 0, 16 / 9);
    page.projectile_advance((now - last) / 1000);
    const bolts = new Float32Array(w.memory.buffer, page.projectile_ptr(), page.projectile_count() * 6);
    if (bolts.length && !bolts[5]) launches.push([...bolts]);
    page.aim_pose(false);
    page.weapon_update(now);
    const scope = page.weapon_scope(now, 0);
    shown.push(reduced ? +(scope == 1) : scope); // the overlay's pose, never sent back
    last = now;
    return {forward: [F[3], F[7], F[11]], zoom: page.weapon_scope(now, 1)};
  };
  // Actions keep their own times; the shot never falls on a frame.
  const actions = new Map();
  const on = (ms, act) => actions.set(ms, [...actions.get(ms) ?? [], act]);
  const drag = touch
    ? [() => canvas.onpointerdown({pointerId: 7, pointerType: 'touch', button: 0, clientX: 900, clientY: 300}),
      ms => canvas.onpointermove({pointerId: 7, clientX: 900 + (ms - 700) / 10, clientY: 300})]
    : [() => {}, () => window.onmousemove({movementX: 8, movementY: 2})];
  on(0, () => window.onkeydown({code: 'Digit2'}));
  on(600, () => canvas.onmousedown({button: 2}));
  on(700, drag[0]);
  for (const ms of [720, 760, 800, 840, 880, 960]) on(ms, () => drag[1](ms));
  on(801, () => (canvas.onmousedown({button: 0}), window.onmouseup({button: 0}))); // mid-transition
  on(1000, () => window.onmouseup({button: 2}));
  on(1100, () => window.onkeydown({code: 'Digit1'}));
  const rows = {};
  const drawn = new Set(schedule(step));
  for (const now of [...new Set([...drawn, ...actions.keys()])].sort((a, b) => a - b)) {
    at(now);
    for (const act of actions.get(now) ?? []) act();
    if (!drawn.has(now)) continue;
    const row = frame(now);
    if (MATCHED.includes(now)) rows[now] = row;
  }
  return {rows, record, shown, launches};
}

for (const touch of [false, true]) {
  test(`browser boundary: ${touch ? 'touch' : 'mouse'} aim matches with reduced motion on and off`, t => {
    const runs = [[false, 16], [true, 16], [false, 5], [false, 7], [true, 33], [true, 50]].map(([reduced, step]) =>
      scopedSession(t, {reduced, step, touch}));
    const [reference] = runs;
    for (const run of runs.slice(1)) {
      assert.deepEqual(run.rows, reference.rows, 'yaw, pitch and zoom');
      assert.deepEqual(run.launches, reference.launches, 'the bolt starts at the same point');
      assert.deepEqual(run.record.filter(r => r[0] != 'frame'), reference.record.filter(r => r[0] != 'frame'));
    }
    assert.equal(reference.launches.length, 1);
    assert.ok(reference.rows[760].zoom > 1 && reference.rows[760].zoom < 10, 'the drag crosses the transition');
    assert.ok(runs[1].shown.some(s => s > 0) && runs[1].shown.every(s => s == 0 || s == 1), 'reduced motion snaps the overlay');
    // Look reaches Rust unscaled, in radians at 1x, with its own time.
    const looks = reference.record.filter(c => c[0] == 'look');
    assert.deepEqual(looks.map(c => c[3]), [720, 760, 800, 840, 880, 960]);
    // Touch moves 1 px per 10 ms from 700 ms at .006 rad/px; mouse moves 8, 2 counts.
    looks.forEach(([, x, y, ms], i) => assert.ok(touch
      ? Math.abs(x - (ms - (looks[i - 1]?.[3] ?? 700)) / 10 * .006) < 1e-9 && y == 0
      : x == 8 * .0025 && y == 2 * .0025, 'look ' + ms));
    // The mid-transition shot and the scope edges arrive as pressed.
    assert.deepEqual(reference.record.filter(c => c[0] == 'event').map(c => c.slice(1)),
      [[3, 600], [1, 801], [0, 801], [2, 1000]]);
  });
}
