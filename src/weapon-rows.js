// Reads weapon shapes written as named rows, {"op": "tube", "material": 2, ...}
// as in assets/enemies, into the positional rows that tools/wrc1.mjs packs.
// Host only.
const AXES = ['x', 'y', 'z'];
const number = Number.isFinite;
const numbers = n => v => Array.isArray(v) && v.length === n && v.every(number);
const points = v => Array.isArray(v) && v.length >= 3 && v.every(numbers(2));
const axis = v => AXES.includes(v);

// The fields of each operator, with a default for those that can be left out.
const FIELDS = {
  plate: {z: [number], depth: [number], bevel: [number], points: [points]},
  block: {at: [numbers(3)], size: [numbers(3)], bevel: [number, undefined]},
  bevel: {at: [numbers(3)], size: [numbers(3)], cut: [number]},
  tube: {at: [numbers(3)], radius: [number], length: [number], axis: [axis, 'x'], sides: [number, 24], rim: [number, 0], bore: [number, 0]},
  cable: {radius: [number], points: [v => Array.isArray(v) && v.length === 4 && v.every(numbers(3))]},
  screw: {at: [v => numbers(3)(v) && v[2] !== 0], radius: [v => number(v) && v > 0]},
};
const POSITIONAL = {
  plate: r => [r.z, r.depth, r.bevel, ...r.points.flat()],
  block: r => [...r.at, ...r.size, ...r.bevel === undefined ? [] : [r.bevel]],
  bevel: r => [...r.at, ...r.size, r.cut],
  tube: r => [...r.at, r.radius, r.length, AXES.indexOf(r.axis), r.sides, r.rim, ...r.bore ? [r.bore] : []],
  cable: r => [r.radius, ...r.points],
};

const fail = path => { throw new Error('Invalid ' + path); };

// Checks one row's fields and fills in the defaults.
function read(row, fields, path) {
  const out = {};
  for (const [name, [ok, ...rest]] of Object.entries(fields)) {
    if (row[name] === undefined && !rest.length) fail(`${path}.${name}`);
    if (row[name] !== undefined && !ok(row[name])) fail(`${path}.${name}`);
    out[name] = row[name] ?? rest[0];
  }
  for (const name of Object.keys(row)) if (name !== 'op' && !Object.hasOwn(fields, name)) fail(`${path}.${name}`);
  return out;
}

// Two tubes and a hex socket stacked on a side face, facing away from z = 0.
// Rounding to WRC1's 0.00001 units keeps the rows as short as written ones.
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
const list = v => Array.isArray(v) && v.length > 0;
const count = low => v => Number.isInteger(v) && v >= low && v <= 32;
const GROUPS = {
  mirror: [{rows: [list]}, ({rows}, path, ring) => {
    const half = positional(rows, path + '.rows', ring);
    return [...half, ...half.map(mirrored)];
  }],
  repeat: [{count: [count(1)], step: [numbers(3)], rows: [list]}, ({count, step, rows}, path, ring) => {
    const body = positional(rows, path + '.rows', ring);
    if (body.length > 8 || !body.every(([op]) => ['block', 'tube', 'bevel'].includes(op))) fail(path + '.rows');
    return Array.from({length: count}, (_, k) => body.map(row => row.map((v, i) => i > 1 && i < 5 ? v + step[i - 2] * k : v))).flat();
  }],
  ring: [{count: [count(3)], radius: [v => number(v) && v > 0], row: [v => v?.op === 'tube']}, ({count, radius, row}, path, ring) => {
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
    const {material, mirror, ...shape} = read(row, {...op !== 'screw' && {material: [Number.isInteger]}, ...FIELDS[op], mirror: [v => typeof v === 'boolean', false]}, at);
    const made = op === 'screw' ? screw(shape) : [[op, material, ...POSITIONAL[op](shape)]];
    return mirror ? [...made, ...made.map(mirrored)] : made;
  });
}
