import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EXIT, drive, frameOf, layout, place, sealIn, solve, starter} from './frame.mjs';
import {facts, grow} from '../tools/island.mjs';

// The island outside the level's last door (#157), in the page's own Wasm.
// src/tests/island.rs checks its shape for many seeds.
const module = new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)));
const newGame = starter(module);
const INNER = 67.5; // the airlock's inner door, in gameplay y
const feet = (f) => [f[16], -f[18], f[17] - 1.65];
const at = (e, to) => (place(e, to), e.settle(), frameOf(e));

test('the player goes through the airlock and its lock out to the sea', () => {
  const e = newGame(), f = at(e, [0, 64, 0]);
  const walk = (seconds, x, y) => { for (let i = 0; i < seconds * 20; i++) e.step(.05, 0, x, y); };
  walk(2, 0, 1);
  assert.ok(feet(f)[1] < INNER && f[layout.DOOR_ACTION] == 1, 'the closed inner door stops the player and offers to open');
  e.interact();
  walk(2, 0, 0);
  assert.ok(f[layout.DOOR_HEIGHT] > 3 && f[layout.DOOR_ACTION] == -1, 'the page draws it raised');
  // In past it, and it shuts and takes the level away on its own.
  const vertices = e.mesh_count();
  walk(1.2, 0, 1);
  walk(1.5, 0, 0);
  assert.equal(f[layout.PLACE], layout.PLACE_SEALED);
  assert.ok(f[layout.DOOR_HEIGHT] == 0 && e.mesh_count() * 5 < vertices, `${e.mesh_count()} of ${vertices} vertices`);
  // The lock is there at once, and shut before the island is.
  walk(1, 0, 1);
  assert.ok(feet(f)[1] < EXIT && f[layout.DOOR_ACTION] == 2, 'the outer door offers its lock');
  walk(5, 0, 0);
  assert.equal(f[layout.PLACE], layout.PLACE_GROWN);
  solve(e);
  walk(1, 0, 0);
  assert.ok(f[layout.DOOR_HEIGHT] == 0 && f[layout.DOOR_ACTION] == 3, 'solved, it still waits for the page');
  e.island_shown();
  walk(1.5, 0, 0);
  assert.ok(f[layout.PLACE] == layout.PLACE_OPEN && f[layout.DOOR_HEIGHT] > 3);
  // Down to the water, round what stands in the way, and no further.
  for (let i = 0; i < 24; i++) walk(8, i % 2 ? -.35 : .35, 1);
  const [, y, z] = feet(f);
  assert.ok(y > EXIT + 300, `came to ${feet(f)}`);
  assert.ok(z < layout.ISLAND_SEA && z > layout.ISLAND_SEA - 1, `stands at ${z}`);
});

test('the first lift is the one the page draws until the player nears the airlock', () => {
  const e = newGame(), f = at(e, [0, 10.5, 0]);
  assert.equal(f[layout.DOOR_ACTION], 1);
  e.interact();
  for (let i = 0; i < 40; i++) e.step(.05, 0, 0, 0);
  assert.ok(f[layout.DOOR_HEIGHT] > 3);
  at(e, [0, 64, 0]);
  assert.equal(f[layout.DOOR_HEIGHT], 0, 'the airlock is still closed');
  at(e, [0, 10.5, 0]);
  assert.ok(f[layout.DOOR_HEIGHT] > 3, 'and the first lift still open');
});

test('no shot breaks the doors of the airlock', () => {
  const e = newGame(), f = at(e, [0, 64, 0]);
  const shoot = () => {
    for (let i = 0; i < 12; i++) e.shoot(100, 3);
    for (let i = 0; i < 40; i++) e.step(.05, 0, 0, 1);
    return feet(f)[1];
  };
  assert.ok(shoot() < INNER);
  sealIn(e);
  assert.ok(shoot() < EXIT);
});

test('the seed that starts the game picks the island and nothing else', () => {
  // One instance grows them all, so nothing of one may stay in the next.
  const e = drive(new WebAssembly.Instance(module).exports), hash = (ptr, bytes) => Buffer.from(e.memory.buffer, e.ptr(ptr), bytes).toString('base64');
  const game = (seed) => {
    const vertices = e.init(64, seed), level = hash(layout.PTR_VERTICES, vertices * layout.VERTEX_STRIDE * 4);
    sealIn(e);
    return {
      level,
      island: [hash(layout.PTR_ISLAND, layout.ISLAND_SIDE ** 2 * 16), hash(layout.PTR_ISLAND_COVER, layout.ISLAND_SIDE ** 2 * 2), hash(layout.PTR_ISLAND_PLANTS, e.island_count(0) * 16), hash(layout.PTR_MODELS, e.island_count(1) * 48)],
    };
  };
  const seven = game(7), eight = game(8);
  for (const k of [0, 1, 2]) assert.ok(seven.island[k] != eight.island[k]);
  assert.ok(seven.island[3] == eight.island[3], 'the same plants grow on every island');
  assert.ok(seven.level == eight.level, 'the level inside stays as it is');
  // As the page passes it, from the address.
  assert.deepEqual(game('7'), seven);
  // Without ?seed it takes the map's.
  const map = JSON.parse(readFileSync(new URL('../assets/maps/level.json', import.meta.url)));
  assert.deepEqual(game(null), game(map.island.seed));
});

test('npm run island describes what the page draws', () => {
  const f = facts(grow(module, 42));
  assert.ok(f['land ha'] > 150 && f['peak m'] == 900 && f['under trees %'] > 60 && f.canopy > 10000 && f.emergent > 300 && f.palms > 5000, JSON.stringify(f));
});
