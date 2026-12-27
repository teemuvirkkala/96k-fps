// Tunes the page's packer (tools/cm/README.md) and compares it with deflate and other
// numbers of models. Never changes dist/index.html.
//   node tools/cm-pack.mjs             pack the built page into dist/cm/
//   node tools/cm-pack.mjs --tune 40   search for better settings first, in seconds
import {execFile} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {cpus} from 'node:os';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {benchPage} from './cm/bench-page.mjs';
import {buildPage, estimate, readPage, readSettings, settingsPath, unpacker, withBoot} from './cm/pack.mjs';
import {deflatePage} from './deflate-page.mjs';

const self = fileURLToPath(import.meta.url), dist = new URL('../dist/', import.meta.url);
const html = readFileSync(new URL('index.html', dist));
const parts = readPage(html);
const GENERIC = [0, 1, 3, 7, 15, 63, 2, 5, 6, 31, 9, 4];

// Hill climbing from the saved settings: one random change, kept if smaller.
function search(count, section, seconds, seed) {
  let state = seed;
  const random = () => {
    state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0;
    return ((state ^ state >>> 13) >>> 0) / 2 ** 32;
  };
  let best = readSettings()[count]?.[section] ?? [GENERIC.slice(0, count), .004, 3, 1.2, .2];
  let size = estimate(parts[section], best);
  const from = size, end = Date.now() + seconds * 1000;
  let tries = 0;
  for (; Date.now() < end; tries++) {
    const next = structuredClone(best), pick = random();
    if (pick < .6) {
      const k = random() * count | 0;
      let mask;
      do mask = random() < .5 ? next[0][k] ^ 1 << (random() * 8 | 0) : random() * 256 | 0;
      while (next[0].includes(mask));
      next[0][k] = mask;
    } else if (pick < .7) next[1] = Number((next[1] * (.6 + random())).toPrecision(2));
    else if (pick < .8) next[2] = Math.max(1, Math.min(255, next[2] + Math.round(random() * 4 - 2)));
    else if (pick < .9) next[3] = Number((1.05 + random()).toFixed(2));
    else next[4] = Number((next[4] * (.7 + random() * .6)).toPrecision(2));
    const n = estimate(parts[section], next);
    if (n < size) [size, best] = [n, next];
  }
  return {count, section, from, size, best, tries};
}

const args = process.argv.slice(2);
if (args[0] === '--search') {
  const [, count, section, seconds, seed] = args;
  console.log(JSON.stringify(search(+count, section, +seconds, +seed)));
  process.exit();
}
if (args[0] === '--tune') {
  const seconds = Number(args[1]);
  if (!(seconds > 0)) throw new Error('Usage: node tools/cm-pack.mjs [--tune <seconds>]');
  const settings = readSettings();
  const jobs = Object.keys(settings).flatMap(count => ['js', 'wasm'].map(section => [count, section]));
  const start = async () => {
    for (let job; (job = jobs.shift());) {
      const {stdout} = await promisify(execFile)(process.execPath, [self, '--search', ...job, seconds, Date.now() | 0]);
      const {count, section, from, size, best, tries} = JSON.parse(stdout);
      settings[count][section] = best;
      console.log(`${count} models, ${section}: ${Math.round(from)} -> ${Math.round(size)} bytes in ${tries} tries`);
    }
  };
  await Promise.all(cpus().map(start));
  writeFileSync(settingsPath, '{\n' + Object.entries(settings).map(([count, s]) =>
    `  "${count}": {\n    "js": ${JSON.stringify(s.js)},\n    "wasm": ${JSON.stringify(s.wasm)}\n  }`).join(',\n') + '\n}\n');
}

mkdirSync(new URL('cm/', dist), {recursive: true});
const deflated = deflatePage(parts.js, parts.wasm);
deflated.page = withBoot(parts.head, deflated);
console.log(`deflate${String(deflated.page.length).padStart(38)}`);
console.log('models  unpacker+HTML      js    wasm    page  change');
const variants = [];
for (const [count, settings] of Object.entries(readSettings())) {
  const {page, js, wasm, overhead} = buildPage(parts, settings);
  writeFileSync(new URL(`cm/game-${count}.html`, dist), page);
  variants.push({count: +count, settings, js, wasm, size: page.length});
  console.log(count.padEnd(8) + [overhead, js.length, wasm.length, page.length, page.length - deflated.page.length]
    .map((n, i) => String(n).padStart([13, 8, 8, 8, 8][i])).join(''));
}
const bench = benchPage({variants, parts, current: deflated.page.length, payload: deflated.payload, unpacker: unpacker()});
writeFileSync(new URL('cm/bench.html', dist), bench);
console.log(`wrote dist/cm/ (${variants.length} packed games, bench.html); dist/index.html stays at ${html.length} bytes`);
