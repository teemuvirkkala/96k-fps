const exportsOf = instance => instance.exports ?? instance;

// The preview exports of src/applications/game/preview.rs: raw bytes in, texels and vertices out.
export function createPreviewWasm(instance) {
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
    if (status !== 0) throw Object.assign(new Error(`material preview failed with status ${status}`),
      {status, instruction: wasm.preview_fault_instruction(), operand: wasm.preview_fault_operand()});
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
    if (count < 0) throw Object.assign(new Error(`weapon preview failed with status ${count}`), {status: count});
    const pointer = wasm.preview_weapon_output();
    const stride = wasm.preview_weapon_stride();
    const vertices = new Float32Array(wasm.memory.buffer, pointer, count * stride).slice();
    return {vertices, count, stride, compiledBytes: length};
  }

  // bytes: a record of src/maps.rs. state: its place in STATES. Returns the
  // vertices about each part's own origin, and per part 16 numbers: the columns
  // of its transform, its first vertex, vertices, glow and redness.
  function previewEnemy(bytes, state = 0) {
    const length = stage(bytes);
    const parts = wasm.preview_enemy(length, state);
    if (parts < 0) throw Object.assign(new Error(`enemy preview failed with status ${parts}`), {status: parts});
    const rows = new Float32Array(wasm.memory.buffer, wasm.preview_enemy_rows(), parts * 16).slice();
    const count = rows.at(-4) + rows.at(-3), stride = wasm.preview_enemy_stride();
    const vertices = new Float32Array(wasm.memory.buffer, wasm.preview_enemy_output(), count * stride).slice();
    return {vertices, count, stride, rows, compiledBytes: length};
  }

  // stream: a mesh as src/mesh_source.rs compiles it.
  function previewMesh(stream) {
    const length = stage(stream);
    const count = wasm.preview_mesh(length);
    if (count < 0) throw Object.assign(new Error(`mesh preview failed with status ${count}`), {status: count});
    const stride = wasm.preview_mesh_stride();
    return {vertices: new Float32Array(wasm.memory.buffer, wasm.preview_mesh_output(), count * stride).slice(), count, stride, compiledBytes: length};
  }

  // records: structural records of 17 numbers each, one after the other, as
  // build.rs writes them to <id>.parts. meshes: the streams that the records of
  // meshes number. Each goes right after its record, behind its length.
  function previewMap(records, meshes = new Map()) {
    const bytes = [];
    for (let at = 0; at < records.length; at += 17) {
      const record = records.slice(at, at + 17), stream = record[0] === 7 ? meshes.get(record[8]) ?? [] : undefined;
      bytes.push(...new Uint8Array(Int16Array.from(record).buffer), ...stream ? [stream.length & 255, stream.length >> 8, ...Uint8Array.from(stream)] : []);
    }
    const length = stage(new Uint8Array(bytes));
    const count = wasm.preview_map(length);
    if (count < 0) throw Object.assign(new Error(`map preview failed with status ${count}`), {status: count});
    const stride = wasm.preview_map_stride();
    return {vertices: new Float32Array(wasm.memory.buffer, wasm.preview_map_output(), count * stride).slice(), count, stride};
  }

  // words: the plant's bytes from readPlants() of tools/recipes.mjs. place: its place
  // in the recipes, which seeds it. Returns the model as src/applications/game/plant.rs describes it, or
  // nothing if it needs more room than the game has for all plants. Load the module
  // again then.
  function previewPlant(words, place, {PTR_MODELS, PTR_MODEL_INDICES, PTR_MODEL_TABLE}) {
    try {
      const status = wasm.preview_plant(stage(words), place);
      if (status < 0) throw Object.assign(new Error(`plant preview failed with status ${status}`), {status});
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) return;
      throw error;
    }
    const {buffer} = wasm.memory, [first, count, height, ball, pulse, side, crown] = new Float32Array(buffer, wasm.ptr(PTR_MODEL_TABLE), 7);
    return {corners: new Float32Array(buffer, wasm.ptr(PTR_MODELS), wasm.island_count(1) * 12).slice(),
      triangles: new Uint16Array(buffer, wasm.ptr(PTR_MODEL_INDICES) + first * 2, count).slice(), height, ball, pulse, side, crown};
  }

  return {previewMaterial, previewWeapon, previewEnemy, previewMesh, previewMap, previewPlant};
}
