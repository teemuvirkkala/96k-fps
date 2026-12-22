import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {readable} from './page.mjs';
import {readLayout} from '../tools/layout.mjs';
// Shot profiles from the recipes: [damage, piercing].
const NORMAL = [3, 0], CHARGED = [100, 2], SNIPER = [10, 1], HEAVY = [200, 3];

// The breaching prototype is a separate fixture (BREACH=1). Its bay door is
// intact and reinforced: 300 HP, armor 3. Only the launcher pierces it.
// The default level keeps the standard door; test/connected.test.mjs covers it.
test('a reinforced bay door rejects bolts, breaks after two heavy hits and opens the route', () => {
  const target = 'target/breach';
  const messages = execFileSync('cargo', ['build', '--locked', '--release', '--target-dir', target,
    '--message-format=json-render-diagnostics'], {env: {...process.env, CONNECTED: '', BREACH: '1'}, encoding: 'utf8'});
  const {out_dir} = messages.trim().split('\n').map(line => JSON.parse(line))
    .find(m => m.reason == 'build-script-executed');
  const rooms = readFileSync(out_dir + '/rooms.rs', 'utf8');
  assert.match(rooms, /BREACH_ARMOR: u32 = 3;/);
  assert.match(rooms, /BREACH_DAMAGE: u32 = 0;/);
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
  near(f[damage], 0);
  assert.equal(slab(), 30);

  // Normal, sniper and repeated High Power hits leave it untouched.
  for (const shot of [NORMAL, SNIPER, CHARGED, CHARGED, CHARGED, CHARGED]) {
    assert.equal(e.shoot(...shot), 0);
    near(f[layout.HIT_Z], -25.9);
    near(f[damage], 0);
  }
  for (let i = 0; i < 10; i++) step(1);
  near(f[18], -25.55);

  // A launcher bolt keeps its 200 damage and piercing 3 after a switch to
  // the base before impact.
  assert.equal(e.weapon_select(2, 0), 1);
  assert.equal(e.weapon_event(1, 900), 1);
  e.weapon_event(0, 900);
  e.projectile_advance(0); // the bolt's first frame, at the muzzle
  assert.ok(e.weapon_update(900) & 1 << 21);
  assert.equal(e.weapon_select(0, 950), 1);
  assert.equal(e.weapon_update(950) >>> 29, 0);
  e.projectile_advance(1);
  assert.equal(e.projectile_event_count(), 1);
  const event = new Float32Array(e.memory.buffer, e.projectile_event_ptr(), 5);
  assert.deepEqual([event[3], event[4]], [200, 0]);
  near(f[damage], 2);
  assert.equal(slab(), 30);

  // The second heavy hit reaches zero and the slab dissolves once.
  count -= 30;
  assert.equal(e.shoot(...HEAVY), count);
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
  // A new game restores the intact reinforced door.
  assert.equal(e.init(), count + 30);
  near(f[damage], 0);
});

test('the default bay door starts at 200 HP: one heavy or two charged hits break it', () => {
  const html = readFileSync(new URL('../dist/index.html', import.meta.url));
  const n = Number(/slice\(-(\d+)\)/.exec(html.toString('latin1'))[1]);
  const payload = inflateRawSync(html.subarray(html.length - n));
  const js = payload[0] | payload[1] << 8 | payload[2] << 16;
  const e = new WebAssembly.Instance(new WebAssembly.Module(readable(payload.subarray(3 + js)))).exports;
  for (const [shot, hits] of [[HEAVY, 1], [CHARGED, 2]]) {
    const count = e.init();
    const f = new Float32Array(e.memory.buffer, e.ptr(3), 96);
    const step = z => e.frame(.05, 0, 0, z, 0, 0, 1);
    for (let i = 0; i < 120; i++) step(1);
    e.interact();
    for (let i = 0; i < 16; i++) step(0);
    for (let i = 0; i < 80; i++) step(1);
    assert.ok(Math.abs(f[18] + 25.55) < .001);
    assert.equal(f[75], 1, 'pre-damaged in the level data');
    assert.equal(e.shoot(...NORMAL), 0);
    assert.equal(e.shoot(...SNIPER), 0);
    assert.equal(f[75], 1, 'normal and sniper bolts cannot damage it');
    if (hits == 2) assert.equal(e.shoot(...shot), 0, 'the first charged hit leaves 100 HP');
    assert.equal(e.shoot(...shot), count - 30);
    assert.equal(f[75], 3);
  }
});
