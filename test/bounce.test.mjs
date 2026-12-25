import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {drive} from './frame.mjs';
import {lampSizes} from '../tools/lamps.mjs';
import {readLayout} from '../tools/layout.mjs';

// Bounce light follows the panels' live power (ADR-0061): Rust bakes one part
// of the probes per panel and sums them again when one goes dark or comes back.
// The level's layout, as tools/build.mjs reads it for dist/game.wasm: the
// number of light rows follows the level.
const messages = execFileSync('cargo', ['build', '--locked', '--release', '--message-format=json-render-diagnostics'], {encoding: 'utf8'});
const {out_dir} = messages.trim().split('\n').map(line => JSON.parse(line)).find(m => m.reason === 'build-script-executed');
const layout = readLayout(readFileSync(join(out_dir, 'layout.rs'), 'utf8'));
const e = drive(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)))).exports);

test('the failing tube darkens the bounce light around it and restores it exactly', () => {
  e.init(0);
  const f = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), layout.FRAME_LEN);
  const probes = () => new Float32Array(e.memory.buffer, e.ptr(layout.PTR_PROBES), 27 * 6 * 13 * 4).slice();
  // Constant term of channel c at grid cell (ix, iy, iz), as room.frag reads it.
  const at = (p, ix, iy, iz, c) => p[((iz * 6 + iy) * 27 + c * 9 + ix) * 4];
  const sizes = lampSizes(), tube = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_LAMPS), sizes.words).subarray(3 * sizes.stride);
  const lit = probes();
  // Standing still; the tube's bursts follow the game clock.
  const until = (on) => {
    for (let i = 0; i < 4000; i++) {
      e.step(.05, 0, 0, 0, 0, 0, 1);
      const changed = f[layout.WORLD_CHANGES] & layout.PROBES_CHANGED;
      if ((tube[7] > 0) == on) return assert.ok(changed, 'flagged when the tube changes');
      assert.ok(!changed || i == 0, 'not flagged while the panels hold');
    }
    assert.fail('the tube never changed');
  };
  until(false);
  const dark = probes();
  // Under the tube (x 3, z 4) the bounce light falls by about two fifths
  // (the tube runs at 2.5 times a full panel); at the far end of the hall
  // (x -6, z -12) it holds within 2%. Nothing goes negative.
  for (let c = 1; c < 3; c++) {
    assert.ok(at(dark, 6, 1, 8, c) < at(lit, 6, 1, 8, c) * .7, 'under the tube, channel ' + c);
    assert.ok(at(dark, 0, 1, 0, c) > at(lit, 0, 1, 0, c) * .98, 'far from the tube, channel ' + c);
  }
  for (let i = 0; i < dark.length; i += 4) assert.ok(dark[i] >= 0);
  until(true);
  assert.deepEqual(probes(), lit, 'the same sum as before');
});
