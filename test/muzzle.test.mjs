import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createOverlay} from '../src/overlay.js';
import {weapons} from '../src/weapons.js';
import {anchors} from '../tools/compile-weapons.mjs';
import {layout, rayOf} from './frame.mjs';

// Rust launches a bolt from muzzle() in src/gameplay.rs, and src/overlay.js
// projects the drawn gun. Both use GUN_* from src/layout.rs and must agree on
// where the barrel ends (#235). Units: 600 on the short edge, +y down.
const TOLERANCE = .01;
// [width, height, touch]: wide, wide on a phone, narrow phones and portraits.
const SCREENS = [[1280, 720, 0], [915, 412, 1], [640, 360, 1], [600, 600, 1], [412, 915, 1], [720, 1280, 0]];

const e = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)))).exports;
e.init(256);

function overlay(t) {
  const noop = () => {};
  const gl = new Proxy({getProgramParameter: () => true}, {get: (o, k) => o[k] ?? noop});
  const element = () => ({style: {}, after: noop, getContext: () => gl});
  const env = {GV: '', GF: '', DIAGNOSTICS: false, WEAPON_ANCHORS: anchors(weapons), navigator: {}, innerWidth: 0,
    document: {createElement: element}};
  for (const [key, value] of Object.entries(env)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  return createOverlay(element(), e, gl);
}

// The muzzle Rust fired from, read back from the new bolt's place: launch()
// puts it 40 cm along the ray from the eye through the muzzle.
let clock = 0;
function fired(slot, aspect, narrow, scoping) {
  e.projectile_advance(9);
  e.weapon_event(layout.EVENT_RELOAD, clock);
  e.weapon_select(slot, clock);
  e.frame(0, 0, 0, 0, 0, 0, aspect);
  e.aim_pose(narrow);
  clock += 5000;
  if (scoping) e.weapon_event(layout.EVENT_SCOPE, clock), clock += scoping;
  const scope = e.weapon_scope(clock, 0);
  assert.equal(e.weapon_event(layout.EVENT_PRESS, clock), layout.ANSWER_ACCEPTED);
  if (scoping) e.weapon_event(layout.EVENT_SCOPE, clock);
  assert.ok(e.aim_distance() > .8);
  e.projectile_advance(0);
  assert.equal(e.projectile_count(), 1);
  const f = rayOf(e), bolt = new Float32Array(e.memory.buffer, e.projectile_ptr(), 3);
  const [x, y] = [0, 1].map(row => {
    const axis = [f[row], f[row + 4], f[row + 8]];
    return axis.reduce((sum, v, j) => sum + v * (bolt[j] - f[16 + j]) / .4, 0) * 300 * layout.FOCAL / Math.hypot(...axis);
  });
  return {scope, at: [x, -y]};
}

test('Rust fires every weapon from the muzzle the overlay draws, on wide and narrow screens', t => {
  const {drawGun, select, narrow} = overlay(t), shots = [], layouts = new Set();
  for (const [slot] of weapons.entries()) for (const [w, h, touch] of SCREENS) {
    navigator.maxTouchPoints = touch;
    globalThis.innerWidth = w;
    layouts.add(narrow(w, h));
    // Again with the scope 40 ms up, on a weapon that has one.
    for (const scoping of e.weapon_rule(slot, 13) & 2 ? [0, 40] : [0])
      shots.push({slot, w, h, touch, scoping, ...fired(slot, w / h, narrow(w, h), scoping)});
  }
  assert.equal(layouts.size, 2, 'both layouts');
  assert.ok(shots.some(s => s.scope > 0 && s.scope < 1), 'a rising scope');
  // The largest distance between the two on any screen.
  const worst = () => Math.max(...shots.map(({slot, w, h, touch, scope, at}) => {
    navigator.maxTouchPoints = touch;
    globalThis.innerWidth = w;
    select(slot, slot);
    const drawn = drawGun(w, h, {inspect: false, light: false, charge: 0, scope}, 0, false);
    return Math.hypot(drawn[0] - at[0], drawn[1] - at[1]);
  }));
  assert.ok(worst() < TOLERANCE, `${worst()} units apart`);

  // The comparison notices a change of 1% to any one constant on one side.
  const names = Object.keys(layout).filter(name => name.startsWith('GUN_'));
  assert.equal(names.length, 10);
  for (const name of names) {
    globalThis[name] = layout[name] * 1.01;
    assert.ok(worst() > 10 * TOLERANCE, name + ' changed in the overlay only');
    globalThis[name] = layout[name];
  }
});
