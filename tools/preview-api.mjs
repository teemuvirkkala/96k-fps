import {compileWeapons} from './compile-weapons.mjs';
import {createPreviewWasm} from './preview-wasm.mjs';

export function createPreviewApi(instance) {
  const api = createPreviewWasm(instance);

  function previewCompiledWeapon(source, slot = 0) {
    const files = compileWeapons(source);
    const metadata = JSON.parse(files['weapons-preview.json']);
    const result = api.previewWeapon(files['weapons.bin'], slot, metadata.omitted);
    return {...result, recipe: files['weapons.bin'], mode: files['weapons.json']};
  }

  return {...api, previewCompiledWeapon};
}
