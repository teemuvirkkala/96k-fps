// Sounds for tools/fit.mjs: running a cue in the game's synth, how two sounds
// differ, and how a cue changes.
import {readFileSync} from 'node:fs';
import {deflateRawSync} from 'node:zlib';
import {CUE, KINDS, cueRows} from '../../src/modules/audio/cues.js';
import {cues} from '../../src/applications/game/sound-cues.js';
import {readLayout} from '../layout.mjs';

export const RATE = readLayout(readFileSync(new URL('../../src/layout.rs', import.meta.url), 'utf8')).CUE_RATE;

const floats = rows => Buffer.from(Float32Array.from(rows.flat()).buffer);
// The rows of CUES and LAYERS in src/modules/audio/synth.rs for whole cues in this order, as
// they lie in Wasm memory.
const tables = list => [floats(list.map(({cue}) => cue)), floats(list.flatMap(({layers}, id) => layers.map(row => [id, ...row])))];
const own = Object.entries(cues).map(([id, cue]) => cueRows(cue, id));
const HEAD = own[0].cue.length * 4, ROW = (own[0].layers[0].length + 1) * 4;

// The cue's bytes, its row of CUES and then its layers as cue 0, or an error if the
// synth cannot play it. A recipe is a cue as in assets/sounds/cues.json.
export const compile = cue => Buffer.concat(tables([cueRows(cue, 'cue')]));

// The game's own synth for any cue. It reads its cues from two tables in memory, so
// this writes the cue there as number 0, before layers that no cue has:
// src/modules/audio/synth.rs needs no change.
export function createSynth(exports) {
  const memory = () => Buffer.from(exports.memory.buffer), [heads, layers] = tables(own), places = [heads, layers].map(table => memory().indexOf(table));
  const unused = floats(Array.from({length: layers.length / ROW}, () => [0xffff, ...Array(ROW / 4 - 1).fill(0)]));
  const play = id => {
    const length = exports.cue_len(id);
    return new Float32Array(exports.memory.buffer, exports.synth(id), length).slice();
  };
  const lost = () => new Error('The cues cannot be replaced in the Wasm memory: see createSynth in tools/fit/sound.mjs and CUES and LAYERS in src/modules/audio/synth.rs');
  if (places.some((at, k) => at < 0 || memory().indexOf([heads, layers][k], at + 1) >= 0)) throw lost();
  const synth = bytes => {
    const rows = bytes.subarray(HEAD);
    memory().set(bytes.subarray(0, HEAD), places[0]);
    memory().set(rows, places[1]);
    memory().set(unused.subarray(rows.length), places[1] + rows.length);
    const pcm = play(0);
    memory().set(heads, places[0]);
    memory().set(layers, places[1]);
    return pcm;
  };
  // Each cue must sound the same there as in its own place, or the compiler has
  // worked out something about the tables.
  if (!own.every((rows, id) => Buffer.from(synth(Buffer.concat(tables([rows]))).buffer).equals(Buffer.from(play(id).buffer)))) throw lost();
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

const LOWEST = 50, BANDS = 24, WINDOWS = [512, 2048];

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

// The packed size of both tables, with `bytes` for cue `id`.
export function packedSize(id) {
  const slot = Object.keys(cues).indexOf(id), before = own.slice(0, slot), after = own.slice(slot + 1);
  const [heads, layers] = [before, after].map(tables).reduce((a, b) => [[a[0], b[0]], [a[1], b[1]]]);
  return bytes => deflateRawSync(Buffer.concat([heads[0], bytes.subarray(0, HEAD), heads[1], layers[0], bytes.subarray(HEAD), layers[1]]), {level: 9}).length;
}

// The size of one step for the numbers that do not change by a share of themselves.
const STEPS = {gain: .01, drive: .05, echo: .01, noise: .01, bright: .01, count: 1, at: 5, low: 50};

// One to three changed numbers of those that the cue names: its own or a layer's.
// The rest keeps its kind and its order. compile() decides whether the synth can
// play it.
export function change(cue, random) {
  cue = {...cue, layers: cue.layers.map(layer => ({...layer}))};
  const numbers = [cue, ...cue.layers].flatMap(owner => Object.entries(owner.kind ? KINDS[owner.kind] : CUE).filter(([name]) => Object.hasOwn(owner, name)).map(([name, range]) => [owner, name, range]));
  for (let left = 1 + random.below(3); left; left--) {
    const [owner, name, [min, max]] = random.pick(numbers), step = STEPS[name], free = random.next() < .1;
    let next;
    if (step) next = free ? min + (max - min) * random.next() : owner[name] + random.steps(30) * step;
    else next = free ? min * (max / min) ** random.next() : owner[name] * Math.exp(random.steps(100) / 100);
    next = Math.min(max, Math.max(min, next));
    owner[name] = step ? +(Math.round(next / step) * step).toFixed(2) : Math.round(+next.toPrecision(3));
  }
  return cue;
}
