// The material operators of src/modules/materials/materials.rs: the name, inputs and parameters that
// a row in assets/materials uses, and the bytes they become. tools/compile-materials.mjs
// checks rows against this table. src/applications/game/preview.rs has the same limits in bytes, and
// test/mcp.test.mjs compares both, and the list with src/modules/materials/materials.rs.
const whole = (name, min = 0, max = 255, note = '', fallback) => ({name, min, max, note, fallback, whole: true, size: 1, byte: v => v});
const signed = name => ({name, min: -128, max: 127, note: '', whole: true, size: 1, anyByte: true, byte: v => v & 255});
const decimal = (name, min, max, note, byte) => ({name, min, max, note, size: 1, anyByte: true, byte});
const colour = name => ({...whole(name), size: 3});

// Steps of 1/8 and 1/32, cut towards zero, and the gloss for a perceptual roughness.
// The Rust macros this replaces divided by 0.92 as an f32, so this does too.
const scale = decimal('scale', -16, 15.875, 'steps of 1/8', v => Math.trunc(v * 8) & 255);
const bias = decimal('bias', -4, 3.96875, 'steps of 1/32', v => Math.trunc(v * 32) & 255);
const roughness = decimal('roughness', 0.08, 1, '', v => Math.min(255, Math.trunc((1 - v) / Math.fround(0.92) * 255 + 0.5)));

// result: 'new' for a value in a register of its own, 'changed' for one that takes
// over the register of `in`, none for an operator that only writes the material.
const op = (code, result, inputs, params, about) => ({code, result, inputs, params, about,
  // What each byte after the code may be, as src/applications/game/preview.rs checks it.
  operands: [...result === 'new' ? ['id'] : [], ...inputs].map(name => ({name, min: 0, max: 7}))
    .concat(params.flatMap(({name, min, max, anyByte, size}) => Array(size).fill(anyByte ? {name, min: 0, max: 255} : {name, min, max})))});

// How far the blurs of one material may reach together, in 1/256 tile. A 2048² map is made
// in bands, and a reach of 4 doubles the rows that each band needs (src/modules/materials/encode.rs).
export const MAX_BLUR = 4;

export const OPERATORS = {
  noise: op(1, 'new', [], [whole('cells', 1, 128), whole('octaves', 1, 8), whole('seed')], 'Tileable value noise from 0 to 1.'),
  cells: op(2, 'new', [], [whole('cells', 1, 128), whole('mode', 0, 2, '0 distance to the nearest point, 1 distance to the cell edge, 2 cell id'), whole('seed')],
    'Tileable Worley noise.'),
  brick: op(3, 'new', [], [whole('columns', 1, 128), whole('rows', 1, 128), whole('inset', 0, 255, '1/256 tile from the brick edge to the bevel'),
    whole('bevel', 0, 255, '1/256 tile, plus one'), whole('shift', 0, 255, '1/256 brick per row', 0), whole('mode', 0, 1, '0 shape, 1 random id per brick', 0)],
  'Bricks or plates: 0 in the seams, 1 on the faces.'),
  add: op(4, 'new', ['a', 'b'], [], 'a + b.'),
  mul: op(5, 'new', ['a', 'b'], [], 'a * b.'),
  mix: op(6, 'new', ['a', 'b', 't'], [], 'a where t is 0, b where t is 1.'),
  sb: op(7, 'new', ['in'], [scale, bias], 'in * scale + bias, clamped to 0..1.'),
  color: op(8, '', ['in'], [colour('from'), colour('to')], 'Sets the colour: from where in is 0, to where it is 1.'),
  paint: op(9, '', ['in', 'mask'], [colour('from'), colour('to')], 'As color, blended over the colour so far where mask is 1.'),
  shade: op(10, '', ['in'], [], 'Multiplies the colour by in.'),
  gloss: op(11, '', ['in'], [], 'Sets the gloss. Roughness is 1 - 0.92 * gloss.'),
  emit: op(12, '', ['in'], [], 'Sets the emission.'),
  normal: op(13, '', ['in'], [whole('strength', 0, 255, 'eighths')], 'Sets the relief from a height. Every material needs one.'),
  metal: op(14, '', ['in'], [], 'Sets the metalness.'),
  stripe: op(15, 'new', [], [signed('kx'), signed('ky')],
    'Lines where kx * x + ky * y is whole, x and y from 0 to 1 over the tile: 0 on a line, 1 halfway.'),
  dots: op(16, 'new', [], [whole('count', 1, 128)], 'count x count dots: 0 at the centre of each, 1 halfway to the next.'),
  to: op(17, 'changed', ['in', 'mask'], [roughness], 'Moves the gloss in in towards the gloss of a roughness where mask is 1.'),
  rect: op(18, 'new', [], [whole('x', 0, 255, 'the centre, 1/256 tile'), whole('y', 0, 255, 'the centre'), whole('width', 1, 255, '1/256 tile'),
    whole('height', 1, 255, '1/256 tile'), whole('bevel', 0, 255, '1/256 tile, plus one, inside the outline')], 'A rectangle: 1 inside, 0 outside. It may lie across the edge of the tile.'),
  blur: op(20, 'new', ['in'], [whole('radius', 0, MAX_BLUR, `1/256 tile; all the blurs of a material together at most ${MAX_BLUR}`)],
    'The average of a square around each texel, radius to every side, across the edges of the tile. 0 is in itself.'),
  disc: op(21, 'new', [], [whole('x', 0, 255, 'the centre, 1/256 tile'), whole('y', 0, 255, 'the centre'), whole('diameter', 1, 255, '1/256 tile'),
    whole('bevel', 0, 255, '1/256 tile, plus one, inside the outline')], 'A disc: 1 inside, 0 outside. A bevel as wide as the radius makes a cone.'),
};

// A row that makes a value without an input is a pattern, and may have a `warp`:
// two values and a distance, which become this instruction before the pattern's own.
export const isPattern = ({result, inputs}) => result === 'new' && !inputs.length;
export const WARP = op(19, '', ['dx', 'dy'], [decimal('amount', -.5, .49609375, 'steps of 1/256', v => Math.trunc(v * 256) & 255)],
  'Moves where a pattern reads.');

// The ids of the values that a row reads, in the order of its bytes.
export const readsOf = row => [...OPERATORS[row.op].inputs.map(input => row[input]), ...row.warp?.slice(0, 2) ?? []];

export const LAYERS = ['deck', 'wall panels', 'dark metal', 'pipe', 'light panel', 'cargo container', 'station',
  'light strip', 'tall wall plates', 'full wall plate'];
export const ID = /^[a-z][a-z0-9_-]{0,31}$/, MAX_ROWS = 256, REGISTERS = 8;
// Warped octaves of noise in one material. A warped texel cannot share its work with the
// row, so an octave takes seven times as long: four of them, as long as a whole wall layer.
export const MAX_WARPED = 4;

export const range = ({min, max}) => `${min} to ${max}`;

// The rows of a small material: plates with dark seams.
export const EXAMPLE = [
  {id: 'plate', op: 'brick', columns: 2, rows: 2, inset: 3, bevel: 2},
  {op: 'color', in: 'plate', from: [84, 98, 116], to: [132, 148, 166]},
  {op: 'normal', in: 'plate', strength: 12},
];

export function listOperators() {
  const lines = Object.entries(OPERATORS).map(([name, {result, inputs, params, about}]) =>
    `${name} ${[...result ? ['id'] : [], ...inputs].join(', ')}` + params.map(p =>
      `; ${p.name} ${p.size > 1 ? `[r,g,b], each ${range(p)}` : range(p)}` +
      (p.note && ` (${p.note})`) + (p.fallback === undefined ? '' : `, default ${p.fallback}`)).join('') +
    `\n  ${about}${result === 'changed' ? ' The old value is gone afterwards: use the new id.' : ''}`);
  return `A material is a list of rows, at most ${MAX_ROWS}, as in assets/materials/<id>.json:\n` +
    `${EXAMPLE.map(row => JSON.stringify(row)).join('\n')}\n\n` +
    'A row with an id makes a value, and later rows name it as an input. Each id is used once. ' +
    `At most ${REGISTERS} values can be live, from the row that makes them to the last that uses them. ` +
    'Below, the id and the inputs come first, then the parameters. scale, bias and roughness take decimals, the others whole numbers. ' +
    'A row takes one byte, one more for its id if it makes a new value, one for each input and parameter and three for a colour. ' +
    'The end takes one. A tile is 2 m wide on most surfaces.\n\n' +
    `${Object.entries(OPERATORS).filter(([, o]) => isPattern(o)).map(([name]) => name).join(', ')} also take "warp":["dx","dy",amount] for four more bytes. ` +
    'The pattern is then read at x + (dx - 0.5) * amount and y + (dy - 0.5) * amount, where dx and dy are earlier values and may be the same one. ' +
    `amount is in tiles, ${range(WARP.params[0])} (${WARP.params[0].note}). Warped noise is slow: a material may warp at most ${MAX_WARPED} octaves of it.\n\n` +
    `Layers: ${LAYERS.map((name, i) => `${i} ${name}`).join(', ')}.\n\n${lines.join('\n')}`;
}
