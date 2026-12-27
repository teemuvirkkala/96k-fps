// The format of the weapon recipes, from the rules that src/applications/game/weapon-catalog.js,
// src/applications/game/weapon-rows.js, src/applications/game/attachments.js and tools/weapon-finishes.mjs check them with.
// tools/recipe-format.mjs says what a description is.
import {PARAMETERS} from '../src/applications/game/attachments.js';
import {CATALOG, CHARGED, MODE, WARP, id, list, noted, part, parts, point, rule, schemaOf, text, unique} from '../src/applications/game/weapon-fields.js';
import {FIELDS, GROUPS, fieldsOf} from '../src/applications/game/weapon-rows.js';
import {closed, oneOf} from './recipe-format.mjs';
import {CARVING, FINISH, FINISHES, GROOVE, SCREW_HEAD} from './weapon-finishes.mjs';
import {MAX_VERTICES, MAX_WARPS} from './pack-weapons.mjs';

const version = {const: 1};
// A document that ignores fields it does not know.
const open = table => {
  const {properties, required = [], ...rest} = schemaOf(table, {open: true});
  return {...rest, properties: {version, ...properties}, required: ['version', ...required]};
};

const SHAPES = {
  plate: ['An outline with a thickness, as a grip or a fin', {op: 'plate', material: 3, z: 0, depth: .4, bevel: .03, points: [[-1.2, -1.2], [-.8, -1.2], [-.5, -.3], [-1, -.2]]}],
  block: ['A box', {op: 'block', material: 2, at: [.8, .9, .1], size: [.04, .2, .04], mirror: true}],
  bevel: ['A box with cut corners', {op: 'bevel', material: 0, at: [-1.2, -.3, 0], size: [2.2, .7, .7], cut: .1}],
  tube: ['A round or many-sided tube', {op: 'tube', material: 2, at: [1.8, .2, .2], radius: .05, length: 2, rim: .01}],
  cable: ['A bent cable', {op: 'cable', material: 3, radius: .02, points: [[-1, .1, .3], [-.5, -.1, .4], [0, -.1, .4], [.4, .1, .3]]}],
  screw: ['A hex socket screw', {op: 'screw', at: [-.9, -.1, .46], radius: .04}],
  mirror: ['Rows and then all their mirror images', {op: 'mirror', rows: [{op: 'block', material: 1, at: [.5, .2, .4], size: [.3, .1, .05]}]}],
  repeat: ['Copies of rows, each moved from the one before', {op: 'repeat', count: 5, step: [.1, 0, 0], rows: [{op: 'block', material: 0, at: [.2, .5, 0], size: [.03, .05, .4]}]}],
  ring: ['A tube copied around a circle, across the barrel. Only in weapons/assemblies', {op: 'ring', count: 8, radius: .12, row: {op: 'tube', material: 2, at: [2, .2, 0], radius: .01, length: .05, sides: 8}}],
};
const MOUNTS = {
  optic: ['A scope. It stands at its ocular end on the optical axis', {at: [-1.2, 1.25, 0], assembly: 'optic', parameters: {length: 3.5, radius: .15, lens: .2, mounts: [[1.05, .2], [2.1, .18]]}}],
  brake: ['A vented muzzle. It ends where bolts start', {at: [4.8, .2, 0], assembly: 'brake', parameters: {length: .42, radius: .085, rings: 3, spacing: .11}}],
  launcher: ['A wide tube that bolts leave. It starts at its rear face on the bore axis', {at: [.3, .2, 0], assembly: 'launcher', parameters: {length: 3.7, radius: .5, breech: .75, bands: 4, spacing: .75}}],
};

const rifle = {version: 1, id: 'rifle', name: 'RIFLE', secondary: 'High Power', kick: ['standard', 120], cue: 'shot', cost: 10, charge: 3000, cycle: 0, equip: 700, speed: 125, zoom: 1,
  damage: 3, charged: {damage: 100, piercing: 2}};
const steel = {color: [.06, .11, .12], metalness: .9, roughness: .3, wear: .5};
const carving = {face: 'top', x: [null, -1.2], y: [null, .45], grooves: [{center: [-1.7, 0], half: [.4, .16], radius: .04, width: .013}], screws: [{center: [-1.7, 0], offset: [.3, .2], radius: .03}]};

export function describeWeapons() {
  // What a mode holds besides its rules.
  const LOOKS = {
    base: [noted(list(id), 'The assemblies of weapons/assemblies to keep, always with `receiver`. All of them without it'), undefined],
    warps: [noted(list(WARP), 'Applied in order to the base, not to what the mode adds'), []],
    additions: [noted(parts('addition'), 'Attachments built from their parameters'), []],
    parts: [noted(parts('row'), 'Rows of its own, in the weapon\'s coordinates after the warps'), []],
  };
  const name = noted(id, 'As the file\'s name');
  const mode = open({id: name, ...MODE, ...LOOKS}), extended = open({id: name, extends: noted(id, 'Another mode, whose fields it has unless it gives them itself'), ...MODE, ...LOOKS});
  extended.required = ['version', 'id', 'extends'];
  // A mode inherits these, so it has no default of its own.
  extended.properties = Object.fromEntries(Object.entries(extended.properties).map(([name, {default: _, ...schema}]) => [name, schema]));
  mode.properties.charged = extended.properties.charged = {...schemaOf(CHARGED), description: MODE.charged[0].schema.description};
  const grouped = (name, [about, example]) => ({about, example, schema: {...schemaOf(Object.hasOwn(GROUPS, name) ? GROUPS[name][0] : fieldsOf(name))}});
  const operators = [...Object.keys(FIELDS), ...Object.keys(GROUPS)];
  const withOp = (name, {schema, ...rest}) => ({...rest, schema: {...schema, properties: {op: {const: name}, ...schema.properties}, required: ['op', ...schema.required]}});
  return {
    about: 'The weapons. One shared gun is built from assemblies, and each mode warps it and adds to it. Lengths are in units of 10 cm: forward, up and left, X, Y and Z. Times are milliseconds. ' +
      'Materials 0 to 5 are metals, paints and copper as weapons/finishes says, 6 and 7 only glow, 8 is glass and 9 the screen.',
    rules: [
      'A new mode needs a place in `modes` of the catalog, and one in `equipped` to be in hand from the start. `base` and `equipped` name different modes.',
      `With \`secondary\` "High Power", a mode has \`charged\`, a \`charge\` and a \`cost\` above 0 and \`zoom\` 1. With "Scope" it has no \`charged\`, \`charge\` and \`cost\` 0, and "scope" in \`accessories\`.`,
      'A mode that extends another replaces whole fields, lists too, and cannot take one away. So one with a Scope cannot extend one with `charged`.',
      `All modes in hand together have at most ${MAX_VERTICES} vertices and ${MAX_WARPS} warps. No coordinate, repeats and mounts counted, may go past the limit of a place.`,
      'The assemblies hold one block of material 9, the screen, with left 0. All tubes of glass, material 8, have one axis along X.',
      'At most one addition gives a muzzle, a brake or a launcher, and then the mode has no `muzzle` of its own.',
      'A `repeat` holds 1 to 8 blocks, bevels and tubes. A carving needs a groove or a screw.',
    ],
    shapes: {
      catalog: {path: 'catalog', about: 'The modes, those in hand and the energy they share', schema: open(CATALOG),
        example: {version: 1, capacity: 30, reload: 3000, base: 'rifle', equipped: ['scout'], modes: ['rifle', 'scout']}},
      assemblies: {path: 'assemblies', holds: 'assemblies', about: 'The rows of the shared gun by assembly',
        schema: open({order: noted(unique(list(text)), 'The name of every assembly. It fixes the order of the mesh'),
          assemblies: rule(() => true, {type: 'object', additionalProperties: parts('row').schema, description: 'Those in `order`, and no other'})}),
        example: {version: 1, order: ['receiver', 'rails'], assemblies: {receiver: [SHAPES.bevel[1], {op: 'block', material: 9, at: [-1.3, .6, 0], size: [.1, .4, .8]}], rails: [{...SHAPES.tube[1], mirror: true}]}}},
      finishes: {path: 'finishes', holds: 'finishes', about: 'How the materials look, and what is cut into them', schema: closed({version, finishes: schemaOf(FINISHES), carvings: parts('carving').schema}),
        example: {version: 1, finishes: Object.fromEntries(Object.keys(FINISHES).map(material => [material, steel])), carvings: [carving]}},
      'extended-mode': {path: '*', when: 'extends', about: 'A mode that starts from another', schema: extended, example: {version: 1, id: 'scout', extends: 'rifle', name: 'SCOUT', cycle: 400}},
      mode: {path: '*', about: 'One weapon', schema: mode, example: rifle},
    },
    parts: {
      row: {about: 'One shape, or an operator that holds others', schema: oneOf(operators.map(name => 'row.' + name))},
      ...Object.fromEntries(operators.map(name => ['row.' + name, withOp(name, grouped(name, SHAPES[name]))])),
      addition: {about: 'An attachment', schema: oneOf(Object.keys(PARAMETERS).map(name => 'addition.' + name))},
      ...Object.fromEntries(Object.entries(PARAMETERS).map(([name, table]) => ['addition.' + name, {about: MOUNTS[name][0], example: MOUNTS[name][1],
        schema: {type: 'object', properties: {at: point.schema, assembly: {const: name}, parameters: schemaOf(table, {open: true})}, required: ['at', 'assembly', 'parameters']}}])),
      finish: {about: 'The look of one material', schema: schemaOf(FINISH), example: steel},
      carving: {about: 'Grooves and screw heads cut into flat faces, without geometry. Places are those of the base, before warps', schema: schemaOf(CARVING), example: carving},
      'carving.groove': {about: 'A groove along a rounded box', schema: schemaOf(GROOVE), example: carving.grooves[0]},
      'carving.screw': {about: 'A screw head', schema: schemaOf(SCREW_HEAD), example: carving.screws[0]},
    },
  };
}
