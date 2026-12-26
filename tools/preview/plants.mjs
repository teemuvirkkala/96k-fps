// Plant recipes in, models and pictures out.
import {readFileSync} from 'node:fs';
import {applyChanges} from '../changes.mjs';
import {readLayout} from '../layout.mjs';
import {grown, plantSheet} from '../plant-picture.mjs';
import {createPreviewWasm} from '../preview-wasm.mjs';
import {readPlants} from '../recipes.mjs';
import {previewWasm} from './crate.mjs';
import {listOf, readDocument} from './documents.mjs';

// The last model, which src/applications/game/plant.rs makes without a recipe.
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
  const read = () => readDocument('plants/plants'), layout = readLayout(readFileSync(new URL('../../src/layout.rs', import.meta.url), 'utf8'));
  const module = new WebAssembly.Module(previewWasm()), {MODEL_CORNERS, MODEL_INDICES} = layout;
  const grow = document => {
    const {plants: all} = readPlants(document), models = all.map((one, i) => {
      const model = createPreviewWasm(new WebAssembly.Instance(module)).previewPlant(one.words, i, layout);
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
