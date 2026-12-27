import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, statSync} from 'node:fs';
import {deflateRawSync} from 'node:zlib';
import {MODELS, pack, readSettings} from '../tools/cm/pack.mjs';
import {NEEDS} from '../tools/modules.mjs';
import {attribute, functionLabel, share} from '../tools/system-size.mjs';

test('production system estimates reconcile with the page and spec', () => {
  const report = JSON.parse(readFileSync(new URL('../target/system-size.json', import.meta.url)));
  const spec = readFileSync(new URL('../docs/spec/concept.md', import.meta.url), 'utf8');
  const budget = spec.split('## Rough budget')[1].split('**Total**')[0];
  const ranges = [...budget.replaceAll('**', '').matchAll(/\| (\d+)–(\d+) \|/g)].map(m => [+m[1], +m[2]]);
  assert.deepEqual(report.systems.map(s => [s.minKiB, s.maxKiB]), ranges);
  assert.equal(report.bytes, statSync(new URL('../dist/index.html', import.meta.url)).size);
  assert.equal(report.remaining + report.bytes, 96 * 1024);
  assert.equal(report.systems.reduce((sum, s) => sum + s.bytes, 0), report.bytes);
  // Whose the bytes are (#339, #380): each part is in one of the sums, and the game has every module.
  const sums = Object.fromEntries(Object.keys(report.owners).map((owner) => [owner, 0]));
  assert.deepEqual(Object.keys(sums), ['core', ...Object.keys(NEEDS), 'module', 'game']);
  for (const [part, size] of report.systems.flatMap(s => Object.entries(s.details))) sums[report.parts[part] == 'mixed' ? 'game' : report.parts[part]] += size;
  assert.deepEqual(report.owners, sums);
  for (const [owner, size] of Object.entries(sums)) assert(size > 0, owner);
  for (const row of report.systems) {
    assert.equal(Object.values(row.details).reduce((a, b) => a + b), row.bytes);
    assert(row.bytes > 0, row.name);
  }
  // Inlined into the clock's function, they would count as shared code (tools/wasm.mjs).
  assert(report.systems.find(s => s.name === 'Meshes').details['Plant models'] > 3000);
});

test('one compressed stream charges both owners and checks the raw bytes', async () => {
  const raw = Buffer.from('a'.repeat(1000) + 'b'.repeat(1000));
  const packed = deflateRawSync(raw);
  const owners = Array(2000).fill('a').fill('b', 1000);
  const counts = await attribute(packed, raw, owners);
  assert(counts.get('a') > 0 && counts.get('b') > 0);
  assert.equal(counts.get('a') + counts.get('b'), packed.length);
  await assert.rejects(attribute(packed, Buffer.alloc(raw.length), owners), /Payload mismatch/);
});

test('a context-mixing stream is shared out to the last byte', () => {
  const data = Buffer.from('a'.repeat(1000) + Array.from({length: 1000}, (_, i) => String.fromCharCode(33 + i * i % 89)).join(''));
  const settings = readSettings()[MODELS].js, packed = pack(data, settings).length;
  const counts = share(data, Array(2000).fill('plain').fill('varied', 1000), packed, settings);
  assert(counts.get('plain') > 0 && counts.get('varied') > counts.get('plain'));
  assert.equal(counts.get('plain') + counts.get('varied'), packed);
});

test('specific Wasm names take priority over broader categories', () => {
  assert.equal(functionLabel('game11weapon_mesh4walk'), 'Weapon meshes');
  assert.equal(functionLabel('game5store9Collision5clear'), 'Level state');
  assert.equal(functionLabel('weapon_update'), 'Gameplay');
  assert.equal(functionLabel('game5plantNtB2_6Models4tube'), 'Plant models');
  assert.equal(functionLabel('game6islandNtB2_6Island4grow'), 'Island');
  assert.equal(functionLabel('_RNvNtCsgeXg5kaBmzg_4game6encode6blocks'), 'Texture encoder');
  assert.equal(functionLabel('_RNvNtCsgeXg5kaBmzg_4game5synth7samples'), 'Synth and cues');
  assert.equal(functionLabel('_RNvCsgeXg5kaBmzg_4game10advance_to'), 'Start, tick and frame');
  // The core page's crate has another name.
  assert.equal(functionLabel('_RNvCsgeXg5kaBmzg_9core_page10advance_to'), 'Start, tick and frame');
  assert.equal(functionLabel('_RNvNtCsgeXg5kaBmzg_9core_page6encode6blocks'), 'Texture encoder');
  assert.throws(() => functionLabel('_RNvCsgeXg5kaBmzg_9core_page4rain'), /No rule for the Wasm function/);
  // The level module's own tick, and its state in the names of other modules.
  assert.equal(functionLabel('_RNvMs_NtCsgeXg5kaBmzg_4game5stateNtB4_4Core4step'), 'Level state');
  assert.equal(functionLabel('_RNvMNtCsgeXg5kaBmzg_4game9collisionNtB4_5state4Core5slide'), 'Collision');
  assert.equal(functionLabel('_RNvYNtNtCsgeXg5kaBmzg_4game5store4MeshNtNtB6_6shapes6Shapes5sweepB6_'), 'Building shapes');
  // What the core builds into the level's mesh is the core's.
  assert.equal(functionLabel('_RNvYNtNtCsgeXg5kaBmzg_4game5store4MeshNtNtB6_8geometry9Triangles4quadB6_'), 'Boxes and quads');
  assert.equal(functionLabel('_RNvMNtCsaO6xIkBKQcg_9core_page8geometryNtB2_6Cuboid6vertex'), 'Boxes and quads');
});

test('a Wasm function that no rule knows stops the report', () => {
  for (const name of ['fresh_export', '_RNvNtCsgeXg5kaBmzg_4game7weather4rain', '_RNvCsgeXg5kaBmzg_4game4rain',
    // A function of Rust's library, made for a module without a rule.
    '_RINvMsm_NtCsaLlAxGApxxT_4core5arrayAjj3_3mapNCNvNtCsgeXg5kaBmzg_4game7weather4rain0lEBM_'])
    assert.throws(() => functionLabel(name), new RegExp(`No rule for the Wasm function ${name}`));
  assert.equal(functionLabel('_RNvMs0_NtCsaLlAxGApxxT_4core3numl10rem_euclid'), 'Shared code');
});
