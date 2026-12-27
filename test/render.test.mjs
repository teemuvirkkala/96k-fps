// What src/core/render.js does for the canvas of every page. How it starts programs is in
// test/programs.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as core from '../src/core/render.js';
import {readLayout} from '../tools/layout.mjs';

test('a page gets the WebGL2 context it asks for, or stops with the reason', () => {
  const gl = {}, options = {depth: false}, asked = [];
  assert.equal(core.openGl({getContext: (...args) => (asked.push(args), gl)}, options), gl);
  assert.deepEqual(asked, [['webgl2', options]]);
  // A browser without WebGL2 answers null. The pages show what is thrown.
  assert.throws(() => core.openGl({getContext: () => null}), (error) => error == 'WebGL2 is not available');
});

test('the canvas has the pixels of the screen up to a limit, and is only set to a new size', (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'devicePixelRatio');
  t.after(() => old ? Object.defineProperty(globalThis, 'devicePixelRatio', old) : delete globalThis.devicePixelRatio);
  // As a browser's: setting a size, even the same one, clears the picture.
  let cleared = 0, size = [300, 150];
  const c = {clientWidth: 411, clientHeight: 731,
    get width() { return size[0]; }, set width(w) { size[0] = w; cleared++; },
    get height() { return size[1]; }, set height(h) { size[1] = h; cleared++; }};
  const fit = (ratio, ...most) => {
    globalThis.devicePixelRatio = ratio;
    const answer = core.fitCanvas(c, ...most);
    assert.deepEqual(answer, size, 'answers with the size it has set');
    return answer;
  };
  assert.deepEqual(fit(1), [411, 731]);
  // A Pixel 7 has 2.625 pixels per CSS pixel. A page draws 2 of them unless it asks for more.
  assert.deepEqual(fit(2.625), [822, 1462]);
  assert.deepEqual(fit(2.625, Infinity), [1078, 1918], 'whole pixels');
  cleared = 0;
  assert.deepEqual(fit(2.625, Infinity), [1078, 1918]);
  assert.equal(cleared, 0, 'the same size again');
  c.clientHeight = 700;
  assert.deepEqual(fit(1.5), [616, 1050]);
  assert.ok(cleared > 0);
});

test('a mesh is read as position, normal, UV and material, the order Rust writes', (t) => {
  // src/core/tests/geometry.rs checks the same order in the vertices of a box.
  const {VERTEX_STRIDE} = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
  const old = Object.getOwnPropertyDescriptor(globalThis, 'VERTEX_STRIDE');
  t.after(() => old ? Object.defineProperty(globalThis, 'VERTEX_STRIDE', old) : delete globalThis.VERTEX_STRIDE);
  globalThis.VERTEX_STRIDE = VERTEX_STRIDE;
  const made = {}, vertices = new Float32Array(3 * VERTEX_STRIDE), enabled = [], calls = [];
  let bound, filled;
  const gl = {ARRAY_BUFFER: 'array', STATIC_DRAW: 'static', FLOAT: 'float',
    createBuffer: () => made,
    bindBuffer: (target, buffer) => { assert.equal(target, 'array'); bound = buffer; },
    bufferData(...args) { assert.equal(bound, made); filled = args; },
    enableVertexAttribArray: (i) => enabled.push(i),
    vertexAttribPointer(...args) { assert.equal(bound, made); calls.push(args); }};
  assert.equal(core.uploadMesh(gl, vertices), made);
  assert.deepEqual(filled, ['array', vertices, 'static']);
  assert.equal(filled[1], vertices, 'uploaded without a copy');
  assert.deepEqual(enabled, [0, 1, 2, 3]);
  assert.deepEqual(calls, [
    [0, 3, gl.FLOAT, false, 36, 0],
    [1, 3, gl.FLOAT, false, 36, 12],
    [2, 2, gl.FLOAT, false, 36, 24],
    [3, 1, gl.FLOAT, false, 36, 32],
  ]);
  assert.equal(calls.reduce((sum, [, width]) => sum + width, 0), VERTEX_STRIDE);
});
