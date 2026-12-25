// Reads and checks the plants of assets/plants/plants.json. Host only: src/plant.rs
// gets the table that tools/compile-weapons.mjs makes from them.
import {readFileSync} from 'node:fs';

const FILE = 'assets/plants/plants.json';
export const LAYERS = ['emergent', 'canopy', 'understory', 'floor'];

// Each number of a plant with its lowest and highest value, and a default if it can be left out.
const NUMBERS = {
  height: [.2, 60], trunk: [.005, 3], shaft: [0, 4, 0], stems: [1, 12, 1], spread: [0, 4, 0],
  limbs: [1, 24], from: [0, 1], length: [.1, 25], thick: [.001, 1], low: [-1.5, 1.5], high: [-1.5, 1.5],
  load: [0, 100], leaf: [.02, 8], hang: [0, 1.5, 0], cards: [0, 16, 0], vines: [0, 8, 0], crown: [0, 1, 1],
};
const WHOLE = ['stems', 'limbs', 'cards', 'vines'];

export function readPlants(document) {
  const fail = (where, problem) => { throw new Error(`${FILE}: ${where} ${problem}`); };
  if (document?.version !== 1) fail('version', 'must be 1');
  if (!Array.isArray(document.plants) || !document.plants.length) fail('plants', 'must be a list of plants');
  const seen = new Set();
  let layer = 0;
  return document.plants.map((plant, i) => {
    const {id} = plant ?? {}, within = (name, v, min, max) => {
      if (!Number.isFinite(v) || v < min || v > max) fail(`${id}.${name}`, `is ${JSON.stringify(v)}, must be ${min} to ${max}`);
      return v;
    };
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) fail(`plants[${i}].id`, `is ${JSON.stringify(id)}, must be lowercase letters, digits and -`);
    if (seen.has(id)) fail(id, 'is there twice');
    seen.add(id);
    for (const name of Object.keys(plant)) if (!Object.hasOwn(NUMBERS, name) && !['id', 'layer', 'range', 'roots', 'blade'].includes(name)) fail(`${id}.${name}`, 'is unknown');
    // The game takes the kinds of a layer by their place in the list.
    const at = LAYERS.indexOf(plant.layer);
    if (at < 0) fail(`${id}.layer`, `is ${JSON.stringify(plant.layer)}, must be ${LAYERS.join(', ')}`);
    if (at < layer) fail(`${id}.layer`, `is ${plant.layer}, after a plant of ${LAYERS[layer]}: list them from the top down`);
    layer = at;
    const row = {id, layer: plant.layer, blade: +(plant.blade ?? false)};
    for (const [name, [min, max, otherwise]] of Object.entries(NUMBERS)) {
      const v = Object.hasOwn(plant, name) ? plant[name] : otherwise;
      if (v === undefined) fail(`${id}.${name}`, 'is missing');
      row[name] = within(name, v, min, max);
      if (WHOLE.includes(name) && !Number.isInteger(v)) fail(`${id}.${name}`, `is ${v}, must be a whole number`);
    }
    const list = (name, count, otherwise, max) => {
      const v = plant[name] ?? otherwise;
      if (!Array.isArray(v) || v.length != count) fail(`${id}.${name}`, `must be ${count} numbers`);
      return v.map((n) => within(name, n, 0, max));
    };
    row.range = list('range', 2, undefined, 2);
    row.roots = list('roots', 3, [0, 0, 0], 24);
    if (row.low > row.high) fail(`${id}.low`, 'is over high');
    return row;
  });
}

// The rows of PLANTS in src/plant.rs, whose struct has the same names.
export function plantRows(plants = readPlants(JSON.parse(readFileSync(new URL('../' + FILE, import.meta.url), 'utf8')))) {
  const float = (x) => Number.isInteger(x) ? x + '.' : String(x);
  const count = (layer) => plants.filter((p) => p.layer == layer).length;
  const rows = plants.map(({id, layer, ...row}) => `Species { ${Object.entries(row).map(([name, v]) =>
    `${name}: ${Array.isArray(v) ? `[${v.map(float)}]` : WHOLE.includes(name) ? v : float(v)}`).join(', ')} }`);
  return `pub const SPECIES: [Species; ${plants.length}] = [${rows.join(', ')}];\n` +
    LAYERS.map((layer) => `pub const ${layer.toUpperCase()}: usize = ${plants.findIndex((p) => p.layer == layer)};\n`).join('') +
    `pub const PALMS: usize = ${count('understory')};\n`;
}
