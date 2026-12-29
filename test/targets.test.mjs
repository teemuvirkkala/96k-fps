import test from 'node:test';
import assert from 'node:assert/strict';
import {attachTexture} from '../src/modules/targets/targets.js';
import {createPost} from '../src/modules/post/post.js';
import {createLens} from '../src/applications/interior/lens.js';

function setHash(t, hash) {
  const old = globalThis.location;
  globalThis.location = {hash};
  t.after(() => old === undefined ? delete globalThis.location : globalThis.location = old);
}

function context() {
  const calls = [];
  let id = 0;
  const gl = new Proxy({
    TEXTURE0: 0, TEXTURE6: 6, getExtension: () => ({}), getInternalformatParameter: () => [2],
    checkFramebufferStatus: () => gl.FRAMEBUFFER_COMPLETE,
  }, {get: (o, k) => o[k] ?? (/^[A-Z]/.test(k) ? k : (...args) => {
    calls.push([k, ...args]);
    if (k.startsWith('create')) return ++id;
  })});
  return {gl, calls, of: name => calls.filter(([key]) => key == name).map(call => call.slice(1))};
}

test('attach a selected cube face at level zero', () => {
  const {gl, calls} = context();
  attachTexture(gl, 'frame', gl.TEXTURE_CUBE_MAP_NEGATIVE_Y, 'cube');
  assert.deepEqual(calls, [
    ['bindFramebuffer', gl.FRAMEBUFFER, 'frame'],
    ['framebufferTexture2D', gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_NEGATIVE_Y, 'cube', 0],
  ]);
});

for (const [mode, create, format, samples] of [
  ['HDR', createPost, 'RGBA16F', 2], ['#ldr', createPost, 'RGBA8', 2], ['interior', createLens, 'RGB10_A2', 4],
]) test(mode + ' resizes colour, depth and glow only when dimensions change', t => {
  const {gl, calls, of} = context();
  setHash(t, mode);
  const target = create(gl, {});
  assert.deepEqual(of('framebufferTexture2D').map(a => a[2]), Array(3).fill(gl.TEXTURE_2D));
  for (const [w, h] of [[800, 600], [1200, 800], [601, 803]]) {
    calls.length = 0;
    target.fit(w, h);
    assert.deepEqual(of('bindFramebuffer')[0], [gl.FRAMEBUFFER, target.scene]);
    assert.deepEqual(of('renderbufferStorageMultisample'), [format, gl.DEPTH_COMPONENT24].map(f => [gl.RENDERBUFFER, samples, f, w, h]));
    assert.deepEqual(of('framebufferRenderbuffer').map(a => a[1]), [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    const quarter = [gl.RGBA16F, Math.ceil(w / 4), Math.ceil(h / 4)];
    assert.deepEqual(of('texImage2D').map(a => a.slice(2, 5)), mode == '#ldr' ? [] : [[format, w, h], quarter, quarter]);
    calls.length = 0;
    target.fit(w, h);
    assert.deepEqual(calls, []);
  }
});

test('incomplete HDR storage retries in RGBA8 at the same size', t => {
  const {gl, of} = context();
  setHash(t, '');
  gl.checkFramebufferStatus = () => gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT;
  const post = createPost(gl, {});
  assert.equal(post.fit(800, 600), 0);
  assert.equal(post.fit(800, 600), 0);
  assert.deepEqual(of('renderbufferStorageMultisample').map(a => a[2]),
      [gl.RGBA16F, gl.DEPTH_COMPONENT24, gl.RGBA8, gl.DEPTH_COMPONENT24]);
});
