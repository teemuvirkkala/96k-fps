// Draws islands from above and says what each holds, so that a seed can be
// judged without walking it. Reads dist/game.wasm, so build first.
//
//   npm run island                       the map's own island
//   npm run island -- 1 2 3 4            one picture of these seeds
//   npm run island -- --count 6          seeds 1 to 6
//
// North is up and the exit is the red cross. Writes dist/islands.png.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {readLayout} from './layout.mjs';
import {png} from './picture.mjs';
import {EXIT, drive, sealIn} from './drive.mjs';
import {readPlants} from './recipes.mjs';

const L = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
Object.assign(globalThis, L); // for drive.mjs
const SIDE = L.ISLAND_SIDE, CENTRE = SIDE / 2, SUN = [L.SUN_X, L.SUN_Y, L.SUN_Z];

// What the page draws for a seed. A module's memory starts afresh each time.
export function grow(module, seed) {
  const e = drive(new WebAssembly.Instance(module).exports);
  e.init(64, seed);
  sealIn(e);
  const plants = e.island_count(0), floats = new Float32Array(e.memory.buffer);
  const part = (ptr, length) => floats.slice(e.ptr(ptr) / 4, e.ptr(ptr) / 4 + length);
  return {ground: part(L.PTR_ISLAND, SIDE * SIDE * 4), plants: part(L.PTR_ISLAND_PLANTS, plants * 4),
    cover: new Uint8Array(e.memory.buffer, e.ptr(L.PTR_ISLAND_COVER), SIDE * SIDE * 2).slice()};
}

const KINDS = [...readPlants(JSON.parse(readFileSync(new URL('../assets/plants/plants.json', import.meta.url), 'utf8'))).plants, {id: 'rock', layer: 'rock', height: 1}];
const kindOf = (n) => KINDS[Math.floor(n / L.PLANT_KIND)];

export function facts({ground, plants, cover}) {
  const area = L.ISLAND_STEP ** 2 / 1e4, count = {emergent: 0, canopy: 0, 'young trees': 0, palms: 0, rocks: 0};
  let land = 0, steep = 0, top = -Infinity, wood = 0;
  for (let i = 0; i < ground.length; i += 4) {
    top = Math.max(top, ground[i]);
    if (ground[i] < L.ISLAND_SEA) continue;
    land++;
    wood += cover[i / 2] < 128;
    steep += Math.hypot(ground[i + 1], ground[i + 2]) > 1;
  }
  for (let i = 3; i < plants.length; i += 4) {
    const {id, layer, height} = kindOf(plants[i]);
    count[layer == 'understory' ? 'palms' : layer == 'rock' ? 'rocks' : plants[i] % L.PLANT_KIND < height / 2 ? 'young trees' : id]++;
  }
  return {'land ha': +(land * area).toFixed(1), 'under trees %': Math.round(100 * wood / land), 'too steep %': Math.round(100 * steep / land), 'peak m': Math.round(top - L.ISLAND_SEA), ...count};
}

// 2 x 2 pixels per vertex, coloured roughly as island.frag does.
export function picture({ground, plants}, exit) {
  const size = SIDE * 2, rgb = Buffer.alloc(size * size * 3);
  const put = (x, y, c) => { if (x >= 0 && y >= 0 && x < size && y < size) c.forEach((v, k) => { rgb[(y * size + x) * 3 + k] = Math.max(0, Math.min(255, v)); }); };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = ((SIDE - 1 - (y >> 1)) * SIDE + (x >> 1)) * 4, [h, gx, gy, sun] = ground.subarray(i, i + 4), over = h - L.ISLAND_SEA;
    if (over < 0) { put(x, y, [40, 95, 120].map((v, k) => v + Math.max(-60, over * 5) + (k ? 20 : 0))); continue; }
    const steep = Math.hypot(gx, gy), base = over < 3 ? [214, 196, 150] : steep > .75 || h > 560 ? [150, 146, 140] : [112, 132, 66];
    const light = Math.max(0, (-gx * SUN[0] + SUN[1] + gy * SUN[2]) / Math.hypot(gx, gy, 1)) * sun;
    put(x, y, base.map((v) => v * (.55 + .9 * light)));
  }
  const at = (px, pz) => [Math.round((px - exit[0]) / L.ISLAND_STEP * 2 + CENTRE * 2), Math.round((SIDE - 1 - L.ISLAND_ROW + (pz + exit[1]) / L.ISLAND_STEP) * 2)];
  for (let i = 0; i < plants.length; i += 4) {
    const [x, y] = at(plants[i], plants[i + 2]), {layer} = kindOf(plants[i + 3]);
    if (layer != 'canopy' || plants[i + 3] % L.PLANT_KIND > 15) put(x, y, {emergent: [150, 170, 60], canopy: [24, 78, 28], understory: [70, 150, 60], rock: [96, 92, 88]}[layer]);
  }
  const [x, y] = at(exit[0], -exit[1]);
  for (let d = -5; d <= 5; d++) put(x + d, y, [240, 40, 30]), put(x, y + d, [240, 40, 30]);
  return {size, rgb};
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const args = process.argv.slice(2), count = args.indexOf('--count');
  const seeds = count >= 0 ? Array.from({length: +args[count + 1]}, (_, i) => i + 1) : args.length ? args.map(Number) : [0];
  if (!seeds.length || seeds.length > 24 || seeds.some((s) => !(s >= 0 && s < 2 ** 32 && s % 1 == 0))) throw Error('Usage: npm run island -- [--count n | seeds...], at most 24');
  const module = new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)));
  if (!grow(module, 0).plants.length) throw Error('This build has no island');
  const across = Math.ceil(Math.sqrt(seeds.length)), down = Math.ceil(seeds.length / across), size = SIDE * 2, sheet = Buffer.alloc(size * across * size * down * 3);
  const table = {};
  seeds.forEach((seed, n) => {
    const island = grow(module, seed), {rgb} = picture(island, [0, EXIT]);
    table[seed || 'map'] = facts(island);
    for (let y = 0; y < size; y++) rgb.copy(sheet, ((Math.floor(n / across) * size + y) * across + n % across) * size * 3, y * size * 3, (y + 1) * size * 3);
  });
  console.table(table);
  mkdirSync(new URL('../dist/', import.meta.url), {recursive: true});
  const out = new URL('../dist/islands.png', import.meta.url).pathname;
  writeFileSync(out, png(size * across, size * down, sheet));
  console.log(out + ', left to right and down: ' + seeds.map((s) => s || 'map').join(' '));
}
