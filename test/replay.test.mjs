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
function browser(t) {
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
  const w = instance(), record = [], log = [];
  const exports = {...w, interact() {},
    weapon_event: (kind, at) => (record.push(['event', kind, at]), w.weapon_event(kind, at)),
    weapon_select: (slot, at) => (record.push(['select', slot, at]), w.weapon_select(slot, at))};
  const input = createInput(canvas, exports, '0', '', '');
  // The frame loop in src/game.js reads weapon_update once per frame.
  const frame = () => {
    record.push(['frame', time]);
    log.push({at: time, ...decode(w.weapon_update(time)), hud: [w.weapon_hud() & 255, w.weapon_hud() >> 8]});
  };
  return {canvas, record, log, frame, at: ms => time = ms};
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
  ['select', 1, 0], ['event', 1, 700], ['event', 0, 700], ['frame', 700],
  ['select', 2, 800], ['event', 1, 1700], ['event', 0, 1700], ['frame', 1700],
  ['event', 1, 3200], ['event', 0, 3200], ['frame', 3200],
  ['select', 0, 3300], ['frame', 3300],
  ['event', 3, 4000], ['event', 2, 7000], ['frame', 7000],
  ['event', 3, 7100], ['event', 2, 7200], ['frame', 7200],
  ['event', 1, 7300], ['event', 0, 7300], ['frame', 7300],
  ['event', 1, 7400], ['event', 0, 7400], ['frame', 7400],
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
