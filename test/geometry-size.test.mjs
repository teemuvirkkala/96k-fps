import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BUILDS, edited} from '../tools/geometry-fixtures.mjs';
import {compareParts, compareWeapons} from '../tools/geometry-size.mjs';

// The builds of `npm run bench:geometry` take about a minute, so this checks only that each still
// fits the sources and that the comparison of their meshes finds what matters.
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('every build of the shared geometry still finds what it changes', () => {
  for (const [name, {edits}] of Object.entries(BUILDS)) assert.equal(Object.keys(edited(name, read)).length > 0, edits.length > 0, name);
});

// Two weapons with 3 triangles each of 7 floats a vertex: position, normal, and material with group.
// The last one is a point in the first weapon, as another weapon's own part is.
const triangle = (x, m, size = 1) => [[0, 0], [1, 0], [0, 1]].flatMap(([a, b]) => [x + a * size, b * size, 0, 0, 0, 1, m]);
const weapons = [[triangle(0, 1), triangle(2, 12), triangle(5, 3, 0)], [triangle(0, 1), triangle(2.5, 12), triangle(5, 3)]];
const meshes = lists => lists.map(list => Float32Array.from(list.flat()));
const turned = t => [...t.slice(7), ...t.slice(0, 7)], flipped = t => [...t.slice(7, 14), ...t.slice(0, 7), ...t.slice(14)];
const change = (t, at, by) => t.map((v, i) => i === at ? v + by : v);

test('weapons may have their triangles in another order, but the same one in each', () => {
  const differs = now => compareWeapons(meshes(weapons), meshes(now));
  assert.equal(differs(weapons), undefined);
  assert.equal(differs(weapons.map(([a, b, c]) => [c, turned(a), b])), undefined);
  assert.equal(differs(weapons.map(([a, b, c]) => [change(a, 0, 3e-5), b, c])), undefined, 'rounding');
  // gun.vert would blend one triangle into another.
  const [[a, b, c], second] = weapons;
  assert.match(differs([[b, a, c], second]), /no triangle like/);
  for (const [what, edit] of [['winding', flipped], ['position', t => change(t, 7, .001)], ['normal', t => change(t, 4, .001)], ['finish', t => change(t, 6, 1)]])
    assert.match(differs([weapons[0], [a, edit(second[1]), second[2]]]) ?? 'equal', /no triangle like/, what);
  assert.match(differs([[a, b], second]), /vertices in place of 9/);
});

// Two moving parts of 9 floats a vertex: position, normal, texture coordinates and material.
const face = (x, m = 2) => [[0, 0], [1, 0], [0, 1]].flatMap(([a, b]) => [x + a, b, 0, 0, 0, 1, (x + a) / 2, b / 2, m]);
const parts = [face(0), face(2), face(4)], counts = [6, 3];

test('the triangles of an enemy may change places within a part', () => {
  const differs = now => compareParts(Float32Array.from(parts.flat()), Float32Array.from(now.flat()), counts);
  const [a, b, c] = parts, rotated = [...a.slice(9), ...a.slice(0, 9)], mirrored = [...a.slice(9, 18), ...a.slice(0, 9), ...a.slice(18)];
  assert.equal(differs(parts), undefined);
  assert.equal(differs([b, rotated, c]), undefined);
  assert.match(differs([a, c, b]), /part 0: other triangles/, 'the parts move apart');
  assert.match(differs([mirrored, b, c]), /part 0: other triangles/);
  assert.match(differs([a, b, change(c, 6, .1)]), /part 1: other mapping/);
  assert.match(differs([a, change(b, 5, -.1), c]), /part 0: other normals/);
  assert.match(differs([a, b]), /6 vertices in place of 9/);
});
