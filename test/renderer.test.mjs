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
  return {e, lamps, gl, renderer, n, draw, sent, units, log, made};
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

test('of the level only the groups in sight are drawn, and never the glass', (t) => {
  const {draw, renderer, n} = setup(t), size = layout.GROUP_VERTICES, seen = new Uint8Array(layout.MAX_VERTICES / size), last = Math.ceil(n / size) - 1;
  // The level starts inside the first group. Neighbours take one draw, and the last group ends with the mesh.
  renderer.upload(n, 0, 12);
  for (const i of [0, 3, 4, last]) seen[i] = 1;
  const runs = [[12, size - 12], [3 * size, 2 * size], [last * size, n - last * size]];
  const passes = ['depth 0.01,1 false', 'metal 0.01,1 true', 'rest 0.01,1 true'];
  assert.deepEqual(draw({seen}), [...passes.flatMap((pass) => runs.map((run) => [pass, ...run].join(' '))), ...post]);
  const whole = passes.map((pass) => `${pass} 12 ${n - 12}`);
  // Another camera sees something else.
  assert.deepEqual(draw({seen, before: (rooms, hdr, shoot) => void shoot(new Float32Array(16), [1, 2, 3])}).slice(0, 2), [`metal 0,1 true 12 ${n - 12}`, `rest 0,1 true 12 ${n - 12}`]);
  location.hash = '#whole';
  assert.deepEqual(draw({seen}), [...whole, ...post]);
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

test('a shadow map gets all that can shade its lamp, and little of the rest', (t) => {
  const {e, lamps, n} = setup(t), {VERTEX_STRIDE: S, GROUP_VERTICES: group, SHADOW_REACH} = layout, M = e.memory.buffer;
  const mesh = new Float32Array(M, e.ptr(layout.PTR_VERTICES), n * S), rows = new Float32Array(M, e.ptr(layout.PTR_LAMPS), lamps.words);
  // Light passes the windows, whose glass comes first in the mesh.
  let glass = 0;
  while (mesh[glass * S + 8] % layout.LAYER_SPAN == layout.GLASS) glass++;
  assert.ok(glass > 0);
  const maps = new Map();
  let drawn;
  const gl = new Proxy({
    framebufferTextureLayer: (_, at, texture, level, layer) => maps.set(layer, drawn = new Set()),
    drawArrays(_, first, count) {
      assert.ok(count > 0 && first >= glass && first + count <= n, `${first} and ${count} of ${n}`);
      for (let v = first; v < first + count; v += 3) drawn.add(v);
    },
  }, {get: (o, k) => o[k] ?? (() => ({}))});
  const draw = createShadows(gl, 'shadow', new Float32Array(M, e.ptr(layout.PTR_BOUNDS), layout.MAX_VERTICES / group * 6), group);
  // The doors shut, then as high as they go.
  let total = 0;
  for (const lift of [0, 3.94]) {
    draw(rows, true, [0, 0], lift, glass, n);
    assert.equal(maps.size, lamps.shadows);
    for (let i = 0; i < lamps.count; i++) {
      const [x, y, z, radius] = rows.subarray(i * lamps.stride), layer = rows[i * lamps.stride + 17];
      if (layer < 0) continue;
      for (let v = glass; v < n; v += 3) {
        const at = [0, 1, 2].map((k) => mesh.subarray((v + k) * S, (v + k) * S + 3)), up = mesh[v * S + 8] % layout.LAYER_SPAN == 6 ? lift : 0;
        const far = (axis, p, by = 0) => Math.max(0, Math.min(...at.map((c) => c[axis])) + by - p, p - by - Math.max(...at.map((c) => c[axis])));
        const near = Math.hypot(far(0, x), far(1, y, up), far(2, z)) < radius * SHADOW_REACH && Math.min(...at.map((c) => c[1])) + up < y;
        assert.ok(!near || maps.get(layer).has(v), `lamp ${i} misses the triangle at ${at[0]}`);
      }
      total += maps.get(layer).size * 3;
    }
  }
  assert.ok(total < 2 * n * lamps.shadows / 3, `${total} vertices`);
});
