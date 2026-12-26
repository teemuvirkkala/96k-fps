// Moving parts (#339): Rust says how many rows to draw and what each holds, and the
// page draws them without knowing what they are. Here its own renderer and passes
// draw the game's Wasm on a stand-in for WebGL that notes the calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {frameOf, layout, sealIn, solve, starter} from './frame.mjs';
import {lampSizes} from '../tools/lamps.mjs';
import {createRenderer} from '../src/modules/level/renderer.js';
import {createPost} from '../src/modules/post/post.js';
import {createShadows} from '../src/modules/shadows/shadows.js';
import {NAMES, SAMPLERS, createPasses} from '../src/applications/game/passes.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
const module = new WebAssembly.Module(read('dist/game.wasm')), newGame = starter(module);
const PARTS = 4; // the crawler's: the level's one enemy

function setup(t) {
  const lamps = lampSizes();
  for (const [key, value] of Object.entries({ISLAND: false, DIAGNOSTICS: false, location: {hash: ''}, FILL_SIZE: [1, 1, 1],
    PART_ROWS: PARTS, LAMP_COUNT: lamps.count, LAMP_STRIDE: lamps.stride, LAMP_BUFFER: lamps.words, SHADOW_COUNT: lamps.shadows})) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const e = newGame(256), F = frameOf(e);
  let program, matrix, glow, drawn = [];
  const gl = new Proxy({
    TEXTURE0: 0, TEXTURE6: 6, FRAMEBUFFER_COMPLETE: 1,
    checkFramebufferStatus: () => 1,
    getInternalformatParameter: () => [4],
    getUniformLocation: (p, name) => p + '.' + name,
    useProgram: (p) => program = p,
    // The row a matrix comes from, or none for the matrix of what stands still.
    uniformMatrix4x3fv: (at, _, data, from) => { if (at == program + '.K') matrix = from === undefined ? undefined : [...data.subarray(from, from + 12)]; },
    uniform2f: (at, ...v) => { if (at == program + '.Q') glow = v; },
    drawArrays: (_, first, count) => { if (matrix) drawn.push({program, matrix, first, count, glow}); },
  }, {get: (o, k) => k in o ? o[k] : /^[A-Z]/.test(k) ? k : () => ({})});
  const programs = {rooms: ['metal', 'rest'], shadow: 'shadow', post: 'post', bolt: 'bolt', depth: 'depth'};
  const effects = {removed: 0, age: 1, at: [0, 0, 0], glass: [], jolt: () => [0, 0], flash: () => 0, ripple: () => [0, 0, 0]};
  const renderer = createRenderer(gl, programs, module, e.memory.buffer, e.ptr, F, e.mesh_count(), 256, () => {}, createShadows, createPost, NAMES, SAMPLERS);
  const passes = createPasses(gl, programs, renderer, e.memory.buffer, e.ptr, F, effects, {contact: [0, 0], render() {}});
  return {e, F, draw() {
    drawn = [];
    e.draw(e.now + 10);
    renderer.upload(e.mesh_count());
    passes.draw(640, 360, e.now, e.mesh_count(), 1, false, [], true, false);
    return drawn;
  }};
}

test('the page draws the rows Rust counts, and none once the airlock is sealed until a restart', (t) => {
  const {e, F, draw} = setup(t);
  // Each row as Rust wrote it, once by each program that draws rooms.
  const whole = () => {
    const drawn = draw(), rows = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_PARTS), PARTS * 17);
    assert.equal(F[layout.PART_COUNT], PARTS);
    assert.deepEqual(drawn, ['metal', 'rest'].flatMap((program) => Array.from({length: PARTS}, (_, i) => {
      const row = rows.subarray(i * 16, i * 16 + 16);
      return {program, matrix: [...row.subarray(0, 12)], first: row[12], count: row[13], glow: [row[14], row[15] + 2 * rows[PARTS * 16 + i]]};
    })));
    assert.ok(drawn.every(({count}) => count > 0));
  };
  const none = (place) => {
    assert.deepEqual(draw(), [], `drawn at place ${place}`);
    assert.deepEqual([F[layout.PLACE], F[layout.PART_COUNT]], [place, 0]);
  };
  whole();
  sealIn(e);
  none(layout.PLACE_GROWN);
  e.island_shown();
  solve(e);
  none(layout.PLACE_OPEN);
  // The suit fails: the shield takes the first hit, and the level starts again 2 s after the second.
  e.hurt(1000, 0, 0);
  e.hurt(1000, 0, 0);
  none(layout.PLACE_OPEN);
  e.step(3, 0, 0, 0);
  assert.equal(F[layout.PLACE], layout.PLACE_LEVEL);
  whole();
});

test('no part is drawn from the frame on in which the inner door shuts', () => {
  const e = newGame(256), F = frameOf(e), seen = new Set();
  const note = () => seen.add([F[layout.PLACE] == layout.PLACE_LEVEL, F[layout.PART_COUNT]].join());
  e.draw(e.now + 10);
  note();
  const step = e.step;
  e.step = (...a) => (step(...a), note());
  sealIn(e);
  assert.deepEqual([...seen], ['true,' + PARTS, 'false,0']);
});

test('the renderer and the passes have no word about enemies', () => {
  for (const file of ['src/modules/level/renderer.js', 'src/applications/game/passes.js']) assert.doesNotMatch(read(file).toString(), /enem|crawler|walker/i);
});
