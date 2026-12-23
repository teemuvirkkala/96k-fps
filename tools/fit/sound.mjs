// Sounds for tools/fit.mjs: running a cue in the game's synth, how two sounds
// differ, and how a cue changes.
import {deflateRawSync} from 'node:zlib';
import {cues, layerRows} from '../../src/sound-cues.js';
import {layerRanges} from '../../src/weapon-data.js';

export const RATE = 16000;
// A recipe is the list of a cue's layers, as in assets/sounds/cues.json. Times and
// pitches change by a share of themselves and are kept to three digits, gain and
// noise by hundredths.
const FIELDS = Object.entries(layerRanges).map(([name, [min, max]]) => ({name, min, max, unit: ['gain', 'noise'].includes(name) ? .01 : 1}));
const NUMBERS = FIELDS.length, ROW = NUMBERS * 4;

// The cue's bytes, seven numbers for each layer, or an error if the synth cannot
// play it.
export function compile(layers) {
  return Buffer.concat(layerRows(layers, 'cue').map(([ms, ...rest]) => {
    const row = Buffer.alloc(ROW);
    row.writeUInt32LE(ms);
    rest.forEach((v, k) => row.writeFloatLE(v, 4 + k * 4));
    return row;
  }));
}

// A cue's rows of LAYERS in src/audio.rs as they lie in Wasm memory: the cue's
// number before each layer.
function encode(bytes, cue) {
  const number = Buffer.alloc(4);
  number.writeUInt32LE(cue);
  return Buffer.concat(Array.from({length: bytes.length / ROW}, (_, i) => [number, bytes.subarray(i * ROW, (i + 1) * ROW)]).flat());
}

// The game's own synth for any cue. It reads its layers from a table in memory, so
// this writes the cue there as number 0, before rows that no cue has: src/audio.rs
// needs no change.
export function createSynth(exports) {
  const memory = () => Buffer.from(exports.memory.buffer), own = Object.values(cues).map(compile), table = Buffer.concat(own.map(encode));
  const at = memory().indexOf(table), unused = encode(Buffer.alloc(table.length / (ROW + 4) * ROW), 0xffff);
  const play = id => {
    const length = exports.cue_len(id);
    return new Float32Array(exports.memory.buffer, exports.synth(id), length).slice();
  };
  const lost = () => new Error('The cues cannot be replaced in the Wasm memory: see createSynth in tools/fit/sound.mjs and LAYERS in src/audio.rs');
  if (at < 0 || memory().indexOf(table, at + 1) >= 0) throw lost();
  const synth = bytes => {
    const rows = encode(bytes, 0);
    memory().set(rows, at);
    memory().set(unused.subarray(rows.length), at + rows.length);
    const pcm = play(0);
    memory().set(table, at);
    return pcm;
  };
  // Each cue must sound the same there as in its own place, or the compiler has
  // worked out something about the table.
  if (!own.every((bytes, id) => Buffer.from(synth(bytes).buffer).equals(Buffer.from(play(id).buffer)))) throw lost();
  return synth;
}

// In place, for a length that is a power of two.
function fourier(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2, turn = -2 * Math.PI / size;
    for (let k = 0; k < half; k++) {
      const c = Math.cos(turn * k), s = Math.sin(turn * k);
      for (let i = k; i < n; i += size) {
        const j = i + half, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c;
        re[j] = re[i] - x; im[j] = im[i] - y;
        re[i] += x; im[i] += y;
      }
    }
  }
}

const LOWEST = 50, BANDS = 24, WINDOWS = [256, 1024];

// The power in each of 24 bands, equally wide to the ear, every `hop` samples.
export function spectrum(pcm, window, hop = window / 2) {
  const frames = Math.max(1, Math.ceil(pcm.length / hop)), power = new Float64Array(frames * BANDS);
  const re = new Float64Array(window), im = new Float64Array(window), bandOf = [];
  for (let k = 1; k < window / 2; k++)
    bandOf[k] = Math.min(BANDS - 1, Math.max(0, Math.floor(BANDS * Math.log(k * RATE / window / LOWEST) / Math.log(RATE / 2 / LOWEST))));
  const bell = Float64Array.from({length: window}, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * (i + .5) / window));
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < window; i++) re[i] = (pcm[f * hop + i] ?? 0) * bell[i];
    im.fill(0);
    fourier(re, im);
    for (let k = 1; k < window / 2; k++) power[f * BANDS + bandOf[k]] += (re[k] ** 2 + im[k] ** 2) / window ** 2;
  }
  return power;
}

const BLOCK = RATE / 100;

// What the comparison needs from a sound: its spectrum over time with a short and a
// long window, and its loudness every 10 ms.
export function describe(pcm) {
  const loudness = Float64Array.from({length: Math.ceil(pcm.length / BLOCK)}, (_, i) => {
    const block = pcm.subarray(i * BLOCK, (i + 1) * BLOCK);
    return Math.sqrt(block.reduce((sum, v) => sum + v * v, 0) / BLOCK);
  });
  return {loudness, spectra: WINDOWS.map(window => spectrum(pcm, window))};
}

// From 0 to 1. The shorter sound goes on in silence.
export function difference(target, other) {
  let apart = 0, sum = 0;
  for (let i = 0; i < Math.max(target.loudness.length, other.loudness.length); i++) {
    const a = target.loudness[i] ?? 0, b = other.loudness[i] ?? 0;
    apart += Math.abs(a - b);
    sum += a + b;
  }
  // How far each band is above 40 dB under the target's peak. What is quieter in both
  // does not count, or a short sound would match any other in all its silence.
  const spectra = target.spectra.map((a, k) => {
    const b = other.spectra[k], floor = 1e-4 * a.reduce((x, y) => Math.max(x, y), 1e-12), above = v => Math.log10(Math.max(1, (v ?? 0) / floor));
    let distance = 0, loudest = 0;
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = above(a[i]), y = above(b[i]);
      distance += Math.abs(x - y);
      loudest += Math.max(x, y);
    }
    return distance / loudest;
  });
  return (apart / (sum || 1) + (spectra[0] + spectra[1]) / 2) / 2;
}

// The packed size of the cue table, with `bytes` for cue `id`.
export function packedSize(id) {
  const own = Object.values(cues).map(compile), slot = Object.keys(cues).indexOf(id);
  return bytes => deflateRawSync(Buffer.concat(own.with(slot, bytes).map(encode)), {level: 9}).length;
}

// One to three changed numbers, in any of the layers. compile() decides whether the
// synth can play it.
export function change(layers, random) {
  layers = layers.map(layer => ({...layer}));
  for (let left = 1 + random.below(3); left; left--) {
    const at = random.below(NUMBERS * layers.length), layer = layers[at / NUMBERS | 0], {name, min, max, unit} = FIELDS[at % NUMBERS], free = random.next() < .1;
    let next;
    if (unit === 1) next = free ? min * (max / min) ** random.next() : layer[name] * Math.exp(random.steps(100) / 100);
    else next = free ? min + (max - min) * random.next() : layer[name] + random.steps(30) * unit;
    next = Math.min(max, Math.max(min, next));
    layer[name] = unit === 1 ? Math.round(+next.toPrecision(3)) : +next.toFixed(2);
  }
  return layers;
}
