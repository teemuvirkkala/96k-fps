// Small edits to recipe documents, as in JSON Patch (RFC 6902): a list of add,
// remove and replace, applied in order. A path is a JSON Pointer (RFC 6901) that
// starts with the document: /assemblies/assemblies/display/6 is the seventh row of
// "display" in the field "assemblies" of assemblies.json. The slash in the name of
// a map's document may stay as it is: /assemblies/start/objects/0. Of two documents
// whose names both fit, the longer one counts.
import {isDeepStrictEqual} from 'node:util';

export const OPERATIONS = ['add', 'remove', 'replace'];

const escaped = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
const unescaped = key => key.replaceAll('~1', '/').replaceAll('~0', '~');
// The path of a value from its keys, the document's name first.
export const pathOf = (...keys) => keys.map(key => '/' + escaped(key)).join('');

const isObject = value => value !== null && typeof value === 'object';

// Every mistake in a call as data, for check_recipes: {code, path, message} each, and
// `index` for one of the changes. The message is that of all of them.
export class RecipeError extends Error {
  constructor(diagnostics) {
    super(diagnostics.map(({message}) => message).join('\n'));
    this.diagnostics = diagnostics;
  }
}

// These would reach what every object shares.
const UNSAFE = ['__proto__', 'constructor', 'prototype'];
const unsafeIn = value => !isObject(value) ? undefined :
  Array.isArray(value) ? value.map(unsafeIn).find(Boolean) : Object.keys(value).find(key => UNSAFE.includes(key)) ?? unsafeIn(Object.values(value));

// The document that a path names and the keys within it.
export function splitPath(path, known, isNew = () => false) {
  const keys = path.slice(1).split('/').map(unescaped);
  for (let n = keys.length; n; n--) {
    const id = keys.slice(0, n).join('/');
    if (known.includes(id)) return {id, keys: keys.slice(n)};
  }
  const name = keys.join('/');
  return isNew(name) ? {id: name, keys: []} : {};
}

// The place of a key in a list or an object, or nothing if there is none.
function placeIn(parent, key, op) {
  if (!Array.isArray(parent)) return op === 'add' || Object.hasOwn(parent, key) ? key : undefined;
  if (op === 'add' && key === '-') return parent.length;
  return /^(0|[1-9]\d*)$/.test(key) && +key < parent.length + (op === 'add') ? +key : undefined;
}

// The keys of earlier changes after an entry came into a list or left it, so that each
// still names what it changed.
function shift(touched, id, parents, place, by) {
  for (const one of touched) {
    const at = one.keys[parents.length];
    if (one.id !== id || typeof at !== 'number' || !parents.every((key, k) => key === one.keys[k])) continue;
    if (by < 0 && at === place) one.id = undefined;
    else if (at >= place) one.keys[parents.length] += by;
  }
}

// Applies the changes to `source` and the documents on disk, which all stay as they
// are, or throws a RecipeError. Returns
//   documents  those that the changes touch, and the rest of `source`. null for a removed one
//   touched    {index, id, keys} for each change: where its value ended up
//   idle       the indices of those that replace a value with the same
// read(id): a document from disk. known: the names of all of them. isNew(id): whether
// `add` may give a document this name. removable: whether whole documents may go.
// named(id): how messages write a document.
export function patch(changes = [], {source = {}, read, known, isNew = () => false, removable = false, named = pathOf}) {
  const documents = {...source}, names = new Set([...known, ...Object.keys(source)]), own = new Set(), touched = [], idle = [];
  changes.forEach((change, index) => {
    const fail = (code, field, message) => { throw new RecipeError([{code, index, ...typeof change?.path === 'string' && {path: change.path}, message: `changes[${index}]${field}: ${message}`}]); };
    if (!isObject(change) || Array.isArray(change)) fail('bad_change', '', 'must be an object with op and path');
    const {op, path} = change;
    if (!OPERATIONS.includes(op)) fail('bad_op', '.op', `is ${JSON.stringify(op)}, must be one of ${OPERATIONS.join(', ')}`);
    if (typeof path !== 'string' || path[0] !== '/') fail('bad_path', '.path', `is ${JSON.stringify(path)}, must start with / and a document`);
    if (/~(?![01])/.test(path)) fail('bad_path', '.path', `${JSON.stringify(path)} has a ~ that is not ~0 for ~ or ~1 for /`);
    if (op !== 'remove' && !Object.hasOwn(change, 'value')) fail('missing_value', '.value', `missing, for ${op} ${path}`);
    const missing = (code, why) => fail(code, '.path', `${JSON.stringify(path)} does not exist: ${why}`);
    const {id, keys} = splitPath(path, [...names], op === 'add' ? id => isNew(id) || documents[id] === null : undefined), value = structuredClone(change.value);
    const unsafe = path.split('/').map(unescaped).find(key => UNSAFE.includes(key));
    if (unsafe) fail('unsafe_key', '.path', `${JSON.stringify(path)} has the key ${unsafe}, which no recipe may have`);
    if (unsafeIn(value)) fail('unsafe_key', '.value', `has the key ${unsafeIn(value)}, which no recipe may have`);
    if (id === undefined) missing('unknown_document', `the document must be one of ${[...names].join(', ')}`);
    if (!keys.length) {
      if (op === 'remove') {
        if (!removable) fail('bad_path', '.path', `${JSON.stringify(path)} is a whole document, which cannot be removed`);
        documents[id] = null;
        names.delete(id);
        own.delete(id);
      } else {
        if (!isObject(value) || Array.isArray(value)) fail('bad_value', '.value', `must be an object, the whole document ${JSON.stringify(id)}`);
        documents[id] = value;
        own.add(id);
        names.add(id);
      }
      for (const one of touched) if (one.id === id) one.id = undefined;
      touched.push({index, id, keys: []});
      return;
    }
    if (!own.has(id)) {
      documents[id] = Object.hasOwn(documents, id) ? structuredClone(documents[id]) : read(id);
      own.add(id);
    }
    let parent = documents[id], at = named(id);
    const has = () => Array.isArray(parent) ? `${at} has ${parent.length} ${parent.length === 1 ? 'entry' : 'entries'}` : `${at} has no such field`, places = [];
    keys.forEach((key, k) => {
      const last = k === keys.length - 1;
      if (!isObject(parent)) missing('missing_target', `${at} is ${JSON.stringify(parent)}`);
      const place = placeIn(parent, key, last ? op : 'replace');
      if (place === undefined) missing('missing_target', has());
      if (!last) {
        parent = parent[place];
        at += pathOf(key);
      } else if (op === 'replace') {
        if (isDeepStrictEqual(parent[place], value)) idle.push(index);
        parent[place] = value;
      } else if (Array.isArray(parent)) {
        op === 'add' ? parent.splice(place, 0, value) : parent.splice(place, 1);
        shift(touched, id, places, place, op === 'add' ? 1 : -1);
      } else if (op === 'add') parent[place] = value;
      else delete parent[place];
      places.push(place);
    });
    // What is gone from a list has no place of its own.
    touched.push({index, id, keys: op === 'remove' && Array.isArray(parent) ? places.slice(0, -1) : places});
  });
  return {documents, touched: touched.filter(({id}) => id !== undefined), idle};
}

// Returns only the documents of patch().
export const applyChanges = (changes, options) => patch(changes, options).documents;
