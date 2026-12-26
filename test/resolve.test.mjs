// The scene's resolve (ADR-0012) tells the GPU which buffers it may drop, and
// never before they are read.
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveScene} from '../src/modules/level/scene.js';

for (const target of ['texture', null]) test(`the resolve into ${target ?? 'the canvas'} drops depth before it and colour after it`, () => {
  const calls = [];
  const gl = new Proxy({}, {
    get: (_, name) => /^[A-Z]/.test(name) ? name : (...args) => void calls.push([name, ...args]),
  });
  resolveScene(gl, target, 8, 4);
  assert.deepEqual(calls, [
    ['invalidateFramebuffer', 'FRAMEBUFFER', ['DEPTH_ATTACHMENT']],
    ['bindFramebuffer', 'DRAW_FRAMEBUFFER', target],
    ['blitFramebuffer', 0, 0, 8, 4, 0, 0, 8, 4, 'COLOR_BUFFER_BIT', 'NEAREST'],
    ['invalidateFramebuffer', 'READ_FRAMEBUFFER', ['COLOR_ATTACHMENT0']],
  ]);
});
