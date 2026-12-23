// The PNG and WAV files of tools/fit.mjs.
import {inflateSync} from 'node:zlib';
import {png} from '../picture.mjs';
import {RATE, spectrum} from './sound.mjs';

const CHANNELS = {0: 1, 2: 3, 4: 2, 6: 4};

// {width, height, rgb}, with 3 bytes per pixel and the top row first.
export function readPng(file, name) {
  const fail = message => { throw new Error(`${name}: ${message}`); };
  if (file.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n') fail('is not a PNG picture');
  let header;
  const data = [];
  for (let at = 8; at + 8 <= file.length;) {
    const length = file.readUInt32BE(at), type = file.toString('latin1', at + 4, at + 8), body = file.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') header = body;
    if (type === 'IDAT') data.push(body);
    at += length + 12;
  }
  if (!header || !data.length) fail('has no picture');
  const width = header.readUInt32BE(0), height = header.readUInt32BE(4), n = CHANNELS[header[9]];
  if (header[8] !== 8 || !n || header[12]) fail('must have 8 bits a channel, no palette and no interlacing');
  const stride = width * n, raw = inflateSync(Buffer.concat(data)), pixels = Buffer.alloc(stride * height);
  if (raw.length !== (stride + 1) * height) fail('is cut short');
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x, left = x < n ? 0 : pixels[at - n], up = y ? pixels[at - stride] : 0, corner = x < n || !y ? 0 : pixels[at - stride - n];
      const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner);
      const guess = [0, left, up, left + up >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter];
      pixels[at] = raw[at + y + 1] + guess;
    }
  }
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = pixels[i * n + (n < 3 ? 0 : k)];
  return {name, width, height, rgb};
}

// Mono samples at the synth's rate.
export function readWav(file, name) {
  const fail = message => { throw new Error(`${name}: ${message}`); };
  if (file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WAVE') fail('is not a WAV sound');
  let format, data;
  for (let at = 12; at + 8 <= file.length;) {
    const type = file.toString('latin1', at, at + 4), length = file.readUInt32LE(at + 4), body = file.subarray(at + 8, at + 8 + length);
    if (type === 'fmt ') format = body;
    if (type === 'data') data = body;
    at += 8 + length + (length & 1);
  }
  if (!format || !data) fail('has no sound');
  const channels = format.readUInt16LE(2), rate = format.readUInt32LE(4), bits = format.readUInt16LE(14);
  // The long form of the header has the kind further on.
  const kind = format.readUInt16LE(0) === 0xfffe ? format.readUInt16LE(24) : format.readUInt16LE(0), bytes = bits / 8;
  const read = kind === 3 && bits === 32 ? at => data.readFloatLE(at) :
    kind === 1 && [16, 24, 32].includes(bits) ? at => data.readIntLE(at, bytes) / 2 ** (bits - 1) : fail('must have 16, 24 or 32 bits a sample');
  const count = Math.floor(data.length / bytes / channels), samples = Float32Array.from({length: count}, (_, i) => {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += read((i * channels + c) * bytes);
    return sum / channels;
  });
  if (rate === RATE) return samples;
  // Each new sample is the mean of the old ones it covers, or lies between two.
  const step = rate / RATE;
  return Float32Array.from({length: Math.floor(count / step)}, (_, i) => {
    const from = i * step;
    if (step <= 1) {
      const k = Math.floor(from), next = samples[k + 1] ?? samples[k];
      return samples[k] + (next - samples[k]) * (from - k);
    }
    let sum = 0;
    for (let k = Math.floor(from); k < Math.min(count, from + step); k++) sum += samples[k] * (Math.min(k + 1, from + step) - Math.max(k, from));
    return sum / step;
  });
}

export function wav(pcm) {
  const file = Buffer.alloc(44 + pcm.length * 2);
  file.write('RIFF', 0, 'latin1');
  file.writeUInt32LE(36 + pcm.length * 2, 4);
  file.write('WAVEfmt ', 8, 'latin1');
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20); // whole numbers
  file.writeUInt16LE(1, 22); // mono
  file.writeUInt32LE(RATE, 24);
  file.writeUInt32LE(RATE * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36, 'latin1');
  file.writeUInt32LE(pcm.length * 2, 40);
  pcm.forEach((v, i) => file.writeInt16LE(Math.round(32767 * Math.min(1, Math.max(-1, v))), 44 + i * 2));
  return file;
}

const GAP = 8;

// Tiles of one size next to each other, for materialPicture().
export function sideBySide(tiles) {
  const side = tiles[0].width, width = tiles.length * (side + GAP) - GAP;
  const wide = {width, height: side, albedo: new Uint8Array(width * side * 4), normalMetalEmission: new Uint8Array(width * side * 4).fill(127)};
  for (let i = 0; i < width * side; i++) wide.normalMetalEmission.fill(0, i * 4 + 2, i * 4 + 4);
  tiles.forEach((tile, k) => {
    for (const map of ['albedo', 'normalMetalEmission']) for (let y = 0; y < side; y++)
      wide[map].set(tile[map].subarray(y * side * 4, (y + 1) * side * 4), (y * width + k * (side + GAP)) * 4);
  });
  return wide;
}

// Sounds next to each other over one time scale: low bands at the bottom, 60 dB
// from black to white.
export function spectrumPicture(sounds) {
  const BANDS = 24, TALL = 8, WIDE = 320, powers = sounds.map(pcm => spectrum(pcm, 2048, 256));
  const longest = Math.max(...powers.map(power => power.length / BANDS)), peak = powers.flatMap(power => [...power]).reduce((a, b) => Math.max(a, b), 1e-12);
  const width = sounds.length * (WIDE + GAP) - GAP, height = BANDS * TALL, rgb = new Uint8Array(width * height * 3).fill(64);
  powers.forEach((power, k) => {
    for (let y = 0; y < height; y++) for (let x = 0; x < WIDE; x++) {
      const v = power[Math.floor(x * longest / WIDE) * BANDS + BANDS - 1 - Math.floor(y / TALL)] ?? 0;
      rgb.fill(Math.max(0, 255 * (1 + Math.log10(v / peak + 1e-9) / 6)), (y * width + k * (WIDE + GAP) + x) * 3, (y * width + k * (WIDE + GAP) + x) * 3 + 3);
    }
  });
  return png(width, height, rgb);
}
