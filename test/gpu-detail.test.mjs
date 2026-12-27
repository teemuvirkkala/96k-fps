// The detail tile drawn on the GPU (#385), without a GPU: the arithmetic of its shaders in
// float32 must give Rust's bytes, and the game's page must hold nothing of it.
// tools/gpu-detail.mjs runs the shaders themselves in a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {fillShader} from '../tools/glsl.mjs';
import {hook} from '../tools/gpu-detail/hooks.mjs';
import {readLayout} from '../tools/layout.mjs';

const root = new URL('..', import.meta.url).pathname, read = (path) => readFileSync(root + path);
const {PTR_DETAIL} = readLayout(read('src/layout.rs').toString());
const f = Math.fround;

// detail.glsl. A product of two floats is exact in a double, so f() rounds it once.
const hash = (x) => {
  x = Math.imul(x ^ x >>> 16, 0x7feb352d);
  x = Math.imul(x ^ x >>> 15, 0x846ca68b);
  return (x ^ x >>> 16) >>> 0;
};
const rnd = (x, y) => {
  const bits = hash(Math.imul(x, 0x9e3779b1) ^ hash(y + 0x85ebca6b | 0));
  return f(f((bits >>> 16) * 65536) + (bits & 65535)) / 2 ** 32;
};
const mul = (a, b) => f(f(a) * f(b)), add = (a, b) => f(f(a) + f(b));
// detail.vert.
const sn = (x) => {
  x = mul(x, .159154937);
  x = add(x, -Math.floor(add(x, .5)));
  const y = add(8 * x, -mul(16 * x, Math.abs(x)));
  return add(y, mul(.225, add(mul(y, Math.abs(y)), -y)));
};

test("the shaders' arithmetic gives Rust's detail tile", () => {
  const e = new WebAssembly.Instance(new WebAssembly.Module(read('dist/game.wasm')), {}).exports;
  assert.ok(e.init(256));
  const want = new Uint8Array(e.memory.buffer, e.ptr(PTR_DETAIL), 262144);
  // detail-height.frag for the ground, then each point where its depth passes. closest is
  // how near two depths on one texel come: a 24-bit buffer must still tell them apart.
  const height = Float32Array.from({length: 65536}, (_, i) => add(.45, mul(.1, rnd(i, 0))));
  const depth = new Float64Array(65536).fill(-1);
  let points = 0, closest = 1;
  for (let k = 0; k < 3280; k++) {
    const n = k < 2688 ? k % 56 : 0, i = k < 2688 ? k / 56 | 0 : k - 2640;
    if (n > 0 && n >= 8 + Math.trunc(mul(48, rnd(i, 5)))) continue;
    const r = rnd(i, 4), a = mul(6.28318548, rnd(i, 3)), dx = sn(add(a, 1.57079637)), dy = sn(a);
    let x = 256 * rnd(i, 1), y = 256 * rnd(i, 2);
    for (let j = 0; j < n; j++) x = add(x, dx), y = add(y, dy);
    const at = (Math.floor(x) & 255) + 256 * (Math.floor(y) & 255);
    points++;
    if (depth[at] >= 0 && depth[at] != r) closest = Math.min(closest, Math.abs(depth[at] - r));
    if (r > depth[at]) depth[at] = r, height[at] = add(.5, -add(.12, mul(.3, r)));
  }
  assert.ok(points > 592 + 48 * 8 && closest > 2 ** -20, `${points} points, ${closest} apart`);
  // detail.frag.
  const h = (x, y) => height[(x & 255) + 256 * (y & 255)], byte = (v) => Math.trunc(mul(Math.min(1, Math.max(0, v)), 255));
  const slope = (a, b) => byte(add(add(.5, a), -b));
  const got = new Uint8Array(262144);
  for (let i = 0; i < 65536; i++) {
    const x = i % 256, y = i >> 8;
    got.set([slope(h(x - 1, y), h(x + 1, y)), slope(h(x, y - 1), h(x, y + 1)), byte(h(x, y)), 255], 4 * i);
  }
  assert.equal(got.reduce((n, v, i) => n + (v != want[i]), 0), 0, 'bytes that differ: give the shaders what changed in Materials::detail_tile');
});

test('the shaders draw every point', () => {
  const vertex = fillShader('detail.vert', {}, {});
  assert.match(vertex, /k < 2688 \? k % 56 : 0/);
  // 48 lines of 56 points, then a pit for each of the other 592 strokes.
  assert.equal(48 * 56 + 640 - 48, Number(/gl\.POINTS, 3, (\d+)/.exec(read('src/applications/game/gpu-detail.js'))[1]));
});

test("the game's page has nothing of the experiment", () => {
  const html = read('dist/index.html'), length = Number(/slice\(-(\d+)\)/.exec(html.toString('latin1'))[1]);
  const page = inflateRawSync(html.subarray(html.length - length)).toString('latin1');
  for (const word of ['usampler2D', 'RED_INTEGER', 'R32UI', 'GPU_DETAIL', 'detail_make', 'detail_heights']) assert.ok(!page.includes(word), word);
  assert.deepEqual(Object.keys(JSON.parse(read('target/exports.json'))).filter((name) => name.startsWith('detail')), []);
  assert.deepEqual(Object.keys(JSON.parse(read('target/shaders.json')).small).filter((name) => name.startsWith('detail')), []);
});

test('the experiment finds its places in the page', () => {
  assert.match(hook('game/game.js', read('src/applications/game/game.js').toString()), /createDetail\(gl, detail, e\);/);
  assert.doesNotMatch(hook('level/renderer.js', read('src/modules/level/renderer.js').toString()), /PTR_DETAIL/);
  assert.throws(() => hook('level/renderer.js', ''), /no longer has the line/);
});

test('the build switch refuses what it cannot build', () => {
  const build = (args, env) => spawnSync(process.execPath, ['tools/build.mjs', '--gpu-detail', ...args], {cwd: root, encoding: 'utf8', env: {...process.env, ...env}});
  for (const [args, env, why] of [[[], {}, /upload\|height/], [['all'], {}, /upload\|height/], [['upload', '--diagnostics'], {}, /game alone/], [['height'], {CORE: '1'}, /game alone/]]) {
    const {status, stderr} = build(args, env);
    assert.equal(status, 1);
    assert.match(stderr, why);
  }
});
