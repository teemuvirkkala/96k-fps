import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {readLayout} from '../tools/layout.mjs';

const layout = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));

// The entity table (#232, ADR-0072) through the game's own exports.
// Shot profiles from the recipes: [damage, piercing].
const NORMAL = [3, 0], LONGRAIL = [10, 1], CHARGED = [100, 2], HEAVY = [200, 3];
const DOORWAY = 30.5; // the terminal's entry, 30.5 m north of the spawn's origin

function game(wasm) {
  const e = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  e.init(256);
  const f = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), layout.FRAME_LEN);
  const eye = () => [f[16], -f[18], f[17]]; // gameplay x, y, z
  const step = (x, y, dt = .05) => e.frame(dt, 0, x, y, 0, 0, 1);
  // Walk straight to (x, y), facing north, or stop after `most` frames.
  const go = ([x, y], most = 800) => {
    for (let i = 0; i < most; i++) {
      const d = [x - eye()[0], y - eye()[1]], l = Math.hypot(...d);
      if (l < .02) return true;
      const k = Math.min(1, l / .225) / l;
      step(d[0] * k, d[1] * k);
    }
    return false;
  };
  // Look at a point, act and look north again.
  const facing = ([x, y, z], act) => {
    const d = [x, y, z].map((v, k) => v - eye()[k]);
    const yaw = Math.atan2(d[0], d[1]), pitch = Math.atan2(d[2], Math.hypot(d[0], d[1]));
    e.frame(0, 0, 0, 0, yaw, -pitch, 1);
    const result = act();
    e.frame(0, 0, 0, 0, -yaw, pitch, 1);
    return result;
  };
  return {e, f, eye, step, go, facing};
}

test('a map with two boosts and breakable cargo plays through frame and trace', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'entities-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['Cargo.toml', 'Cargo.lock', 'build.rs', 'rooms.rs', '.cargo', 'rust-toolchain.toml',
    'package.json', 'src', 'tools', 'assets']) cpSync(path, join(cwd, path), {recursive: true});
  const file = join(cwd, 'assets/maps/assemblies/terminal.json');
  const map = JSON.parse(readFileSync(file, 'utf8'));
  const object = id => map.objects.find(o => o.id === id);
  Object.assign(object('crate-a'), {breakable: true, hp: 60, armor: 1});
  object('crate-b').breakable = true;
  map.objects.push({id: 'crate-e', kind: 'cargo', room: 'cargo', at: [-320, 100, 120], size: [80, 80, 80], breakable: true},
    {id: 'boost-2', kind: 'boost', room: 'fork', at: [0, 0, 0]});
  writeFileSync(file, JSON.stringify(map));
  execFileSync('cargo', ['build', '--locked', '--release', '--quiet', '--target-dir', 'target'], {cwd, stdio: 'inherit'});
  const {e, eye, step, go, facing} = game(readFileSync(join(cwd, 'target/wasm32-unknown-unknown/release/game.wasm')));

  // Room centres in gameplay metres.
  const at = (id, dx = 0, dy = 0) => {
    const [x, y] = map.rooms.find(r => r.id === id).at;
    return [x / 100 + dx, y / 100 + DOORWAY + dy];
  };
  go([0, 11.75]);
  e.interact();
  for (let i = 0; i < 16; i++) step(0, 0);
  go([0, 25.5]);
  assert.ok(e.shoot(...HEAVY) > 0, 'the bay door');

  // The boost in the fork goes alone; the store keeps its own.
  let count = e.mesh_count();
  assert.equal(e.boost_time(), 0);
  assert.ok(go(at('fork')));
  assert.ok(e.boost_time() > 15);
  assert.equal(e.mesh_count(), count -= 30, 'one boost disappears');

  // crate-a: 60 hit points, armor 1.
  assert.ok(go(at('cargo', -1, -.6)));
  const crate = y => [-3.2, at('cargo')[1] + y, .6];
  assert.ok(!go([-3.2, at('cargo')[1] - .6], 40), 'it blocks the way');
  assert.ok(Math.abs(eye()[0] + 2.6 - .35) < .01, `stopped at ${eye()}`);
  go(at('cargo', -1, -.6));
  facing(crate(-.6), () => {
    for (let i = 0; i < 25; i++) assert.equal(e.shoot(...NORMAL), 0, 'normal bolts do nothing');
    for (let i = 0; i < 5; i++) assert.equal(e.shoot(...LONGRAIL), 0, `Longrail hit ${i + 1}`);
    assert.equal(e.shoot(...LONGRAIL), count -= 30, 'the sixth breaks it');
  });
  assert.ok(go([-3.2, at('cargo')[1] - .6]), 'the way is free');

  // crate-b carries crate-e. A launcher bolt breaks the lower one and with it both.
  assert.ok(go(at('cargo', -1, 1)));
  facing(crate(1), () => {
    for (let i = 0; i < 12; i++) assert.equal(e.shoot(...LONGRAIL), 0, 'armor 2 stops Longrail');
    e.weapon_select(2, 0);
    assert.equal(e.weapon_event(1, 1000), 1);
    e.projectile_advance(0);
    e.projectile_advance(1);
    assert.equal(e.projectile_event_count(), 1);
  });
  assert.equal(e.mesh_count(), count -= 60, 'the stack disappears together');
  assert.ok(go([-3.2, at('cargo')[1] + 1]));

  // Without `breakable`, cargo stays static.
  for (const id of ['cargo', 'join']) go(at(id));
  assert.ok(go(at('vault', -1, 1.5)));
  facing([-2.5, at('vault')[1] + 1.5, .6], () => assert.equal(e.shoot(...HEAVY), 0));
  assert.equal(e.mesh_count(), count);

  // The second boost, once the first has run out.
  for (let i = 0; i < 401; i++) step(0, 0);
  assert.equal(e.boost_time(), 0);
  for (const id of ['join', 'b', 'node']) assert.ok(go(at(id)), id);
  assert.equal(e.mesh_count(), count);
  assert.ok(go(at('store')));
  assert.ok(e.boost_time() > 15);
  assert.equal(e.mesh_count(), count -= 30);

  // A new game restores all: three crates, two boosts and the bay door.
  assert.equal(e.init(256), count + 60 + 30 + 60 + 30);
});

// Two games get the same input. One has its frame output overwritten after
// every call, as if the renderer had scribbled on it.
test('no rule reads the frame output back', () => {
  const wasm = readFileSync('dist/game.wasm');
  const play = scribble => {
    const {e, f} = game(wasm);
    const log = [];
    const spoil = () => { if (scribble !== undefined) f.fill(scribble); };
    let now = 0;
    // One frame, then what the player and the renderer can tell from it.
    const step = (x, y, yaw = 0, pitch = 0) => {
      e.frame(.05, 0, x, y, yaw, pitch, 1);
      log.push([...f.subarray(0, 20), f[layout.DOOR_HEIGHT], f[layout.DOOR_ACTION],
        e.mesh_count(), e.broken_lights(), e.boost_time()]);
      spoil();
      e.projectile_advance(.05);
      log.push([e.projectile_count(), e.projectile_event_count(),
        ...new Float32Array(e.memory.buffer, e.projectile_event_ptr(), 5 * e.projectile_event_count())]);
      spoil();
      now += 50;
    };
    const steps = (n, ...input) => { for (let i = 0; i < n; i++) step(...input); };
    // A charged shot, then a full reload.
    const shoot = () => {
      log.push(e.weapon_event(3, now));
      spoil();
      steps(61, 0, 0);
      log.push(e.weapon_event(2, now));
      spoil();
      steps(1, 0, 0);
      e.weapon_event(16, now);
      steps(61, 0, 0);
    };
    const use = () => { e.interact(); spoil(); };
    spoil();
    // Darken and break the lamp above on the right, then face north again.
    const lamp = [0, 1, 2].map(k => e.light_at(3, k));
    step(0, 0);
    const d = [lamp[0], lamp[1] - 1.65, lamp[2] - 10];
    const yaw = Math.atan2(d[0], -d[2]), pitch = Math.atan2(d[1], Math.hypot(d[0], d[2]));
    step(0, 0, yaw, -pitch);
    shoot();
    step(0, 0, -yaw, pitch);
    steps(120, 0, 1);
    // Up, and down again while a shot passes below the slab.
    use();
    steps(16, 0, 0);
    use();
    steps(6, 0, 0);
    log.push(e.weapon_event(1, now));
    spoil();
    steps(30, 0, 0);
    // A damaged lift is stuck shut until it breaks.
    shoot();
    use();
    steps(20, 0, 0);
    shoot();
    shoot();
    steps(80, 0, 1);
    // The bay door has 200 of its 300 hit points left.
    shoot();
    shoot();
    steps(80, 0, 1);
    return {log, end: [e.broken_lights(), e.mesh_count()], z: log.at(-2)[18]};
  };
  const clean = play();
  assert.equal(clean.end[0], 1 << 3, 'the lamp broke');
  assert.ok(clean.z < -30, `both doors broke and the way led through: ${clean.z}`);
  for (const scribble of [0, 7, -1e6]) {
    const {log} = play(scribble);
    assert.equal(log.length, clean.log.length);
    for (let i = 0; i < log.length; i++) assert.deepEqual(log[i], clean.log[i], `entry ${i} with ${scribble}`);
  }
});
