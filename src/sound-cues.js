// Reads and checks the sound effects of assets/sounds/cues.json. Host only: the
// page gets the table that tools/compile-weapons.mjs makes from them.
import {readFileSync} from 'node:fs';
import {layerRanges} from './weapon-data.js';

const FILE = 'assets/sounds/cues.json', MAX_LAYERS = 4;

// `fail` takes the field and the problem.
function checkFields(value, names, fail) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('', 'must be an object');
  for (const name of names) if (!Object.hasOwn(value, name)) fail(name, 'is missing');
  for (const name of Object.keys(value)) if (!names.includes(name)) fail(name, 'is unknown');
}

// The layers of one cue as rows of numbers, or an error if the synth cannot play
// them. `cue` is what a mistake is called by.
export function layerRows(layers, cue) {
  const fail = (field, problem) => { throw new Error(`${cue}: ${field} ${problem}`); };
  if (!Array.isArray(layers) || !layers.length || layers.length > MAX_LAYERS) fail('layers', `must be a list of 1 to ${MAX_LAYERS}`);
  const rows = layers.map((layer, i) => {
    const wrong = (name, problem) => fail(`layers[${i}]${name && '.' + name}`, problem);
    checkFields(layer, Object.keys(layerRanges), wrong);
    for (const [name, [min, max]] of Object.entries(layerRanges))
      if (!Number.isFinite(layer[name]) || layer[name] < min || layer[name] > max) wrong(name, `is ${JSON.stringify(layer[name])}, must be ${min} to ${max}`);
    if (!Number.isInteger(layer.ms)) wrong('ms', `is ${layer.ms}, must be a whole number`);
    for (const name of ['attack', 'release']) if (layer[name] > layer.ms) wrong(name, `is ${layer[name]}, longer than its layer of ${layer.ms} ms`);
    return Object.keys(layerRanges).map(name => layer[name]);
  });
  // No layer is louder than its gain, so this keeps their sum within -1 and 1.
  const gain = layers.reduce((sum, layer) => sum + layer.gain, 0);
  if (gain > 1 + 1e-9) fail('layers.gain', `adds up to ${+gain.toFixed(4)}, must be at most 1 in all`);
  return rows;
}

// The layers of each cue by its id, in the order of the file, which numbers them.
export function readCues(document) {
  const fail = (field, problem) => { throw new Error(`${FILE}: ${field ? field + ' ' : ''}${problem}`); };
  checkFields(document, ['version', 'cues'], fail);
  if (document.version !== 1) fail('version', 'must be 1');
  if (!Array.isArray(document.cues) || !document.cues.length) fail('cues', 'must be a list of cues');
  const cues = {};
  for (const [i, cue] of document.cues.entries()) {
    const id = cue?.id;
    if (typeof id !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(id)) fail(`cues[${i}].id`, `is ${JSON.stringify(id)}, must be lowercase letters, digits, _ and -, starting with a letter`);
    checkFields(cue, ['id', 'layers'], (field, problem) => fail(`${id}: ${field}`, problem));
    if (Object.hasOwn(cues, id)) fail(`cues[${i}].id`, `is ${JSON.stringify(id)}, which an earlier cue has`);
    layerRows(cue.layers, `${FILE}: ${id}`);
    cues[id] = cue.layers;
  }
  return cues;
}

function readDocument() {
  try {
    return JSON.parse(readFileSync(new URL('../' + FILE, import.meta.url), 'utf8'));
  } catch (error) {
    throw new Error(`${FILE}: ${error.message}`, {cause: error});
  }
}

export const cues = readCues(readDocument());
