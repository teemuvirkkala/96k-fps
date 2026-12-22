import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {drive, frameOf} from './frame.mjs';
import {readable} from './page.mjs';
// Shot profiles from the recipes: [damage, piercing] (#149).
const CHARGED = [100, 2];
const EYE = 1.65;

// The freight terminal is assets/maps/assemblies/terminal.json, which
// assets/maps/level.json places past the first bay (#156, #234). Its local
// frame has the entry at the origin, so these are its coordinates in metres.
const map = JSON.parse(readFileSync(new URL('../assets/maps/assemblies/terminal.json', import.meta.url)));
const rooms = Object.fromEntries(map.rooms.map(r => [r.id, r.at.map(v => v / 100)]));

// Exercise the actual production Wasm and real collision, not a diagnostics pose.
// The game with both doors open and the player in the first bay.
function entered() {
  const html = readFileSync(new URL('../dist/index.html', import.meta.url));
  const n = Number(/slice\(-(\d+)\)/.exec(html.toString('latin1'))[1]);
  const payload = inflateRawSync(html.subarray(html.length - n));
  const js = payload[0] | payload[1] << 8 | payload[2] << 16;
  const e = drive(new WebAssembly.Instance(new WebAssembly.Module(readable(payload.subarray(3 + js)))).exports);
  e.init();
  const f = frameOf(e);
  // Gameplay feet (x, y, z): render z is -y and the eye is 1.65 m up.
  const feet = () => [f[16], -f[18], Math.round((f[17] - EYE) * 1e3) / 1e3 + 0];
  const step = (x, y) => e.step(.05, 0, x, y, 0, 0, 1);

  // Open the lift, then break the damaged bay door with two charged shots.
  for (let i = 0; i < 120; i++) step(0, 1);
  e.interact();
  for (let i = 0; i < 16; i++) step(0, 0);
  for (let i = 0; i < 80; i++) step(0, 1);
  assert.ok(Math.abs(f[18] + 25.55) < .001, `stopped at ${f[18]}`);
  assert.equal(e.shoot(...CHARGED), 0);
  assert.ok(e.shoot(...CHARGED) > 0);

  // Where the level places the assembly's origin.
  const doorway = 30.5;
  const at = (id, dx = 0, dy = 0) => [rooms[id][0] + dx, rooms[id][1] + doorway + dy, rooms[id][2]];
  const where = () => feet().map(v => v.toFixed(2)).join(', ');
  // Walk straight to (x, y), easing in on the stick. `check` sees every frame.
  const go = ([x, y], check = () => {}) => {
    for (let i = 0; i < 800; i++) {
      const [px, py] = feet();
      const d = [x - px, y - py], l = Math.hypot(...d);
      if (l < .02) return;
      const k = Math.min(1, l / .225) / l;
      step(d[0] * k, d[1] * k);
      check(feet());
    }
    assert.fail(`blocked at ${where()} going to ${x}, ${y}`);
  };
  return {e, f, feet, step, at, where, go};
}

test('both terminal routes connect, rejoin and lead back, and the store boost is collected once', () => {
  const {e, f, feet, step, at, where, go} = entered();
  // Hold a direction for three seconds and return where the feet stopped.
  const push = (x, y) => {
    for (let i = 0; i < 60; i++) step(x, y);
    return feet();
  };
  const floor = (z, label) => assert.ok(Math.abs(feet()[2] - z) < .01, `${label}: feet at ${where()}`);

  // Main route: fork, cargo hall, join, vault, all at Z=0. The feet stay
  // within the hall's 10 m width, away from the tunnel 18 m west.
  const main = p => assert.ok(p[2] === 0 && Math.abs(p[0]) < 5, `main route left at ${p}`);
  for (const id of ['fork', 'cargo', 'join']) go(at(id), main);
  go(at('vault', 0, 3), main);
  floor(0, 'vault');
  // The hall's walls hold beside its midpoint, between the crates and the
  // supports: no crossover toward the tunnel.
  go(at('cargo', 0, -2));
  assert.ok(Math.abs(push(-1, 0)[0] + 5 - .35) < .02, `hall west wall did not block: ${where()}`);
  assert.ok(Math.abs(push(1, 0)[0] - 5 + .35) < .02, `hall east wall did not block: ${where()}`);

  // Backtrack the maintenance route from the join: up the 12 m ramp west,
  // south through the enclosed tunnel 4 m up, then down the stairs.
  const tunnel = p => assert.ok(p[0] < -1 || Math.abs(p[1] - at('cargo')[1]) > 6.5, `maintenance route crossed the hall at ${p}`);
  go(at('join'));
  let half = 0;
  go(at('b'), p => {
    tunnel(p);
    if (Math.abs(p[0] + 9) < .12) half = p[2];
  });
  assert.ok(Math.abs(half - 2) < .1, `ramp midpoint at ${half} m`);
  floor(4, 'bend B');
  go(at('node'), tunnel);
  floor(4, 'tunnel node');
  // The tunnel's east wall: the hall is 18 m away behind it.
  assert.ok(Math.abs(push(1, 0)[0] + 16 + .35) < .02, `tunnel wall did not block: ${where()}`);
  go(at('node'));

  // The hidden store opens off the tunnel. Its boost stands on that floor.
  const before = e.mesh_count();
  go(at('store', .85, 0));
  for (let i = 0; i < 20 && !e.boost_time(); i++) step(-1, 0);
  assert.ok(e.boost_time() > 19.9, `speed boost not collected at ${where()}`);
  floor(4, 'store');
  assert.equal(e.mesh_count(), before - 30, 'pickup disappears from mesh');
  assert.ok(f[73] & 2, 'mesh rebuild is reported to renderer');
  // The boost waits through a pause, and a one-second hitch takes 250 ms of it (#231).
  const left = e.boost_time();
  e.pause();
  e.to(e.now + 5000);
  e.resume();
  assert.equal(e.boost_time(), left);
  e.raw.frame(e.now + 1000, 1);
  e.to(e.now + 1000);
  assert.ok(Math.abs(left - e.boost_time() - .25) < 1e-4, `${left - e.boost_time()} s`);
  go(at('node'));
  const y = feet()[1];
  step(0, -1);
  e.settle();
  assert.ok(y - feet()[1] > .33, 'boost increases movement speed');

  go(at('a'), tunnel);
  floor(4, 'bend A');
  half = 0;
  go(at('fork'), p => {
    tunnel(p);
    if (Math.abs(p[0] + 9) < .12) half = p[2];
  });
  assert.ok(Math.abs(half - 2) < .25, `stairs midpoint at ${half} m`);
  floor(0, 'fork');

  // Round the loop forward again along the maintenance route to the vault.
  for (const id of ['a', 'node', 'b', 'join']) go(at(id), tunnel);
  go(at('vault', 0, 3));
  floor(0, 'vault after the loop');

  for (let i = 0; i < 401; i++) step(0, 0);
  assert.equal(e.boost_time(), 0);
  step(-1, 0);
  assert.equal(e.boost_time(), 0, 'collected pickup does not respawn');
  // `before` had the boost but not the broken door's 30 vertices.
  assert.equal(e.init(), before + 30, 'a new game restores the pickup and the breached door');
  assert.equal(e.boost_time(), 0);
});

test('the maintenance branch leads to the vault without waking the crawler', () => {
  const {e, f, at, go} = entered();
  const crawler = new Float32Array(e.memory.buffer, e.ptr(PTR_ENEMIES), 16);
  let events = 0;
  const check = () => events |= f[ENEMY_EVENTS];
  for (const id of ['fork', 'a', 'node', 'b', 'join']) go(at(id), check);
  go(at('vault', 0, 3), check);
  const post = () => [crawler[9], -crawler[11] - at('cargo')[1]].map(v => +v.toFixed(3));
  assert.deepEqual([events, ...post()], [0, 2.5, 3.5]);
  // Nor does it notice anyone through the door from the vault's side.
  go(at('join'), check);
  assert.equal(events, 0);
  go(at('cargo', 0, 5), check);
  assert.equal(events, CRAWLER_WARNS);
});
