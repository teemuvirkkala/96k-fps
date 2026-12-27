// The tool for the enemies (assets/enemies).
import {STATES} from '../../enemy-picture.mjs';
import {tryRecipes} from '../../recipe-tree.mjs';
import {MAP_COMPILER, meshRecipes} from '../meshes.mjs';
import {fromRust} from '../recipes.mjs';
import {BASE_HASHES, BEFORE, VIEW, changes} from '../schemas.mjs';
import {TRY, compared, step, text} from '../tool.mjs';

export const enemyRecipes = {...fromRust('enemies'), compiler: MAP_COMPILER};

export const enemies = {
  preview_enemy: {
    description: 'Compiles an enemy recipe with the game\'s own checks, builds its model and returns a picture of it at rest in one state, its vertex count and its compiled size. ' +
      'White lines are the box that shots, walls and crates meet, and yellow ones the sensor\'s. Each material is one flat colour. Changes no file. Format: describe_recipe with kind "enemies".',
    cargo: true,
    guide: {when: TRY, say: 'preview_enemy', last: true},
    properties: {
      enemy: {type: 'string', description: 'The enemy\'s id, such as "crawler"'},
      state: {type: 'string', enum: STATES, description: 'The state to pose it in: "repair" by default. One with legs has only "repair" and "dead"'},
      view: VIEW,
      changes: changes('enemies', [{op: 'replace', path: '/enemies/crawler/poses/repair/arm', value: 20}]),
      baseHashes: BASE_HASHES,
      before: BEFORE,
      source: {type: 'object', description: 'In place of changes: a changed recipe to try, whole. A new one needs an "id" like enemy'},
      meshes: {type: 'object', description: 'With source, or alone: changed or new recipes of assets/meshes that its "mesh" rows name, whole and by id'},
    },
    required: ['enemy'],
    async run({source, ...args}, kinds = [enemyRecipes, meshRecipes]) {
      const {previewEnemy} = await import('../../preview/enemies.mjs');
      const {mesh, bytes, refused, before, ...shown} = previewEnemy({source, ...args}, await tryRecipes(args, {home: 'enemies', kinds}));
      const note = `${step(before?.mesh.count, mesh.count)} vertices in ${step(before && before.mesh.rows.length / 16, mesh.rows.length / 16)} parts, ${step(before?.bytes, bytes)} bytes for the model`;
      return [text(refused ? `${note}\nThe maps refuse it:\n${refused}` : note), ...compared(args.enemy, {...shown, before})];
    },
  },
};
