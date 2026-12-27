// The tools for the maps (assets/maps), which also check the enemies in them.
import {SECTIONS} from '../../maps.mjs';
import {tryRecipes} from '../../recipe-tree.mjs';
import {MAP_COMPILER} from '../meshes.mjs';
import {fromRust} from '../recipes.mjs';
import {BASE_HASHES, BEFORE, changes} from '../schemas.mjs';
import {TRY, compared, mapLine, shortened, step, text} from '../tool.mjs';
import {enemyRecipes} from './enemies.mjs';

const MAP_SOURCE = {type: 'object', description: 'In place of whole documents in changes: changed documents to try, whole and by path without .json, such as {"assemblies/start": {...}}. The others come from assets/maps. List a new one in "catalog" too. "enemies/<id>" is a recipe of assets/enemies'};
const MAP_CHANGES = changes('maps', [{op: 'replace', path: '/maps/assemblies/start/objects/0/at/0', value: 150}]);
const SECTION_NAMES = {type: 'array', items: {type: 'string', enum: Object.keys(SECTIONS)}, description: 'Parts of the map\'s listing to show too: rooms with their connections, lights with what they reach, the routes checked on foot, and the theme details skipped for lack of room. Needs map. A reply stays under 10 KB'};
const MAP_FORM = {home: 'maps', also: ['enemies']};

export const mapRecipes = {...fromRust('maps'), compiler: MAP_COMPILER, properties: {
  map: {type: 'string', description: 'Report the limits of this map alone, such as "level". Mistakes in the others still count'}, sections: SECTION_NAMES}};

export const maps = {
  preview_map: {
    description: 'Compiles the maps and returns a picture of one, or of one room, with the number of vertices drawn. From above it names the rooms and marks the start, the doors and the lift. ' +
      'Shows shape and placement in a flat colour per material, not the game\'s textures or light. Leaves out door slabs, pickups and enemies. Changes no file. Format: describe_recipe with kind "maps".',
    cargo: true,
    guide: {when: TRY, say: 'preview_map', last: true},
    properties: {
      map: {type: 'string', description: 'The map\'s id, such as "level"'},
      room: {type: 'string', description: 'Show only this room, such as "start/service-bay"'},
      view: {type: 'string', enum: ['above', 'inside'], description: '"above", the default, has north up and no ceilings. "inside" needs room and looks across it at eye height, from the middle of the side behind'},
      turn: {type: 'integer', minimum: 0, maximum: 3, description: 'For "inside", which way to look in quarter turns counterclockwise: 0 north (+Y), the default, 1 west, 2 south, 3 east'},
      changes: MAP_CHANGES,
      baseHashes: BASE_HASHES,
      before: BEFORE,
      source: MAP_SOURCE,
    },
    required: ['map'],
    async run(args, kinds = [mapRecipes, enemyRecipes]) {
      const {previewMap} = await import('../../preview/maps.mjs');
      const {count, drawn, before, ...shown} = previewMap(args, await tryRecipes(args, {...MAP_FORM, kinds}));
      const all = step(before?.count, count), name = args.room ?? args.map;
      return [text(args.room === undefined ? `${args.map}: ${all} vertices` : `${args.room}: ${step(before?.drawn, drawn)} of the ${all} vertices in ${args.map}`), ...compared(name, {...shown, before})];
    },
  },
  check_maps: {
    description: 'Compiles and validates every map in assets/maps. Returns what each map uses of the runtime\'s limits, or the compiler\'s errors with file and field. ' +
      'Give changes, or changed documents in source, to try them. Changes no file. Format: describe_recipe with kind "maps".',
    cargo: true,
    guide: {when: 'To check maps and enemies, and see their use of the limits, lights and routes', say: 'check_maps'},
    properties: {
      changes: MAP_CHANGES,
      baseHashes: BASE_HASHES,
      source: MAP_SOURCE,
      map: {type: 'string', description: 'Report only this map, such as "level". An error in any map is still reported'},
      sections: SECTION_NAMES,
    },
    async run(args, kinds = [mapRecipes, enemyRecipes]) {
      const {checkMaps} = await import('../../preview/maps.mjs');
      return [text(checkMaps(args, await tryRecipes(args, {...MAP_FORM, kinds})).map(({id, budget, sections}) => [
        mapLine(id, budget),
        ...shortened(sections, 9000, name => `ask for ${name} alone, or read <dir>/<map>.txt after npm run maps -- <dir>`)
          .map(({name, records}) => `\n${name}:\n${records.join('\n') || 'none'}`),
      ].join('\n')).join('\n'))];
    },
  },
};
