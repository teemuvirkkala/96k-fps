import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {frameOf} from './frame.mjs';

const root = new URL('..', import.meta.url);
const target = new URL('../target/layout-diagnostics/', import.meta.url).pathname;

// SHA-256 of the diagnostic height layers, recorded in #167 from the
// interpreter that dispatched per texel. Update them when GOLDEN changes.
const HEIGHTS = {
  512: 'f6332e123fd00d5c403ade7251f2bd487eb8f82e84cd2b4ea30096ff9251a53d',
  1024: '9337b4e815c94da56fe3be8eacf5106c2feb9eeb05c5f9a5fff94ce3390f248c',
};

for (const [feature, side] of [['diagnostics', 512], ['large-maps', 1024]]) {
  test(`diagnostic height at selector 7 is populated at ${side}²`, () => {
    execFileSync('cargo', ['build', '--release', '--locked', '--features', feature, '--target-dir', target], {
      cwd: root, stdio: 'inherit',
    });
    const wasm = readFileSync(new URL('../target/layout-diagnostics/wasm32-unknown-unknown/release/game.wasm', import.meta.url));
    const e = new WebAssembly.Instance(new WebAssembly.Module(wasm), {}).exports;
    e.init();
    assert.equal(e.texture_size(), side);
    assert.notEqual(e.ptr(7), e.ptr(6));
    e.pose(4.15, 2.4, 1.27, .82, 0);
    e.frame(0, 16 / 9);
    const frame = frameOf(e);
    assert.deepEqual(Array.from(frame.slice(16, 19)), [Math.fround(4.15), Math.fround(1.65), Math.fround(2.4)]);
    assert.ok(frame.slice(0, 16).every(Number.isFinite), 'fixed camera pose is finite');
    const height = new Float32Array(e.memory.buffer, e.ptr(7), 10 * e.texture_size() ** 2);
    assert.ok(height.some((value) => Number.isFinite(value) && value !== 0), 'height data is populated in slot 7');
    for (let pass = 0; pass < 2; pass++) {
      if (pass) e.init();
      const bytes = new Uint8Array(e.memory.buffer, e.ptr(7), 10 * side * side * 4);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), HEIGHTS[side], `heights changed at ${side}², pass ${pass}`);
    }
  });
}
