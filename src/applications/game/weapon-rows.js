// Reads weapon shapes written as named rows, {"op": "tube", "material": 2, ...}
// as in assets/enemies, into the positional rows that tools/pack-weapons.mjs packs.
// Host only.
import {REACH, coordinate, flag, list, material, noted, oneOf, part, parts, point, positive, rule, size, tuple, whole, within} from './weapon-fields.js';

const AXES = ['x', 'y', 'z'];
const sizes = noted(list(size, 3, 3), '[length, height, width]'), edge = within(0, REACH);

// The fields of each operator, with a default for those that can be left out.
export const FIELDS = {
  plate: {z: noted(coordinate, 'The middle of its thickness'), depth: noted(size, 'Its thickness across'), bevel: edge, points: noted(list(tuple(coordinate, coordinate), 3, 64), 'The outline, [forward, up] each')},
  block: {at: noted(point, 'Its centre'), size: sizes, bevel: [noted(edge, 'Of its edges. 0.008 without it, and 0 leaves them sharp'), undefined]},
  bevel: {at: noted(point, 'The rear end, the bottom and the middle across'), size: sizes, cut: noted(size, 'Of the corners, less than half the length and height')},
  tube: {at: noted(point, 'Its centre'), radius: size, length: size, axis: [noted(oneOf(AXES), 'x forward, y up, z left'), 'x'], sides: [whole(3, 64), 24],
    rim: [noted(edge, 'Chamfer of both ends, less than half the radius and half the length'), 0], bore: [noted(edge, 'Inner radius of a hollow tube, less than the radius minus the rim'), 0]},
  cable: {radius: size, points: noted(list(point, 4, 4), 'Of a Bézier curve')},
  screw: {at: noted(rule(v => point(v) && v[2] !== 0, point.schema), 'On a side face. It points away from the middle, so left is not 0'), radius: size},
};
// Fields of every row above. A screw has materials of its own.
export const SHARED = {material, mirror: [noted(flag, 'Adds its mirror image on the other side'), false]};
const POSITIONAL = {
  plate: r => [r.z, r.depth, r.bevel, ...r.points.flat()],
  block: r => [...r.at, ...r.size, ...r.bevel === undefined ? [] : [r.bevel]],
  bevel: r => [...r.at, ...r.size, r.cut],
  tube: r => [...r.at, r.radius, r.length, AXES.indexOf(r.axis), r.sides, r.rim, ...r.bore ? [r.bore] : []],
  cable: r => [r.radius, ...r.points],
};

// Every field of an operator that is one shape.
export const fieldsOf = op => {
  const {material, mirror} = SHARED;
  return {...op !== 'screw' && {material}, ...FIELDS[op], mirror};
};

const fail = path => { throw new Error('Invalid ' + path); };

// Checks one row's fields and fills in the defaults.
function read(row, fields, path) {
  const out = {};
  for (const [name, of] of Object.entries(fields)) {
    const [ok, ...rest] = [of].flat();
    if (row[name] === undefined && !rest.length) fail(`${path}.${name}`);
    if (row[name] !== undefined && !ok(row[name])) fail(`${path}.${name}`);
    out[name] = row[name] ?? rest[0];
  }
  for (const name of Object.keys(row)) if (name !== 'op' && !Object.hasOwn(fields, name)) fail(`${path}.${name}`);
  return out;
}

// Two tubes and a hex socket stacked on a side face, facing away from z = 0.
// Rounding to the 0.00001 units of tools/pack-weapons.mjs keeps the rows as short as written ones.
function screw({at: [x, y, z], radius}) {
  const round = v => Math.round(v * 1e5) / 1e5, out = Math.sign(z);
  return [
    ['tube', 3, x, y, z, radius, .025, 2, 16],
    ['tube', 5, x, y, round(z + out * .014), round(radius * .78), .018, 2, 12],
    ['tube', 3, x, y, round(z + out * .024), round(radius * .41), .012, 2, 6],
  ];
}

// The row on the other side of z = 0.
function mirrored([op, material, ...p]) {
  if (op === 'plate') p[0] = -p[0];
  else if (op === 'cable') p = [p[0], ...p.slice(1).map(([x, y, z]) => [x, y, -z])];
  else p[2] = -p[2];
  return [op, material, ...p];
}

// `mirror` groups rows whose other halves follow them all. One row of its own
// says "mirror": true instead, as an enemy's does.
export const GROUPS = {
  mirror: [{rows: noted(parts('row', 1), 'All their mirror images follow them')}, ({rows}, path, ring) => {
    const half = positional(rows, path + '.rows', ring);
    return [...half, ...half.map(mirrored)];
  }],
  repeat: [{count: whole(1, 32), step: noted(point, 'From each copy to the next'), rows: noted(parts('row', 1), 'At most 8 blocks, bevels and tubes')}, ({count, step, rows}, path, ring) => {
    const body = positional(rows, path + '.rows', ring);
    if (body.length > 8 || !body.every(([op]) => ['block', 'tube', 'bevel'].includes(op))) fail(path + '.rows');
    return Array.from({length: count}, (_, k) => body.map(row => row.map((v, i) => i > 1 && i < 5 ? v + step[i - 2] * k : v))).flat();
  }],
  ring: [{count: whole(3, 32), radius: noted(positive(REACH), 'Of the circle around the tube\'s own centre'), row: rule(v => v?.op === 'tube', part('row.tube').schema)}, ({count, radius, row}, path, ring) => {
    const [tube] = positional([row], path + '.row', ring);
    return ring(count, radius).map(([u, v]) => tube.map((x, i) => i === 3 ? x + u : i === 4 ? x + v : x));
  }],
};

// `ring` gives the points of a circle, so that reference meshes use the same
// one as tubes.
export function positional(rows, path, ring) {
  if (!Array.isArray(rows)) fail(path);
  return rows.flatMap((row, i) => {
    const at = `${path}[${i}]`, op = row?.op;
    if (Object.hasOwn(GROUPS, op)) {
      const [fields, expand] = GROUPS[op];
      return expand(read(row, fields, at), at, ring);
    }
    if (!Object.hasOwn(FIELDS, op)) fail(at + '.op');
    const {material, mirror, ...shape} = read(row, fieldsOf(op), at);
    const made = op === 'screw' ? screw(shape) : [[op, material, ...POSITIONAL[op](shape)]];
    return mirror ? [...made, ...made.map(mirrored)] : made;
  });
}
