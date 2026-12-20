import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {readLayout} from '../tools/layout.mjs';

// The breaching prototype is a separate fixture (BREACH=1). Its bay door is
// reinforced: Rust rejects normal and charged bolts and accepts a heavy hit.
// The default level keeps the standard door; test/connected.test.mjs covers it.
test('a reinforced bay door rejects bolts, breaks on a heavy hit and opens the route', () => {
  const target = 'target/breach';
  const messages = execFileSync('cargo', ['build', '--locked', '--release', '--target-dir', target,
    '--message-format=json-render-diagnostics'], {env: {...process.env, CONNECTED: '', BREACH: '1'}, encoding: 'utf8'});
  const {out_dir} = messages.trim().split('\n').map(line => JSON.parse(line))
    .find(m => m.reason == 'build-script-executed');
  assert.match(readFileSync(out_dir + '/rooms.rs', 'utf8'), /BREACH_RESIST: f32 = 2\.;/);
  const layout = readLayout(readFileSync(out_dir + '/layout.rs', 'utf8'));
  const wasm = readFileSync(target + '/wasm32-unknown-unknown/release/game.wasm');
  const e = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  let count = e.init();
  const f = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), layout.FRAME_LEN);
  const damage = layout.DOOR_DAMAGE + 1;
  const step = (forward, strafe = 0) => e.frame(.05, 0, strafe, forward, 0, 0, 1);
  const near = (x, y) => assert.ok(Math.abs(x - y) < .001, x + ' vs ' + y);
  const slab = () => {
    const mesh = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_VERTICES), count * layout.VERTEX_STRIDE);
    let n = 0;
    for (let i = 0; i < mesh.length; i += layout.VERTEX_STRIDE)
      if (mesh[i + 8] === 8 && Math.abs(mesh[i + 2] + 26) < .2) n++;
    return n;
  };

  // Through the lift, up to the reinforced door.
  for (let i = 0; i < 120; i++) step(1);
  e.interact();
  for (let i = 0; i < 16; i++) step(0);
  for (let i = 0; i < 80; i++) step(1);
  near(f[18], -25.55);
  near(f[damage], 1);
  assert.equal(slab(), 30);

  // Normal and charged bolts hit the slab and leave it intact.
  for (const power of [0, 1, 1, 1]) {
    assert.equal(e.shoot(power), 0);
    near(f[layout.HIT_Z], -25.9);
    near(f[damage], 1);
  }
  for (let i = 0; i < 10; i++) step(1);
  near(f[18], -25.55);

  // One heavy hit: damage 1 + 2 reaches three and the slab dissolves.
  count -= 30;
  assert.equal(e.shoot(2), count);
  near(f[damage], 3);
  assert.equal(f[layout.WORLD_CHANGES], layout.WORLD_REBUILT);
  assert.equal(slab(), 0, 'rendering drops the slab');
  // Collision dropped it in the same rebuild: walk into the bay and on to the terminal.
  for (let i = 0; i < 40; i++) step(1);
  assert.ok(f[18] < -27.5, 'walked through at ' + f[18]);
  const joins = [-26, -23.5, -21, -12.2];
  for (const z of joins) {
    for (let i = 0; i < 80 && f[18] < z + .35; i++) step(-1);
    assert.ok(f[18] >= z + .35, 'blocked on the way back at ' + z);
  }
  // A new game restores the reinforced door.
  assert.equal(e.init(), count + 30);
  near(f[damage], 1);
});

test('the default bay door breaks with one heavy hit', () => {
  const html = readFileSync(new URL('../dist/index.html', import.meta.url));
  const n = Number(/slice\(-(\d+)\)/.exec(html.toString('latin1'))[1]);
  const payload = inflateRawSync(html.subarray(html.length - n));
  const js = payload[0] | payload[1] << 8 | payload[2] << 16;
  const e = new WebAssembly.Instance(new WebAssembly.Module(payload.subarray(3 + js))).exports;
  const count = e.init();
  const f = new Float32Array(e.memory.buffer, e.ptr(3), 96);
  const step = z => e.frame(.05, 0, 0, z, 0, 0, 1);
  for (let i = 0; i < 120; i++) step(1);
  e.interact();
  for (let i = 0; i < 16; i++) step(0);
  for (let i = 0; i < 80; i++) step(1);
  assert.ok(Math.abs(f[18] + 25.55) < .001);
  assert.equal(e.shoot(2), count - 30, 'one heavy hit on the pre-damaged door');
  assert.equal(f[91], 3);
});
