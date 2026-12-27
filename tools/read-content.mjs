// Reads what a finished build generates besides its level and weapons, for
// tools/two-builds.mjs: node tools/read-content.mjs <checkout> <its OUT_DIR> <file>
//
// It runs apart, so that both sides are read at once and each can define the
// values of its own src/layout.rs as globals. Names come from the checkout's own
// recipes. A part that cannot be read holds an error in place of its value and
// leaves the others.
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {serialize} from 'node:v8';

const SIDE = 512; // of the textures
const SEED = 42; // of the island, whatever the map's own is
const BARS = 32; // of each style, twice through the longest form today
const AREAS = ['inside', 'island']; // as in src/music_source.rs
const sha = data => createHash('sha256').update(data).digest('hex').slice(0, 16);

export async function readContent(dir, out) {
  const json = file => JSON.parse(readFileSync(join(dir, 'assets', file), 'utf8'));
  const documents = folder => readdirSync(join(dir, 'assets', folder)).filter(file => file.endsWith('.json')).sort().map(file => json(`${folder}/${file}`));
  const layout = Object.fromEntries([...readFileSync(join(out, 'layout.rs'), 'utf8').matchAll(/^pub const (\w+): \w+ = ([\d.-]+);/gm)].map(([, name, value]) => [name, +value]));
  // A value that this revision lacks must not pass for 0.
  const L = new Proxy(layout, {get: (values, name) => {
    if (!Object.hasOwn(values, name)) throw new Error(`it has no ${String(name)}`);
    return values[name];
  }});
  const module = new WebAssembly.Module(readFileSync(join(dir, 'dist/game.wasm')));
  const start = (...needs) => {
    const {exports} = new WebAssembly.Instance(module), missing = needs.find(name => !exports[name]);
    if (missing) throw new Error(`it has no export ${missing}`);
    return exports;
  };
  const copy = (e, Type, name, length) => new Type(e.memory.buffer, e.ptr(L[name]), length).slice();

  // Each layer with a material: RGB and gloss, then normal X and Y, metalness and emission.
  const materials = () => {
    const e = start('generate_layer'), bytes = 4 * SIDE * SIDE;
    return {side: SIDE, layers: json('materials/catalog.json').layers.map((id, layer) => {
      if (id === null) return null;
      if (e.generate_layer(SIDE, layer) !== bytes) throw new Error(`it does not make layer ${layer}, ${id}`);
      return {id, albedo: copy(e, Uint8Array, 'PTR_ALBEDO', bytes), normals: copy(e, Uint8Array, 'PTR_NORMALS', bytes)};
    })};
  };

  const sounds = () => {
    const e = start('synth', 'cue_len', 'cue_count'), ids = json('sounds/cues.json').cues.map(({id}) => id);
    if (e.cue_count() !== ids.length) throw new Error('its cues are not those of cues.json');
    return {rate: L.CUE_RATE, cues: ids.map((id, i) => ({id, samples: new Float32Array(e.memory.buffer, e.synth(i), e.cue_len(i)).slice()}))};
  };

  // A hash of each bar at each intensity. music() takes both from the frame.
  const music = () => {
    const e = start('music', 'music_len'), styles = documents('music');
    e.init(256, 0);
    const frame = new Float32Array(e.memory.buffer, e.ptr(L.PTR_FRAME), L.FRAME_LEN);
    return AREAS.map((area, i) => {
      const style = styles.find(style => style.area === area);
      if (!style) throw new Error(`no style has the area ${area}`);
      return {id: style.id, bars: [0, 1, 2].map(intensity => Array.from({length: BARS}, (_, bar) => {
        frame[L.PLACE] = i ? L.PLACE_OPEN : 0;
        frame[L.INTENSITY] = intensity;
        const hash = createHash('sha256');
        for (let step = 0; step < L.MUSIC_STEPS; step++) {
          const at = e.music(bar, step);
          hash.update(new Uint8Array(e.memory.buffer, at, 4 * e.music_len()));
        }
        return hash.digest('hex').slice(0, 16);
      }))};
    });
  };

  // The side's own tools/drive.mjs knows the way to its island. One island holds
  // the plants' models too, so both parts take it from here.
  let grown;
  const island = () => grown ??= (async () => {
    const e = start('island_count'), {drive, sealIn} = await import(pathToFileURL(join(dir, 'tools/drive.mjs')));
    if (!sealIn) throw new Error('its tools/drive.mjs does not lead to the island');
    Object.assign(globalThis, layout);
    const game = drive(e);
    game.init(256, SEED);
    sealIn(game);
    return {e, kinds: [...json('plants/plants.json').plants.map(({id}) => id), 'rock']};
  })();

  // corners: 12 numbers each, triangles: corners counted from the plant's first,
  // table: the numbers of its row after those two. See Models in src/applications/game/plant.rs.
  const plants = async () => {
    const {e, kinds} = await island(), [corners, indices] = [e.island_count(1), e.island_count(2)], width = 8;
    const table = copy(e, Float32Array, 'PTR_MODEL_TABLE', kinds.length * width), at = copy(e, Float32Array, 'PTR_MODELS', corners * 12);
    const all = copy(e, Uint16Array, 'PTR_MODEL_INDICES', indices);
    let first = 0, next = 0;
    const models = kinds.map((id, kind) => {
      const [from, count, ...row] = table.subarray(kind * width, kind * width + width), own = all.subarray(first, first + count), low = next;
      if (from !== first) throw new Error('its table of models has another form');
      first += count;
      for (const corner of own) next = Math.max(next, corner + 1);
      return {id, corners: at.slice(low * 12, next * 12), triangles: own.map(corner => corner - low), table: row};
    });
    if (first !== indices || next !== corners) throw new Error('its table of models has another form');
    return models;
  };

  const rooms = readFileSync(join(out, 'rooms.rs'), 'utf8');
  const outside = async () => {
    const {e, kinds} = await island(), points = L.ISLAND_SIDE ** 2;
    const [, exit] = /const EXIT: \[f32; 3\] = \[[^,]+, ([^,]+),/.exec(rooms) ?? [], [, seed] = /const ISLAND_SEED: u32 = (\d+);/.exec(rooms) ?? [];
    return {seed: SEED, own: +seed, exit: +exit, kinds, span: L.PLANT_KIND, grid: {side: L.ISLAND_SIDE, row: L.ISLAND_ROW, step: L.ISLAND_STEP, seam: L.ISLAND_SEAM},
      ground: copy(e, Float32Array, 'PTR_ISLAND', points * 4), cover: copy(e, Uint8Array, 'PTR_ISLAND_COVER', points * 2),
      plants: copy(e, Float32Array, 'PTR_ISLAND_PLANTS', e.island_count(0) * 4)};
  };

  // Those that the page's level places, by recipe: the vertices of its parts, and
  // its numbers. Only the maps' sources say which recipe an enemy is.
  const enemies = async () => {
    const {readDebug} = await import('./two-builds.mjs');
    const constant = name => {
      const found = new RegExp(`\\bconst ${name}: [^=]+ = `).exec(rooms);
      if (!found) throw new Error(`it has no ${name}`);
      return readDebug(rooms.slice(found.index + found[0].length));
    };
    const e = start('init');
    e.init(256, 0);
    const mesh = copy(e, Float32Array, 'PTR_PART_MESH', L.PART_VERTICES * L.VERTEX_STRIDE);
    if (L.VERTEX_STRIDE !== 9) throw new Error('it has other vertices');
    const level = json('maps/level.json'), recipes = {};
    const place = (objects, prefix) => { for (const {id, enemy} of objects ?? []) if (enemy) recipes[prefix + id] = enemy; };
    place(level.objects, '');
    for (const {id, assembly} of level.assemblies ?? []) place(json(`maps/assemblies/${assembly}.json`).objects, id + '-');
    const listed = Object.fromEntries([...readFileSync(join(out, 'level.txt'), 'utf8').matchAll(/^ENEMY +id=(\S+) .*?at=\(([^)]+)\)/gm)].map(([, id, at]) => [at, id]));
    const spawns = constant('ENEMIES'), [models, walkers, gaits] = ['MODELS', 'WALKERS', 'WALKER_KINDS'].map(constant), found = {};
    // What each drawn part lacks of the detail map, or nothing before there was such a thing.
    const lacks = rooms.includes('const PART_DETAIL:') ? constant('PART_DETAIL') : [];
    let row = 0;
    for (const [i, {at, recipe, model}] of spawns.entries()) {
      const object = listed[at.map(v => Math.round(100 * v))], walker = walkers[i - spawns.length + walkers.length], id = recipes[object];
      if (!id) throw new Error(`no map source has the enemy ${object ?? 'at ' + at}`);
      if (walker) { // Its legs follow from its numbers.
        found[id] = {id, fields: {recipe, legs: gaits[walker.kind][1]}};
        continue;
      }
      const {first, parts, poses} = models[model], count = parts.reduce((n, {vertices}) => n + vertices, 0);
      const detail = parts.map(() => 100 - (lacks[row++] ?? 0) / 2);
      found[id] = {id, fields: {recipe, parts: parts.map(({vertices, ...joint}, k) => ({...joint, detail: detail[k]})), poses}, triangles: mesh.slice(9 * first, 9 * (first + count))};
    }
    const ids = documents('enemies').map(({id}) => id);
    return {placed: Object.values(found), others: ids.filter(id => !found[id])};
  };

  // Rust names files by their absolute path, which is another for each side.
  const compiled = () => Object.fromEntries(readdirSync(out, {withFileTypes: true}).filter(entry => entry.isFile()).map(({name}) => {
    const data = Buffer.from(readFileSync(join(out, name), 'latin1').replaceAll(out, 'OUT_DIR'), 'latin1');
    return [name, {bytes: data.length, hash: sha(data)}];
  }).sort(([a], [b]) => a < b ? -1 : 1));

  const page = () => {
    const data = readFileSync(join(dir, 'dist/index.html')), sizes = join(dir, 'dist/size.json');
    return {bytes: data.length, hash: sha(data), sizes: existsSync(sizes) ? JSON.parse(readFileSync(sizes, 'utf8')) : undefined};
  };

  const parts = {materials, plants, enemies, sounds, music, island: outside, compiled, page}, read = {};
  for (const [name, work] of Object.entries(parts)) {
    try {
      read[name] = {value: await work()};
    } catch (error) {
      // A recipe or a tool that this revision does not have yet.
      read[name] = {error: error.code === 'ENOENT' ? `it has no ${error.path.replace(dir + '/', '')}` : error.message.replaceAll(dir + '/', '')};
    }
  }
  return read;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, out, file] = process.argv.slice(2).map(path => resolve(path));
  writeFileSync(file, serialize(await readContent(dir, out)));
}
