// Weapon recipes in, meshes, rows and pictures out.
import {describeSounds} from '../describe-sounds.mjs';
import {describeWeapons} from '../describe-weapons.mjs';
import {splitPath} from '../changes.mjs';
import {recipesOnDisk, tryRecipes} from '../recipe-tree.mjs';
import {weaponPicture, weaponSheet} from '../weapon-picture.mjs';
import {load} from './crate.mjs';
import {listOf, needsChanges} from './documents.mjs';

const SHARED = ['catalog', 'assemblies', 'finishes'];
const FILE = 'weapons/', CUES = 'sounds/cues';

// The list of base assemblies that src/applications/game/splitrail.js took from assemblies.json as it
// loaded. It keeps this one, so another recipe's names go into it.
let names;
// The cues that src/applications/game/weapon-catalog.js has now, as text.
let heard;

// Compiles a weapon of a tree of tools/recipe-tree.mjs. parts: its rows, as
// tools/weapon-parts.mjs has them.
async function compileFrom(weapon, tree) {
  // Keeps src/applications/game/weapons.js and src/applications/game/sound-cues.js from checking the files on disk as they load.
  Object.assign(globalThis, {BUNDLED: true, WEAPON_ROWS: []});
  const [{default: shared}, {cues, cuesOf}, {catalog, resolveModes}, {compileWeapons, glassAxis}, {finishConstants}, {rowsOf}] = await Promise.all([
    import('../../assets/weapons/assemblies.json', {with: {type: 'json'}}), import('../../src/applications/game/sound-cues.js'), import('../../src/applications/game/weapon-catalog.js'),
    import('../compile-weapons.mjs'), import('../weapon-finishes.mjs'), import('../weapon-parts.mjs')]);
  const read = id => {
    // As src/applications/game/weapon-source.js says it.
    if (!tree.has(FILE + id)) throw new Error(`${id}.json: does not exist`);
    return tree.read(FILE + id);
  };
  if (tree.text(CUES) !== heard) {
    const own = cuesOf(tree.read(CUES));
    for (const id of Object.keys(cues)) delete cues[id];
    Object.assign(cues, own);
    heard = tree.text(CUES);
  }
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
  const modes = listed.includes(weapon) || SHARED.includes(weapon) || !tree.has(FILE + weapon) ? listed : [...listed, weapon];
  if (!modes.includes(weapon)) throw new Error(`weapon: unknown ${JSON.stringify(weapon)}, must be one of ${modes.join(', ')}`);
  const gun = catalog(id => id === 'catalog' ? {...read(id), modes} : read(id));
  if (![gun.base, ...gun.equipped ?? []].includes(weapon)) gun.equipped = [weapon];
  const files = compileWeapons(gun);
  glassAxis(resolveModes(gun));
  const screen = +finishConstants(read).REAR_SCREEN_Y;
  const weapons = [gun.base, ...gun.equipped];
  return {bytes: files['weapons.bin'], omitted: JSON.parse(files['weapons-preview.json']).omitted,
    weapons, slot: weapons.indexOf(weapon), finishes: read('finishes').finishes, screen, parts: rowsOf(gun, read('assemblies'), read)};
}

// Refuses a document in `source` that no weapon would read.
function refuseStray(source, tree, shown) {
  const {modes} = tree.read(FILE + 'catalog'), known = [...SHARED, ...Array.isArray(modes) ? modes : [], ...shown];
  const stray = Object.keys(source).find(id => !known.includes(id));
  if (stray !== undefined) throw new Error(`source: unknown document ${JSON.stringify(stray)}, must be one of ${[...new Set(known)].join(', ')}`);
}

// compileFrom() with whole documents by name that stand in for those in assets/weapons.
export const compileWeapon = (weapon, source = {}) =>
  compileFrom(weapon, recipesOnDisk(['weapons', 'sounds']).with(Object.fromEntries(Object.entries(source).map(([id, document]) => [FILE + id, document]))));

const KINDS = [{kind: 'weapons', describe: describeWeapons}, {kind: 'sounds', describe: describeSounds}];
// The trees of a call. kinds: as for tryRecipes().
const treesOf = async (args, kinds, shown) => {
  const trees = await tryRecipes(args, {home: 'weapons', kinds});
  if (args.source) refuseStray(args.source, trees.tried, shown);
  return trees;
};

// What compileWeapon() gives, with the mesh and the length of the bytes in their place.
async function weaponMesh(api, weapon, tree) {
  const compiled = await compileFrom(weapon, tree), {bytes, omitted, weapons, slot} = compiled;
  try {
    return {...compiled, weapon, bytes: bytes.length, mesh: api.previewWeapon(bytes, slot, omitted)};
  } catch (error) {
    // The host has checked the recipe, so Rust only lacks room for its weapons.
    if (error.status !== -5) throw error;
    throw new Error(`catalog.equipped: ${weapons.length - 1} weapons are more than assets/weapons/catalog.json has. ` +
      'Replace one, or edit the file first');
  }
}

// The weapons with their meshes and one picture: a sheet if there are more cells
// than one. source, changes, baseHashes, kinds: as for tryRecipes(). before: the files
// on disk too, in `before` of each weapon that they have. highlight: paths of rows,
// found on each side by itself.
export async function previewWeapon({weapon, weapons, view, views, before = false, highlight, ...args}, kinds = KINDS) {
  if (weapon === undefined && !weapons) throw new Error('weapon: missing');
  const shown = listOf(weapon, weapons, 'weapon'), sides = listOf(view ?? (views ? undefined : 'angle'), views, 'view');
  if (before) needsChanges(args);
  const {disk, tried} = await treesOf(args, kinds, shown), api = load(), found = new Set(), results = [];
  // list_parts gives the paths without the kind, and changes may have it.
  highlight = highlight?.map(path => path.startsWith('/' + FILE) && splitPath(path.slice(FILE.length), tried.paths('weapons').map(path => path.slice(FILE.length))).id ? path.slice(FILE.length) : path);
  const marked = async (id, tree) => {
    const result = await weaponMesh(api, id, tree);
    if (!highlight) return result;
    const {drawnBy} = result.parts, {findRows, describe} = await import('../weapon-parts.mjs');
    const own = drawnBy(result.slot), hits = highlight.map(path => findRows(own, path));
    hits.forEach(({rows}, i) => { if (rows.length) found.add(i); });
    return {...result, highlight: hits.flatMap(({ranges}) => ranges), lit: hits.flatMap(({rows}) => rows.map(row => describe(result.mesh, row)))};
  };
  for (const id of shown) {
    const after = await marked(id, tried);
    results.push({...after, isNew: before && !disk.has(FILE + id), before: before && disk.has(FILE + id) ? await marked(id, disk).catch(error => { throw new Error('before: ' + error.message); }) : undefined});
  }
  const lost = highlight?.findIndex((_, i) => !found.has(i)) ?? -1;
  if (lost >= 0) throw new Error(`highlight[${lost}]: ${JSON.stringify(highlight[lost])} names no row of ${shown.join(' or ')}`);
  const cells = results.flatMap(after => sides.flatMap(side => [...before ? [[after.before, after.before ? ' before' : ' before - none']] : [], [after, before ? ' after' : '']]
    .map(([weapon, note]) => ({weapon, view: side, name: `${after.weapon} ${side}${note}`}))));
  return {weapons: results, cells: cells.map(({name}) => name),
    picture: cells.length === 1 ? weaponPicture(cells[0].weapon, cells[0].view) : weaponSheet(cells, cells.length / results.length, before ? 2 : 1)};
}

// One weapon without a picture. source, changes, baseHashes: as for previewWeapon().
export const generateWeapon = async ({weapon, ...args}, kinds = KINDS) => weaponMesh(load(), weapon, (await treesOf(args, kinds, [weapon])).tried);

// The rows of a weapon in the order of the mesh, one line each by assembly, and how
// many it has. assembly, material, box: as for selectRows().
export async function listParts({weapon, source, changes, baseHashes, ...only}, kinds) {
  const {mesh, slot, parts} = await generateWeapon({weapon, source, changes, baseHashes}, kinds);
  const {describe, selectRows} = await import('../weapon-parts.mjs'), rows = parts.drawnBy(slot);
  const groups = Map.groupBy(selectRows(mesh, rows, only), ({group}) => group);
  return {count: rows.length, assemblies: [...groups].map(([name, rows]) => ({name, records: rows.map(row => describe(mesh, row))}))};
}
