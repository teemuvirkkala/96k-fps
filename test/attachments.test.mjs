import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {brake, optic} from '../src/attachments.js';
import {baseNames} from '../src/splitrail.js';
import {weapons, compose} from '../src/weapons.js';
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

test('Longrail retains the original scope axis, muzzle and complete mesh buffers', () => {
  const {parts, muzzle} = weapons[1];
  assert.deepEqual(parts.filter(row => row[1] === 8).map(row => row.slice(2, 5)),
    [[-1.203, 1.25, 0], [2.297, 1.25, 0]]);
  assert.deepEqual(muzzle, [4.8, .18, 0]);
  // Recorded with the deterministic profile from the pre-extraction A fixture.
  assert.deepEqual(weaponMeshes(ring, weapons, v => createHash('sha256').update(v).digest('hex')), [
    'bea65a1036f6b7eb7a829f305084725eb1aba1fc1bab5d1476a33f65aa30da7e',
    '2583ea990303af989e939f3a8722bfc7fddd5d12c17a177a6c783d6aa11fa7ff',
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
