import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const root = new URL('..', import.meta.url);
const target = new URL('../target/layout-diagnostics/', import.meta.url).pathname;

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
    e.frame(0, 0, 4.15, 2.4, 1.27, .82, 16 / 9);
    const frame = new Float32Array(e.memory.buffer, e.ptr(3), 65);
    assert.deepEqual(Array.from(frame.slice(16, 19)), [Math.fround(4.15), Math.fround(1.65), Math.fround(2.4)]);
    assert.ok(frame.slice(0, 16).every(Number.isFinite), 'fixed camera pose is finite');
    const height = new Float32Array(e.memory.buffer, e.ptr(7), 10 * e.texture_size() ** 2);
    assert.ok(height.some((value) => Number.isFinite(value) && value !== 0), 'height data is populated in slot 7');
  });
}
