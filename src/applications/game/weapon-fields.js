// What a field of a weapon recipe may be. A rule is a function that says whether a
// value fits, and its `schema` says the same in JSON Schema, so what
// tools/describe-weapons.mjs tells an author is what the compiler checks. A table has a
// rule for each field, or [rule, default] for one that can be left out. Host only.
import {accessories, tracks} from './weapon-data.js';

export const rule = (fits, schema) => Object.assign(fits, {schema});
// The same rule with what the field means.
export const noted = (ok, description) => rule(value => ok(value), {...ok.schema, description});

export const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const list = (item, least = 0, most = Infinity) => rule(v => Array.isArray(v) && v.length >= least && v.length <= most && v.every(item),
  {type: 'array', items: item.schema, ...least && {minItems: least}, ...most < Infinity && {maxItems: most}});
export const tuple = (...items) => rule(v => Array.isArray(v) && v.length === items.length && items.every((ok, i) => ok(v[i])),
  {type: 'array', prefixItems: items.map(({schema}) => schema), minItems: items.length, maxItems: items.length});
export const within = (minimum, maximum) => rule(v => Number.isFinite(v) && v >= minimum && v <= maximum, {type: 'number', minimum, maximum});
export const whole = (minimum, maximum) => rule(v => Number.isInteger(v) && v >= minimum && v <= maximum, {type: 'integer', minimum, maximum});
// More than 0.
export const positive = (maximum = Infinity) => rule(v => Number.isFinite(v) && v > 0 && v <= maximum,
  {type: 'number', exclusiveMinimum: 0, ...maximum < Infinity && {maximum}});
export const least = minimum => rule(v => Number.isFinite(v) && v >= minimum, {type: 'number', minimum});
export const oneOf = names => rule(v => names.includes(v), {enum: names});
export const flag = rule(v => typeof v === 'boolean', {type: 'boolean'});
export const text = rule(v => typeof v === 'string' && v.length > 0, {type: 'string', minLength: 1});
export const unique = ok => rule(v => ok(v) && new Set(v).size === v.length, {...ok.schema, uniqueItems: true});
// Something else checks it: `name` is where the format has it.
export const part = name => rule(() => true, {$ref: '#/$defs/' + name});
// A list of those, `least` or more.
export const parts = (name, least = 0, most) => list(part(name), least, most);

// Lengths are in units of 10 cm. The compiled mesh holds places and sizes up to this.
export const REACH = 8;
export const coordinate = within(-REACH, REACH), size = positive(REACH);
export const point = noted(list(coordinate, 3, 3), '[forward, up, left]');
export const material = whole(0, 9);

const ID = /^[a-z][a-z0-9_-]*$/;
export const id = rule(v => typeof v === 'string' && ID.test(v), {type: 'string', pattern: ID.source});

// The schema of an object with the fields of a table. open: the compiler ignores others.
export function schemaOf(table, {open = false} = {}) {
  const fields = Object.entries(table).map(([name, of]) => [name, [of].flat()]), needed = fields.filter(([, of]) => of.length === 1).map(([name]) => name);
  return {type: 'object', properties: Object.fromEntries(fields.map(([name, [{schema}, fallback]]) => [name, {...schema, ...fallback !== undefined && {default: fallback}}])),
    ...needed.length && {required: needed}, ...!open && {additionalProperties: false}};
}

// What a mode and the catalog hold. src/applications/game/weapon-catalog.js checks what ties the fields
// together.
const POOL = 127, WORD = 65535, time = whole(0, WORD);
export const CATALOG = {
  capacity: noted(whole(1, POOL), 'Energy in a full pool'),
  reload: noted(whole(1, WORD), 'Milliseconds'),
  base: noted(id, 'The mode in slot zero'),
  equipped: noted(list(id, 0, 3), 'The modes in the other slots, in order'),
  modes: noted(list(id), 'Every mode. Each is a file of that name'),
};
const damage = whole(1, WORD), piercing = whole(0, 15);
export const CHARGED = {damage, piercing};
export const SECONDARY = ['Scope', 'High Power'];
export const MODE = {
  name: noted(text, 'As the display shows it'),
  secondary: noted(oneOf(SECONDARY), 'What the second trigger does: look through a scope, or charge a stronger shot'),
  kick: noted(tuple(oneOf(Object.keys(tracks).filter(name => name !== 'spread')), noted(whole(1, WORD), 'Milliseconds')), 'The recoil of an uncharged shot'),
  cue: noted(id, 'Its sound: the ID of a cue in sounds/cues'),
  cost: noted(whole(0, POOL), 'Energy of a charged shot, up to the catalog\'s `capacity`. 0 with a Scope'),
  charge: noted(time, 'Milliseconds to charge. 0 with a Scope'),
  cycle: noted(time, 'Milliseconds from one shot to the next'),
  equip: noted(whole(1, WORD), 'Milliseconds to switch to it'),
  speed: noted(positive(), 'Of an uncharged bolt, in m/s'),
  zoom: noted(least(1), 'Of the scope. 1 without one'),
  damage: noted(damage, 'Hit points of an uncharged hit'),
  energy: [noted(whole(1, POOL), 'Of an uncharged shot, up to the catalog\'s `capacity`'), 1],
  piercing: [noted(piercing, 'The most armor that an uncharged hit damages'), 0],
  caliber: [noted(positive(.2), 'Drawn diameter of an uncharged bolt in metres'), .00762],
  accessories: [noted(unique(list(oneOf(accessories))), '`scope` with a Scope, and only then'), []],
  headshot: [noted(whole(1, WORD), 'Damage of a hit on the head, no less than `damage`, which it is without this'), undefined],
  charged: [noted(rule(isObject, schemaOf(CHARGED)), 'What a charged shot does. Needed with High Power, and only then'), undefined],
  muzzle: [noted(point, 'Where bolts start, in the weapon\'s own coordinates. By default the muzzle of a mount, or that of the base after the warps'), undefined],
};
export const WARP = tuple(noted(whole(0, 1), '0 adds the last number, 1 scales by it'), noted(whole(0, 2), 'The axis that changes: 0 forward, 1 up, 2 left'),
  noted(whole(0, 2), 'The axis along which the change grows'), noted(coordinate, 'Where on it the change starts'),
  noted(coordinate, 'Where it is complete, unlike the start. It holds beyond'), noted(coordinate, 'What to add, or the scale'));
