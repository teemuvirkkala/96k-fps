import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {brake, launcher, optic} from '../src/applications/game/attachments.js';
import {baseNames} from '../src/applications/game/splitrail.js';
import {weapons, compose} from '../src/applications/game/weapons.js';
import {weaponMeshes} from '../bench/weapon-mesh/reference.mjs';
import {ring} from '../bench/weapon-mesh/a.mjs';
import {compile} from '../bench/weapon-mesh/recipe.mjs';

const small = {length: 2.8, radius: .12, lens: .16, mounts: [[.8, .18], [1.6, .16]]};
const short = {length: .32, radius: .075, rings: 2, spacing: .1};
function fixture() {
  return compose({warps: weapons[1].warps, additions: [
    {at: [-1, 1.2, 0], assembly: optic(small)},
    {at: [4.6, .18, 0], assembly: brake(short)},
  ]});
}

test('Longrail retains the scope axis, muzzle and complete mesh buffers', () => {
  const {parts, muzzle} = weapons[1];
  // Both glasses sit recessed in their rims on the original axis (#182).
  assert.deepEqual(parts.filter(row => row[1] === 8).map(row => row.slice(2, 5)),
    [[-1.227, 1.25, 0], [2.287, 1.25, 0]]);
  assert.deepEqual(muzzle, [4.8, .18, 0]);
  // Recorded with the deterministic profile from the pre-extraction A fixture,
  // then again with smoothed normals and rim chamfers (#181) and with the
  // glasses recessed in bored rims (#182), with the rear screen (ADR-0059),
  // and without a block that was listed twice (#208).
  // Later attachments append parts, so compare the original two modes alone.
  assert.deepEqual(weaponMeshes(ring, weapons.slice(0, 2), v => createHash('sha256').update(v).digest('hex')), [
    '15bb5e6d2039a18dedba541e8926fa03445cc40cf959b93e2434d7773f94f653',
    'e58d42575c2e5fd337b01a3b7f52de78f95589282457d8f8cd1310fd822a4e4e',
  ]);
});

test('both parameter sets compile to WRC1 and preserve morph correspondence', () => {
  assert.deepEqual(fixture(), fixture());
  assert.deepEqual(fixture().muzzle, [4.6, .18, 0]);
  assert.equal(fixture().parts.length, 19);
  for (const attachment of [weapons[1], fixture()]) {
    const {report} = compile({attachment});
    assert.equal(report.parts, attachment.parts.length);
    const [base, active] = weaponMeshes(ring, [weapons[0], attachment], v => v);
    assert.equal(base.length, report.vertices * 7);
    assert.equal(active.length, base.length);
    assert.ok(base.every(Number.isFinite) && active.every(Number.isFinite));
    for (let i = 6; i < base.length; i += 7) assert.equal(base[i], active[i]);
  }
});

test('selecting by name collapses the frame without reordering other assemblies', () => {
  const mode = compose({base: baseNames.filter(name => name !== 'frame'), warps: []});
  const [base, hidden] = weaponMeshes(ring, [weapons[0], mode], v => v);
  const frame = 180 * 7; // one bevel
  for (let i = 0; i < frame; i += 7) assert.deepEqual(hidden.subarray(i, i + 3), hidden.subarray(0, 3));
  assert.ok(hidden.subarray(frame).every((v, i) => v === base[frame + i]));
});

test('invalid dimensions, counts, mounts and assembly references fail before bundling', () => {
  for (const rings of [0, 1.5, 33, 4]) assert.throws(() => brake({...short, rings}), RangeError);
  for (const radius of [0, -1, NaN, Infinity]) assert.throws(() => optic({...small, radius}), RangeError);
  assert.throws(() => optic({...small, mounts: [[3, .2]]}), RangeError);
  assert.throws(() => compose({additions: [{at: [0, NaN, 0], assembly: brake(short)}]}), RangeError);
  for (const base of [['frame'], ['receiver', 'unknown'], ['receiver', 'receiver']])
    assert.throws(() => compose({base}), /base assemblies/);
});

test('the launcher keeps the core, aligns its muzzle with the bore and matches every layout', () => {
  const k = weapons.findIndex(mode => mode.name === 'LAUNCHER');
  const mode = weapons[k];
  assert.ok(k > 1, 'launcher follows the Longrail');
  // Grip, receiver and energy display stay. Rail details collapse.
  const kept = baseNames.filter((_, i) => !mode.omit.includes(i));
  for (const name of ['grip', 'receiver', 'display', 'stock']) assert.ok(kept.includes(name), name);
  for (const name of ['rails', 'lamp', 'fins']) assert.ok(!kept.includes(name), name);
  // The shell is the longest tube. The muzzle sits on its axis, ahead of every part.
  const shell = mode.parts.filter(row => row[0] === 'tube').sort((a, b) => b[6] - a[6])[0];
  assert.deepEqual([shell[3], shell[4]], [mode.muzzle[1], mode.muzzle[2]]);
  assert.deepEqual(mode.muzzle, [4.4, .2, 0]);
  const meshes = weaponMeshes(ring, weapons, v => v);
  const own = meshes[k];
  // Other modes' parts collapse to points, so measure drawn triangles only.
  const drawn = mesh => Array.from({length: mesh.length / 21}, (_, t) => mesh.subarray(t * 21, t * 21 + 21))
    .filter(v => [0, 1, 2].some(j => v[j] !== v[7 + j] || v[j] !== v[14 + j]));
  let front = -Infinity;
  for (const v of drawn(own)) front = Math.max(front, v[0], v[7], v[14]);
  assert.ok(front < mode.muzzle[0] && front > mode.muzzle[0] - .05, 'muzzle just ahead of the bore ' + front);
  for (const mesh of meshes) {
    assert.equal(mesh.length, own.length);
    assert.ok(mesh.every(Number.isFinite));
    for (let i = 6; i < mesh.length; i += 7) assert.equal(mesh[i], own[i]);
  }
  // A distinct silhouette: a wide shell over most of the length, four bands
  // and a hexagonal flare at the muzzle, none of which either rifle has.
  assert.ok(shell[5] >= .5 && shell[6] > 3.5);
  const tubes = mode.parts.filter(row => row[0] === 'tube');
  assert.equal(tubes.filter(row => row[5] === shell[5] + .03 && row[6] === .09).length, 4);
  assert.equal(tubes.filter(row => row[8] === 6 && row[5] > shell[5]).length, 1);
  for (const rifle of weapons.slice(0, 2))
    assert.ok(rifle.parts.every(row => row[0] !== 'tube' || row[5] < .3));
});

test('invalid launcher dimensions fail before bundling', () => {
  const good = {length: 3.7, radius: .5, breech: .75, bands: 4, spacing: .75};
  launcher(good);
  for (const change of [{bands: 0}, {bands: 1.5}, {bands: 33}, {bands: 6}, {breech: .2}, {breech: 2},
    {radius: 0}, {length: NaN}, {spacing: -1}])
    assert.throws(() => launcher({...good, ...change}), RangeError);
});
