import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {catalog} from '../src/applications/game/weapon-catalog.js';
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

// The page trusts its embedded recipe and skips the generator's checks
// (ADR-0067). The preview feature keeps them.
test('the page draws the same meshes as a generator that checks its recipe', () => {
  const target = 'target/preview-api';
  execFileSync('cargo', ['build', '--locked', '--release', '--quiet', '--features', 'preview-api', '--target-dir', target], {stdio: 'inherit'});
  const load = file => new WebAssembly.Instance(new WebAssembly.Module(readFileSync(file))).exports;
  const page = load('dist/game.wasm'), checked = load(target + '/wasm32-unknown-unknown/release/game.wasm');
  const files = compileWeapons(), {slots, vertices} = JSON.parse(files['weapons-preview.json']);
  const mesh = (e, slot) => {
    assert.equal(e.weapon_generate(slot), vertices);
    return Buffer.from(e.memory.buffer, e.weapon_ptr(), vertices * 28);
  };
  for (let slot = 0; slot < slots; slot++) assert.ok(mesh(page, slot).equals(mesh(checked, slot)), 'slot ' + slot);
  // The second build does check: it refuses a recipe cut short.
  const {previewWeapon, previewMaterial} = createPreviewApi(checked);
  assert.equal(previewWeapon(files['weapons.bin']).count, vertices);
  assert.throws(() => previewWeapon(files['weapons.bin'].slice(0, -1)), /status -5/);

  // The page drops the operators that no material uses (#268), the preview none:
  // CELLS ids into COLOR from black to white, then a flat NORMAL.
  const {albedo: ids} = previewMaterial([2, 0, 5, 2, 9, 8, 0, 0, 0, 0, 255, 255, 255, 13, 0, 0, 0]);
  const shades = new Set(ids.filter((_, i) => i % 4 === 0));
  assert.ok(shades.size > 15 && shades.size <= 25, shades.size + ' shades from 5 by 5 cells');

  // The sample in docs/wasm-preview.md: a material that draws in register 0, and a weapon.
  const out = mkdtempSync(join(tmpdir(), 'preview-'));
  try {
    execFileSync('node', ['tools/preview-sample.mjs', target + '/wasm32-unknown-unknown/release/game.wasm', out], {stdio: 'ignore'});
    const {material, weapon} = JSON.parse(readFileSync(join(out, 'preview.json')));
    assert.equal(weapon.count, vertices);
    const albedo = readFileSync(join(out, 'material-albedo.rgba'));
    assert.equal(albedo.length, material.width * material.height * 4);
    // Seams are the first COLOR colour (84, 98, 116), plates the second.
    assert.deepEqual([...albedo.subarray(0, 3)], [84, 98, 116]);
    const plate = (material.height / 4 * material.width + material.width / 4) * 4;
    assert.deepEqual([...albedo.subarray(plate, plate + 3)], [132, 148, 166]);
  } finally {
    rmSync(out, {recursive: true});
  }
});
