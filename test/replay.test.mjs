import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createInput} from '../src/input.js';
import {drive, frameOf, starter} from './frame.mjs';

// Headless replay of the authoritative weapon rules in dist/game.wasm. No DOM
// or WebGL: a script of timestamped actions goes straight to the Rust exports,
// and every frame records what Rust decided at that simulation time.
const module = new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)));
// Without a level: the weapon alone. Tests that move or hit something start a game.
const instance = () => drive(new WebAssembly.Instance(module).exports);
const newGame = starter(module);

// Same bit layout as Weapon::update in src/gameplay.rs: ammo is the shared
// energy and cooling the reload state.
const decode = bits => ({slot: bits >>> 29, ammo: bits >>> 22 & 127, shot: !!(bits & 1 << 21),
  power: (bits >>> 11 & 1023) / 1000, cooling: !!(bits & 1 << 10)});

// Actions: ['event', kind, at], ['select', slot, at], ['look', x, y, at],
// ['walk', keys, x, y, at], ['interact', at], ['pause', at], ['resume', at] and
// ['frame', at]. A frame also records weapon_hud: displayed shots and capacity
// of the active mode. An event records Rust's answer: 0 ignored, 1 accepted,
// 2 charging, 3 cancelled, 4 insufficient energy.
const CALLS = {event: 'weapon_event', select: 'weapon_select'};
const act = (w, [op, ...args]) => w[CALLS[op] ?? op](...args);
const look = (w, at) => ({at, ...decode(w.draw(at)), hud: [w.weapon_hud() & 255, w.weapon_hud() >> 8]});
function replay(script, w = instance()) {
  return script.map(action => action[0] == 'frame' ? look(w, action[1])
    : {op: action[0], a: action[1], at: action.at(-1), ok: +act(w, action)});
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
    document: {createElement: element, body: {append() {}}, fullscreenElement: canvas, pointerLockElement: canvas, exitPointerLock() {}},
  };
  for (const [key, value] of Object.entries(env)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const record = [], log = [];
  const exports = {...w};
  for (const op of ['look', 'walk', 'interact', 'pause', 'resume', 'event', 'select'])
    exports[CALLS[op] ?? op] = (...args) => (record.push([op, ...args]), act(w, [op, ...args]));
  const input = createInput(canvas, exports, '0', '', '');
  // The frame loop in src/game.js calls frame once and stops while paused.
  const frame = () => {
    if (input.paused) return;
    record.push(['frame', time]);
    log.push(look(w, time));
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
  at(3900); window.onfocus();
  at(4000); window.onmouseup({button: 2}); frame();
  assert.deepEqual(record.filter(r => r[0] != 'frame'), [['event', 3, 10], ['event', 8, 500], ['pause', 500], ['resume', 3900]]);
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
// Steps of [seconds, keys] walk forward, then right into the crate beside spawn.
const WALK = [...Array(2).fill([.1, 1 << 2]), ...Array(8).fill([.1, 1 << 0])];
function walk(script, w = newGame()) {
  const f = frameOf(w);
  return script.map(([dt, keys]) => (w.step(dt, keys, 0, 0), [...f.subarray(16, 19)]));
}

test('replay: walking keeps the eye 1.65 m over the deck and stops at cargo', () => {
  const eyes = walk(WALK);
  for (const [, y] of eyes) assert.equal(y, Math.fround(1.65), 'flat level, eye over feet');
  assert.ok(Math.abs(eyes.at(-1)[0] - 2.95) < .001, 'stopped by the crate');
  assert.deepEqual(walk(WALK), eyes, 'deterministic');
});

// The world moves in ticks of 1/120 s, and a frame at a tick draws the state
// one tick earlier. This is the first microsecond of tick n after `from` ms.
const tick = (n, from = 0) => from + Math.ceil(n * 25000 / 3) / 1000;

// Issue #151: the lift slab's solid rises with it. Hold forward into the
// closed lift, open it, and keep walking: the body passes on the first tick
// whose slab underside clears its 1.8 m height, and not before. The slab
// travels 1.5 lift units per second, eased by smoothstep up to 3.94 m.
test('replay: the rising lift door blocks until its underside clears the head', () => {
  const w = newGame();
  const f = frameOf(w);
  w.walk(1 << 2, 0, 0);
  w.draw(6000);
  assert.ok(Math.abs(f[18] + 11.75) < .001, 'stopped at the closed slab');
  w.interact();
  const underside = n => { const t = Math.min(1, n / 80); return t * t * (3 - 2 * t) * 3.94; };
  const z = Array.from({length: 80}, (_, n) => (w.draw(tick(n + 1, 6000)), f[18]));
  const clear = z.findIndex((_, n) => underside(n) > 1.8);
  assert.ok(z.slice(0, clear).every(v => Math.abs(v + 11.75) < .001), 'held while the slab was lower');
  assert.ok(Math.abs(z[clear] + 11.75 + 4.5 / 120) < .001, `passes at ${underside(clear).toFixed(2)} m`);
});

// Issue #158: Rust owns the scope, its zoom and aim sensitivity. Look deltas
// arrive unscaled with their timestamps, so the camera, zoom, aim and hits
// depend on the action times alone, never on when frames are drawn.
// Tolerance: yaw, pitch, zoom, eye, aim distance and hits match exactly. Launches
// are worked out from two rounded positions.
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

// Collects, frame by frame, every impact and every launch: where a bolt started
// and its direction, from one place on its way and its impact, while it flies alone.
function bolts(w) {
  const hits = [], launches = [];
  let seen;
  return {hits, launches, watch() {
    const events = new Float32Array(w.memory.buffer, w.projectile_event_ptr(), 5 * w.projectile_event_count());
    for (let i = 0; i < events.length; i += 5) {
      const hit = [...events.subarray(i, i + 5)];
      hits.push(hit);
      if (!seen) continue;
      const d = [0, 1, 2].map(k => hit[k] - seen[k]), l = Math.hypot(...d);
      launches.push([...d.map((v, k) => seen[k] - v / l * seen[5]), ...d.map(v => v / l)]);
      seen = null;
    }
    const n = w.projectile_count();
    if (n != 1) seen = null;
    else seen ??= [...new Float32Array(w.memory.buffer, w.projectile_ptr(), 6)];
  }};
}

// legacy replays the coupling that issue removed: deltas accumulate between
// frames and are divided by the zoom at frame time. Besides the matched
// rows it returns Rust's answer to each press, every impact and every launch.
function aim(script, frameTimes, legacy = false) {
  const w = newGame(256);
  const F = frameOf(w);
  const actions = [...script], rows = {}, answers = [], {hits, launches, watch} = bolts(w);
  let yaw = 0, pitch = 0, energy, reports = 0;
  const frame = now => {
    const state = decode(w.draw(now, 16 / 9));
    watch();
    return state;
  };
  for (const now of frameTimes) {
    while (actions.length && actions[0].at(-1) <= now) {
      const action = actions.shift(), [op, a, b] = action;
      if (legacy && op == 'look') {
        yaw += a;
        pitch += b;
        continue;
      }
      const answer = act(w, action);
      if (op != 'event') continue;
      if (a & 1) answers.push(answer);
      if (answer == 1) assert.ok(!frameTimes.includes(b), 'no frame at the shot at ' + b);
    }
    if (legacy) w.look(yaw, pitch, now);
    yaw = pitch = 0;
    const state = frame(now);
    energy = state.ammo;
    reports += state.shot;
    if (MATCHED.includes(now)) rows[now] = {forward: [F[3], F[7], F[11]], eye: [...F.subarray(16, 19)],
      zoom: w.weapon_scope(1), scope: w.weapon_scope(0), range: w.aim_distance(), energy};
  }
  for (let k = 0; k < 200; k++) frame(w.now + 10);
  return {rows, hits, answers, launches, energy, reports};
}
function sameAim(a, b) {
  assert.deepEqual(a.rows, b.rows);
  assert.deepEqual([a.answers, a.energy], [b.answers, b.energy], 'same answers and energy');
  assert.deepEqual(a.hits, b.hits, 'same hits');
  near(a.launches, b.launches);
}
function near(a, b) {
  assert.equal(a.length, b.length, 'same launches');
  a.forEach((l, i) => l.forEach((v, j) => assert.ok(Math.abs(v - b[i][j]) < 1e-4, `launch ${i}.${j}`)));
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
    const w = newGame();
    w.draw();
    const [state] = frames(replay([...script, ['frame', 3250]], w));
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

test('replay: a bolt flies from its press, drawn a tick behind', () => {
  const w = newGame();
  w.draw(0);
  const distance = at => (w.draw(at), new Float32Array(w.memory.buffer, w.projectile_ptr(), 6)[5]);
  w.weapon_event(1, 10);
  assert.equal(distance(10), 0);
  // 125 m/s from 10 ms on, whatever ticks and frames fall between.
  for (const at of [20, 26, 42, 75.5])
    assert.ok(Math.abs(distance(at) - .125 * (at - 10 - 1000 / 120)) < 1e-5, 'at ' + at);
});

// Issue #231: one pausable clock with ticks of 1/120 s. Each script gives the
// same game on every frame schedule and wherever the page's clock starts.
const irregular = end => {
  const times = [];
  for (let at = 1, seed = 7; at < end; at += 2 + seed / 2 ** 31 * 60) {
    times.push(Math.round(at * 10) / 10);
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
  }
  return times;
};
const FRAMES = [...[7, 16, 33, 50].map(step => end => every(step, end)), irregular];

// Runs `script` with the frames of one schedule and one at each of `times`,
// where it reads what Rust decided. Times count from `start` on the page's clock.
function game(script, times, frames, start = 0) {
  const w = newGame(256, start), log = [];
  const F = frameOf(w);
  w.draw(start);
  const actions = [...script], drawn = new Set([...frames(times.at(-1)), ...times]);
  const {hits, watch} = bolts(w);
  for (const at of [...drawn].sort((a, b) => a - b)) {
    while (actions.length && actions[0].at(-1) <= at) {
      const action = [...actions.shift()], when = action.pop();
      act(w, [...action, start + when]);
    }
    const state = decode(w.draw(start + at, 16 / 9));
    watch();
    if (times.includes(at)) log.push({at, view: [...F.subarray(0, 20)], door: [...F.subarray(68, 70)], ...state, shot: 0,
      boost: w.boost_time(), hits: hits.length, bolts: [...new Float32Array(w.memory.buffer, w.projectile_ptr(), 6 * w.projectile_count())]});
  }
  return {log, hits, eye: i => log[i].view.slice(16, 19)};
}
function sameGame(script, times) {
  const reference = game(script, times, FRAMES[0]);
  for (const [i, frames] of FRAMES.entries()) for (const start of [0, 5 * 3600e3]) {
    if (!i && !start) continue;
    const {log, hits} = game(script, times, frames, start);
    assert.deepEqual(log, reference.log, `schedule ${i} from ${start}`);
    assert.deepEqual(hits, reference.hits, `hits of schedule ${i} from ${start}`);
  }
  return reference;
}

test('clock: a turning walk ends at the same place, bit for bit', () => {
  const turns = Array.from({length: 130}, (_, i) => ['look', .012, 0, 3 + i * 23.1]);
  const {eye, log} = sameGame([['walk', 4, 0, 0, 0], ...turns], [500, 1000.3, 2000, 3000]);
  assert.ok(Math.hypot(eye(3)[0], eye(3)[2] - 10) > 5, `walked a curve to ${eye(3)}`);
  assert.equal(log.at(-1).view[19], 3, 'three seconds of play');
});

test('clock: the stick, keys and shots land between frames', () => {
  const script = [['walk', 0, .4, .3, 11], ['walk', 0, .9, -.8, 204.7], ['event', 1, 333.3], ['look', .3, .05, 340],
    ['walk', 1, 0, 0, 512], ['event', 1, 601.9], ['event', 1, 602], ['select', 1, 640], ['walk', 0, 0, 0, 700.1],
    ['event', 1, 1340], ['event', 16, 1350]];
  const {log, hits} = sameGame(script, [300, 420, 610.5, 900, 1339, 1400, 1700]);
  assert.deepEqual([log.at(-1).ammo, hits.length], [0, 4]);
  assert.ok(log[2].bolts.length, 'compared in flight');
});

test('clock: a reload waits through a pause', () => {
  // It started 10 ms before the pause and has 2990 ms to go.
  const script = [['event', 1, 5], ['event', 16, 10], ['pause', 20], ['resume', 5000]];
  const {log} = sameGame(script, [19, 4999, 5000, 7989, 7990]);
  assert.deepEqual(log.map(f => f.cooling), [true, true, true, true, false]);
  assert.deepEqual(log[1].view, log[2].view, 'nothing moves while paused');
});

test('clock: the lift lets the body pass on the same tick', () => {
  // In the lift's way from 4.9 s on. Read every millisecond around the pass.
  const times = [5000, 5400, ...Array.from({length: 30}, (_, i) => 5800 + i), 6300];
  const {eye, log} = sameGame([['walk', 4, 0, 0, 0], ['interact', 5500]], times);
  const pass = log.findIndex((_, i) => eye(i)[2] < -11.76);
  assert.ok(pass > 2 && pass < times.length - 1, `it passes at ${times[pass]} ms`);
});

// Everything that runs on the clock at once: a bolt, the opening lift, the
// player walking and, by slot, a cooldown, a reload or a charge.
const BUSY = [['walk', 4, 0, 0, 0], ['walk', 8, 0, 0, 5000], ['interact', 5010], ['select', 1, 4000]]
  .sort((a, b) => a.at(-1) - b.at(-1));

test('a game copied by starter() plays like a generated one', () => {
  const play = w => [...BUSY, ['event', 1, 5040]].map(action => {
    act(w, action);
    w.draw(action.at(-1) + 1);
    return [...frameOf(w), w.weapon_hud(), w.mesh_count(), w.projectile_count(),
      ...new Float32Array(w.memory.buffer, w.projectile_ptr(), 6 * w.projectile_count())];
  });
  const generated = instance();
  generated.init(256);
  const expected = play(generated);
  newGame(256); // At the latest this one leaves a copy for the next two.
  assert.deepEqual(play(newGame(256)), expected);
  assert.deepEqual(play(newGame(256)), expected, 'playing a copy leaves the original alone');
});

test('clock: a one-second hitch gives every system the same 250 ms', () => {
  const smooth = [...BUSY, ['event', 1, 5040]], read = w => [...frameOf(w).subarray(0, 20), frameOf(w)[68],
    w.projectile_count(), ...new Float32Array(w.memory.buffer, w.projectile_ptr(), 6 * w.projectile_count())];
  const upTo = script => {
    const w = newGame(256);
    w.draw(0);
    for (const action of script) act(w, action);
    w.draw(5050);
    return w;
  };
  const late = upTo(smooth), steady = upTo(smooth);
  const before = read(late);
  late.raw.frame(6050, 1); // one second in one call
  for (let at = 5060; at <= 5300; at += 10) steady.draw(at);
  const after = read(late);
  assert.deepEqual(after, read(steady));
  assert.ok(Math.abs(after[18] - before[18] - 1.125) < 1e-3, 'the player walked 250 ms at 4.5 m/s');
  assert.ok(after[20] > before[20] && after[20] < 3.94, 'the lift is on its way');
  // At 5300 the Longrail's 900 ms cycle has 640 ms left, and so it does here.
  for (const at of [6250, 6450, 6650]) late.raw.frame(at, 1);
  assert.deepEqual([6689, 6690].map(at => late.raw.weapon_event(1, at)), [0, 1]);
});

test('clock: a charge, a cooldown, a reload and a door keep their time through a pause', () => {
  const pause = 5100, length = 4321.5;
  const scripts = {
    cooldown: [...BUSY, ['event', 1, 5040], ['event', 1, 5939], ['event', 1, 5940]],
    reload: [...BUSY, ['event', 1, 5040], ['event', 16, 5050], ['event', 1, 8049], ['event', 1, 8050]],
    charge: [...BUSY.filter(a => a[0] != 'select'), ['event', 3, 5040], ['event', 2, 8040]],
    'early charge': [...BUSY.filter(a => a[0] != 'select'), ['event', 3, 5040], ['event', 2, 8039]],
  };
  const times = [5090, 5110, 5300, 5941, 6500, 8041, 8051, 8200], later = at => at > pause ? at + length : at;
  const ends = {cooldown: 24, reload: 27, charge: 20, 'early charge': 30};
  for (const [name, script] of Object.entries(scripts)) {
    const played = game(script, times, FRAMES[1]);
    const at = script.findIndex(a => a.at(-1) > pause);
    const paused = game([...script.slice(0, at), ['pause', pause], ['resume', pause + length],
      ...script.slice(at).map(a => [...a.slice(0, -1), later(a.at(-1))])], times.map(later), FRAMES[1]);
    assert.deepEqual(paused.log.map(f => ({...f, at: 0})), played.log.map(f => ({...f, at: 0})), name);
    assert.equal(played.log.at(-1).ammo, ends[name], name);
    assert.ok(played.log[1].door[0] > 0 && played.log[1].door[0] < 1, 'paused while the lift moves');
  }
});

test('clock: a frame stamped before the last event does not turn time back', () => {
  const w = newGame(256);
  const F = frameOf(w);
  w.draw(0);
  w.walk(4, 0, 0, 0);
  w.look(0, 0, 100);
  w.raw.frame(95, 1); // requestAnimationFrame's time is the frame's start
  assert.equal(F[19], Math.fround(.1));
  w.raw.frame(111, 1);
  assert.equal(F[19], Math.fround(.111));
});

test('browser boundary: movement, the door and pauses reach Rust once with their times and replay identically', t => {
  const w = newGame(256);
  const {record, log, frame, at} = browser(t, w), F = frameOf(w), views = [];
  const draw = ms => { at(ms); frame(); views.push([...F.subarray(0, 20)]); };
  const menu = () => window.onkeydown({code: 'Escape', preventDefault() {}});
  draw(0);
  at(3); window.onkeydown({code: 'KeyW'});
  at(9); window.onkeydown({code: 'KeyW', repeat: true});
  draw(50); draw(200);
  at(210); window.onkeydown({code: 'KeyD'});
  at(215); window.onkeydown({code: 'KeyE'});
  draw(300);
  at(310); menu();
  draw(320); draw(4000);
  at(4100); menu();
  draw(4110);
  at(4120); window.onkeydown({code: 'KeyA'});
  draw(4200);
  assert.deepEqual(record.filter(r => r[0] != 'frame'), [['walk', 4, 0, 0, 3], ['walk', 5, 0, 0, 210], ['interact', 215],
    ['walk', 0, 0, 0, 310], ['event', 8, 310], ['pause', 310], ['resume', 4100], ['walk', 2, 0, 0, 4120]]);
  assert.deepEqual(views[4], views[3].with(19, views[4][19]), 'no frame while the menu is open');
  const again = newGame(256);
  assert.deepEqual(frames(replay(record, again)), log);
  assert.deepEqual([...frameOf(again).subarray(0, 20)], views.at(-1), 'the same view');
});

// The browser path: the real handlers in src/input.js and the page's frame
// order, with reduced motion on and off. Reduced motion only changes the scope
// pose handed to the overlay; Rust never sees it.
function scopedSession(t, {reduced, step, touch}) {
  globalThis.matchMedia = () => ({matches: reduced});
  t.after(() => delete globalThis.matchMedia);
  const page = newGame(256);
  const {canvas, record, at, w} = browser(t, page);
  const F = frameOf(w);
  const shown = [], {launches, watch} = bolts(w);
  const frame = now => {
    at(now);
    page.draw(now, 16 / 9);
    watch();
    page.aim_pose(false);
    const scope = page.weapon_scope(0);
    shown.push(reduced ? +(scope == 1) : scope); // the overlay's pose, never sent back
    return {forward: [F[3], F[7], F[11]], zoom: page.weapon_scope(1)};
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
      near(run.launches, reference.launches);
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
