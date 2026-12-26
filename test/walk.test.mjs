// The input module's movement, look, touch and pause (#339, #380) without the game, as the
// core page uses them. test/input.test.mjs drives them with the game's controls around.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createWalk, walkOnly} from '../src/modules/input/walk.js';

// The Wasm here has only what the core page exports, so a call to a weapon would throw.
function setup(t, ...hooks) {
  let time = 0;
  const calls = [], log = (name) => (...args) => calls.push([name, ...args]);
  const canvas = {setPointerCapture: log('capture')};
  for (const [key, value] of Object.entries({window: {}, document: {}, innerWidth: 800, performance: {now: () => time}})) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const engine = Object.fromEntries(['walk', 'look', 'pause', 'resume'].map((name) => [name, log(name)]));
  const walk = createWalk(canvas, engine, {KeyD: 0, KeyA: 1, KeyW: 2, ArrowUp: 2}, ...hooks.map((hook) => typeof hook == 'string' ? log(hook) : hook));
  return {walk, canvas, at: (ms) => time = ms, heard: () => calls.splice(0)};
}
const pointer = (pointerId, clientX, clientY) => ({pointerId, clientX, clientY});

test('keys walk and the mouse looks once the pointer is locked', (t) => {
  const {walk, at, heard} = setup(t);
  walk.press({code: 'KeyW'});
  walk.press({code: 'ArrowUp'});
  walk.press({code: 'KeyR'});
  at(10);
  window.onkeyup({code: 'KeyW'});
  window.onkeyup({code: 'ArrowUp'});
  assert.deepEqual(heard(), [['walk', 4, 0, 0, 0], ['walk', 0, 0, 0, 10]]);
  window.onmousemove({movementX: 40, movementY: 0});
  assert.deepEqual(heard(), []);
  document.pointerLockElement = {};
  window.onmousemove({movementX: 40, movementY: 0});
  assert.deepEqual(heard(), [['look', .1, 0, 10]]);
});

test('one touch walks and one looks, and only the canvas has a side to walk from', (t) => {
  const {walk, canvas, heard} = setup(t), other = {setPointerCapture() {}};
  assert.ok(walk.begin(pointer(0, 100, 100), canvas)[4]);
  assert.equal(walk.begin(pointer(1, 200, 100), canvas), undefined, 'the left side is taken');
  assert.equal(walk.begin(pointer(2, 200, 100), other)[4], false, 'a button on the left looks');
  assert.equal(walk.begin(pointer(3, 700, 100), canvas), undefined, 'the right side is taken');
  heard();
  walk.move(pointer(0, 125, 60));
  walk.move(pointer(2, 300, 100));
  assert.equal(walk.move(pointer(3, 0, 0)), undefined);
  assert.deepEqual(heard(), [['walk', 0, .5, .8, 0], ['look', .6, 0, 0]]);
  assert.ok(walk.end(pointer(0, 125, 60))[4]);
  assert.equal(walk.end(pointer(0, 125, 60)), undefined);
  assert.deepEqual(heard(), [['walk', 0, 0, 0, 0]]);
});

test('a lost focus lets go of all, then stops the clock, until input proves the focus', (t) => {
  const {walk, canvas, heard} = setup(t, () => false, 'released', 'clock');
  walk.press({code: 'KeyA'});
  walk.begin(pointer(1, 100, 100), canvas);
  walk.latched = 1;
  walk.steer();
  heard();
  window.onblur();
  assert.deepEqual(heard(), [['walk', 0, 0, 0, 0], ['released'], ['pause', 0], ['clock']]);
  assert.deepEqual([walk.paused, walk.latched, Object.keys(walk.touches)], [true, 0, []]);
  walk.press({code: 'KeyA'});
  assert.deepEqual(heard(), [['resume', 0], ['clock'], ['walk', 2, 0, 0, 0]]);
});

test('the clock runs only once no reason to pause is left', (t) => {
  let menu = true;
  const {walk, heard} = setup(t, () => menu);
  assert.deepEqual(heard(), [['pause', 0]], 'it starts with the menu open');
  document.hidden = true;
  document.onvisibilitychange();
  menu = false;
  walk.sync();
  assert.deepEqual(heard(), []);
  document.hidden = false;
  document.onvisibilitychange();
  assert.deepEqual(heard(), [['resume', 0]]);
});

test('a page without other controls walks by keys and touch, and locks the mouse on a click', (t) => {
  const {walk, canvas, heard} = setup(t);
  canvas.requestPointerLock = () => { document.pointerLockElement = canvas; };
  assert.match(walkOnly(canvas, walk), /walk.*look/);
  window.onkeydown({code: 'KeyW'});
  window.onkeyup({code: 'KeyW'});
  assert.deepEqual(heard(), [['walk', 4, 0, 0, 0], ['walk', 0, 0, 0, 0]]);
  canvas.onpointerdown({...pointer(0, 100, 100), pointerType: 'mouse'});
  assert.equal(document.pointerLockElement, canvas);
  assert.deepEqual(heard(), [], 'a mouse never walks');
  canvas.onpointerdown({...pointer(1, 100, 100), pointerType: 'touch', isTrusted: false});
  canvas.onpointermove(pointer(1, 125, 60));
  canvas.onpointercancel(pointer(1, 125, 60));
  assert.deepEqual(heard(), [['walk', 0, .5, .8, 0], ['walk', 0, 0, 0, 0]]);
});
