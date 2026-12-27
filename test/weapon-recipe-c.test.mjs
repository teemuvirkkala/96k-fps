import test from 'node:test';
import assert from 'node:assert/strict';
import {compile} from '../bench/weapon-mesh/recipe.mjs';

// src/applications/game/tests/weapon_mesh.rs checks that Rust refuses broken streams.
test('variant C compiles base and Longrail streams', () => {
  const base = compile({includeLongrail: false});
  const full = compile();
  assert.equal(base.report.vertices, 89556);
  assert.equal(full.report.vertices, 95772);
  assert.equal(full.report.parts, 20);
  assert.ok(base.bytes.length < full.bytes.length && full.bytes.length < 65536);
});
