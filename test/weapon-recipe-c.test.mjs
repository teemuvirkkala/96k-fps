import test from 'node:test';
import assert from 'node:assert/strict';
import {compile, MAGIC, OPS, validate, VERSION} from '../bench/weapon-mesh/recipe.mjs';

test('variant C compiles bounded base and Longrail streams', () => {
  const base = compile({includeLongrail: false});
  const full = compile();
  assert.equal(base.report.vertices, 89400);
  assert.equal(full.report.vertices, 95616);
  assert.equal(full.report.parts, 20);
  assert.ok(full.bytes.length < 65536);
  assert.deepEqual([...full.bytes.slice(0, 5)], [...MAGIC, VERSION]);
  assert.equal(validate(full.bytes).vertices, full.report.vertices);
});

test('variant C rejects malformed references and bounded-stream violations', () => {
  const full = compile().bytes;
  const badMagic = full.slice(); badMagic[0] ^= 1;
  assert.throws(() => validate(badMagic), /header/);
  const badOwner = full.slice();
  const part = [...badOwner].findIndex((value, i) => value === OPS.PART && badOwner[i + 1] < 2 && badOwner[i + 4] === OPS.MATERIAL);
  assert.ok(part > 0);
  badOwner[part + 1] = 2;
  assert.throws(() => validate(badOwner), /owner/);
  const badTransform = full.slice();
  const transform = badTransform.indexOf(OPS.TRANSFORM, 8);
  badTransform[transform + 1] = 2;
  assert.throws(() => validate(badTransform), /transform/);
  const body = Uint8Array.from([OPS.REPEAT, 33, 0, 0, 0, 0, 0, 0, OPS.END]);
  const oversized = new Uint8Array(8 + body.length);
  oversized.set(MAGIC); oversized[4] = VERSION; oversized[5] = 8;
  new DataView(oversized.buffer).setUint16(6, body.length, true); oversized.set(body, 8);
  assert.throws(() => validate(oversized), /repeat/);
});
