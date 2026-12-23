// Small edits to recipe documents, as in JSON Patch (RFC 6902): a list of add,
// remove and replace, applied in order. A path is a JSON Pointer (RFC 6901) that
// starts with the document: /assemblies/assemblies/display/6 is the seventh row of
// "display" in the field "assemblies" of assemblies.json. The slash in the name of
// a map's document may stay as it is: /assemblies/start/objects/0.
export const OPERATIONS = ['add', 'remove', 'replace'];

const escaped = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
const unescaped = key => key.replaceAll('~1', '/').replaceAll('~0', '~');
// The path of a value from its keys, the document's name first.
export const pathOf = (...keys) => keys.map(key => '/' + escaped(key)).join('');

const isObject = value => value !== null && typeof value === 'object';

// The document that a path names and the keys within it.
function split(path, known, isNew) {
  const starts = id => ['/' + id, pathOf(id)].find(start => path === start || path.startsWith(start + '/'));
  const id = known.find(starts);
  if (id !== undefined) return {id, keys: path.slice(starts(id).length).split('/').slice(1).map(unescaped)};
  const name = unescaped(path.slice(1));
  return isNew(name) ? {id: name, keys: []} : {};
}

// The place of a key in a list or an object, or nothing if there is none.
function placeIn(parent, key, op) {
  if (!Array.isArray(parent)) return op === 'add' || Object.hasOwn(parent, key) ? key : undefined;
  if (op === 'add' && key === '-') return parent.length;
  return /^(0|[1-9]\d*)$/.test(key) && +key < parent.length + (op === 'add') ? +key : undefined;
}

// Returns `source` with the documents that the changes touch, and leaves its own
// as they are. read(id): a document from disk. known: the names of all of them.
// isNew(id): whether `add` may give a document this name.
export function applyChanges(changes = [], {source = {}, read, known, isNew = () => false}) {
  const result = {...source}, names = [...new Set([...known, ...Object.keys(source)])], own = new Set();
  changes.forEach((change, i) => {
    const fail = (field, message) => { throw new Error(`changes[${i}]${field}: ${message}`); };
    if (!isObject(change) || Array.isArray(change)) fail('', 'must be an object with op and path');
    const {op, path} = change;
    if (!OPERATIONS.includes(op)) fail('.op', `is ${JSON.stringify(op)}, must be one of ${OPERATIONS.join(', ')}`);
    if (typeof path !== 'string' || path[0] !== '/') fail('.path', `is ${JSON.stringify(path)}, must start with / and a document`);
    if (op !== 'remove' && !Object.hasOwn(change, 'value')) fail('.value', `missing, for ${op} ${path}`);
    const missing = why => fail('.path', `${JSON.stringify(path)} does not exist: ${why}`);
    const {id, keys} = split(path, names, op === 'add' ? isNew : () => false), value = structuredClone(change.value);
    if (id === undefined) missing(`the document must be one of ${names.join(', ')}`);
    if (!keys.length) {
      if (op === 'remove') fail('.path', `${JSON.stringify(path)} is a whole document, which cannot be removed`);
      if (!isObject(value) || Array.isArray(value)) fail('.value', `must be an object, the whole document ${JSON.stringify(id)}`);
      result[id] = value;
      own.add(id);
      if (!names.includes(id)) names.push(id);
      return;
    }
    if (!own.has(id)) {
      result[id] = Object.hasOwn(result, id) ? structuredClone(result[id]) : read(id);
      own.add(id);
    }
    let parent = result[id], at = pathOf(id);
    const has = () => Array.isArray(parent) ? `${at} has ${parent.length} ${parent.length === 1 ? 'entry' : 'entries'}` : `${at} has no such field`;
    keys.forEach((key, k) => {
      const last = k === keys.length - 1;
      if (!isObject(parent)) missing(`${at} is ${JSON.stringify(parent)}`);
      const place = placeIn(parent, key, last ? op : 'replace');
      if (place === undefined) missing(has());
      if (!last) {
        parent = parent[place];
        at += pathOf(key);
      } else if (op === 'replace') parent[place] = value;
      else if (Array.isArray(parent)) op === 'add' ? parent.splice(place, 0, value) : parent.splice(place, 1);
      else if (op === 'add') parent[place] = value;
      else delete parent[place];
    });
  });
  return result;
}
