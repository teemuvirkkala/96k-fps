// Checks an application's cues and compiles them for synth.rs beside it. Host only:
// the page gets the tables. test/voices.test.mjs has a small example.
const LONGEST = 6000;
export const MAX_LAYERS = 12, ID = /^[a-z][a-z0-9_-]*$/;

// Each field with its lowest and highest value, and a default if it can be left
// out. The synth's buffer holds the longest cue at 32 kHz.
const time = [20, LONGEST], at = [0, LONGEST, 0], gain = [.01, 4];
export const CUE = {ms: time, gain: [.01, 1], drive: [0, 8, 0], echo: [0, 1, 0], tail: [100, 4000, 1000]};
export const KINDS = {
  slide: {at, ms: time, from: [20, 7900], to: [20, 7900], attack: [1, LONGEST], release: [1, LONGEST], gain, noise: [0, 1]},
  noise: {at, from: [100, 10000], to: [100, 10000], drop: time, decay: time, low: [0, 8000, 0], gain},
  thump: {at, from: [20, 2000], to: [20, 2000], drop: time, decay: time, gain},
  ring: {at, hz: [40, 8000], count: [1, 10], decay: time, bright: [.3, 1], gain},
};
export const WHOLE = ['ms', 'at', 'count'];
// The rows of LAYERS in synth.rs after the cue and the kind.
const ROWS = {
  slide: l => [l.at, l.gain, l.from, l.to, l.release, l.ms, l.attack, l.noise],
  noise: l => [l.at, l.gain, l.from, l.to, l.decay, l.drop, l.low, 0],
  thump: l => [l.at, l.gain, l.from, l.to, l.decay, l.drop, 0, 0],
  ring: l => [l.at, l.gain, l.hz, l.count, l.decay, 0, l.bright, 0],
};

// The object with its defaults. `fail` takes the field and the problem, and
// `others` are fields that something else checks.
function readFields(value, fields, others, fail) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('', 'must be an object');
  for (const name of Object.keys(value)) if (!Object.hasOwn(fields, name) && !others.includes(name)) fail(name, 'is unknown');
  for (const name of others) if (!Object.hasOwn(value, name)) fail(name, 'is missing');
  const read = {};
  for (const [name, [min, max, otherwise]] of Object.entries(fields)) {
    const v = Object.hasOwn(value, name) ? value[name] : otherwise;
    if (v === undefined) fail(name, 'is missing');
    if (!Number.isFinite(v) || v < min || v > max) fail(name, `is ${JSON.stringify(v)}, must be ${min} to ${max}`);
    if (WHOLE.includes(name) && !Number.isInteger(v)) fail(name, `is ${v}, must be a whole number`);
    read[name] = v;
  }
  return read;
}

// A cue as numbers for synth.rs: {cue: its row of CUES, layers: its rows of
// LAYERS without the cue's number}. `path` is what a mistake is called by.
export function cueRows({id, ...source}, path) {
  const fail = (field, problem) => { throw new Error(`${path}: ${field ? field + ' ' : ''}${problem}`); };
  const cue = readFields(source, CUE, ['layers'], fail), {layers} = source;
  if (!Array.isArray(layers) || !layers.length || layers.length > MAX_LAYERS) fail('layers', `must be a list of 1 to ${MAX_LAYERS}`);
  return {cue: Object.values(cue), layers: layers.map((source, i) => {
    const wrong = (name, problem) => fail(`layers[${i}]${name && '.' + name}`, problem), kind = source?.kind;
    if (!Object.hasOwn(KINDS, kind)) wrong('kind', `is ${JSON.stringify(kind)}, must be ${Object.keys(KINDS).join(', ')}`);
    const layer = readFields(source, KINDS[kind], ['kind'], wrong);
    if (layer.at >= cue.ms) wrong('at', `is ${layer.at}, not before the cue's end at ${cue.ms} ms`);
    if (kind === 'slide') {
      if (layer.at + layer.ms > cue.ms) wrong('ms', `is ${layer.ms}, past the cue's end at ${cue.ms} ms`);
      for (const name of ['attack', 'release']) if (layer[name] > layer.ms) wrong(name, `is ${layer[name]}, longer than its layer of ${layer.ms} ms`);
    }
    return [Object.keys(KINDS).indexOf(kind), ...ROWS[kind](layer)];
  })};
}

// The cues of a document by their ids, in its order, which numbers them. `file` is
// what a mistake is called by.
export function readCues(document, file) {
  const fail = (field, problem) => { throw new Error(`${file}: ${field ? field + ' ' : ''}${problem}`); };
  readFields(document, {}, ['version', 'cues'], fail);
  if (document.version !== 1) fail('version', 'must be 1');
  if (!Array.isArray(document.cues) || !document.cues.length) fail('cues', 'must be a list of cues');
  const cues = {};
  for (const [i, cue] of document.cues.entries()) {
    const id = cue?.id;
    if (typeof id !== 'string' || !ID.test(id)) fail(`cues[${i}].id`, `is ${JSON.stringify(id)}, must be lowercase letters, digits, _ and -, starting with a letter`);
    if (Object.hasOwn(cues, id)) fail(`cues[${i}].id`, `is ${JSON.stringify(id)}, which an earlier cue has`);
    cueRows(cue, `${file}: ${id}`);
    cues[id] = cue;
  }
  return cues;
}

// The file cues.rs, which synth.rs includes: the tables of such cues.
export function compileCues(cues) {
  const rows = Object.entries(cues).map(([id, cue]) => cueRows(cue, id)), float = x => Number.isInteger(x) ? x + '.' : String(x);
  const table = (name, rows) => `const ${name}: [[f32; ${rows[0].length}]; ${rows.length}] = [${rows.map(row => `[${row.map(float)}]`)}];\n`;
  return table('CUES', rows.map(({cue}) => cue)) + table('LAYERS', rows.flatMap(({layers}, id) => layers.map(row => [id, ...row])));
}
