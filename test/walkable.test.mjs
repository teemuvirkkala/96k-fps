import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, readdirSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {inflateRawSync} from 'node:zlib';
import {CORE_BUDGET, WALKABLE_BUDGET} from '../tools/budget.mjs';
import {readLayout} from '../tools/layout.mjs';

// The walkable page, dist/walkable/index.html (#380, `npm run build:walkable`): one room
// with the game's movement, collision and controls, and nothing else of it. `npm run
// test:page` builds it first, and test/boundary.test.mjs builds it from its own files alone.
const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
const json = (path) => JSON.parse(read(path));
const html = read('dist/walkable/index.html'), names = json('target/walkable/exports.json');
const mark = '<plaintext style=display:none>', payload = html.subarray(html.indexOf(mark) + mark.length);
const raw = inflateRawSync(payload), length = raw.readUIntLE(0, 3);
const js = raw.toString('utf8', 3, 3 + length), wasm = raw.subarray(3 + length);
const {PTR_FRAME, FRAME_EYE_START} = readLayout(read('src/layout.rs').toString());
const RIGHT = 1, LEFT = 2, FORWARD = 4, BACK = 8, RADIUS = .35, EYE = 1.65;
const near = (a, b, what) => assert.ok(Math.abs(a - b) < .002, `${what ?? 'at'} ${a}, not ${b}`);

// The feet, from the eye that the frame holds.
function feet(memory, at) {
  const [x, y, z] = new Float32Array(memory.buffer, at + 4 * FRAME_EYE_START, 3);
  return [x, -z, y - EYE];
}

function start() {
  const page = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  const e = Object.fromEntries(Object.entries(names).map(([name, short]) => [name, page[short]]));
  assert.ok(e.init() > 0, 'a room to draw');
  let now = 0;
  e.frame(now, 1);
  return {
    e,
    // Holds the directions for some seconds, a frame every 50 ms as the page would, and lets
    // go: the picture is a tick behind while the player moves.
    walk(keys, seconds, stick = [0, 0]) {
      e.walk(keys, ...stick, now);
      for (const end = now + seconds * 1000; now < end;) e.frame(now = Math.min(now + 50, end), 16 / 9);
      e.walk(0, 0, 0, now);
      e.frame(now += 50, 16 / 9);
      return feet(e.memory, e.ptr(PTR_FRAME));
    },
    turn: (angle) => e.look(angle, 0, now),
  };
}

test('the player walks, stops at a wall and slides along it', () => {
  const room = start();
  room.walk(0, .5).forEach((v, i) => near(v, [0, -3, 0][i], 'nobody moves without a key'));
  near(room.walk(RIGHT, .5)[0], 2.25, 'half a second at 4.5 m/s');
  room.walk(LEFT, .5);
  // The room is 10 by 8 metres. A body stops at its radius from the wall behind it.
  const [x, y] = room.walk(BACK, 2);
  near(x, 0);
  near(y, -4 + RADIUS);
  near(room.walk(BACK, 1)[1], y, 'the wall gave way');
  const [along, still] = room.walk(BACK | RIGHT, 1);
  near(along, 4.5 * Math.SQRT1_2, 'slid');
  near(still, y);
  // Into the corner, both walls hold.
  const corner = room.walk(BACK | RIGHT, 4);
  near(corner[0], 5 - RADIUS);
  near(corner[1], y);
});

test('a look turns the walk, and a stick walks as the keys do', () => {
  const room = start();
  room.turn(Math.PI / 2);
  const [x, y] = room.walk(FORWARD, .2);
  near(x, .9);
  near(y, -3);
  near(start().walk(0, .2, [.5, 0])[0], .45, 'half a deflection');
});

test('stairs carry the player to the platform, a crate and a pillar do not', () => {
  const room = start();
  room.walk(RIGHT, .1);
  near(room.walk(FORWARD, .2)[1], -2.1);
  // Past the end of the inner wall and to the foot of the stairs, then up along +X.
  const [x, y] = room.walk(FORWARD, 1.17);
  assert.ok(x > .4 && y > 3 && y < 3.4, `at ${x}, ${y}`);
  const top = room.walk(RIGHT, 1.5);
  near(top[0], 5 - RADIUS);
  near(top[2], 1.2, 'the height of the platform');
  // Back down, never through the floor.
  near(room.walk(LEFT, 2)[2], 0);
  // The crates are higher than a step, which the plinth is not.
  const other = start();
  near(other.walk(LEFT, 2)[0], -2 + RADIUS, 'the crate');
  other.walk(RIGHT, .8);
  near(other.walk(0, .1)[2], 0);
  other.walk(FORWARD, .23);
  near(other.walk(RIGHT, .5)[2], .25, 'the plinth');
});

test('the same inputs lead to the same place, however the frames fall', () => {
  const run = (step) => {
    const {e} = start();
    e.walk(FORWARD | RIGHT, 0, 0, 0);
    for (let now = 0; now <= 1200; now += step) e.frame(now, 1);
    return new Uint8Array(e.memory.buffer, e.ptr(PTR_FRAME), 4 * (FRAME_EYE_START + 3)).join();
  };
  assert.equal(run(50), run(8));
});

// Runs the page's own script in a browser of stand-ins: a canvas, the events it sets
// handlers for, and a WebGL that notes every call.
async function open(touch) {
  const calls = [], frames = [];
  let now = 0;
  const gl = new Proxy({getProgramParameter: () => true, getUniformLocation: (_, name) => name},
      {get: (o, k) => /^[A-Z]/.test(k) ? k : (...args) => (calls.push([k, ...args]), o[k]?.(...args) ?? {})});
  const canvas = {clientWidth: 800, clientHeight: 400, setPointerCapture() {}, getContext: () => gl};
  const hint = {}, document = {querySelector: () => canvas, getElementById: () => hint, hidden: false};
  canvas.requestPointerLock = () => { document.pointerLockElement = canvas; };
  let memory;
  const engine = {...WebAssembly, instantiate: async (bytes) => {
    const made = await WebAssembly.instantiate(bytes);
    memory = made.instance.exports[names.memory];
    return made;
  }};
  const page = {document, W: wasm, WebAssembly: engine, Float32Array, innerWidth: 800, devicePixelRatio: 1, navigator: {maxTouchPoints: touch ? 5 : 0},
    performance: {now: () => now}, requestAnimationFrame: (loop) => frames.push(loop)};
  page.window = page;
  runInNewContext(js, page);
  for (let i = 0; i < 50 && !frames.length; i++) await new Promise((done) => setTimeout(done, 5));
  assert.equal(frames.length, 1, `no frame: ${hint.textContent}`);
  const at = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports[names.ptr](PTR_FRAME);
  return {page, canvas, document, hint, calls, memory: () => memory.buffer.byteLength,
    play(ms) {
      for (const end = now + ms; now < end;) now += 50, frames.splice(0).forEach((loop) => loop(now));
      return feet(memory, at);
    }};
}

test('the page walks with the keyboard and looks with the mouse once a click locks it', async () => {
  const {page, canvas, document, hint, play} = await open(false);
  assert.match(hint.textContent, /^WASD/);
  play(100);
  page.onkeydown({code: 'KeyD'});
  play(200);
  page.onkeyup({code: 'KeyD'});
  near(play(200)[0], .9);
  page.onmousemove({movementX: 500, movementY: 0});
  canvas.onpointerdown({pointerId: 1, pointerType: 'mouse', clientX: 9, clientY: 9});
  assert.equal(document.pointerLockElement, canvas);
  // A quarter turn to the left: forward is then -X.
  page.onmousemove({movementX: -Math.PI / 2 / .0025, movementY: 0});
  page.onkeydown({code: 'ArrowUp'});
  play(200);
  // A lost focus lets go of the key and stops the clock.
  page.onblur();
  assert.deepEqual(play(500), play(500));
  page.onfocus();
  const [x, y] = play(200);
  near(x, 0);
  near(y, -3);
});

test('the page walks and looks by touch', async () => {
  const {canvas, hint, play} = await open(true);
  assert.match(hint.textContent, /^Drag/);
  play(100);
  const touch = (pointerId, clientX, clientY) => ({pointerId, pointerType: 'touch', clientX, clientY});
  // The right side looks, the left side walks as far as the drag goes.
  canvas.onpointerdown(touch(0, 700, 200));
  canvas.onpointermove(touch(0, 700 + Math.PI / 2 / .006, 200));
  canvas.onpointerdown(touch(1, 100, 300));
  canvas.onpointermove(touch(1, 100, 250));
  play(200);
  canvas.onpointerup(touch(1, 100, 250));
  const [x, y] = play(200);
  near(x, .9);
  near(y, -3);
});

test('a frame is one pass to the canvas, and nothing is made after the start', async () => {
  const {calls, memory, play} = await open(false), made = calls.map(([name]) => name).filter((name) => name.startsWith('create'));
  assert.deepEqual(made.sort(), ['createBuffer', 'createProgram', 'createShader', 'createShader']);
  assert.ok(!calls.some(([name]) => /texture|framebuffer|renderbuffer|uniformblock|bufferbase/i.test(name)));
  const size = memory();
  play(100);
  calls.length = 0;
  play(50);
  assert.deepEqual(calls.map(([name]) => name), ['viewport', 'clear', 'uniformMatrix4fv', 'uniform3fv', 'drawArrays']);
  play(2000);
  assert.ok(!calls.some(([name]) => /^(create|bufferData|tex)/.test(name)));
  assert.equal(memory(), size, 'the memory did not grow');
});

test('the walkable page holds no code or data of what it leaves out', () => {
  assert.ok(html.length <= WALKABLE_BUDGET && WALKABLE_BUDGET < CORE_BUDGET / 4);
  assert.deepEqual(Object.keys(names).sort(), ['frame', 'init', 'look', 'memory', 'pause', 'ptr', 'resume', 'walk']);
  const {small, plain} = json('target/walkable/shaders.json');
  assert.deepEqual(Object.keys(small).sort(), ['walkable.frag', 'walkable.vert']);
  // Its room is as light as src/modules/lighting/basic.glsl makes it: no lamp table, probes, shadow maps or bloom.
  assert.doesNotMatch(plain['walkable.frag'], /sampler|uniform [A-Z]|LAMP|texture\(/);
  assert.equal(js.match(/#version 300 es/g).length, 2);
  assert.doesNotMatch(js, /AudioContext|texImage|texStorage|createFramebuffer|Worker|localStorage|https?:/);
  // Rust's part of each build, by the names that wasm-opt strips from the page.
  const built = 'target/walkable/wasm32-unknown-unknown/release/', compiled = new WebAssembly.Module(read(built + 'examples/walkable.wasm'));
  assert.deepEqual(WebAssembly.Module.imports(compiled), []);
  const functions = Buffer.from(WebAssembly.Module.customSections(compiled, 'name')[0]).toString('latin1');
  assert.match(functions, /9collision/);
  assert.doesNotMatch(functions, /\d(encode|materials|lighting|lights|light_pack|contact|door|synth|ray|state|level|world|enemy|gameplay|island|plant)(?=[A-Z\d])/);
  // The build script made nothing but the shared values: no map, texture, weapon or sound.
  const outs = readdirSync(new URL('../' + built + 'build', import.meta.url)).filter((name) => name.startsWith('game-'))
      .flatMap((name) => { try { return readdirSync(new URL(`../${built}build/${name}/out`, import.meta.url)); } catch { return []; } });
  assert.deepEqual([...new Set(outs)], ['layout.rs']);
});

test('a walkable page over its budget stops the build, and it is built apart from the others', () => {
  const build = (env, ...options) => spawnSync(process.execPath, ['tools/build.mjs', ...options],
    {cwd: new URL('..', import.meta.url), env: {...process.env, WALKABLE: '1', ...env}, encoding: 'utf8'});
  const over = build({PAGE_LIMIT: html.length - 1}), within = build({PAGE_LIMIT: html.length});
  assert.equal(over.status, 1, over.stderr);
  assert.match(over.stderr, /dist\/walkable\/index\.html is 1 bytes over budget/);
  assert.equal(within.status, 0, within.stderr);
  assert.match(build({CORE: '1'}).stderr, /CORE=1 and WALKABLE=1 are different pages: choose one/);
  assert.deepEqual(read('dist/walkable/index.html'), html);
});
