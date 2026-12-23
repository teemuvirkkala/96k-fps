// Two self-made targets to try tools/fit.mjs on, in the public domain (CC0):
//
//   node tools/fit/targets.mjs <folder>
//
// rust.png, rust-roughness.png and rust-metalness.png are a tile of rusted steel
// plates, clank.wav a struck beam. Both use methods that the game's generators lack
// (gradient noise bent by itself, flow stains, decaying partials), so no recipe can match them.
import {mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {png} from '../picture.mjs';
import {wav} from './files.mjs';
import {randomFrom} from './search.mjs';
import {RATE} from './sound.mjs';

const mix = (a, b, t) => a + (b - a) * t, ramp = (from, to, v) => { const t = Math.min(1, Math.max(0, (v - from) / (to - from))); return t * t * (3 - 2 * t); };

// Gradient noise around 0 that repeats after `period` cells.
function gradientNoise(period, seed) {
  const random = randomFrom(seed), angles = Float64Array.from({length: period * period}, () => random.next() * 2 * Math.PI);
  const wrap = v => (v % period + period) % period;
  return (u, v) => {
    const x = u * period, y = v * period, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const corner = (i, j) => { const a = angles[wrap(y0 + j) * period + wrap(x0 + i)]; return Math.cos(a) * (fx - i) + Math.sin(a) * (fy - j); };
    const sx = fx ** 3 * (fx * (fx * 6 - 15) + 10), sy = fy ** 3 * (fy * (fy * 6 - 15) + 10);
    return mix(mix(corner(0, 0), corner(1, 0), sx), mix(corner(0, 1), corner(1, 1), sx), sy);
  };
}

function fractal(period, octaves, seed) {
  const layers = Array.from({length: octaves}, (_, k) => gradientNoise(period << k, seed + k));
  return (u, v) => layers.reduce((sum, noise, k) => sum + noise(u, v) / 2 ** k, 0);
}

export function rust(side = 512) {
  const broad = fractal(4, 5, 11), bend = fractal(3, 3, 21), fine = fractal(48, 3, 31), streaks = gradientNoise(64, 41);
  const colour = new Uint8Array(side * side * 3), roughness = colour.slice(), metalness = colour.slice();
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const u = (x + .5) / side, v = (y + .5) / side, grain = fine(u, v);
    const patch = broad(u + .12 * bend(u, v), v + .12 * bend(v, u));
    // Two by two plates, with stains that run down from their upper seams.
    const seam = Math.min(...[u, v].map(t => { const f = t * 2 % 1; return Math.min(f, 1 - f) * 128; })), below = v * 2 % 1;
    const stain = Math.max(0, streaks(u, .13)) * Math.exp(-3 * below);
    const rusty = ramp(.02, .2, patch + .9 * stain + .25 * grain + .25 * Math.exp(-seam / 5)), gap = ramp(3, 1.5, seam);
    const steel = [98, 104, 108].map(c => c + 60 * grain + 14 * patch), rusted = [[128, 66, 34], [74, 38, 26]];
    for (let k = 0; k < 3; k++) {
      const flake = mix(rusted[0][k], rusted[1][k], ramp(-.3, .4, grain * 1.5 + patch * .6));
      colour[(y * side + x) * 3 + k] = Math.min(255, Math.max(0, mix(mix(steel[k], flake, rusty), 18, gap)));
    }
    roughness.fill(255 * Math.min(1, Math.max(.1, mix(.38 + .3 * grain, .9, Math.max(rusty, gap)))), (y * side + x) * 3, (y * side + x) * 3 + 3);
    metalness.fill(255 * .9 * (1 - rusty) * (1 - gap), (y * side + x) * 3, (y * side + x) * 3 + 3);
  }
  return {rust: colour, 'rust-roughness': roughness, 'rust-metalness': metalness};
}

export function clank(ms = 650) {
  const random = randomFrom(7), out = new Float32Array(RATE * ms / 1000);
  // Pitch, loudness and decay per second of each way the beam rings.
  const partials = [[92, .34, 9], [247, .22, 13], [431, .16, 17], [778, .1, 24], [1291, .07, 33], [2140, .05, 48]];
  let low = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    low += .194 * (random.next() * 2 - 1 - low);
    const ring = partials.reduce((sum, [hz, gain, decay]) => sum + gain * Math.exp(-decay * t) * Math.sin(2 * Math.PI * hz * t), 0);
    out[i] = Math.min(1, t * 700) * Math.min(1, (out.length - 1 - i) / 320) * .6 * (ring + 1.1 * low * Math.exp(-42 * t));
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2];
  if (!folder) {
    console.error('Usage: node tools/fit/targets.mjs <folder>');
    process.exit(1);
  }
  mkdirSync(folder, {recursive: true});
  for (const [name, rgb] of Object.entries(rust())) writeFileSync(join(folder, `${name}.png`), png(512, 512, rgb));
  writeFileSync(join(folder, 'clank.wav'), wav(clank()));
}
