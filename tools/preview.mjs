// Recipes in, pictures and counts out: what tools/mcp.mjs offers Claude, for any
// other command too. Reads assets/ and src/ on every call, writes only to target/
// and never prints. See docs/wasm-preview.md.
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {applyChanges} from './changes.mjs';
import {compileRows, shippedMaterial} from './compile-materials.mjs';
import {budget, compileMaps, section} from './maps.mjs';
import {LAYERS} from './operators.mjs';
import {STATES, enemyPicture, mapPicture, meshRecipePicture, materialPicture, weaponPicture, weaponSheet} from './picture.mjs';
import {readLayout} from './layout.mjs';
import {grown, plantSheet} from './plant-picture.mjs';
import {plantWords, readPlants} from './plant-rows.mjs';
import {createPreviewWasm} from './preview-wasm.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../..');

// The useful part of a failed Cargo run: the map compiler's own lines, else what
// the build script printed, else the Rust errors.
export function cargoError({code, stderr, message}) {
  if (code === 'ENOENT') return new Error('cargo was not found: install rustup, see docs/development.md');
  const text = String(stderr || message).replace(/^ *note: run with `RUST_BACKTRACE[^]*/m, '');
  const found = /^ *(?:map|music) sources:\n([^]*)/m.exec(text) ?? /^ *--- stderr\n([^]*)/m.exec(text);
  return new Error((found?.[1] ?? text).replace(/^ {2}/gm, '').trim().slice(0, 8000));
}

// The preview Wasm for the Rust sources as they are now. Its recipes come from
// the caller, so an edited one needs no build. Only the catalog counts, since it
// sets how many weapons Rust has room for, and the music, which is compiled in.
export function previewWasm() {
  const sources = readdirSync(join(root, 'src'), {recursive: true}).filter(file => file.endsWith('.rs')).sort().map(file => 'src/' + file);
  const music = readdirSync(join(root, 'assets/music')).filter(file => file.endsWith('.json')).sort().map(file => 'assets/music/' + file);
  const hash = createHash('sha256');
  for (const file of ['Cargo.toml', 'Cargo.lock', '.cargo/config.toml', 'rust-toolchain.toml', 'build.rs', 'rooms.rs',
    'assets/weapons/catalog.json', ...music, ...sources]) hash.update(file + '\0').update(readFileSync(join(root, file))).update('\0');
  const dir = join(root, 'target/preview'), file = join(dir, hash.digest('hex').slice(0, 32) + '.wasm');
  if (existsSync(file)) return readFileSync(file);
  const target = join(root, 'target/preview-api');
  try {
    execFileSync('cargo', ['build', '--locked', '--release', '--quiet', '--features', 'preview-api', '--target-dir', target],
      {cwd: root, stdio: ['ignore', 'ignore', 'pipe'], maxBuffer: 1 << 26});
  } catch (error) {
    throw new Error('The preview Wasm does not build:\n' + cargoError(error).message);
  }
  const wasm = readFileSync(join(target, 'wasm32-unknown-unknown/release/game.wasm'));
  // Another preview may read or build at the same time, so rename it into place.
  mkdirSync(dir, {recursive: true});
  for (const old of readdirSync(dir)) if (old.endsWith('.wasm') && join(dir, old) !== file) rmSync(join(dir, old), {force: true});
  const draft = `${file}.${randomUUID()}`;
  writeFileSync(draft, wasm);
  renameSync(draft, file);
  return wasm;
}

const load = () => createPreviewWasm(new WebAssembly.Instance(new WebAssembly.Module(previewWasm())));

// rows: as in assets/materials/<id>.json, or none for the file of the layer. The
// file is compiled here, so the Wasm may be older than it.
export function previewMaterial({layer, rows, channels = []}) {
  const shipped = rows ? {rows, bytes: compileRows(rows)} : shippedMaterial(layer);
  if (!shipped) throw new Error(`layer ${layer} (${LAYERS[layer]}) has no material: pass rows`);
  const texels = load().previewMaterial(shipped.bytes, layer);
  return {...shipped, texels, picture: materialPicture(texels),
    channels: channels.map(name => ({name, picture: materialPicture(texels, name)}))};
}

const SHARED = ['catalog', 'assemblies', 'finishes'];
const WEAPON = /^[a-z][a-z0-9_-]*$/;
const jsonFiles = folder => readdirSync(join(root, folder), {recursive: true}).filter(file => file.endsWith('.json')).map(file => file.slice(0, -5)).sort();
const readDocument = file => JSON.parse(readFileSync(join(root, 'assets', file + '.json'), 'utf8'));

// The list of base assemblies that src/splitrail.js took from assemblies.json as it
// loaded. It keeps this one, so another recipe's names go into it.
let names;

// source: whole documents by name that stand in for those in assets/weapons.
// parts: its rows, as tools/weapon-parts.mjs has them.
export async function compileWeapon(weapon, source = {}) {
  // Keeps src/weapons.js from resolving the catalog on disk as it loads.
  Object.assign(globalThis, {BUNDLED: true, WEAPON_ROWS: []});
  const [{default: shared}, {readRecipe}, {catalog, resolveModes}, {compileWeapons, glassAxis}, {finishConstants}, {rowsOf}] = await Promise.all([
    import('../assets/weapons/assemblies.json', {with: {type: 'json'}}), import('../src/weapon-source.js'), import('../src/weapon-catalog.js'),
    import('./compile-weapons.mjs'), import('./weapon-finishes.mjs'), import('./weapon-parts.mjs')]);
  const read = id => Object.hasOwn(source, id) ? structuredClone(source[id]) : readRecipe(id);
  // Node keeps the file as it first read it, and another call may have changed that.
  names ??= shared.order;
  for (const key of Object.keys(shared)) delete shared[key];
  Object.assign(shared, read('assemblies'));
  if (Array.isArray(shared.order)) {
    names.splice(0, names.length, ...shared.order);
    shared.order = names;
  }
  const listed = read('catalog').modes;
  if (!Array.isArray(listed)) throw new Error('Invalid weapon field catalog.json modes');
  // A new weapon needs no catalog entry to be looked at.
  const modes = listed.includes(weapon) || !Object.hasOwn(source, weapon) ? listed : [...listed, weapon];
  if (!modes.includes(weapon)) throw new Error(`weapon: unknown ${JSON.stringify(weapon)}, must be one of ${modes.join(', ')}`);
  const stray = Object.keys(source).find(id => !SHARED.includes(id) && !modes.includes(id));
  if (stray !== undefined) throw new Error(`source: unknown document ${JSON.stringify(stray)}, must be one of ${[...SHARED, ...modes].join(', ')}`);
  const gun = catalog(id => id === 'catalog' ? {...read(id), modes} : read(id));
  if (![gun.base, ...gun.equipped ?? []].includes(weapon)) gun.equipped = [weapon];
  const files = compileWeapons(gun);
  glassAxis(resolveModes(gun));
  const screen = +finishConstants(read).REAR_SCREEN_Y;
  const weapons = [gun.base, ...gun.equipped];
  return {bytes: files['weapons.bin'], omitted: JSON.parse(files['weapons-preview.json']).omitted,
    weapons, slot: weapons.indexOf(weapon), finishes: read('finishes').finishes, screen, parts: rowsOf(gun, read('assemblies'), read)};
}

// The documents of a call: `source` with the changes on top. Only what differs from
// assets/weapons.
const weaponDocuments = ({source, changes}) => applyChanges(changes, {source, known: jsonFiles('assets/weapons'),
  read: id => readDocument('weapons/' + id), isNew: id => WEAPON.test(id)});

// What compileWeapon() gives, with the mesh and the length of the bytes in their place.
async function weaponMesh(api, weapon, documents) {
  const compiled = await compileWeapon(weapon, documents), {bytes, omitted, weapons, slot} = compiled;
  try {
    return {...compiled, weapon, bytes: bytes.length, mesh: api.previewWeapon(bytes, slot, omitted)};
  } catch (error) {
    // The host has checked the recipe, so Rust only lacks room for its weapons.
    if (error.status !== -5) throw error;
    throw new Error(`catalog.equipped: ${weapons.length - 1} weapons are more than assets/weapons/catalog.json has. ` +
      'Replace one, or edit the file first');
  }
}

// One value or a list of them, from two arguments of which a call has one.
function listOf(one, many, name) {
  if (one !== undefined && many) throw new Error(`${name}s: not together with ${name}`);
  if (many && !many.length) throw new Error(`${name}s: must have at least one`);
  return many ? [...new Set(many)] : [one];
}

// The weapons with their meshes and one picture: a sheet if there are more cells
// than one. changes: as for applyChanges(). before: the files on disk too, in
// `before` of each weapon. highlight: paths of rows, found on each side by itself.
export async function previewWeapon({weapon, weapons, view, views, source = {}, changes = [], before = false, highlight}) {
  if (weapon === undefined && !weapons) throw new Error('weapon: missing');
  const shown = listOf(weapon, weapons, 'weapon'), sides = listOf(view ?? (views ? undefined : 'angle'), views, 'view');
  if (before && !changes.length && !Object.keys(source).length) throw new Error('before: needs changes or source');
  const documents = weaponDocuments({source, changes}), api = load(), found = new Set(), results = [];
  const marked = async (id, tried) => {
    const result = await weaponMesh(api, id, tried);
    if (!highlight) return result;
    const {drawnBy} = result.parts, {findRows, describe} = await import('./weapon-parts.mjs');
    const own = drawnBy(result.slot), hits = highlight.map(path => findRows(own, path));
    hits.forEach(({rows}, i) => { if (rows.length) found.add(i); });
    return {...result, highlight: hits.flatMap(({ranges}) => ranges), lit: hits.flatMap(({rows}) => rows.map(row => describe(result.mesh, row)))};
  };
  for (const id of shown) {
    const after = await marked(id, documents);
    results.push({...after, before: before ? await marked(id, {}).catch(error => { throw new Error('before: ' + error.message); }) : undefined});
  }
  const lost = highlight?.findIndex((_, i) => !found.has(i)) ?? -1;
  if (lost >= 0) throw new Error(`highlight[${lost}]: ${JSON.stringify(highlight[lost])} names no row of ${shown.join(' or ')}`);
  const cells = results.flatMap(after => sides.flatMap(side => [...before ? [[after.before, ' before']] : [], [after, before ? ' after' : '']]
    .map(([weapon, note]) => ({weapon, view: side, name: `${after.weapon} ${side}${note}`}))));
  return {weapons: results, cells: cells.map(({name}) => name),
    picture: cells.length === 1 ? weaponPicture(cells[0].weapon, cells[0].view) : weaponSheet(cells, cells.length / results.length, before ? 2 : 1)};
}

// One weapon without a picture. source, changes: as for previewWeapon().
export const generateWeapon = ({weapon, source, changes}) => weaponMesh(load(), weapon, weaponDocuments({source, changes}));

// The rows of a weapon in the order of the mesh, one line each by assembly, and how
// many it has. assembly, material, box: as for selectRows().
export async function listParts({weapon, source, changes, ...only}) {
  const {mesh, slot, parts} = await generateWeapon({weapon, source, changes});
  const {describe, selectRows} = await import('./weapon-parts.mjs'), rows = parts.drawnBy(slot);
  const groups = Map.groupBy(selectRows(mesh, rows, only), ({group}) => group);
  return {count: rows.length, assemblies: [...groups].map(([name, rows]) => ({name, records: rows.map(row => describe(mesh, row))}))};
}

// The map compiler's output, or its error.
function compiled(draft) {
  try {
    return {built: compileMaps(root, 'pipe', draft)};
  } catch (error) {
    return {error: cargoError(error)};
  }
}

// Runs the map compiler on a copy of its sources and gives use() the folder that
// holds it, with the output and the error if there was one. documents: by path
// under assets, without .json.
function compileDraft(documents, use) {
  mkdirSync(join(root, 'target'), {recursive: true});
  const folder = mkdtempSync(join(root, 'target/map-source-')), draft = join(folder, 'maps');
  try {
    // The compiler reads the enemies' and meshes' recipes from folders next to the maps.
    for (const name of ['maps', 'enemies', 'meshes']) cpSync(join(root, 'assets', name), join(folder, name), {recursive: true});
    for (const [id, document] of Object.entries(documents)) writeFileSync(join(folder, id + '.json'), JSON.stringify(document));
    return use({draft, ...compiled(draft)});
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}

const ID = /^[a-z][a-z0-9_-]{0,31}$/;
const enemies = () => jsonFiles('assets/enemies');

// Refuses an ID that a new recipe cannot have, or that no file has.
function checkId(kind, id, known, source) {
  if (source ? !ID.test(id) : !known.includes(id))
    throw new Error(source ? `${kind}: ${JSON.stringify(id)} is not an ID` : `${kind}: unknown ${JSON.stringify(id)}, must be one of ${known.join(', ')}`);
}

// source: a whole recipe that stands in for assets/meshes/<mesh>.json, or a new one.
// The game's own compiler checks it. corners: those of its triangles as the host has
// them, three numbers each in centimetres.
export function previewMesh({mesh: id, view, source}) {
  checkId('mesh', id, jsonFiles('assets/meshes'), source);
  const {bytes, corners} = compileDraft(source ? {['meshes/' + id]: source} : {}, ({draft, error}) => {
    const file = join(draft, id + '.mesh');
    if (!existsSync(file)) throw error;
    return {bytes: readFileSync(file), corners: new Float32Array(new Uint8Array(readFileSync(join(draft, id + '.corners'))).buffer)};
  });
  const mesh = load().previewMesh(bytes);
  return {mesh, bytes: bytes.length, corners, picture: meshRecipePicture(mesh, view)};
}

// source: a whole recipe that stands in for assets/enemies/<enemy>.json, or a new
// one. The game's own compiler checks it. If only a map refuses the result, such as
// for its size, `refused` says why. meshes: whole recipes by ID that stand in for
// those in assets/meshes, or new ones.
export function previewEnemy({enemy, state = 'repair', view, source, meshes = {}}) {
  checkId('enemy', enemy, enemies(), source);
  const documents = Object.fromEntries(Object.entries(meshes).map(([id, mesh]) => {
    checkId('meshes', id, [], true);
    return ['meshes/' + id, mesh];
  }));
  if (source) documents['enemies/' + enemy] = source;
  const {bytes, refused} = compileDraft(documents, ({draft, error}) => {
    const file = join(draft, enemy + '.enemy');
    if (!existsSync(file)) throw error;
    return {bytes: readFileSync(file), refused: error?.message};
  });
  const recipe = source ?? readDocument('enemies/' + enemy);
  if (recipe.legs && !['repair', 'dead'].includes(state)) throw new Error(`state: ${enemy} has legs and only walks, must be one of repair, dead`);
  const mesh = load().previewEnemy(bytes, STATES.indexOf(state));
  return {mesh, bytes: bytes.length, refused, picture: enemyPicture(mesh, recipe, view)};
}

// The last model, which src/plant.rs makes without a recipe.
const ROCK = {corners: 9 * 13, triangles: 8 * 12 * 2};

// Plants as the game draws them, one cell for each plant, height and view, and with
// `before` the file on disk next to each. source: {plants: a whole plants.json}.
// changes: as for applyChanges(). heights: in metres, in place of the recipe's. wind:
// times the island's. `room` is what all plants together take of what the game has.
export async function previewPlant({plant, plants, view, views, heights, wind = 1, source = {}, changes = [], before = false}) {
  if (plant === undefined && !plants) throw new Error('plant: missing');
  const shown = listOf(plant, plants, 'plant'), sides = listOf(view ?? (views ? undefined : 'side'), views, 'view');
  if (before && !changes.length && !Object.keys(source).length) throw new Error('before: needs changes or source');
  const stray = Object.keys(source).find(id => id !== 'plants');
  if (stray !== undefined) throw new Error(`source: unknown document ${JSON.stringify(stray)}, must be plants`);
  const read = () => readDocument('plants/plants'), layout = readLayout(readFileSync(join(root, 'src/layout.rs'), 'utf8'));
  const module = new WebAssembly.Module(previewWasm()), {MODEL_CORNERS, MODEL_INDICES} = layout;
  const grow = document => {
    const all = readPlants(document), models = all.map((one, i) => {
      const model = createPreviewWasm(new WebAssembly.Instance(module)).previewPlant(plantWords(one), i, layout);
      if (!model) throw new Error(`${one.id}: its model is larger than the game has room for: ${MODEL_CORNERS} corners and ${MODEL_INDICES / 3 | 0} triangles for all plants. Take fewer limbs or cards`);
      return model;
    });
    const sum = of => models.reduce((sum, model) => sum + of(model), 0);
    return {all, models, document, room: {corners: [sum(m => m.corners.length / 12) + ROCK.corners, MODEL_CORNERS], triangles: [sum(m => m.triangles.length / 3) + ROCK.triangles, MODEL_INDICES / 3 | 0]}};
  };
  const after = grow(applyChanges(changes, {source, known: ['plants'], read}).plants ?? read()), old = before ? grow(read()) : undefined;
  const pick = ({all, models, document}, id) => {
    const i = all.findIndex(one => one.id === id);
    if (i < 0) throw new Error(`plant: unknown ${JSON.stringify(id)}, must be one of ${all.map(one => one.id).join(', ')}`);
    const points = grown(models[i], all[i].height);
    return {path: `/plants/plants/${i}`, recipe: document.plants[i], ...all[i], model: models[i],
      size: {high: Math.max(...points.map(([, y]) => y)), wide: 2 * Math.max(...points.map(([x, , z]) => Math.hypot(x, z)))}};
  };
  const results = shown.map(id => ({...pick(after, id), before: old && pick(old, id)}));
  const cells = results.flatMap(one => (heights ?? [undefined]).flatMap(tall => sides.flatMap(side =>
    [...before ? [[one.before, ' before']] : [], [one, before ? ' after' : '']].map(([{id, model, height, from, roots}, note]) =>
      ({name: `${id} ${side}${tall === undefined ? '' : ` ${tall} m`}${note}`, view: side, model, size: tall ?? height, from, roots, wind})))));
  // One view of several plants or heights side by side, else a row for each of them.
  const group = sides.length * (before ? 2 : 1), across = group === 1 ? Math.min(cells.length, 4) : group;
  return {plants: results, room: after.room, cells: cells.map(({name}) => name), picture: await plantSheet(cells, across, layout)};
}

// The folder of each list in assets/maps/catalog.json.
const MAP_FOLDERS = {maps: '', templates: 'rooms/', assemblies: 'assemblies/', fixtures: 'fixtures/', themes: 'themes/'};

const isEnemy = id => id.startsWith('enemies/') && ID.test(id.slice(8));
const readMap = id => readDocument(isEnemy(id) ? id : 'maps/' + id);
const knownMaps = () => [...jsonFiles('assets/maps'), ...enemies().map(id => 'enemies/' + id)];

// The documents of a call: `source` with the changes on top.
const mapDocuments = ({source, changes}) => applyChanges(changes, {source, known: knownMaps(), read: readMap,
  isNew: id => isEnemy(id) || Object.values(MAP_FOLDERS).some(folder => id.startsWith(folder) && /^[\w-]+$/.test(id.slice(folder.length)))});

// Compiles every map and returns each listing by its map's id, or that of `map`
// alone. source: whole documents by path without .json that stand in for those in
// assets/maps, where a new one must be in the source's catalog, or for
// assets/enemies as enemies/<id>, where a new one just counts.
function compileListings(map, source) {
  const ids = Object.keys(source), known = knownMaps();
  for (const [list, folder] of Object.entries(MAP_FOLDERS)) {
    const names = source.catalog?.[list];
    if (Array.isArray(names)) known.push(...names.filter(name => /^[\w-]+$/.test(name)).map(name => folder + name).filter(id => !known.includes(id)));
  }
  known.sort();
  const stray = ids.find(id => !known.includes(id) && !isEnemy(id));
  if (stray !== undefined) throw new Error(`source: unknown document ${JSON.stringify(stray)}, must be one of ${known.join(', ')}`);
  const report = ({built, error}) => {
    if (error) throw error;
    if (map !== undefined && !built.maps.includes(map)) throw new Error(`map: unknown ${JSON.stringify(map)}, must be one of ${built.maps.join(', ')}`);
    return new Map(built.maps.filter(id => map === undefined || id === map).map(id => [id, readFileSync(join(built.out_dir, id + '.txt'), 'utf8')]));
  };
  if (ids.length) return compileDraft(Object.fromEntries(ids.map(id => [isEnemy(id) ? id : 'maps/' + id, source[id]])), report);
  return report(compiled());
}

// The budget of every map, or of `map` alone with the `sections` of its listing.
// changes: as for applyChanges(), on top of `source`.
export function checkMaps({map, sections = [], source, changes} = {}) {
  if (sections.length && map === undefined) throw new Error('sections: needs map');
  return [...compileListings(map, mapDocuments({source, changes}))].map(([id, listing]) =>
    ({id, budget: budget(listing), sections: [...new Set(sections)].map(name => ({name, records: section(listing, name)}))}));
}

// The place and size of each record of one kind in a listing, in centimetres.
const triple = text => text.split(',').map(Number);
const places = (listing, kind) => [...listing.matchAll(new RegExp(`^${kind} .*`, 'gm'))].map(([line]) => {
  const field = name => new RegExp(` ${name}=\\(?([^\\s)]+)`).exec(line)?.[1];
  return {id: field('id'), at: triple(field('at')), size: triple(field('size') ?? ''), turn: +(field('turn') ?? 0),
    flare: +(field('flare') ?? 0), bevel: +(field('bevel') ?? 0)};
});

// The structural records of a listing, 17 numbers each as in <id>.parts, and the
// cargo, which rooms.rs makes into boxes only for the level in the page.
// Exported for the test that compares them with the page's mesh.
export function mapRecords(listing) {
  const parts = [...listing.matchAll(/^Part \{.*/gm)].map(([line]) => line.match(/-?\d+/g).map(Number));
  const cargo = places(listing, 'CARGO').map(({at: [x, y, z], size: [w, l, h], bevel}) =>
    [0, 0, x - Math.trunc(w / 2), y - Math.trunc(l / 2), z, w, l, h, 0, 0, 0, 0, 5, -1, 5, 6 | (bevel && 16), -1]);
  return [...parts, ...cargo];
}

// Where the player starts in the spawn room's frame: src/maps.rs has the rules.
function spawnAt(map, read) {
  const {extends: base, spawn, spawnAt: at} = read(map);
  return at ?? (base === undefined || spawn !== undefined ? [0, 0, 0] : spawnAt(base, read));
}

const WALL = 20, EYE = 165; // a wall's thickness and the player's eye height
const turned = ([x, y], turn) => [[x, y], [-y, x], [-x, -y], [y, -x]][turn % 4];
const metres = list => list.map(cm => cm / 100);

// The tops of the walls, which have no faces there: footprints for the view from
// above. A wall stands on or just below a floor, so what hangs over a doorway is
// none, and the doorway stays open.
function wallTops(records, floors) {
  const tops = [];
  for (const [kind, turn, x, y, z, w, l, h, offset, width, sill, , , , top] of records) {
    if (kind > 1 || top >= 0 || h < 200 || !floors.has(z) && !floors.has(z + WALL)) continue;
    const spans = kind === 1 && width > 0 && sill === 0 ? [[0, offset], [offset + width, w]] : [[0, w]];
    for (const [from, to] of spans) {
      const [a, b] = [turned([from, 0], turn), turned([to, l], turn)];
      if (to > from) tops.push(metres([x + Math.min(a[0], b[0]), y + Math.min(a[1], b[1]), x + Math.max(a[0], b[0]), y + Math.max(a[1], b[1]), z + h]));
    }
  }
  return tops;
}

// A picture of a map, or of one room: from above without ceilings, or from inside
// the room. source, changes: as for checkMaps.
export function previewMap({map, room, view = 'above', turn, source, changes}) {
  if (view === 'inside' && room === undefined) throw new Error('view: inside needs room');
  if (view !== 'inside' && turn !== undefined) throw new Error('turn: needs view inside');
  const documents = mapDocuments({source, changes}), listing = compileListings(map, documents).get(map), rooms = places(listing, 'ROOM');
  const shown = rooms.find(({id}) => id === room);
  if (room !== undefined && !shown) throw new Error(`room: unknown ${JSON.stringify(room)}, must be one of ${rooms.map(({id}) => id).join(', ')}`);
  const records = mapRecords(listing), mesh = load().previewMap(records.flat());
  let box, eye;
  if (shown) {
    // The room with its walls, and a vault's sides where they lean out.
    const half = [0, 1].map(k => shown.size[k] / 2 + WALL + (shown.turn % 2 === k ? shown.flare : 0)), [x, y, z] = shown.at;
    box = metres([x - half[0], y - half[1], z - WALL, x + half[0], y + half[1], z + shown.size[2] + WALL]);
    // Back from the middle to the edge of the floor, or half the room is behind the eye.
    const back = turned([0, -shown.size[turn % 2 ? 0 : 1] / 2], turn ?? 0);
    if (view === 'inside') eye = metres([x + back[0], y + back[1], z + EYE]);
  }
  const read = id => documents[id] ?? readMap(id);
  const first = rooms[+/^SPAWN +(\d+)/m.exec(listing)[1]], start = turned(spawnAt(map, read), first.turn).map((v, k) => first.at[k] + v);
  const marks = [{kind: 'start', text: 'start', at: start}, ...places(listing, 'LIFT').map(({at}) => ({kind: 'lift', text: 'lift', at})),
    ...places(listing, 'DOOR').map(({id, at}) => ({kind: 'door', text: id, at}))].map(mark => ({...mark, at: metres(mark.at)}));
  const inBox = ({at}) => !box || [0, 1].every(k => at[k] >= box[k] && at[k] <= box[k + 3]);
  return {count: mesh.count, ...mapPicture(mesh, eye ? {box, eye, turn} : {box, marks: marks.filter(inBox),
    cuts: wallTops(records, new Set(rooms.map(({at}) => at[2]))),
    rooms: (shown ? [shown] : rooms).map(({id, at}) => ({text: id, at: metres(at)}))})};
}
