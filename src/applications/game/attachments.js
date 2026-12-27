// Host-side assembly recipes. Local +X follows the bore. One unit is 10 cm.
import {list, noted, positive, tuple, whole} from './weapon-fields.js';

const dimension = positive(), count = whole(1, 32);
export const PARAMETERS = {
  optic: {length: noted(dimension, 'Of the tube, from its ocular end'), radius: noted(dimension, 'Of the tube'), lens: noted(dimension, 'Radius of the objective glass'),
    mounts: noted(list(tuple(noted(dimension, 'Distance from the ocular end'), noted(dimension, 'Width')), 1), 'The blocks that hold it, from 0.15 to 0.77 of its length')},
  brake: {length: dimension, radius: dimension, rings: noted(count, 'Vents, which must fit in the length'), spacing: noted(dimension, 'From one ring to the next, at least 3/28 of the length')},
  launcher: {length: noted(dimension, 'Of the tube, from its rear face'), radius: dimension, breech: noted(dimension, 'Length of the block around the rear, from 0.3 to a third of the length'),
    bands: noted(count, 'Rings around the tube, which must fit before its end'), spacing: noted(dimension, 'From one band to the next')},
};

function dimensions(...values) {
  if (!values.every(dimension)) throw new RangeError('invalid dimension');
}

// Origin at the ocular end of the tube. Scale the barrel along its axis
// independently of the tube and objective radii. Mounts are [distance from
// ocular, width]. Both glasses sit recessed in bored rubber rims, and their
// 16-sided edges hide inside the rim walls.
export function optic({length, radius, lens, mounts}) {
  dimensions(length, radius, lens);
  if (!PARAMETERS.optic.mounts(mounts)) throw new RangeError('invalid mounts');
  const x = length / 3.5, r = radius / .15, f = lens / .2;
  const rows = [
    ['tube', 8, -.027*x, 0, 0, .158*r, .006*x, 0, 16],
    ['tube', 2, .21*x, 0, 0, .19*r, .42*x, 0, 24, .02*r],
    ['tube', 3, -.0325*x, 0, 0, .198*r, .085*x, 0, 24, .014*r, .148*r],
    ['tube', 5, .47*x, 0, 0, .17*r, .1*x],
    ['tube', 3, 1.61*x, 0, 0, radius, 2.18*x],
    ['tube', 5, 2.76*x, 0, 0, .19*f, .12*x],
    ['tube', 2, 3.15*x, 0, 0, .23*f, .66*x, 0, 24, .024*f],
    ['tube', 3, 3.495*x, 0, 0, .235*f, .05*x, 0, 24, .012*f, .19*f],
    ['tube', 8, 3.487*x, 0, 0, lens, .006*x, 0, 16],
    ['tube', 2, 1.55*x, .21*r, 0, .08*r, .16*r, 1, 16],
    ['tube', 5, 1.55*x, .305*r, 0, .085*r, .03*r, 1, 16],
    ['tube', 2, 1.55*x, 0, .19*r, .07*r, .14*r, 2, 16],
  ];
  for (const [at, width] of mounts) {
    if (at < .52*x || at > 2.7*x) throw new RangeError('mount outside tube');
    rows.push(['block', 0, at, -.27-radius, 0, .14*x, .55, width],
              ['tube', 2, at, 0, 0, .165*r, .1*x]);
  }
  return {rows};
}

// Origin at the shot anchor, just forward of the aperture.
export function brake({length, radius, rings, spacing}) {
  dimensions(length, radius, spacing);
  const thickness = length / 14;
  if (!count(rings) ||
      spacing < 1.5 * thickness || rings * spacing + thickness / 2 > length + thickness)
    throw new RangeError('invalid vent rings');
  return {
    rows: [['tube', 2, -length/2-thickness, 0, 0, radius, length, 0, 16, radius / 7]],
    repeat: {count: rings, step: spacing,
      row: ['tube', 3, -rings*spacing, 0, 0, radius + .01, thickness, 0, 16]},
    muzzle: [0, 0, 0],
  };
}

// Origin on the bore axis at the rear face of the tube. A breech block wraps
// the rear, bands repeat forward from it and a hexagonal flare with a
// stepped bore carries the shot anchor.
export function launcher({length, radius, breech, bands, spacing}) {
  dimensions(length, radius, breech, spacing);
  const L = length, R = radius;
  if (!count(bands) || breech < .3 || breech > L / 3 ||
      breech + .35 + (bands - 1) * spacing > L - .1) throw new RangeError('invalid launcher bands');
  return {
    rows: [
      ['tube', 0, L / 2, 0, 0, R, L, 0, 24, R / 12],
      ['bevel', 1, -.08, -R - .06, 0, breech + .08, 2 * R + .12, 2 * R + .1, .09],
      ['tube', 5, breech + .04, 0, 0, R + .05, .08],
      ['block', 2, breech / 2, R + .1, 0, breech * .6, .1, .22],
      ['tube', 2, L + .02, 0, 0, R + .03, .2],
      ['tube', 0, L + .2, 0, 0, R + .14, .26, 0, 6],
      ['tube', 3, L + .34, 0, 0, R * .82, .04],
      ['tube', 7, L + .35, 0, 0, R * .56, .04],
      ['tube', 3, L + .36, 0, 0, R * .38, .04],
    ],
    repeat: {count: bands, step: spacing, row: ['tube', 2, breech + .35, 0, 0, R + .03, .09]},
    muzzle: [L + .4, 0, 0],
  };
}

// Resolve local mounts on the host. tools/pack-weapons.mjs folds translated rows.
// Round arithmetic noise at the model boundary to retain the authored decimals.
export function mounted(additions) {
  const parts = [];
  let muzzle;
  for (const {at, assembly: {rows, repeat, muzzle: anchor}} of additions) {
    if (at.length !== 3 || !at.every(Number.isFinite)) throw new RangeError('invalid mount');
    const move = p => at.map((v, i) => Number((v + p[i]).toFixed(12)));
    if (anchor) {
      if (muzzle) throw new Error('duplicate muzzle');
      muzzle = move(anchor);
    }
    function append([op, material, x, y, z, ...args], offset = 0) {
      parts.push([op, material, ...move([x + offset, y, z]), ...args]);
    }
    for (const row of rows) append(row);
    if (repeat) {
      if (!count(repeat.count) || !Number.isFinite(repeat.step))
        throw new RangeError('invalid assembly repeat');
      for (let i = 0; i < repeat.count; i++) append(repeat.row, i * repeat.step);
    }
  }
  return {parts, muzzle};
}
