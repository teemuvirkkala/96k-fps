// Turns assets/weapons/finishes.json and the display's position in
// assemblies.json into the GLSL that tools/build.mjs puts in gun.frag.
// See assets/weapons/README.md for the fields and ADR-0067 for the reasons.
import {positional} from '../src/applications/game/weapon-rows.js';
import {REACH, coordinate, isObject, list, material, noted, oneOf, part, parts, positive, rule, size, tuple, within} from '../src/applications/game/weapon-fields.js';
import {readRecipe} from '../src/applications/game/weapon-source.js';

// Materials 6 and 7 only glow, so they have no finish.
const IDS = ['0', '1', '2', '3', '4', '5', '8', '9'];
const COPPER = '4', GLASS = '8', SCREEN = 9;
// The model axes across and up each carved face, as main() in gun.frag has them.
const FACES = {back: 'zy', top: 'xz', side: 'xy'};

function check(ok, path) {
  if (!ok) throw new Error('Invalid weapon field finishes.json ' + path);
}

const share = within(0, 1), pair = tuple(coordinate, coordinate);
// The low and high end of a range, either of which may be open.
const range = (low, note) => noted(rule(v => Array.isArray(v) && v.length === 2 && v.every(x => x === null || within(low, REACH)(x)) &&
  v.some(x => x !== null) && (v.includes(null) || v[0] < v[1]), {type: 'array', items: {type: ['number', 'null'], minimum: low, maximum: REACH}, minItems: 2, maxItems: 2}), note);
const across = 'z, y on the back, x, z on top and x, y on the sides';

// The objects of finishes.json.
export const FINISH = {color: noted(list(share, 3, 3), '[red, green, blue], as displayed'), metalness: share, roughness: positive(1), wear: noted(share, 'How much the room\'s detail map scuffs and stains it')};
export const FINISHES = Object.fromEntries(IDS.map(id => [id, part('finish')]));
export const CARVING = {
  face: noted(oneOf(Object.keys(FACES)), '`side` is both flanks'),
  material: [noted(material, 'Only on this one'), undefined],
  x: [range(-REACH, 'Only between these, forward. null leaves an end open'), undefined],
  y: [range(-REACH, 'Only between these, up'), undefined],
  z: [range(0, 'Only at these distances from the centre plane'), undefined],
  grooves: [parts('carving.groove'), []],
  screws: [parts('carving.screw'), []],
};
export const GROOVE = {center: noted(pair, `Across and up the face: ${across}`), half: noted(tuple(size, size), 'Half of the size of the rounded box that it runs along'),
  radius: noted(size, 'Of the box\'s corners, at most the smaller of `half`'), width: noted(size, 'Half of its own')};
export const SCREW_HEAD = {center: noted(pair, `Across and up the face: ${across}`), offset: noted(tuple(within(0, REACH), within(0, REACH)), 'Repeats it on both sides of its centre, this far. 0 for one'), radius: size};

// Checks an object by its table.
function fields(object, path, table) {
  check(isObject(object), path);
  const rules = Object.entries(table).map(([key, of]) => [key, ...[of].flat()]);
  for (const key of Object.keys(object)) check(Object.hasOwn(table, key), path + '.' + key);
  for (const [key, , ...rest] of rules) check(rest.length || Object.hasOwn(object, key), path + '.' + key);
  for (const [key, ok] of rules) check(object[key] === undefined || ok(object[key]), path + '.' + key);
}

const float = x => Number.isInteger(x) ? x + '.' : String(x);
const vector = v => `vec${v.length}(${v.map(float)})`;

function validate({version, finishes, carvings, ...rest}) {
  check(version === 1, 'version');
  check(!Object.keys(rest).length, Object.keys(rest)[0]);
  fields(finishes, 'finishes', FINISHES);
  for (const id of IDS) fields(finishes[id], 'finishes.' + id, FINISH);
  check(Array.isArray(carvings), 'carvings');
  carvings.forEach((carving, i) => {
    const path = `carvings[${i}]`;
    fields(carving, path, CARVING);
    const {grooves = [], screws = []} = carving;
    check(grooves.length + screws.length, path);
    grooves.forEach((groove, j) => {
      const at = `${path}.grooves[${j}]`;
      fields(groove, at, GROOVE);
      check(groove.radius <= Math.min(...groove.half), at + '.radius');
    });
    screws.forEach((screw, j) => fields(screw, `${path}.screws[${j}]`, SCREW_HEAD));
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

// The display is one material 9 block in the middle of the rear.
function screen({assemblies}) {
  const blocks = Object.entries(assemblies).flatMap(([name, rows]) => positional(rows, 'assemblies.json ' + name, () => []))
    .filter(([op, material]) => op === 'block' && material === SCREEN);
  if (blocks.length !== 1 || blocks[0][4] !== 0)
    throw new Error('Invalid assemblies.json: the display needs one centred block of material 9');
  return {REAR_SCREEN_Y: float(blocks[0][3])};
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
    FINISH_WEAR: choose(finishes, ({wear}) => float(wear)),
    COPPER_COLOR: vector(finishes[COPPER].color),
    GLASS_ROUGHNESS: float(finishes[GLASS].roughness),
    CARVINGS: carvings.map(carve).join(''),
    ...screen(read('assemblies')),
  };
}
