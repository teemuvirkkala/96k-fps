// Lists what each page keeps of the recipes, what it leaves out, and why (#392):
//   node tools/live-assets.mjs [--json]    after npm run build:pages
// src/live.rs decides about the texture layers, for the build. The rest was decided before
// that, by the map, the weapons' catalog and the operators that the kept programs use.
// See docs/size.md#what-each-page-keeps.
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {compileMaterial, readCatalog} from './compile-materials.mjs';
import {OPERATORS} from './operators.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
// In the order of their codes in src/modules/level/mesh.rs. A box is a hull there.
const MESH_OPERATORS = ['hull', 'select', 'inset', 'extrude', 'material'];

const row = (kind, id, why) => ({kind, id, kept: why.length > 0, why});
const found = (kind, items, why) => items.map(({id, kept}) => row(kind, id, kept ? [why] : []));

// The rows of a page with a level, from the live.json that its build wrote.
export function levelRows(live, base = root) {
  const materials = readCatalog(base).map((id, layer) => ({id, layer, why: live.layers[layer], expanded: compileMaterial(id, base).expanded}));
  const users = op => materials.filter(({why, expanded}) => why.length && expanded.some(row => op === 'warp' ? row.warp : row.op === op)).map(({id}) => id);
  return [
    ...found('map', live.maps, 'the build chose it'),
    ...materials.map(({id, layer, why}) => row('material', `${layer} ${id}`, why)),
    ...[...Object.keys(OPERATORS), 'warp'].map(op => row('material operator', op, users(op))),
    ...found('record', live.records, 'the map has one'),
    ...found('mesh', live.meshes, 'the map or an enemy on it has one'),
    ...MESH_OPERATORS.map((op, i) => row('mesh operator', op, live.meshOperators >> i & 1 ? ['a kept mesh uses it'] : [])),
    ...found('enemy', live.enemies, 'the map has one'),
  ];
}

// What only the game takes in, straight from the recipes.
export function gameRows(base = root) {
  const at = (...path) => join(base, 'assets', ...path);
  const weapons = json(at('weapons/catalog.json')), loadout = [weapons.base, ...weapons.equipped];
  const cues = Object.fromEntries(loadout.map(id => [json(at('weapons', id + '.json')).cue, `the weapon ${id} fires with it`]));
  return [
    ...weapons.modes.map(id => row('weapon', id, loadout.includes(id) ? ['it is in the loadout'] : [])),
    ...json(at('sounds/cues.json')).cues.map(({id}) => row('sound', id, [cues[id] ?? 'not certain: the page plays sounds by their number'])),
    ...json(at('plants/plants.json')).plants.map(({id}) => row('plant', id, ['the island chooses from all while the page runs'])),
    ...readdirSync(at('music')).filter(file => file.endsWith('.json')).sort().map(file => json(at('music', file)))
      .map(({id, area}) => row('music', id, area ? [`it plays in the area ${area}`] : [])),
  ];
}

export function listing(base = root) {
  const live = folder => {
    const path = join(base, 'target', folder, 'live.json');
    if (!existsSync(path)) throw new Error(`${path} does not exist: run npm run build:pages first`);
    return json(path);
  };
  return {game: [...levelRows(live(''), base), ...gameRows(base)], core: levelRows(live('core'), base), walkable: [], minimal: [], interior: []};
}

export function format(pages) {
  return Object.entries(pages).map(([page, rows]) => `## ${page}\n\n` + (rows.length ?
    `| Kind | Name | Stays | Why |\n|---|---|---|---|\n${rows.map(({kind, id, kept, why}) => `| ${kind} | ${id} | ${kept ? 'yes' : 'no'} | ${kept ? why.join('; ') : 'nothing uses it'} |`).join('\n')}\n` :
    'It takes in no recipe. Its room and its materials are in its own sources.\n')).join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const pages = listing();
    console.log(process.argv.includes('--json') ? JSON.stringify(pages, null, 1) : format(pages));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
