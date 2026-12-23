// Sounds for tools/fit.mjs: running a cue in the game's synth, how two sounds
// differ, and how a cue changes.
import {deflateRawSync} from 'node:zlib';
import {cues} from '../../src/weapon-data.js';

export const RATE = 16000;
const LONGEST = 12000; // ms, the synth's buffer.
// As src/weapon-data.js lists them. Times and pitches change by a share of
// themselves and are kept to three digits, gain and noise by hundredths.
export const FIELDS = [
  {name: 'duration', min: 20, max: LONGEST, unit: 1},
  {name: 'start', min: 20, max: 7900, unit: 1},
  {name: 'end', min: 20, max: 7900, unit: 1},
  {name: 'attack', min: 1, max: LONGEST, unit: 1},
  {name: 'release', min: 1, max: LONGEST, unit: 1},
  {name: 'gain', min: .01, max: 1, unit: .01},
  {name: 'noise', min: 0, max: 1, unit: .01},
];

const NUMBERS = FIELDS.length, ROW = NUMBERS * 4;

// A row of CUES in src/audio.rs as it lies in Wasm memory.
function encode(cue) {
  const row = Buffer.alloc(ROW);
  row.writeUInt32LE(cue[0]);
  cue.slice(1).forEach((v, k) => row.writeFloatLE(v, 4 + k * 4));
  return row;
}

// The cue's bytes, or an error if the synth cannot play it.
export function compile(cue) {
  if (!Array.isArray(cue) || cue.length !== NUMBERS) throw new Error(`cue: must be ${NUMBERS} numbers: ${FIELDS.map(({name}) => name).join(', ')}`);
  FIELDS.forEach(({name, min, max}, k) => {
    if (!Number.isFinite(cue[k]) || cue[k] < min || cue[k] > max) throw new Error(`cue: ${name} is ${JSON.stringify(cue[k])}, must be ${min} to ${max}`);
  });
  if (!Number.isInteger(cue[0])) throw new Error(`cue: duration is ${cue[0]}, must be a whole number`);
  for (const k of [3, 4]) if (cue[k] > cue[0]) throw new Error(`cue: ${FIELDS[k].name} is ${cue[k]}, longer than the duration ${cue[0]}`);
  return encode(cue);
}

// Attacks under 10 ms sweep fast at first (src/audio.rs).
const fast = cue => cue[3] < 10;

// The game's own synth for any cue. It reads its cues from a table in memory, so
// this writes the cue over one of them there: src/audio.rs needs no change. The
// compiler has worked out for each place in the table whether its attack is fast,
// so a cue goes where one of its own kind was.
export function createSynth(exports) {
  const memory = () => Buffer.from(exports.memory.buffer), own = Object.values(cues), table = Buffer.concat(own.map(encode));
  const at = memory().indexOf(table), places = [true, false].map(kind => own.findIndex(cue => fast(cue) === kind));
  const play = id => {
    const length = exports.cue_len(id);
    return new Float32Array(exports.memory.buffer, exports.synth(id), length).slice();
  };
  const lost = () => new Error('The cues cannot be replaced in the Wasm memory: see createSynth in tools/fit/sound.mjs and CUES in src/audio.rs');
  if (at < 0 || memory().indexOf(table, at + 1) >= 0 || places.includes(-1)) throw lost();
  const synth = bytes => {
    const place = places[fast([, , , bytes.readFloatLE(12)]) ? 0 : 1];
    memory().set(bytes, at + place * ROW);
    const pcm = play(place);
    memory().set(table, at);
    return pcm;
  };
  // Each cue must sound the same there as in its own place, or the compiler has
  // worked out something else as well.
  if (!own.every((cue, id) => Buffer.from(synth(encode(cue)).buffer).equals(Buffer.from(play(id).buffer)))) throw lost();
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
  const table = Object.values(cues).map(encode), slot = Object.keys(cues).indexOf(id);
  return bytes => deflateRawSync(Buffer.concat(table.with(slot, bytes)), {level: 9}).length;
}

// One to three changed numbers. compile() decides whether the synth can play it.
export function change(cue, random) {
  cue = [...cue];
  for (let left = 1 + random.below(3); left; left--) {
    const k = random.below(NUMBERS), {min, max, unit} = FIELDS[k], free = random.next() < .1;
    let next;
    if (unit === 1) next = free ? min * (max / min) ** random.next() : cue[k] * Math.exp(random.steps(100) / 100);
    else next = free ? min + (max - min) * random.next() : cue[k] + random.steps(30) * unit;
    next = Math.min(max, Math.max(min, next));
    cue[k] = unit === 1 ? Math.round(+next.toPrecision(3)) : +next.toFixed(2);
  }
  return cue;
}
