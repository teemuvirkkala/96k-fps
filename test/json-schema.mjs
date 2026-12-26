// The part of JSON Schema that the descriptions of recipes use, for the tests.
const show = JSON.stringify;
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const TYPES = {null: v => v === null, boolean: v => typeof v === 'boolean', string: v => typeof v === 'string', number: Number.isFinite, integer: Number.isInteger, array: Array.isArray, object: isObject};
const own = (v, name) => isObject(v) && Object.hasOwn(v, name);

// What each keyword asks of a value: nothing if all is well, or the mistakes. at: the path
// of the value. deeper(schema, value, path) checks one within it.
const KEYWORDS = {
  type: (v, types) => [types].flat().some(type => TYPES[type](v)),
  const: (v, wanted) => v === wanted,
  enum: (v, all) => all.includes(v),
  pattern: (v, pattern) => typeof v !== 'string' || new RegExp(pattern).test(v),
  minLength: (v, n) => typeof v !== 'string' || v.length >= n,
  minimum: (v, n) => typeof v !== 'number' || v >= n,
  maximum: (v, n) => typeof v !== 'number' || v <= n,
  exclusiveMinimum: (v, n) => typeof v !== 'number' || v > n,
  multipleOf: (v, n) => typeof v !== 'number' || Math.abs(v / n - Math.round(v / n)) < 1e-6,
  minItems: (v, n) => !Array.isArray(v) || v.length >= n,
  maxItems: (v, n) => !Array.isArray(v) || v.length <= n,
  uniqueItems: v => !Array.isArray(v) || new Set(v.map(show)).size === v.length,
  required: (v, names) => !isObject(v) || names.every(name => own(v, name)),
  items: (v, item, at, deeper) => Array.isArray(v) ? v.flatMap((x, i) => deeper(item, x, `${at}[${i}]`)) : true,
  prefixItems: (v, items, at, deeper) => Array.isArray(v) ? items.flatMap((item, i) => i < v.length ? deeper(item, v[i], `${at}[${i}]`) : []) : true,
  properties: (v, fields, at, deeper) => Object.entries(fields).flatMap(([name, field]) => own(v, name) ? deeper(field, v[name], `${at}.${name}`) : []),
  additionalProperties: (v, others, at, deeper, {properties = {}}) => Object.keys(isObject(v) ? v : {}).filter(name => !Object.hasOwn(properties, name))
    .flatMap(name => others === false ? [`${at}.${name}: unknown`] : deeper(others, v[name], `${at}.${name}`)),
  propertyNames: (v, name, at, deeper) => Object.keys(isObject(v) ? v : {}).flatMap(key => deeper(name, key, `${at}.${key}`)),
  oneOf: (v, all, at, deeper) => all.filter(schema => !deeper(schema, v, at).length).length === 1,
  anyOf: (v, all, at, deeper) => all.some(schema => !deeper(schema, v, at).length),
  not: (v, schema, at, deeper) => deeper(schema, v, at).length > 0,
};
const WORDS = ['description', 'default', 'examples', '$ref', '$defs'];

// The mistakes in a value, each with its path. defs: the schemas behind `#/$defs/<name>`.
export function mistakes(schema, value, defs, at = '') {
  const deeper = (schema, value, at) => mistakes(schema, value, defs, at);
  const {$ref} = schema;
  return [...$ref ? deeper(resolved(schema, defs), value, at) : [], ...Object.entries(schema).flatMap(([keyword, wanted]) => {
    if (WORDS.includes(keyword)) return [];
    if (!KEYWORDS[keyword]) throw new Error(`unknown keyword ${keyword}`);
    const found = KEYWORDS[keyword](value, wanted, at, deeper, schema);
    return found === true ? [] : found === false ? [`${at || 'it'}: ${show(value).slice(0, 100)} against ${keyword} ${show(wanted).slice(0, 100)}`] : found;
  })];
}

export function resolved(schema, defs) {
  if (!schema.$ref) return schema;
  const name = schema.$ref.replace('#/$defs/', '');
  if (!Object.hasOwn(defs, name)) throw new Error(`no ${name} in $defs`);
  return defs[name];
}

// Values that a schema refuses, each a changed copy of one it takes: [path, what, copy].
export function* wrongs(schema, value, defs) {
  const {$ref, oneOf} = schema;
  if ($ref) return yield* wrongs(resolved(schema, defs), value, defs);
  if (oneOf && !schema.type) return yield* wrongs(oneOf.find(one => !mistakes(one, value, defs).length), value, defs);
  const {type, minimum, maximum, exclusiveMinimum, multipleOf, items, prefixItems, minItems, maxItems, uniqueItems, properties = {}, required = [], additionalProperties} = schema;
  const step = type === 'integer' ? 1 : .001;
  const own = [['another type', type === 'object' || type === 'array' ? 5 : {}],
    ...'const' in schema || schema.enum ? [['another value', 'no-such-value']] : [],
    ...schema.pattern ? [['no ID', 'No ID']] : [], ...schema.minLength ? [['nothing', '']] : [],
    ...minimum === undefined ? [] : [['too low', minimum - step]], ...maximum === undefined ? [] : [['too high', maximum + step]],
    ...exclusiveMinimum === undefined ? [] : [['too low', exclusiveMinimum]],
    ...type === 'integer' ? [['a decimal', value + .5]] : [], ...multipleOf > 1 ? [['between two steps', value + multipleOf / 2]] : [],
    ...Array.isArray(value) ? [...minItems ? [['too short', value.slice(0, minItems - 1)]] : [],
      ...maxItems === undefined ? [] : [['too long', Array.from({length: maxItems + 1}, (_, i) => value[i] ?? value[0] ?? null)]],
      ...uniqueItems && value.length ? [['twice the same', [...value, value[0]]]] : []] : [],
    ...isObject(value) ? [...required.map(name => ['no ' + name, Object.fromEntries(Object.entries(value).filter(([key]) => key !== name))]),
      ...additionalProperties === false ? [['another field', {...value, nonsense: 1}]] : []] : []];
  for (const [what, wrong] of own) yield ['', what, wrong];
  const inside = Array.isArray(value) ? value.map((x, i) => [i, `[${i}]`, prefixItems ? prefixItems[i] : items]) :
    isObject(value) ? Object.keys(value).map(name => [name, '.' + name, Object.hasOwn(properties, name) ? properties[name] : additionalProperties]) : [];
  for (const [key, path, field] of inside) if (field) for (const [at, what, wrong] of wrongs(field, value[key], defs)) {
    const copy = Array.isArray(value) ? [...value] : {...value};
    copy[key] = wrong;
    yield [path + at, what, copy];
  }
}
