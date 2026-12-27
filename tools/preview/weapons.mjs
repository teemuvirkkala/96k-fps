// Weapon recipes in, meshes, rows and pictures out.
import {applyChanges} from '../changes.mjs';
import {weaponPicture, weaponSheet} from '../weapon-picture.mjs';
import {load} from './crate.mjs';
import {jsonFiles, listOf, readDocument} from './documents.mjs';

const SHARED = ['catalog', 'assemblies', 'finishes'];
const WEAPON = /^[a-z][a-z0-9_-]*$/;

// The list of base assemblies that src/applications/game/splitrail.js took from assemblies.json as it
// loaded. It keeps this one, so another recipe's names go into it.
let names;

// source: whole documents by name that stand in for those in assets/weapons.
// parts: its rows, as tools/weapon-parts.mjs has them.
export async function compileWeapon(weapon, source = {}) {
  // Keeps src/applications/game/weapons.js from resolving the catalog on disk as it loads.
  Object.assign(globalThis, {BUNDLED: true, WEAPON_ROWS: []});
  const [{default: shared}, {readRecipe}, {catalog, resolveModes}, {compileWeapons, glassAxis}, {finishConstants}, {rowsOf}] = await Promise.all([
    import('../../assets/weapons/assemblies.json', {with: {type: 'json'}}), import('../../src/applications/game/weapon-source.js'), import('../../src/applications/game/weapon-catalog.js'),
    import('../compile-weapons.mjs'), import('../weapon-finishes.mjs'), import('../weapon-parts.mjs')]);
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
    const {drawnBy} = result.parts, {findRows, describe} = await import('../weapon-parts.mjs');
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
  const {describe, selectRows} = await import('../weapon-parts.mjs'), rows = parts.drawnBy(slot);
  const groups = Map.groupBy(selectRows(mesh, rows, only), ({group}) => group);
  return {count: rows.length, assemblies: [...groups].map(([name, rows]) => ({name, records: rows.map(row => describe(mesh, row))}))};
}
