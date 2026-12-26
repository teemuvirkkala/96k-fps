// The recipe checker (recipes/, ADR-0108) for the tools: the code that build.rs runs,
// as a Wasm module. The first call builds it, and so does the first one after a
// change to its sources.
import {cachedWasm, rustFiles} from './cached-wasm.mjs';

// JSON text as the checker reads it. It takes no exponents, and whole numbers of up
// to 64 bits: a larger one goes as a fraction, so that a mistake still has a field.
export function recipeText(document) {
  return JSON.stringify(document, (_, v) => typeof v === 'number' && Number.isFinite(v) ? JSON.rawJSON(plain(v)) : v);
}

function plain(n) {
  if (Number.isInteger(n)) return Number.isSafeInteger(n) ? String(n) : BigInt(n) + '.0';
  const [digits, exponent] = String(n).split('e-');
  return exponent ? `${n < 0 ? '-' : ''}0.${'0'.repeat(exponent - 1)}${digits.replace(/[-.]/g, '')}` : digits;
}

// {check, describe} of one loaded module.
export function createChecker(module) {
  const wasm = new WebAssembly.Instance(module).exports;
  // Runs an export on some strings. Returns the parts of its answer.
  const call = (name, texts) => {
    const input = Buffer.concat(texts.flatMap(text => {
      const bytes = Buffer.from(text), length = Buffer.alloc(4);
      length.writeUInt32LE(bytes.length);
      return [length, bytes];
    }));
    const at = wasm.recipes_input(input.length);
    new Uint8Array(wasm.memory.buffer, at, input.length).set(input);
    const length = wasm[name](), parts = [];
    const output = Buffer.from(new Uint8Array(wasm.memory.buffer, wasm.recipes_output(), Math.abs(length)));
    for (let i = 0; i < output.length;) parts.push(output.subarray(i + 4, i += 4 + output.readUInt32LE(i)));
    if (length >= 0) return parts;
    const mistakes = [];
    for (let i = 0; i < parts.length; i += 2) {
      const [, file, field = ''] = /^(.*?)(?:: (.*))?$/s.exec(parts[i]);
      mistakes.push({file, field, message: String(parts[i + 1])});
    }
    throw Object.assign(new Error(mistakes.map(({file, field, message}) => `${file}: ${field && field + ': '}${message}`).join('\n')), {mistakes});
  };
  return {
    // documents: by name without .json, each parsed or as text. Returns the compiled
    // files by name, or throws an error that has all `mistakes`: {file, field, message}.
    check(kind, documents) {
      const parts = call('recipes_check', [kind, ...Object.entries(documents).flatMap(([id, v]) => [id, typeof v === 'string' ? v : recipeText(v)])]);
      const files = {};
      for (let i = 0; i < parts.length; i += 2) files[parts[i]] = parts[i + 1];
      return files;
    },
    // The fields of a kind with their limits and defaults.
    describe: kind => JSON.parse(call('recipes_describe', [kind])[0]),
  };
}

export const recipeChecker = () => createChecker(new WebAssembly.Module(cachedWasm({name: 'recipes', what: 'The recipe checker',
  target: 'target/recipes', options: ['--manifest-path', 'recipes/Cargo.toml'], inputs: ['recipes/Cargo.toml', 'recipes/Cargo.lock', ...rustFiles('recipes/src')]})));

// The plants of a plants.json with their defaults, each with its `words` for
// previewPlant(), and how many pictures the atlas of trees holds.
export function readPlants(document) {
  const files = recipeChecker().check('plants', {plants: document}), {pictures, plants} = JSON.parse(files['plants.json']);
  const words = files['plants.bin'], each = words.length / plants.length;
  return {pictures, plants: plants.map((plant, i) => ({...plant, words: words.subarray(i * each, (i + 1) * each)}))};
}
