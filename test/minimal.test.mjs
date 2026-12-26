import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, statSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {CORE_BUDGET, MINIMAL_BUDGET} from '../tools/budget.mjs';
import {readLayout} from '../tools/layout.mjs';

// The minimal page, dist/minimal/index.html (#361, `npm run build:minimal`): one solid and
// a fixed camera, made of src/core/ alone. `npm run test:page` builds it first, and
// `npm run shot:minimal` checks its picture.
const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
const html = read('dist/minimal/index.html'), names = JSON.parse(read('target/minimal/exports.json'));
const mark = '<plaintext style=display:none>', payload = html.subarray(html.indexOf(mark) + mark.length);
const raw = inflateRawSync(payload), length = raw.readUIntLE(0, 3);
const js = raw.toString('utf8', 3, 3 + length), wasm = raw.subarray(3 + length);
const {PTR_FRAME, PTR_VERTICES, VERTEX_STRIDE} = readLayout(read('src/layout.rs').toString());

const page = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
const e = Object.fromEntries(Object.entries(names).map(([name, short]) => [name, page[short]]));
const floats = (i, length) => [...new Float32Array(e.memory.buffer, e.ptr(i), length)];
const vertices = () => {
  const count = e.init(), all = floats(PTR_VERTICES, count * VERTEX_STRIDE);
  return Array.from({length: count}, (_, i) => all.slice(i * VERTEX_STRIDE, (i + 1) * VERTEX_STRIDE));
};

test('the solid is closed, and its triangles face the way of their normals', () => {
  const solid = vertices();
  assert.ok(solid.length >= 36 && solid.length % 3 == 0);
  assert.deepEqual(vertices(), solid, 'the same when it is built again');
  const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
  const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];
  const area = [0, 0, 0];
  for (let i = 0; i < solid.length; i += 3) {
    const [a, b, c] = solid.slice(i, i + 3).map((v) => v.slice(0, 3)), n = cross(sub(b, a), sub(c, a));
    assert.ok(dot(n, solid[i].slice(3, 6)) > 0, `triangle ${i / 3}`);
    n.forEach((v, k) => area[k] += v);
  }
  // The faces of a closed solid cancel out.
  assert.ok(area.every((v) => Math.abs(v) < 1e-4), `open towards ${area}`);
});

test('the camera sees all of the solid in perspective, on a wide and a tall screen', () => {
  for (const aspect of [21 / 9, 16 / 9, 1, 9 / 20]) {
    e.frame(aspect);
    const view = floats(PTR_FRAME, 16), depths = [];
    for (const [x, y, z] of vertices()) {
      const [X, Y, Z, w] = [0, 1, 2, 3].map((row) => view[row] * x + view[4 + row] * y + view[8 + row] * z + view[12 + row]);
      assert.ok(w > 0 && [X, Y, Z].every((v) => Math.abs(v) < w), `out of view at ${aspect}`);
      depths.push(w);
    }
    // The far side is drawn smaller than the near one.
    assert.ok(Math.max(...depths) > 1.3 * Math.min(...depths), `flat at ${aspect}`);
  }
});

test('the minimal page is a fraction of the core page and holds no module', () => {
  assert.ok(html.length <= MINIMAL_BUDGET && MINIMAL_BUDGET < CORE_BUDGET / 4);
  assert.deepEqual(Object.keys(names).sort(), ['frame', 'init', 'memory', 'ptr']);
  assert.deepEqual(Object.keys(JSON.parse(read('target/minimal/shaders.json')).small).sort(), ['flat.frag', 'flat.vert']);
  assert.equal(js.match(/#version 300 es/g).length, 2);
  assert.doesNotMatch(js, /AudioContext|texImage|createFramebuffer|requestPointerLock|Worker|https?:/);
});

test('a minimal page over its budget stops the build, which leaves the game alone', () => {
  // Not the core page's files: test/core.test.mjs builds that at the same time.
  const files = ['dist/index.html', 'dist/game.wasm', 'dist/size.json', 'target/exports.json', 'target/lamps.json', 'target/shaders.js', 'target/shaders.json'];
  const state = () => files.map((path) => [path, statSync(new URL('../' + path, import.meta.url)).mtimeMs]);
  const before = state();
  const build = (env, ...options) => spawnSync(process.execPath, ['tools/build.mjs', ...options],
    {cwd: new URL('..', import.meta.url), env: {...process.env, MINIMAL: '1', ...env}, encoding: 'utf8'});
  const over = build({PAGE_LIMIT: html.length - 1}), within = build({PAGE_LIMIT: html.length});
  assert.equal(over.status, 1, over.stderr);
  assert.match(over.stderr, /dist\/minimal\/index\.html is 1 bytes over budget/);
  assert.equal(within.status, 0, within.stderr);
  assert.match(within.stdout, new RegExp(`^minimal page +${html.length} +${html.length} +budget ${html.length}$`, 'm'));
  // What it has no build for stops before it writes anything.
  for (const [env, option, why] of [[{CORE: '1'}, [], /choose one/], [{}, ['--diagnostics'], /no diagnostics build/], [{}, ['--systems'], /no report/]]) {
    const refused = build(env, ...option);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, why);
  }
  assert.deepEqual(state(), before);
  assert.deepEqual(read('dist/minimal/index.html'), html);
});
