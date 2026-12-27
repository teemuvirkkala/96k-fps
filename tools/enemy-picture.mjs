// Pictures of enemies, drawn by tools/picture.mjs with the boxes that shots meet.
import {partsPictures} from './picture.mjs';

const BODY = [235, 235, 235], SENSOR = [255, 214, 64];

// An enemy's states as recipes name them, in the order of STATES in src/entity.rs.
export const STATES = ['repair', 'search', 'warning', 'charge', 'recover', 'dead'];

// Enemies from previewEnemy(), a picture each at the same scale and place, with the
// boxes that shots meet: white for the body and yellow for the sensor, fainter where the
// model hides them. recipe: gives their size and sensor.
export function enemyPictures(all, view) {
  const box = ([x, y, z], [w, l, h], colour) => {
    const corner = i => [y + (i & 1 ? l : -l) / 2, z + (i & 2 ? h : 0), -x + (i & 4 ? w : -w) / 2].map(cm => cm / 100);
    return [0, 1, 2, 3, 4, 5, 6, 7].flatMap(i => [1, 2, 4].filter(bit => !(i & bit)).map(bit => ({from: corner(i), to: corner(i | bit), colour})));
  };
  return partsPictures(all.map(({mesh, recipe: {size, sensor}}) => ({mesh, lines: [...box([0, 0, 0], size, BODY), ...box(sensor.at, sensor.size, SENSOR)]})), view);
}
