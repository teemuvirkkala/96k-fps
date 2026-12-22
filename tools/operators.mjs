// The material operators of src/materials.rs by name, for people and tools that
// write programs: [["BRICK",0,2,2,3,2,0,0],["COLOR",0,84,98,116,132,148,166]].
// src/preview.rs checks the values. The limits here only explain its answer, and
// test/mcp.test.mjs compares both, and the list with src/materials.rs.
const P = (name, min = 0, max = 255, note = '') => ({name, min, max, note});
const signed = (name, unit) => P(name, 0, 255, `signed byte${unit}: -20 is 236`);
const colours = ['r0', 'g0', 'b0', 'r1', 'g1', 'b1'].map(name => P(name));
const op = (code, registers, params, about) =>
  ({code, operands: [...registers.map(name => P(name, 0, 7)), ...params], registers: registers.length, about});

export const OPERATORS = {
  NOISE: op(1, ['dst'], [P('cells', 1, 128), P('octaves', 1, 8), P('seed')], 'Tileable value noise from 0 to 1.'),
  CELLS: op(2, ['dst'], [P('cells', 1, 128), P('mode', 0, 2, '0 distance to the nearest point, 1 distance to the cell edge, 2 cell id'), P('seed')],
    'Tileable Worley noise.'),
  BRICK: op(3, ['dst'], [P('columns', 1, 128), P('rows', 1, 128), P('inset', 0, 255, '1/256 tile from the brick edge to the bevel'),
    P('bevel', 0, 255, '1/256 tile, plus one'), P('shift', 0, 255, '1/256 brick per row'), P('mode', 0, 1, '0 shape, 1 random id per brick')],
  'Bricks or plates: 0 in the seams, 1 on the faces.'),
  ADD: op(4, ['dst', 'a', 'b'], [], 'dst = a + b.'),
  MUL: op(5, ['dst', 'a', 'b'], [], 'dst = a * b.'),
  MIX: op(6, ['dst', 'a', 'b', 't'], [], 'dst = a where t is 0, b where t is 1.'),
  SB: op(7, ['dst', 'src'], [signed('scale', ' in eighths, S() in the source'), signed('bias', ' in 1/32, B() in the source')],
    'dst = src * scale / 8 + bias / 32, clamped to 0..1.'),
  COLOR: op(8, ['src'], colours, 'Sets the colour: r0 g0 b0 where src is 0, r1 g1 b1 where it is 1.'),
  PAINT: op(9, ['src', 'mask'], colours, 'As COLOR, blended over the colour so far where mask is 1.'),
  SHADE: op(10, ['src'], [], 'Multiplies the colour by src.'),
  GLOSS: op(11, ['src'], [], 'Sets the gloss. Roughness is 1 - 0.92 * gloss.'),
  EMIT: op(12, ['src'], [], 'Sets the emission.'),
  NORMAL: op(13, ['height'], [P('strength', 0, 255, 'eighths')], 'Sets the relief from a height. Every program needs one.'),
  METAL: op(14, ['src'], [], 'Sets the metalness.'),
  STRIPE: op(15, ['dst'], [signed('kx', ''), signed('ky', '')],
    'Lines where kx * x + ky * y is whole, x and y from 0 to 1 over the tile: 0 on a line, 1 halfway.'),
  DOTS: op(16, ['dst'], [P('count', 1, 128)], 'count x count dots: 0 at the centre of each, 1 halfway to the next.'),
  TO: op(17, ['dst', 'mask'], [P('value', 0, 255, '1/255; G(roughness) in the source for gloss')], 'Moves dst towards value where mask is 1.'),
  RELIEF: op(18, ['height'], [P('border', 0, 255, '1/256 tile; the tests want 7 to 54')],
    'Sculpts the wall faces into height and colour. Only for layers 1, 8 and 9, right before NORMAL on the same register.'),
};

export const LAYERS = ['deck', 'wall panels', 'dark metal', 'pipe', 'light panel', 'cargo container', 'empty',
  'light strip', 'tall wall plates', 'full wall plate'];
export const MAX_INSTRUCTIONS = 256;

const names = Object.fromEntries(Object.entries(OPERATORS).map(([name, {code}]) => [code, name]));
const range = ({min, max}) => `${min} to ${max}`;

function wrong(program, i, k) {
  const [name, ...values] = program[i], operand = OPERATORS[name].operands[k];
  return new Error(`program[${i}] ${name}: ${operand.name} is ${JSON.stringify(values[k])}, must be ${range(operand)}`);
}

// The bytes of a program written by name, END included.
export function encode(program) {
  if (!Array.isArray(program) || !program.length) throw new Error('program: must be a list of instructions, such as ["NORMAL",0,12]');
  const bytes = program.flatMap((instruction, i) => {
    const [name, ...values] = Array.isArray(instruction) ? instruction : [];
    if (typeof name !== 'string' || !Object.hasOwn(OPERATORS, name))
      throw new Error(`program[${i}]: unknown operator ${JSON.stringify(name)}, must be one of ${Object.keys(OPERATORS).join(', ')}`);
    const {code, operands} = OPERATORS[name];
    if (values.length !== operands.length)
      throw new Error(`program[${i}] ${name}: has ${values.length} numbers, must have ${operands.length}: ${operands.map(o => o.name).join(', ')}`);
    // What a byte cannot hold never reaches Rust's check.
    const k = values.findIndex(v => !Number.isInteger(v) || v < 0 || v > 255);
    if (k >= 0) throw wrong(program, i, k);
    return [code, ...values];
  });
  return Uint8Array.from([...bytes, 0]);
}

export function decode(bytes) {
  const program = [];
  for (let at = 0; bytes[at];) {
    const name = names[bytes[at]], end = at + 1 + OPERATORS[name].operands.length;
    program.push([name, ...bytes.subarray(at + 1, end)]);
    at = end;
  }
  return program;
}

// An error from previewMaterial() in terms of the program that caused it.
export function explain(error, program) {
  if (error.status === -3) return wrong(program, error.instruction, error.operand);
  if (error.status === -7) return new Error(`program: has ${program.length} instructions, the limit is ${MAX_INSTRUCTIONS}`);
  return error;
}

export function listOperators() {
  const lines = Object.entries(OPERATORS).map(([name, {operands, registers, about}]) =>
    `${name} ${operands.slice(0, registers).map(o => o.name).join(', ')}` +
    operands.slice(registers).map(o => `; ${o.name} ${range(o)}${o.note && ` (${o.note})`}`).join('') + `\n  ${about}`);
  return `A program is a list of [operator, registers, parameters], at most ${MAX_INSTRUCTIONS}. The registers, 0 to 7, come first, the ` +
    'destination before the sources. Write a register before reading it. All numbers are bytes, 0 to 255, as src/materials.rs stores them. ' +
    'One instruction takes one byte more than it has numbers, and a program one more for its end. A tile is 2 m wide on most surfaces.\n\n' +
    `Layers: ${LAYERS.map((name, i) => `${i} ${name}`).join(', ')}.\n\n${lines.join('\n')}`;
}
