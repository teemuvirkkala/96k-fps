import {compileWeapons} from './compile-weapons.mjs';

const exportsOf = instance => instance.exports ?? instance;

export function createPreviewApi(instance) {
  const wasm = exportsOf(instance);
  const stageCapacity = wasm.preview_stage_capacity();
  const stagePointer = wasm.preview_stage_ptr();
  const omitCapacity = wasm.preview_omit_capacity();
  const omitPointer = wasm.preview_omit_ptr();

  function stage(bytes) {
    const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (input.byteLength > stageCapacity) throw new RangeError(`preview input is ${input.byteLength} bytes; capacity is ${stageCapacity}`);
    // Refresh the view after any call that could have grown Wasm memory.
    new Uint8Array(wasm.memory.buffer, stagePointer, input.byteLength).set(input);
    return input.byteLength;
  }

  function previewMaterial(bytes, slot = 0) {
    const length = stage(bytes);
    const status = wasm.preview_material(slot, length);
    if (status !== 0) throw new Error(`material preview failed with status ${status}`);
    const width = wasm.preview_material_width();
    const height = wasm.preview_material_height();
    const copyChannel = channel => {
      const pointer = wasm.preview_material_output_for(slot, channel);
      return new Uint8Array(wasm.memory.buffer, pointer, width * height * 4).slice();
    };
    return {width, height, albedo: copyChannel(0), normalMetalEmission: copyChannel(1), compiledBytes: length};
  }

  function previewWeapon(bytes, slot = 0, omitted = []) {
    const length = stage(bytes);
    if (omitted.length > omitCapacity) throw new RangeError(`too many omitted ranges: ${omitted.length}`);
    const ranges = new Uint32Array(wasm.memory.buffer, omitPointer, omitCapacity * 3);
    for (let i = 0; i < omitted.length; i++) {
      const [owner, start, end] = omitted[i];
      ranges.set([owner, start, end], i * 3);
    }
    const count = wasm.preview_weapon(slot, length, omitted.length);
    if (count < 0) throw new Error(`weapon preview failed with status ${count}`);
    const pointer = wasm.preview_weapon_output();
    const stride = wasm.preview_weapon_stride();
    const vertices = new Float32Array(wasm.memory.buffer, pointer, count * stride).slice();
    return {vertices, count, stride, compiledBytes: length};
  }

  function previewCompiledWeapon(source, slot = 0) {
    const files = compileWeapons(source);
    const metadata = JSON.parse(files['weapons-preview.json']);
    const result = previewWeapon(files['weapons.bin'], slot, metadata.omitted);
    return {...result, recipe: files['weapons.bin'], mode: files['weapons.json']};
  }

  return {previewMaterial, previewWeapon, previewCompiledWeapon};
}
