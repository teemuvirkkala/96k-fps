import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
// Shot profiles from the recipes: [damage, piercing].
const NORMAL = [3, 0], CHARGED = [100, 2], SNIPER = [10, 1], HEAVY = [200, 3];

// Exercise the actual production Wasm and real collision, not a diagnostics pose.
test('terminal routes connect and the hidden speed boost is collected once', () => {
  const html = readFileSync(new URL('../dist/index.html', import.meta.url));
  const n = Number(/slice\(-(\d+)\)/.exec(html.toString('latin1'))[1]);
  const payload = inflateRawSync(html.subarray(html.length - n));
  const js = payload[0] | payload[1] << 8 | payload[2] << 16;
  const e = new WebAssembly.Instance(new WebAssembly.Module(payload.subarray(3 + js))).exports;
  e.init();
  const f = new Float32Array(e.memory.buffer, e.ptr(3), 96);
  const step = (x, z) => e.frame(.05, 0, x, z, 0, 0, 1);
  const go = (axis, target) => {
    for (let i = 0; i < 300 && Math.abs(f[axis] - target) > .23; i++) {
      const d = Math.sign(target - f[axis]);
      step(axis === 16 ? d : 0, axis === 18 ? -d : 0);
    }
    assert.ok(Math.abs(f[axis] - target) <= .23, `blocked at ${f[16]}, ${f[18]} trying ${target}`);
  };
  for (let i = 0; i < 120; i++) step(0, 1);
  e.interact();
  for (let i = 0; i < 16; i++) step(0, 0);
  for (let i = 0; i < 80; i++) step(0, 1);
  assert.ok(Math.abs(f[18] + 25.55) < .001);
  assert.equal(e.shoot(...CHARGED), 0);
  assert.ok(e.shoot(...CHARGED) > 0);

  // Main hall reaches the far wall; its internal wall blocks a direct crossing.
  go(18, -54);
  go(18, -39);
  for (let i = 0; i < 30; i++) step(1, 0);
  assert.ok(f[16] > 3 && f[16] < 3.2, `partition did not block: ${f[16]}`);
  go(16, 0);
  go(18, -33);
  go(16, 6);
  go(18, -43.5);
  const before = e.mesh_count();
  for (let i = 0; i < 40 && !e.boost_time(); i++) step(1, 0);
  assert.ok(e.boost_time() > 19.9, 'speed boost not collected');
  assert.equal(e.mesh_count(), before - 30, 'pickup disappears from mesh');
  assert.ok(f[89] & 2, 'mesh rebuild is reported to renderer');
  const x = f[16];
  step(1, 0);
  assert.ok(f[16] - x > .33, 'boost increases movement speed');
  // The maintenance route rejoins the hall and also reaches the vault.
  go(16, 6);
  go(18, -46);
  go(16, 0);
  go(18, -54);
  for (let i = 0; i < 401; i++) step(0, 0);
  assert.equal(e.boost_time(), 0);
  step(-1, 0);
  assert.equal(e.boost_time(), 0, 'collected pickup does not respawn');
  assert.equal(e.init(), before + 30, 'a new game restores the pickup and the breached door');
  assert.equal(e.boost_time(), 0);
});
