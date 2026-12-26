// Writes the music to WAV files, to listen to seeds before one ships.
//
//   npm run music -- shore --seed 1 2 3 --level 0 --bars 32
//
// Files go to dist/music/<style>-<seed>-<level>.wav. Without a style it takes every
// one that has an area, without --seed the one in its file, and without --level the
// intensity 0. The bars join as in src/applications/game/audio.js.
import {mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {readLayout} from './layout.mjs';

const root = new URL('../', import.meta.url);
const {MUSIC_RATE, MUSIC_STEPS} = readLayout(readFileSync(new URL('src/layout.rs', root), 'utf8'));
const AREAS = ['inside', 'island']; // as in src/music_source.rs

// Joins `bars` bars. make(bar, step) returns the samples of one sixteenth.
export function join(make, bars) {
  let out;
  for (let bar = 0; bar < bars; bar++) for (let step = 0; step < MUSIC_STEPS; step++) {
    const part = make(bar, step), from = (bar * (MUSIC_STEPS - 1) + step) * part.length;
    out ??= new Float32Array((bars * (MUSIC_STEPS - 1) + 1) * part.length);
    for (let i = 0; i < part.length; i++) out[from + i] += part[i];
  }
  return out;
}

// 16-bit mono.
export function wav(samples, rate) {
  const file = Buffer.alloc(44 + samples.length * 2);
  file.write('RIFF'); file.writeUInt32LE(file.length - 8, 4); file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24); file.writeUInt32LE(rate * 2, 28); file.writeUInt16LE(2, 32); file.writeUInt16LE(16, 34);
  file.write('data', 36); file.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => file.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return file;
}

async function main(args) {
  const names = [], options = {'--seed': [], '--level': [], '--bars': []};
  let into = names;
  for (const arg of args) {
    if (arg.startsWith('--')) {
      if (!options[arg]) throw new Error(`Unknown option ${arg}: use ${Object.keys(options).join(', ')}`);
      into = options[arg];
    } else into.push(arg);
  }
  const number = (option, max) => options[option].map(text => {
    if (!/^\d+$/.test(text) || +text > max) throw new Error(`${option} takes whole numbers up to ${max}, not ${text}`);
    return +text;
  });
  const seeds = number('--seed', 65535), [level = 0] = number('--level', 2), [bars = 16] = number('--bars', 1000);
  const styles = readdirSync(new URL('assets/music/', root)).filter(file => file.endsWith('.json'))
      .map(file => JSON.parse(readFileSync(new URL('assets/music/' + file, root), 'utf8'))).filter(style => style.area);
  const known = styles.map(style => style.id), wrong = names.find(name => !known.includes(name));
  if (wrong) throw new Error(`No style ${wrong} with an area: ${known.join(', ')}`);
  const {previewWasm} = await import('./preview/crate.mjs');
  const e = new WebAssembly.Instance(new WebAssembly.Module(previewWasm())).exports;
  mkdirSync(new URL('dist/music/', root), {recursive: true});
  for (const style of styles) {
    if (names.length && !names.includes(style.id)) continue;
    for (const seed of seeds.length ? seeds : [style.seed]) {
      const samples = join((bar, step) => {
        const at = e.preview_music(AREAS.indexOf(style.area), level, seed, bar, step);
        return new Float32Array(e.memory.buffer, at, e.music_len());
      }, bars);
      const file = `dist/music/${style.id}-${seed}-${level}.wav`, peak = samples.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0);
      writeFileSync(new URL(file, root), wav(samples, MUSIC_RATE));
      console.log(`${file}: ${(samples.length / MUSIC_RATE).toFixed(1)} s, loudest ${peak.toFixed(2)}`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exit(1); });
}
