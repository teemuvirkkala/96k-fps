// The tools for the weapons (assets/weapons).
import {VIEWS} from '../../picture.mjs';
import {BASE_HASHES, BEFORE, VIEW, changes} from '../schemas.mjs';
import {TRY, image, number, shortened, step, text} from '../tool.mjs';
import {soundRecipes} from './sounds.mjs';

// The rows that a highlight lit on one side of a weapon, in a few lines.
const LIT_LINES = 8;
const litRows = (lit, note) => lit && [`highlighted${note}: ${lit.length ? '' : 'none, no path names a row of it'}`.trim(),
  ...lit.slice(0, LIT_LINES), ...lit.length > LIT_LINES ? [`and ${lit.length - LIT_LINES} more rows`] : []].join('\n  ');

const WEAPON_SOURCE = {type: 'object', description: 'In place of whole documents in changes: changed ones by file name without .json, such as {"finishes": {...}}. The others come from assets/weapons'};
const WEAPON_CHANGES = changes('weapons', [{op: 'remove', path: '/weapons/assemblies/assemblies/display/6'}, {op: 'replace', path: '/weapons/finishes/finishes/0/color', value: [.2, .2, .25]}]);

// A weapon names its cue in the sounds.
export const weaponRecipes = {kind: 'weapons', describe: async () => (await import('../../describe-weapons.mjs')).describeWeapons(),
  compiler: {name: 'weapons', reads: ['weapons', 'sounds'], cargo: false, run: async args => (await import('../../check/weapons.mjs')).checkWeapons(args)}};

export const weapons = {
  preview_weapon: {
    description: 'Compiles the weapon recipes in assets/weapons, generates a weapon\'s mesh and returns a shaded picture, its vertex count and the recipe\'s size. ' +
      'With several weapons or views, or with before, it is one sheet with a name on each cell. ' +
      'Shows shape and finishes with a fixed 30 on the screen, but not carvings, wear or the game\'s exact shading. Changes no file. Format: describe_recipe with kind "weapons".',
    cargo: true,
    guide: {when: TRY, say: 'preview_weapon (list_parts finds the row behind a part)'},
    properties: {
      weapon: {type: 'string', description: 'The weapon\'s id, such as "splitrail"'},
      weapons: {type: 'array', items: {type: 'string'}, description: 'Several ids, in place of weapon'},
      view: VIEW,
      views: {type: 'array', items: {type: 'string', enum: Object.keys(VIEWS)}, description: 'Several sides, in place of view'},
      changes: WEAPON_CHANGES,
      baseHashes: BASE_HASHES,
      source: WEAPON_SOURCE,
      before: BEFORE,
      highlight: {type: 'array', items: {type: 'string'}, description: 'Paths of rows, as list_parts gives them, to draw in one bright colour with the rest dimmed. ' +
        'A path to a whole assembly works too. Paths count after the changes, and with before also in the files on disk, where the same path may name another row'},
    },
    async run(args, kinds = [weaponRecipes, soundRecipes]) {
      const {previewWeapon} = await import('../../preview/weapons.mjs');
      const {weapons, cells, picture} = await previewWeapon(args, kinds);
      const notes = weapons.flatMap(({weapon, weapons: gun, mesh, bytes, lit, before, isNew}) => [
        `${weapons.length > 1 ? weapon + ': ' : ''}${step(before?.mesh.count, mesh.count)} vertices, ` +
          `${step(before?.bytes, bytes)} bytes for the recipe of ${gun.join(', ')} together`,
        ...isNew ? [`${weapon} is new: the files have none to show before the changes`] : [],
        ...before?.lit ? [litRows(before.lit, ' before')] : [], ...lit ? [litRows(lit, before ? ' after' : '')] : []]);
      return [text([...notes, ...cells.length > 1 ? [`cells: ${cells.join(', ')}`] : []].join('\n')), image(picture)];
    },
  },
  list_parts: {
    description: 'Lists the rows that make up a weapon, by assembly: the path of each, as changes and highlight of preview_weapon take it (put /weapons in front for check_recipes), its operator, materials, centre and size. ' +
      'Use it to find the row behind something in a picture. Places are forward, up and left in the weapon as drawn, so the warps of its recipe count. ' +
      'A repeat is one row with all its copies: add /rows/<n> to its path for one row within it. "mirrored" says that the row is on the other side of the middle too. A reply stays under 10 KB, so narrow it down.',
    cargo: true,
    properties: {
      weapon: {type: 'string', description: 'The weapon\'s id, such as "splitrail"'},
      assembly: {type: 'string', description: 'Only this assembly, such as "display", or "parts" or "additions" for what the weapon adds of its own'},
      material: {type: 'integer', minimum: 0, maximum: 9, description: 'Only rows with this material'},
      box: {type: 'array', items: {type: 'number'}, minItems: 6, maxItems: 6, description: 'Only rows that reach into this box: [x, y, z] of its low corner, then of the high one'},
      changes: WEAPON_CHANGES,
      baseHashes: BASE_HASHES,
      source: WEAPON_SOURCE,
    },
    required: ['weapon'],
    async run(args, kinds = [weaponRecipes, soundRecipes]) {
      const {listParts} = await import('../../preview/weapons.mjs');
      const {count, assemblies} = await listParts(args, kinds), found = assemblies.reduce((sum, {records}) => sum + records.length, 0);
      return [text([`${number(found)} of ${number(count)} rows of ${args.weapon}`,
        ...shortened(assemblies, 9000, name => `ask for assembly ${name} alone, a material or a box`).flatMap(({records}) => records)].join('\n'))];
    },
  },
};
