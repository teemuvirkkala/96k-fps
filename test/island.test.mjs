import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {EXIT, drive, frameOf, layout, place, sealIn, solve, starter} from './frame.mjs';
import {facts, grow} from '../tools/island.mjs';
import {createIsland} from '../src/applications/game/island.js';

// The island outside the level's last door (#157), in the page's own Wasm.
// src/applications/game/tests/island.rs checks its shape for many seeds.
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
  walk(7, 0, 0);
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

// What src/applications/game/island_view.rs lists for the page: the draws, each with its rows.
const PATCH = 0, NEAR = 1, SHADOWS = 5; // PARTs of src/applications/game/shaders/island.vert
const {plants: PLANTS} = JSON.parse(readFileSync(new URL('../assets/plants/plants.json', import.meta.url)));
const FLOOR = PLANTS.findIndex(({layer}) => layer == 'floor');
function listed(e) {
  const V = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_ISLAND_VIEW)), plants = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_ISLAND_PLANTS));
  return Array.from({length: V[layout.VIEW_DRAWN]}, (_, i) => {
    const [part, mesh, start, count, first, instances, step, clear, ...own] = V.subarray(layout.VIEW_DRAWS + i * layout.VIEW_DRAW, layout.VIEW_DRAWS + (i + 1) * layout.VIEW_DRAW);
    const from = mesh == layout.MESH_PICTURE ? plants : V.subarray(layout.VIEW_FIRST_ROW);
    const rows = mesh == layout.MESH_NONE ? [] : Array.from({length: instances}, (_, k) => [...from.subarray((first + k * step) * 4, (first + k * step) * 4 + 4)]);
    return {part, mesh, start, count, instances, clear, own, rows};
  });
}
// Outside, with the sun's shadows up to date.
const outside = (e, to) => {
  place(e, to);
  for (let i = 0; i < 60; i++) e.step(.05, 0, 0, 0);
};
const only = (list, part) => list.filter((d) => d.part == part).flatMap((d) => d.rows);
const digest = (list) => createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 16);

test('the same place, view and seed list the same draws, however the player got there', () => {
  const e = newGame();
  sealIn(e);
  e.island_shown();
  solve(e);
  const look = (yaw) => { e.step(.05, 0, 0, 0, yaw); return listed(e); };
  outside(e, [120, 190, 0]);
  const first = look(0), ferns = only(first, NEAR).filter(([, , , kind]) => [FLOOR, FLOOR + 1].includes(kind / layout.PLANT_KIND | 0));
  assert.ok(ferns.length > 50 && only(first, PATCH).length > 20, `${ferns.length} ferns and herbs`);
  // These change only with the island, its plants or the rules of src/applications/game/island_view.rs.
  assert.equal(digest(first), '8f8073b3c2e729d8');
  assert.equal(digest(ferns), 'cc558c52d2809b0b');
  assert.notEqual(digest(look(1.5)), digest(first));
  assert.equal(digest(look(-1.5)), digest(first));
  outside(e, [2, 380, -15]);
  assert.notEqual(digest(only(listed(e), NEAR)), digest(only(first, NEAR)));
  outside(e, [120, 190, 0]);
  assert.equal(digest(look(0)), digest(first));
  // A scope shows less at its sides, and Rust knows its zoom.
  e.weapon_select(1); // the Longrail
  e.draw(e.now + 1000);
  e.weapon_event(3);
  e.draw(e.now + 1000);
  const zoomed = listed(e);
  assert.ok(e.weapon_scope(1) > 4 && only(zoomed, NEAR).length * 2 < only(first, NEAR).length, `${only(zoomed, NEAR).length} at ${e.weapon_scope(1)}x`);
});

test('the page loads and draws the island as Rust lists it, a piece per frame', (t) => {
  const e = newGame(), F = at(e, [0, 64, 0]);
  const globals = {PICTURES: FLOOR + 1, DIAGNOSTICS: false, location: {hash: ''}, IV: '', IF: '', GV: '', GF: '', VS: '', FS: ''};
  Object.assign(globalThis, globals);
  t.after(() => Object.keys(globals).forEach((name) => delete globalThis[name]));
  let calls = [], ready = false, patch;
  const note = (name) => (...args) => { calls.push([name, ...args]); };
  const gl = new Proxy({
    TEXTURE0: 0, drawElementsInstanced: note('elements'), drawArraysInstanced: note('arrays'),
    getExtension: (name) => name == 'KHR_parallel_shader_compile' ? {} : null,
    getProgramParameter: (_, what) => what != 0x91B1 || ready,
    readPixels: (...args) => args.at(-1).fill(255),
    // The ground's is the first list of indices.
    bufferData: (kind, data) => { if (kind == 'ELEMENT_ARRAY_BUFFER') patch ??= [...data]; },
  }, {get: (o, k) => k in o ? o[k] : /^[A-Z]/.test(k) ? k : () => ({})});
  const island = createIsland(gl, e.memory.buffer, e.ptr, F), view = new Float32Array(16);
  // One frame as in src/applications/game/game.js. The draw calls must be those of the list.
  const frame = () => {
    e.draw(e.now + 10);
    calls = [];
    const piece = island.load(), list = listed(e);
    island.shade();
    if (shown || piece == layout.LOAD_SHOW) island.draw(view, true);
    if (piece) e.island_loaded(piece);
    const made = calls.map(([name, , a, b, c, d]) => name == 'elements' ? [name, c / 2, a, d] : [name, a, b, c]);
    const want = list.map((d) => [d.mesh < layout.MESH_PICTURE ? 'elements' : 'arrays', d.start, d.count, d.instances]);
    // Shadows go first.
    const order = [...list.keys()].sort((a, b) => (list[b].part == SHADOWS) - (list[a].part == SHADOWS));
    assert.deepEqual(made, order.map((i) => want[i]));
    return {piece, list};
  };
  let shown = false;
  // Nothing in the level.
  for (let i = 0; i < 5; i++) assert.deepEqual(frame(), {piece: undefined, list: []});
  sealIn(e);
  // Whoever comes here before the programs have started waits for them.
  for (let i = 0; i < 5; i++) assert.deepEqual(frame(), {piece: undefined, list: []});
  island.start();
  const pieces = [];
  let warm;
  const from = e.now;
  for (let i = 0; i < 1000 && !shown; i++) {
    ready = i > 20;
    const {piece, list} = frame();
    if (piece) pieces.push(piece);
    if (piece == layout.LOAD_SHOW) [shown, warm] = [true, list];
  }
  // Here the programs wait until the island has grown, which takes 0.8 s more than in the game.
  assert.ok(shown && pieces.length < 80 && e.now - from > 3000 && e.now - from < 5500, `${pieces.length} pieces in ${e.now - from} ms`);
  assert.deepEqual(pieces, pieces.toSorted((a, b) => a - b));
  assert.deepEqual([...new Set(pieces)], Array.from({length: layout.LOAD_SHOW}, (_, i) => i + 1));
  assert.deepEqual([...new Set(warm.map((d) => d.part))].sort(), [0, 1, 2, 3, 4], 'every program draws once behind the door');
  assert.deepEqual(frame().list.filter((d) => d.part != SHADOWS), [], 'and then nothing until it opens');
  solve(e);
  outside(e, [120, 190, 0]);
  assert.ok(frame().list.length > 10);
  // Back at the door: of the ground, only the hill over it. Its corners are as in island.vert.
  outside(e, [1, EXIT + 2.5, 0]);
  const heights = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_ISLAND)), {ISLAND_SIDE: side, ISLAND_ROW: exit, ISLAND_STEP: step, PATCH_CELLS: cells} = layout;
  const corner = ([left, front, size], i) => {
    const at = [i % (cells + 3), Math.floor(i / (cells + 3))].map((v) => v - 1), on = at.map((v) => Math.min(Math.max(v, 0), cells));
    const [x, y] = [left + on[0] * size, front + on[1] * size].map((v) => Math.min(v, side - 1)), row = y - exit;
    return [(x - side / 2) * step, row * step + (row < 0 ? step - layout.ISLAND_SEAM : 0), heights[(y * side + x) * 4] - (at.every((v, k) => v == on[k]) ? 0 : size * 3)];
  };
  const inside = [], over = [], fine = 100;
  for (const d of frame().list.filter((d) => d.part == PATCH)) for (const row of d.rows) for (let i = d.start; i < d.start + d.count; i += 3) {
    const t = patch.slice(i, i + 3).map((k) => corner(row, k));
    // Triangles that reach over the airlock, which is 5 m wide, 7 m long and 4 m high.
    if (!(Math.min(...t.map((p) => p[0])) < 2.5 && Math.max(...t.map((p) => p[0])) > -2.5 && Math.min(...t.map((p) => p[1])) < 0 && Math.max(...t.map((p) => p[1])) > -7)) continue;
    for (let a = 0; a <= fine; a++) for (let b = 0; a + b <= fine; b++) {
      const [x, y, z] = [0, 1, 2].map((k) => (t[0][k] * a + t[1][k] * b + t[2][k] * (fine - a - b)) / fine);
      if (Math.abs(x) < 1.5 && y < -.01 && y > -7) (z > 0 && z < 4 ? inside : over).push([x, y, z]);
    }
  }
  assert.deepEqual(inside.slice(0, 3), [], 'the ground hangs into the airlock');
  assert.ok([-1, 1].every((s) => over.some(([x, y, z]) => x * s > 1 && y < -3 && z > 4)), 'the hill still covers it');
});

test('src/applications/game/island.js knows no place, distance, view or rule of growth', () => {
  const js = readFileSync(new URL('../src/applications/game/island.js', import.meta.url), 'utf8').replace(/\/\/.*/g, '');
  assert.doesNotMatch(js, /PLACE|hypot|Math\.(sin|sqrt|random|imul)|ISLAND_(STEP|SEA|BLOCK|SEAM)|EXIT|DOOR|SUN_|JOLT|\bF\[|\be\./);
});
