// The format of the material recipes, from the tables that tools/compile-materials.mjs
// checks them with. tools/recipe-format.mjs says what a description is.
import {TYPES} from './compile-materials.mjs';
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

// What an argument may be: a value or a parameter goes by its name.
const argument = {oneOf: [{type: 'number'}, {type: 'array', items: {type: 'integer', minimum: 0, maximum: 255}, minItems: 3, maxItems: 3},
  {type: 'string', pattern: ID.source.replace('^', '^\\$?')}]};
const use = closed({
  use: {...id, description: 'The fragment, as its file\'s name'},
  args: {type: 'object', additionalProperties: argument, description: 'One for each parameter of the fragment, and no other. A value goes by its `id`'},
  as: {type: 'object', additionalProperties: id, description: 'Other names for exports, such as {"centre":"left-centre"}. The rest keep theirs'},
}, ['args', 'as']);

export const describeMaterials = () => ({
  about: 'The materials of the level: steps that make the colour, gloss, relief, metalness and emission of one tile, 2 m wide on most surfaces. A value is a grey image from 0 to 1.',
  rules: [
    `Rows run in order. One with an \`id\` makes a value, which later rows name as an input. An \`id\` is used once, and at most ${REGISTERS} values can be live, from the row that makes them to the last that uses them.`,
    'A material needs a `normal` row, with `strength` 0 if it is flat.',
    `A material may warp at most ${MAX_WARPED} octaves of noise. All its blurs together reach at most ${MAX_BLUR}/256 of a tile.`,
    'After `to`, the value in its `in` is gone: use the new `id`.',
    'A new material needs a layer in the catalog, in place of the one there.',
    'A row with `use` stands for the rows of a fragment, which count as if they were written there. Later rows can read its exports, but none of its other values, and it reads none of theirs that are no argument. ' +
      'A fragment may use others, but not itself.',
  ],
  shapes: {
    catalog: {path: 'catalog', about: 'The material of each texture layer. The game knows a layer by its number',
      schema: closed({version: {const: 1}, layers: {type: 'array', prefixItems: LAYERS.map(name => ({...id, description: name})),
        minItems: LAYERS.length, maxItems: LAYERS.length}}),
      example: {version: 1, layers: LAYERS.map(() => 'plates')}},
    material: {path: '*', about: 'One material',
      schema: closed({version: {const: 1}, id: {...id, description: 'As the file\'s name'}, rows: {type: 'array', items: ref('row'), minItems: 1, maxItems: MAX_ROWS}}),
      example: {version: 1, id: 'plates', rows: EXAMPLE}},
    fragment: {path: 'fragments/*', about: 'Rows that several materials use, with parameters',
      schema: closed({version: {const: 1}, id: {...id, description: 'As the file\'s name'},
        parameters: {type: 'object', additionalProperties: {enum: Object.keys(TYPES)}, description: 'The type of each. `color` is [red, green, blue] and `value` the `id` of a row before the one with `use`. {} for none'},
        exports: {type: 'array', items: id, uniqueItems: true, description: 'The values that rows after the one with `use` can read'},
        rows: {type: 'array', items: oneOf(['fragment-row', 'row.use']), minItems: 1, maxItems: MAX_ROWS}}),
      example: {version: 1, id: 'plate', parameters: {columns: 'integer'}, exports: ['face'], rows: [
        {id: 'face', op: 'brick', columns: '$columns', rows: 1, inset: 2, bevel: 1}, {op: 'color', in: 'face', from: [84, 98, 116], to: [132, 148, 166]}]}},
  },
  parts: {
    row: {about: 'One step', schema: oneOf([...Object.keys(OPERATORS), 'use'].map(name => 'row.' + name))},
    ...Object.fromEntries(Object.entries(OPERATORS).map(([name, operator]) =>
      ['row.' + name, {about: operator.about.replace(/\.$/, ''), schema: rowSchema(name, operator), example: ROWS[name]}])),
    'row.use': {about: 'The rows of a fragment', schema: use, example: {use: 'plate', args: {columns: 2}, as: {face: 'plate-face'}}},
    'fragment-row': {about: 'A row of a fragment: one of a material, in which "$<parameter>" can stand for an input, a number, a colour or one entry of a list',
      schema: {type: 'object', properties: {op: {enum: Object.keys(OPERATORS)}}, required: ['op'], additionalProperties: {type: ['number', 'string', 'array']}},
      example: {op: 'shade', in: '$shadow'}},
  },
});
