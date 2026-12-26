// The level against a git revision (#264): what the comparison sees in a mesh and
// in lists of items. test/compare-builds.test.mjs runs the whole tool.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compareGrid, compareItems, compareTriangles, reportLevels} from '../tools/compare-level.mjs';
import {readDebug} from '../tools/two-builds.mjs';
import {layout} from './frame.mjs';

const wasm = new WebAssembly.Instance(new WebAssembly.Module(readFileSync('dist/game.wasm'))).exports;
const vertices = wasm.init();
const mesh = new Float32Array(wasm.memory.buffer, wasm.ptr(layout.PTR_VERTICES), 9 * vertices).slice();
// Without the rooms that each triangle faces, which the comparison leaves out.
for (let i = 8; i < mesh.length; i += 9) mesh[i] %= layout.LAYER_SPAN;
const level = (triangles, more = {}) => ({page: 1, budget: {}, items: {}, grids: {}, triangles, ...more});
const report = (now, more) => reportLevels(level(mesh), level(now, more), ['old', 'new']).text;
const same = 'level: same mesh as old';
// The level with some vertices changed. where and change take [position, normal, UV, layer] as 9 floats.
function edited(where, change) {
  const copy = mesh.slice();
  let count = 0;
  for (let i = 0; i < copy.length; i += 9) if (where(copy.subarray(i, i + 9))) change(copy.subarray(i, i + 9)), count++;
  assert.ok(count > 0 && count % 3 === 0);
  return [copy, count / 3];
}
// The breakable crate in the starting corridor, in render metres.
const crate = v => v[8] === 5 && v[0] > 1.9 && v[0] < 3.3 && v[2] > -7.1 && v[2] < -5.7;

test('the order of triangles and corners, and rounding, change nothing', () => {
  const size = 27, count = mesh.length / size, shuffled = new Float32Array(mesh.length);
  for (let i = 0; i < count; i++) {
    // 7919 is a prime that does not divide the count, so every triangle gets a place.
    const from = mesh.subarray(size * i, size * i + size), to = size * (i * 7919 % count), turn = 9 * (i % 3);
    shuffled.set(from.subarray(turn), to);
    shuffled.set(from.subarray(0, turn), to + size - turn);
  }
  assert.notEqual(count % 7919, 0);
  assert.equal(report(shuffled), same);
  assert.equal(report(edited(v => v[8] === 16 || v[8] === 17, v => { v[8] = 33 - v[8]; })[0]), same, 'lamps in another order');
  assert.equal(report(edited(() => true, v => { v[0] += 2e-5; v[1] -= 2e-5; })[0]), same);
});

test('another texture mapping is reported though no triangle moves', () => {
  const [turned] = edited(v => v[8] === 0 && v[2] > -12, v => v.set([v[7], v[6]], 6));
  const {moved, changed, removed, added} = compareTriangles(level(mesh), level(turned));
  assert.deepEqual([moved, removed, added], [[], [], []]);
  assert.ok(changed.length > 0 && changed.every(({layer, what}) => layer === 0 && what === 'mapping'));
  assert.match(report(turned), /^mesh: triangles \d+ in place with another mapping\n  another mapping, \d+ deck: x /m);
});

test('a moved, a repainted, a missing and a new piece each say so', () => {
  const [moved, count] = edited(crate, v => { v[0] += .5; });
  assert.match(report(moved), new RegExp(`^mesh: triangles ${count} moved\n  moved x \\+50 cm, 1 piece, ${count} cargo container: x 200\\.\\.320, y 580\\.\\.700, z 0\\.\\.120$`, 'm'));
  assert.match(report(edited(crate, v => { v[8] = 3; })[0]), new RegExp(`^mesh: triangles ${count} in place with another material$`, 'm'));
  const [gone] = edited(crate, v => v.fill(NaN)), without = gone.filter(v => !Number.isNaN(v));
  assert.match(report(without), new RegExp(`^mesh: triangles ${count} only in old\n  only in old, ${count} cargo container: x 200`, 'm'));
  assert.match(reportLevels(level(without), level(mesh), ['old', 'new']).text, new RegExp(`^mesh: triangles ${count} only in new$`, 'm'));
  // Twice as wide is not a move.
  const wide = compareTriangles(level(mesh), level(edited(crate, v => { v[0] = 2 * v[0] - 2; })[0]));
  assert.equal(wide.moved.length, 0);
  assert.equal(wide.removed.length, 1);
});

test('items pair up by place, then by the nearest equal one', () => {
  const item = (x, hp = 100, around) => ({name: 'cargo', at: [x, 0, 0], fields: {hp}, around});
  const {moved, changed, removed, added} = compareItems([item(0), item(100), item(200), item(900, 7)], [item(210), item(0, 50), item(100)]);
  assert.deepEqual(moved, [{item: item(200), by: [10, 0, 0]}]);
  assert.deepEqual(changed, [{item: item(0), fields: [{name: 'hp', from: 100, to: 50}]}]);
  assert.deepEqual([removed, added], [[item(900, 7)], []]);
  // What only follows from the place counts there, but not in a move.
  assert.equal(compareItems([item(0, 1, {reach: 1})], [item(0, 1, {reach: 2})]).changed.length, 1);
  assert.equal(compareItems([item(0, 1, {reach: 1})], [item(5, 1, {reach: 2})]).moved.length, 1);
});

test('grids compare the points they share and give the largest difference', () => {
  const grid = (xs, values) => ({size: [xs.length, 1, 1], axes: [xs, [0], [0]], values: Float32Array.from(values)});
  const {count, shared, resized, most, at} = compareGrid(grid([0, 10, 20], [1, 2, 3]), grid([10, 20, 30], [2, 3.5, 9]));
  assert.deepEqual({count, shared, resized, most, at}, {count: 1, shared: 2, resized: [[3, 1, 1], [3, 1, 1]], most: .5, at: [20, 0, 0]});
  // An older revision that does not give the place had the same one.
  assert.equal(compareGrid({...grid([0, 10], [1, 2]), axes: undefined}, grid([0, 10], [1, 2])).count, 0);
  assert.equal(compareGrid({...grid([0, 10], [1, 2]), axes: undefined}, grid([0], [1])), undefined);
});

test('what an older revision does not give is left out by name, and sizes show the change', () => {
  const now = {page: 1200, budget: {solids: 3}, items: {solids: [], entities: []}};
  assert.equal(reportLevels(level(mesh, {page: 1000, budget: {solids: 1}, items: {entities: []}}), level(mesh, now), ['old', 'new']).text,
    'level: same mesh and entities as old\nleft out, since old does not give them: solids\nbudget: solids 1 → 3 (+2)\npage: 1,000 → 1,200 (+200) bytes');
});

test('the rooms with a difference in them are named, and light alone has none', () => {
  const rooms = [{id: 'hall', low: [0, 0, 0], high: [500, 1000, 300]}, {id: 'bay', low: [0, 1000, 0], high: [500, 2000, 300]}];
  const side = (triangles, items = {}, grids = {}) => level(triangles, {rooms, items, grids});
  const names = (a, b) => { const {changed, names} = reportLevels(a, b, ['old', 'new']); return [changed, names]; };
  assert.deepEqual(names(side(mesh), side(mesh)), [false, []]);
  // The crate is at y 580 to 700, and goes 5 m north.
  assert.deepEqual(names(side(mesh), side(edited(crate, v => { v[0] += .5; })[0])), [true, ['room hall']]);
  assert.deepEqual(names(side(mesh), side(edited(crate, v => { v[2] -= 5; })[0])), [true, ['room hall', 'room bay']]);
  const enemy = (hp, turn, x = 100) => ({enemies: [{name: 'enemy', at: [x, 1500, 0], recipe: ['hp'], fields: {hp, turn}}]});
  assert.deepEqual(names(side(mesh, enemy(45, 0)), side(mesh, enemy(45, 1))), [true, ['room bay']]);
  assert.deepEqual(names(side(mesh, enemy(45, 0)), side(mesh, enemy(50, 0))), [true, []], 'that is the enemy, not its room');
  assert.deepEqual(names(side(mesh, enemy(45, 0, 900)), side(mesh, enemy(45, 1, 900))), [true, ['level']], 'in no room');
  const light = v => ({'bounce light in the baked room': {size: [1, 1, 1], axes: [[0], [0], [0]], values: Float32Array.of(v)}});
  assert.deepEqual(names(side(mesh, {}, light(1)), side(mesh, {}, light(2))), [true, ['bounce light']]);
});

test('values printed by Rust are read back', () => {
  assert.deepEqual(readDebug('[Spawn { kind: Cargo, at: [-265, 0, 1.5], on: -1 }, Walker { route: &[[0.0, 1e-5]], pair: (1, 2) }];\nconst B'),
    [{kind: 'Cargo', at: [-265, 0, 1.5], on: -1}, {route: [[0, 1e-5]], pair: [1, 2]}]);
  assert.deepEqual(readDebug('[];'), []);
});
