// The tool for the enemies (assets/enemies).
import {STATES} from '../../enemy-picture.mjs';
import {fromRust} from '../recipes.mjs';
import {VIEW} from '../schemas.mjs';
import {TRY, image, number, text} from '../tool.mjs';

export const enemyRecipes = fromRust('enemies');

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
      source: {type: 'object', description: 'A changed recipe to try, whole. A new one needs an "id" like enemy'},
      meshes: {type: 'object', description: 'Changed or new recipes of assets/meshes that its "mesh" rows name, whole and by id'},
    },
    required: ['enemy'],
    async run(args) {
      const {previewEnemy} = await import('../../preview/enemies.mjs');
      const {mesh, bytes, refused, picture} = previewEnemy(args);
      const note = `${number(mesh.count)} vertices in ${mesh.rows.length / 16} parts, ${number(bytes)} bytes for the model`;
      return [text(refused ? `${note}\nThe maps refuse it:\n${refused}` : note), image(picture)];
    },
  },
};
