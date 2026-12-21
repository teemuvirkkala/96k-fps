import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog} from '../src/weapon-catalog.js';
import {compileWeapons} from '../tools/compile-weapons.mjs';
import {createPreviewApi} from '../tools/preview-api.mjs';

test('preview compiler metadata keeps mode ordering and omitted ranges', () => {
  const files = compileWeapons(catalog());
  const metadata = JSON.parse(files['weapons-preview.json']);
  const modes = JSON.parse(files['weapons.json']);
  assert.equal(metadata.slots, modes.length);
  assert.ok(metadata.vertices > 0);
  assert.ok(files['weapons.bin'].length > 8);
  assert.ok(metadata.omitted.every(range => range.length === 3 && range[0] < metadata.slots));
});

test('adapter stages compiled bytes and copies outputs before scratch reuse', () => {
  const memory = new WebAssembly.Memory({initial: 3});
  const exports = {
    memory,
    preview_stage_capacity: () => 65536,
    preview_stage_ptr: () => 0,
    preview_omit_capacity: () => 512,
    preview_omit_ptr: () => 65536,
    preview_weapon: (_slot, length, omitCount) => {
      assert.ok(length > 8);
      assert.ok(omitCount >= 0);
      new Float32Array(memory.buffer, 131072, 21).set(Array.from({length: 21}, (_, i) => i));
      return 3;
    },
    preview_weapon_output: () => 131072,
    preview_weapon_stride: () => 7,
  };
  const api = createPreviewApi({exports});
  const result = api.previewCompiledWeapon(catalog(), 0);
  assert.equal(result.count, 3);
  assert.equal(result.stride, 7);
  assert.deepEqual([...result.vertices], Array.from({length: 21}, (_, i) => i));
  assert.ok(result.recipe.length > 8);
});
