// The tool for sculpted meshes (assets/meshes).
import {fromRust} from './recipes.mjs';
import {tryRecipes} from '../recipe-tree.mjs';
import {BASE_HASHES, BEFORE, VIEW, changes} from './schemas.mjs';
import {TRY, compared, step, text} from './tool.mjs';

// The map compiler checks the meshes, the enemies made of them and the maps that place
// those. It reads the weapons too, and through them the sounds.
export const MAP_COMPILER = {name: 'maps', reads: ['meshes', 'enemies', 'maps', 'weapons', 'sounds'], cargo: true, run: async args => (await import('../check/maps.mjs')).checkMaps(args)};

export const meshRecipes = {...fromRust('meshes'), compiler: MAP_COMPILER};

export const meshes = {
  preview_mesh: {
    description: 'Compiles a mesh recipe with the game\'s own checks, builds it with the game\'s code and returns a picture, its vertex count and its compiled size. ' +
      'Each material is one flat colour. Changes no file. Format: describe_recipe with kind "meshes". To see one on an enemy, use preview_enemy.',
    cargo: true,
    guide: {when: TRY, say: 'preview_mesh'},
    properties: {
      mesh: {type: 'string', description: 'The mesh\'s id, such as "crate"'},
      view: VIEW,
      changes: changes('meshes', [{op: 'replace', path: '/meshes/crate/rows/3/by', value: -10}]),
      baseHashes: BASE_HASHES,
      before: BEFORE,
      source: {type: 'object', description: 'In place of changes: a changed recipe to try, whole, as get_recipe gives it. A new one needs an "id" like mesh'},
    },
    required: ['mesh'],
    async run({source, ...args}, kinds = [meshRecipes]) {
      const {previewMesh} = await import('../preview/meshes.mjs');
      const {mesh, bytes, before, ...shown} = previewMesh({source, ...args}, await tryRecipes(args, {home: 'meshes', kinds}));
      return [text(`${step(before?.mesh.count, mesh.count)} vertices, ${step(before?.bytes, bytes)} bytes`), ...compared(args.mesh, {...shown, before})];
    },
  },
};
