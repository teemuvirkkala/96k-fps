// What src/core/render.js does for the canvas of every page. How it starts programs is in
// test/programs.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../src/core/render.js';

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
