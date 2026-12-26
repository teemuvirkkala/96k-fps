// The frame of src/modules/level/renderer.js and the places it leaves for a page's own passes
// (#359), drawn with the game's Wasm on a stand-in for WebGL that notes each draw.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {frameOf, layout, starter} from './frame.mjs';
import {lampSizes} from '../tools/lamps.mjs';
import {createRenderer} from '../src/modules/level/renderer.js';
import {createPost} from '../src/modules/post/post.js';
import {createShadows} from '../src/modules/shadows/shadows.js';

const newGame = starter(new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url))));

function setup(t, hash = '', shadows = createShadows, post = createPost) {
  const lamps = lampSizes();
  for (const [key, value] of Object.entries({DIAGNOSTICS: false, location: {hash}, FILL_SIZE: [1, 1, 1],
    LAMP_COUNT: lamps.count, LAMP_STRIDE: lamps.stride, LAMP_BUFFER: lamps.words, SHADOW_COUNT: lamps.shadows})) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const e = newGame(256), F = frameOf(e), sent = {}, units = {}, log = [], made = [];
  let program, range = '0,1', colour = true;
  const gl = new Proxy({
    TEXTURE0: 0, TEXTURE6: 6, FRAMEBUFFER_COMPLETE: 1,
    checkFramebufferStatus: () => 1,
    getInternalformatParameter: () => [4],
    getUniformLocation: (p, name) => p + '.' + name,
    useProgram: (p) => program = p,
    depthRange: (...to) => range = to.join(),
    colorMask: (on) => colour = on,
    uniform1i: (at, v) => units[at] = +v,
    bindFramebuffer: (_, to) => made.push(to),
    drawArrays: (_, first, count) => { if (program != 'shadow') log.push([program, range, colour, first, count].join(' ')); },
  }, {get: (o, k) => k in o ? o[k] : /^[A-Z]/.test(k) ? k : /^uniform/.test(k) ? (at, ...v) => sent[at] = v : () => ({})});
  const programs = {rooms: ['metal', 'rest'], shadow: 'shadow', post: 'post', depth: 'depth'};
  const n = e.mesh_count(), renderer = createRenderer(gl, programs, null, e.memory.buffer, e.ptr, F, n, 256, () => {}, shadows, post, 'JZ', {23: 'cube'});
  e.draw(e.now + 10);
  renderer.upload(n);
  const draw = (passes) => (log.length = 0, renderer.draw(640, 360, 1, true, true, passes), [...log]);
  return {gl, renderer, n, draw, sent, units, log, made};
}
// The level's depth, then both programs, behind the nearest hundredth.
const level = (n, a = 'metal', b = 'rest') => [`depth 0.01,1 false 0 ${n}`, `${a} 0.01,1 true 0 ${n}`, `${b} 0.01,1 true 0 ${n}`];
const post = Array(5).fill('post 0,1 true 0 3');

test('without passes of a page the renderer draws the level alone', (t) => {
  const {draw, n, sent} = setup(t);
  assert.deepEqual(draw(), [...level(n), ...post]);
  // The composite, with nothing in K.xy and still grain.
  assert.deepEqual(sent['post.K'], [0, 0, 2]);
});

test('a page draws in its places, in their order', (t) => {
  const {gl, draw, n, sent, log} = setup(t);
  const mark = (name) => { gl.useProgram(name); gl.drawArrays(0, 0, 1); };
  const drawn = draw({
    shift: [.25, 0],
    before(rooms, hdr, shoot) {
      assert.deepEqual([rooms.map((u) => u.p), hdr], [['metal', 'rest'], 1]);
      shoot(new Float32Array(16), [1, 2, 3]);
      // From the place asked for, without the lamps' glow and the flashlight.
      assert.deepEqual([sent['metal.E'].slice(0, 3), sent['metal.G'], sent['metal.Y']], [[1, 2, 3], [0], [0, 0, 0]]);
    },
    nearest: (hdr) => mark('near' + hdr),
    after(view, hdr, both) {
      both((u) => gl.drawArrays(0, n, 7));
      assert.equal(sent['metal.V'][1], view);
      mark('after' + hdr);
    },
    post: () => (log.push('post()'), [.5, .75]),
  });
  assert.deepEqual(drawn, [`metal 0,1 true 0 ${n}`, `rest 0,1 true 0 ${n}`, 'near1 0,0.01 true 0 1', ...level(n),
    `metal 0.01,1 true ${n} 7`, `rest 0.01,1 true ${n} 7`, 'after1 0.01,1 true 0 1', ...post.slice(1), 'post()', post[0]]);
  assert.deepEqual([sent['metal.G'], sent['post.K']], [[1], [.5, .75, 2]]);
});

test('a page may draw the rooms with programs of its own for a frame', (t) => {
  const {renderer, draw, n, units} = setup(t), own = renderer.fit(['day', 'dayRest']);
  // Each has the uniforms and units that the page named.
  assert.deepEqual([own[0].J, own[1].Z, units['day.cube'], units['metal.cube'], units['day.A']], ['day.J', 'dayRest.Z', 23, 23, 0]);
  assert.deepEqual(draw({before: () => own}), [...level(n, 'day', 'dayRest'), ...post]);
  assert.deepEqual(draw({before() {}}), [...level(n), ...post]);
});

test('without float targets nothing asks for the composite', (t) => {
  const {draw, n} = setup(t, '#ldr');
  assert.deepEqual(draw({before: (rooms, hdr) => assert.equal(hdr, 0), post: () => assert.fail('no composite')}), level(n));
});

test('without the shadow and post modules the level goes straight to the canvas', (t) => {
  const {draw, n, sent, made, renderer} = setup(t, '', null, null);
  assert.deepEqual(draw({post: () => assert.fail('no composite')}), level(n));
  assert.deepEqual(made, [undefined], 'no target but the canvas');
  // The room's shaders tone map by themselves.
  assert.deepEqual(sent['metal.X'], [0]);
  assert.ok(renderer.materials);
});
