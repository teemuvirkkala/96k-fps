// The tool for the plants of the island (assets/plants).
import {PLANT_VIEWS} from '../../plant-picture.mjs';
import {fromRust} from '../recipes.mjs';
import {BASE_HASHES, BEFORE, changes} from '../schemas.mjs';
import {TRY, image, number, step, text} from '../tool.mjs';

export const plantRecipes = {...fromRust('plants'), compiler: {name: 'plants', reads: ['plants'], cargo: true, run: async args => (await import('../../check/plants.mjs')).checkPlants(args)}};

export const plants = {
  preview_plant: {
    description: 'Grows plants of the island from their recipes in assets/plants with the game\'s own code and returns a picture drawn by the game\'s own shaders on flat, sunny ground, ' +
      'the size of each model and what all plants together take of the game\'s limits. Several plants, views or heights, or before, make one sheet, where one view of plants of about the same size has one scale. ' +
      'Shows models as they are close by, not the flat pictures of far trees. Draws in a headless browser, so it needs Playwright. Changes no file. Format: describe_recipe with kind "plants".',
    cargo: true,
    guide: {when: TRY, say: 'preview_plant', last: true},
    properties: {
      plant: {type: 'string', description: 'The plant\'s id, such as "huasai"'},
      plants: {type: 'array', items: {type: 'string'}, description: 'Several ids, in place of plant'},
      view: {type: 'string', enum: PLANT_VIEWS, description: '"side", the default, shows all of it with a ruler. "player" is what one sees standing near it. "crown" and "foot" fit only that part, and "above" looks down'},
      views: {type: 'array', items: {type: 'string', enum: PLANT_VIEWS}, description: 'Several views, in place of view'},
      heights: {type: 'array', items: {type: 'number', minimum: .1, maximum: 80}, description: 'Heights in metres to draw each plant at, in place of the recipe\'s, such as [9, 14, 20] for a young, a grown and an old one. The island grows it from range[0] to range[1] times height'},
      wind: {type: 'number', minimum: 0, maximum: 20, description: 'How strong the wind presses, in times the island\'s steady wind: 1 by default, 0 for still air'},
      changes: changes('plants', [{op: 'replace', path: '/plants/plants/plants/2/hang', value: 1}]),
      baseHashes: BASE_HASHES,
      source: {type: 'object', description: 'In place of a whole document in changes: a changed one, as {"plants": {...}}. The other comes from assets/plants/plants.json'},
      before: BEFORE,
    },
    async run(args, kinds = [plantRecipes]) {
      const {previewPlant} = await import('../../preview/plants.mjs');
      const {plants, room, cells, picture} = await previewPlant(args, kinds);
      const notes = plants.flatMap(({id, path, place, recipe, model, size, before}) => {
        const was = before?.model, count = of => step(was && of(was), of(model));
        return [`${id}: ${count(m => m.corners.length / 12)} corners, ${count(m => m.triangles.length / 3)} triangles, ${size.high.toFixed(1)} m to the top and ${size.wide.toFixed(1)} m wide` +
          `, its trunk swings once in ${(2 * Math.PI / model.pulse).toFixed(1)} s`, `${path}: ${JSON.stringify(recipe)}`,
          ...args.before && !before ? [`${id} is new: the files have none to show before the changes`] : [],
          // The game grows each plant from its place in the list.
          ...before && before.place !== place ? [`${id} is entry ${place} of the list now and was ${before.place}, so it grows another way`] : []];
      });
      const used = ([n, most]) => `${number(n)}/${number(most)}`;
      return [text([...notes, `all plants and the rock: corners ${used(room.corners)}, triangles ${used(room.triangles)}`, ...cells.length > 1 ? [`cells: ${cells.join(', ')}`] : []].join('\n')), image(picture)];
    },
  },
};
