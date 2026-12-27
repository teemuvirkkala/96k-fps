// The format of a kind of recipe as data, and in words. A description is
//   {about, rules, shapes, parts}
// about    what the kind is, with its units and axes
// rules    what the checker refuses besides what a schema says
// shapes   the kinds of file in its folder: {path, when, holds, about, schema, example}.
//          `*` in path is any ID, `when` a field that sets one apart from the next with
//          the same path, and `holds` the field with the entries that have names
// parts    objects within them: {about, schema, example}. What follows the last dot of a
//          part's name is what a recipe calls it
// Schemas are JSON Schema, and `#/$defs/<name>` in one is a part. The code that checks a
// kind also describes it: tools/describe-*.mjs, and recipes/src/schema.rs for host Rust.

// An object with these fields and no other.
export const closed = (properties, optional = []) => ({type: 'object', properties,
  required: Object.keys(properties).filter(name => !optional.includes(name)), additionalProperties: false});
export const ref = (name, description) => ({$ref: '#/$defs/' + name, ...description && {description}});
export const oneOf = names => ({oneOf: names.map(name => ref(name))});

// The parts that a schema names.
const refs = schema => [...new Set([...JSON.stringify(schema).matchAll(/"#\/\$defs\/([^"]+)"/g)].map(([, name]) => name))];

// The names of the parts that these schemas need, with those that they need in turn.
export function partsOf(parts, ...schemas) {
  const found = new Set(schemas.flatMap(refs));
  for (const name of found) for (const next of refs(parts[name].schema)) found.add(next);
  return [...found];
}

const show = JSON.stringify;
const code = names => names.map(name => '`' + name + '`');
const listed = (names, word) => names.length > 1 ? `${names.slice(0, -1).join(', ')} ${word} ${names.at(-1)}` : names[0];

function range({minimum, maximum, exclusiveMinimum: above}) {
  if (above !== undefined) return maximum === undefined ? ` above ${above}` : ` above ${above} and up to ${maximum}`;
  if (minimum === undefined) return maximum === undefined ? '' : ` up to ${maximum}`;
  return maximum === undefined ? ` from ${minimum}` : ` ${minimum} to ${maximum}`;
}

const lengthOf = ({minItems = 0, maxItems}) => minItems === maxItems ? `${minItems}` : maxItems === undefined ? minItems ? `${minItems} or more` : 'any number' : `${minItems} to ${maxItems}`;

// What one value may be, in a few words. Fields of objects come in lines of their own.
function kindOf(schema) {
  const {type, items, prefixItems} = schema;
  if (schema.$ref) return '`' + schema.$ref.slice('#/$defs/'.length) + '`';
  if ('const' in schema) return show(schema.const);
  if (schema.enum) return schema.enum.map(show).join(' | ');
  if (schema.oneOf && !type) return listed(schema.oneOf.map(kindOf), 'or');
  const step = schema.multipleOf === undefined || schema.multipleOf === 1 ? '' : `, in steps of ${schema.multipleOf}`;
  if (type === 'integer') return `whole number${range(schema)}${step}`;
  if (type === 'number') return `number${range(schema)}${step}`;
  if (Array.isArray(type)) return listed(type.map(one => kindOf({...schema, type: one})), 'or');
  if (type === 'null') return 'null';
  if (type === 'boolean') return 'true | false';
  if (type === 'string') return schema.pattern ? schema.pattern.startsWith('^\\$[') ? '`$` and an ID' : 'an ID' : 'text';
  if (type === 'array') return prefixItems ? `[${prefixItems.map(item => kindOf(item) + (item.description ? ` (${item.description})` : '')).join(', ')}]` :
    `list of ${lengthOf(schema)}, each ${kindOf(items)}${items.description ? ` (${items.description})` : ''}${schema.uniqueItems ? ', none twice' : ''}`;
  if (type === 'object') return typeof schema.additionalProperties === 'object' ? `object with IDs as its fields, each ${kindOf(schema.additionalProperties)}` : 'object';
  throw new Error(`no words for ${show(schema)}`);
}

// What a schema says about several fields together.
function together({oneOf: one, anyOf: some, not}) {
  const names = all => code(all.flatMap(({required}) => required));
  return [...one?.[0].required ? [`Exactly one of ${listed(names(one), 'and')}.`] : [],
    ...some?.[0].required ? [`At least one: ${listed(some.map(({required}) => required.length > 1 ? `all of ${listed(code(required), 'and')}` : '`' + required[0] + '`'), 'or')}.`] : [],
    ...not?.required ? [`Not ${listed(code(not.required), 'and')} together.`] : [],
    ...not?.anyOf ? [`Without ${listed(names(not.anyOf), 'and')}.`] : []];
}

// The lines for the fields of an object, and for those of the objects in them.
function fieldsOf(schema, indent = '') {
  const {properties = {}, required = [], additionalProperties: others} = schema;
  const lines = Object.entries(properties).flatMap(([name, field]) => {
    const note = field.description ? `. ${field.description}` : '', deeper = field.type === 'array' ? field.items ?? {} : field;
    const optional = required.includes(name) || 'const' in field ? '' : 'default' in field ? `, default ${show(field.default)}` : ', optional';
    return [`${indent}- ${name}: ${kindOf(field)}${optional}${note}`, ...deeper.type === 'object' ? fieldsOf(deeper, indent + '  ') : []];
  });
  if (others?.type === 'object') lines.push(...fieldsOf(others, indent + '  '));
  return [...lines, ...together(schema).map(line => indent + line)];
}

// Whether the compiler ignores fields that it does not know, anywhere in this.
const isOpen = schema => schema.type === 'object' && schema.additionalProperties === undefined || Object.values(schema.properties ?? {}).some(isOpen);

// One part or shape in words: what it is, its fields and an example.
export const inWords = (name, {about, schema, example}) => [`${name}: ${about}${about.endsWith('.') ? '' : '.'}`,
  ...schema.type === 'object' ? fieldsOf(schema) : [kindOf(schema)],
  ...isOpen(schema) ? ['The compiler ignores other fields, so check the names.'] : [],
  ...example === undefined ? [] : [`Example: ${show(example)}`]].join('\n');
