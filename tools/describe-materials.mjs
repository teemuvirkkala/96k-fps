// The format of the material recipes, from the tables that tools/compile-materials.mjs
// checks them with. tools/recipe-format.mjs says what a description is.
import {EMPTY} from './compile-materials.mjs';
import {EXAMPLE, ID, LAYERS, MAX_BLUR, MAX_ROWS, MAX_WARPED, OPERATORS, REGISTERS, WARP, isPattern} from './operators.mjs';
import {closed, oneOf, ref} from './recipe-format.mjs';

const id = {type: 'string', pattern: ID.source};
const input = {...id, description: 'The `id` of an earlier row'};

function parameter({min, max, note, fallback, whole, size}) {
  const one = {type: whole ? 'integer' : 'number', minimum: min, maximum: max};
  const schema = size > 1 ? {type: 'array', items: one, minItems: size, maxItems: size, description: '[red, green, blue]'} : one;
  return {...schema, ...note && {description: note}, ...fallback !== undefined && {default: fallback}};
}

const [distance] = WARP.params;
const warp = {type: 'array', prefixItems: [input, input, parameter(distance)], minItems: 3, maxItems: 3,
  description: '[dx, dy, amount]: reads the pattern at x + (dx - 0.5) * amount and y + (dy - 0.5) * amount. amount is in tiles'};

function rowSchema(name, operator) {
  const {result, inputs, params} = operator;
  return closed({
    ...result && {id: {...id, description: result === 'changed' ? 'The name of the new value. The old one is gone' : 'The name of the value it makes'}},
    op: {const: name},
    ...Object.fromEntries([...inputs.map(name => [name, input]), ...params.map(param => [param.name, parameter(param)])]),
    ...isPattern(operator) && {warp},
  }, [...params.filter(({fallback}) => fallback !== undefined).map(({name}) => name), 'warp']);
}

// A row of each operator. The names of its inputs are those of earlier rows.
const ROWS = {
  noise: {id: 'grain', op: 'noise', cells: 8, octaves: 4, seed: 1},
  cells: {id: 'chips', op: 'cells', cells: 12, mode: 1, seed: 3},
  brick: EXAMPLE[0],
  add: {id: 'sum', op: 'add', a: 'height', b: 'grain'},
  mul: {id: 'worn', op: 'mul', a: 'height', b: 'grain'},
  mix: {id: 'blend', op: 'mix', a: 'height', b: 'grain', t: 'mask'},
  sb: {id: 'faint', op: 'sb', in: 'grain', scale: .25, bias: .75},
  color: {op: 'color', in: 'height', from: [84, 98, 116], to: [132, 148, 166]},
  paint: {op: 'paint', in: 'grain', mask: 'mask', from: [60, 30, 16], to: [120, 62, 30]},
  shade: {op: 'shade', in: 'height'},
  gloss: {op: 'gloss', in: 'grain'},
  emit: {op: 'emit', in: 'mask'},
  normal: {op: 'normal', in: 'height', strength: 12},
  metal: {op: 'metal', in: 'mask'},
  stripe: {id: 'groove', op: 'stripe', kx: 4, ky: 0},
  dots: {id: 'rivets', op: 'dots', count: 4},
  to: {id: 'dull', op: 'to', in: 'shine', mask: 'mask', roughness: .8},
  rect: {id: 'panel', op: 'rect', x: 128, y: 128, width: 160, height: 80, bevel: 4},
  blur: {id: 'soft', op: 'blur', in: 'mask', radius: 2},
  disc: {id: 'bolt', op: 'disc', x: 32, y: 32, diameter: 16, bevel: 3},
};

export const describeMaterials = () => ({
  about: 'The materials of the level: steps that make the colour, gloss, relief, metalness and emission of one tile, 2 m wide on most surfaces. A value is a grey image from 0 to 1.',
  rules: [
    `Rows run in order. One with an \`id\` makes a value, which later rows name as an input. An \`id\` is used once, and at most ${REGISTERS} values can be live, from the row that makes them to the last that uses them.`,
    'A material needs a `normal` row, with `strength` 0 if it is flat.',
    `A material may warp at most ${MAX_WARPED} octaves of noise. All its blurs together reach at most ${MAX_BLUR}/256 of a tile.`,
    'After `to`, the value in its `in` is gone: use the new `id`.',
    'A new material needs a layer in the catalog, in place of the one there.',
  ],
  shapes: {
    catalog: {path: 'catalog', about: 'The material of each texture layer. The game knows a layer by its number',
      schema: closed({version: {const: 1}, layers: {type: 'array', prefixItems: LAYERS.map((name, i) => i === EMPTY ? {const: null, description: name} : {...id, description: name}),
        minItems: LAYERS.length, maxItems: LAYERS.length}}),
      example: {version: 1, layers: LAYERS.map((_, i) => i === EMPTY ? null : 'plates')}},
    material: {path: '*', about: 'One material',
      schema: closed({version: {const: 1}, id: {...id, description: 'As the file\'s name'}, rows: {type: 'array', items: ref('row'), minItems: 1, maxItems: MAX_ROWS}}),
      example: {version: 1, id: 'plates', rows: EXAMPLE}},
  },
  parts: {
    row: {about: 'One step', schema: oneOf(Object.keys(OPERATORS).map(name => 'row.' + name))},
    ...Object.fromEntries(Object.entries(OPERATORS).map(([name, operator]) =>
      ['row.' + name, {about: operator.about.replace(/\.$/, ''), schema: rowSchema(name, operator), example: ROWS[name]}])),
  },
});
