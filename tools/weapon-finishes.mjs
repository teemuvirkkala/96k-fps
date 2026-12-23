// Turns assets/weapons/finishes.json and the display's position in
// assemblies.json into the GLSL that tools/build.mjs puts in gun.frag.
// See assets/weapons/README.md for the fields and ADR-0067 for the reasons.
import {positional} from '../src/weapon-rows.js';
import {readRecipe} from '../src/weapon-source.js';

// Materials 6 and 7 only glow, so they have no finish.
const IDS = ['0', '1', '2', '3', '4', '5', '8', '9'];
const COPPER = '4', GLASS = '8', SCREEN = 9;
// The model axes across and up each carved face, as main() in gun.frag has them.
const FACES = {back: 'zy', top: 'xz', side: 'xy'};

function check(ok, path) {
  if (!ok) throw new Error('Invalid weapon field finishes.json ' + path);
}
const within = (low, high) => x => Number.isFinite(x) && x >= low && x <= high;
const share = within(0, 1), coordinate = within(-8, 8), size = x => within(0, 8)(x) && x > 0;
const list = (x, length, valid) => Array.isArray(x) && x.length === length && x.every(valid);

// Requires every field in `fields` and allows only those and `optional`.
function fields(object, path, fields, optional = []) {
  check(object && typeof object === 'object' && !Array.isArray(object), path);
  for (const key of Object.keys(object)) check(fields.includes(key) || optional.includes(key), path + '.' + key);
  for (const key of fields) check(Object.hasOwn(object, key), path + '.' + key);
}

const float = x => Number.isInteger(x) ? x + '.' : String(x);
const vector = v => `vec${v.length}(${v.map(float)})`;

function validate({version, finishes, carvings, ...rest}) {
  check(version === 1, 'version');
  check(!Object.keys(rest).length, Object.keys(rest)[0]);
  fields(finishes, 'finishes', IDS);
  for (const id of IDS) {
    const path = 'finishes.' + id, finish = finishes[id];
    fields(finish, path, ['color', 'metalness', 'roughness']);
    check(list(finish.color, 3, share), path + '.color');
    check(share(finish.metalness), path + '.metalness');
    check(share(finish.roughness) && finish.roughness > 0, path + '.roughness');
  }
  check(Array.isArray(carvings), 'carvings');
  carvings.forEach((carving, i) => {
    const path = `carvings[${i}]`;
    fields(carving, path, ['face'], ['material', 'x', 'y', 'z', 'grooves', 'screws']);
    const {face, material, grooves = [], screws = []} = carving;
    check(Object.hasOwn(FACES, face), path + '.face');
    check(material === undefined || Number.isInteger(material) && within(0, 9)(material), path + '.material');
    for (const axis of 'xyz') if (carving[axis] !== undefined) {
      const range = carving[axis], valid = axis == 'z' ? within(0, 8) : coordinate;
      check(list(range, 2, x => x === null || valid(x)) && range.some(x => x !== null) &&
        (range.includes(null) || range[0] < range[1]), `${path}.${axis}`);
    }
    check(Array.isArray(grooves), path + '.grooves');
    check(Array.isArray(screws), path + '.screws');
    check(grooves.length + screws.length, path);
    grooves.forEach((groove, j) => {
      const at = `${path}.grooves[${j}]`;
      fields(groove, at, ['center', 'half', 'radius', 'width']);
      check(list(groove.center, 2, coordinate), at + '.center');
      check(list(groove.half, 2, size), at + '.half');
      check(size(groove.radius) && groove.radius <= Math.min(...groove.half), at + '.radius');
      check(size(groove.width), at + '.width');
    });
    screws.forEach((screw, j) => {
      const at = `${path}.screws[${j}]`;
      fields(screw, at, ['center', 'offset', 'radius']);
      check(list(screw.center, 2, coordinate), at + '.center');
      check(list(screw.offset, 2, within(0, 8)), at + '.offset');
      check(size(screw.radius), at + '.radius');
    });
  });
}

// A GLSL choice by M. Materials that share a value share a test, and the most
// common value needs none.
function choose(finishes, print) {
  const groups = Map.groupBy(IDS, id => print(finishes[id]));
  const [rest] = [...groups].reduce((a, b) => b[1].length > a[1].length ? b : a);
  groups.delete(rest);
  return '(' + [...groups].map(([value, ids]) => `${ids.map(id => `M==${id}.`).join('||')}?${value}:`).join('') + rest + ')';
}

function carve({face, material, grooves = [], screws = [], ...ranges}) {
  const [u, v] = FACES[face];
  const tests = [face];
  if (material !== undefined) tests.push(`M==${material}.`);
  for (const axis of 'xyz') {
    const [low, high] = ranges[axis] ?? [null, null], p = axis == 'z' ? 'abs(P.z)' : 'P.' + axis;
    if (low !== null) tests.push(`${p}>${float(low)}`);
    if (high !== null) tests.push(`${p}<${float(high)}`);
  }
  // An offset puts a screw on both sides of the centre, drawn once by symmetry.
  const mirrored = (axis, center, offset) => {
    const p = `P.${axis}` + (center ? (center < 0 ? '+' : '-') + float(Math.abs(center)) : '');
    return offset ? `abs(${p})-${float(offset)}` : p;
  };
  return `if(${tests.join('&&')}){` +
    grooves.map(({center, half, radius, width}) =>
      `cut(P.${u}${v}-${vector(center)},${vector(half)},${float(radius)},${float(width)});`).join('') +
    screws.map(({center, offset, radius}) =>
      `screw(vec2(${mirrored(u, center[0], offset[0])},${mirrored(v, center[1], offset[1])}),${float(radius)});`).join('') + '}';
}

// The display is two material 9 blocks: the rear one in the middle and the one
// on the left flank.
function screens({assemblies}) {
  const blocks = Object.entries(assemblies).flatMap(([name, rows]) => positional(rows, 'assemblies.json ' + name, () => []))
    .filter(([op, material]) => op === 'block' && material === SCREEN);
  const rear = blocks.filter(([, , , , z]) => z === 0), side = blocks.filter(([, , , , z]) => z > 0);
  if (blocks.length !== 2 || rear.length !== 1 || side.length !== 1)
    throw new Error('Invalid assemblies.json: the display needs one centred and one left block of material 9');
  return {REAR_SCREEN_Y: float(rear[0][3]), SIDE_SCREEN: vector(side[0].slice(2, 4))};
}

// Placeholders in gun.frag and what the build writes there.
export function finishConstants(read = readRecipe) {
  const recipe = read('finishes');
  validate(recipe);
  const {finishes, carvings} = recipe;
  return {
    FINISH_COLOR: choose(finishes, ({color}) => vector(color)),
    FINISH_METALNESS: choose(finishes, ({metalness}) => float(metalness)),
    FINISH_ROUGHNESS: choose(finishes, ({roughness}) => float(roughness)),
    COPPER_COLOR: vector(finishes[COPPER].color),
    GLASS_ROUGHNESS: float(finishes[GLASS].roughness),
    CARVINGS: carvings.map(carve).join(''),
    ...screens(read('assemblies')),
  };
}
