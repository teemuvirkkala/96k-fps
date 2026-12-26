// The recipes of one moment, and the same with the changes of a call. Checks and
// previews get theirs here, so that both see the same patch on the same bytes
// (docs/adr/0115-one-patch-for-checks-and-previews.md). Nothing here writes to assets/.
import {cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {RecipeError, patch, splitPath} from './changes.mjs';
import {documentPaths, isPlace, parseRecipe, readRecipeFile, recipeFolders, recipeText} from './recipe-documents.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const kindOf = path => path.split('/')[0];

// The documents by their path in assets/ without .json, as text. It never changes.
function treeOf(files) {
  const text = path => {
    if (!files.has(path)) throw Object.assign(new Error(`assets/${path}.json: does not exist`), {code: 'ENOENT'});
    return files.get(path).text;
  };
  return {
    text,
    has: path => files.has(path),
    hash: path => files.get(path)?.hash,
    // A copy of its own for each caller.
    read: path => parseRecipe(path, text(path)),
    // The paths of these kinds, or of all, sorted.
    paths: (...kinds) => [...files.keys()].filter(path => !kinds.length || kinds.includes(kindOf(path))).sort(),
    // The tree with other documents in place of its own: {path: document, or null for none}.
    with(documents) {
      const next = new Map(files);
      for (const [path, document] of Object.entries(documents)) document === null ? next.delete(path) : next.set(path, {text: recipeText(document)});
      return treeOf(next);
    },
    // The tree with these kinds as another tree has them.
    withKindsOf: (other, kinds) => treeOf(new Map([...[...files].filter(([path]) => !kinds.includes(kindOf(path))), ...other.entries(kinds)])),
    entries: kinds => [...files].filter(([path]) => kinds.includes(kindOf(path))),
  };
}

// kinds: only these, if the others do not matter.
export const recipesOnDisk = (kinds = recipeFolders()) => treeOf(new Map(kinds.flatMap(kind => documentPaths(kind).map(path => [path, readRecipeFile(path)]))));

// Gives use() a folder that holds a tree as assets/, with the tools that compile it from
// there: they read what is next to them. It is gone afterwards.
export async function inFolder(tree, use) {
  const folder = writeTree(tree);
  try {
    return await use(folder);
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}

export function writeTree(tree) {
  mkdirSync(join(ROOT, 'target'), {recursive: true});
  const folder = mkdtempSync(join(ROOT, 'target/recipe-source-'));
  // Also the folders of kinds that have no document left.
  for (const kind of recipeFolders()) mkdirSync(join(folder, 'assets', kind), {recursive: true});
  for (const path of tree.paths()) {
    const file = join(folder, 'assets', path + '.json');
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, tree.text(path));
  }
  for (const name of readdirSync(join(ROOT, 'tools'))) if (name.endsWith('.mjs')) cpSync(join(ROOT, 'tools', name), join(folder, 'tools', name));
  for (const name of readdirSync(join(ROOT, 'src'), {recursive: true})) if (name.endsWith('.js')) cpSync(join(ROOT, 'src', name), join(folder, 'src', name));
  return folder;
}

const show = JSON.stringify;

// How the changes of a call to a preview write their paths. In the short form a path
// starts within `home`, the kind that the tool is for: /finishes/finishes/0. `also`:
// kinds that have the same path in both forms. The path of a list or an entry of one
// is no whole document, so /plants/plants/2 is the short form of /plants/plants/plants/2.
function formOf(changes, {home, also, known, places, short}) {
  const forms = changes.map(change => {
    const {op, path, value} = change ?? {};
    if (typeof path !== 'string' || path[0] !== '/') return;
    const within = (ids, isNew) => splitPath(path, ids, op === 'add' ? isNew : undefined);
    const full = within(known, places), own = within(short.known, short.places);
    if (full.id && also.includes(kindOf(full.id))) return;
    if (full.id && own.id) return (full.keys.length ? /^(\d+|-)$/.test(full.keys[0]) : Array.isArray(value)) ? 'short' : 'full';
    return full.id ? 'full' : own.id ? 'short' : undefined;
  });
  const first = forms.findIndex(Boolean), other = forms.findIndex(form => form && form !== forms[first]);
  if (other >= 0) {
    const example = {full: null, short: null};
    for (const i of [first, other]) example[forms[i]] = changes[i].path;
    throw new RecipeError([{code: 'mixed_paths', index: other, path: changes[other].path,
      message: `changes[${other}].path: ${show(changes[other].path)} is not written like changes[${first}]. Start every path with its kind, as ${show(example.full)} does, so ${show(example.short)} becomes ${show(`/${home}${example.short}`)}`}]);
  }
  if (first >= 0) return forms[first];
  // What is left fails, or has the same path in both forms. A path with a kind fails in the long one.
  const kinds = new Set(known.map(kindOf).filter(kind => !also.includes(kind)));
  return changes.some(change => typeof change?.path === 'string' && kinds.has(change.path.split('/')[1])) ? 'full' : 'short';
}

// Compares the hashes that a caller read with those of the files now.
function refuseStale(baseHashes, disk) {
  const stale = Object.entries(baseHashes).filter(([path, hash]) => disk.hash(path) !== hash);
  if (stale.length) throw new RecipeError(stale.map(([path, hash]) => ({code: 'stale_document', path: '/' + path, expected: hash, actual: disk.hash(path) ?? null,
    message: `baseHashes: assets/${path}.json ${disk.has(path) ? 'has changed since you read it' : 'does not exist'}. Read it again with get_recipe, and write the changes for what it holds now`})));
}

// What a call wants to try. kinds: {kind, describe} of each kind that it may change, as
// for discovery() in tools/mcp/recipes.mjs. home, also: as for formOf(), for a tool
// that takes the short form and `source`, whole documents by their short name.
// Returns
//   disk, tried  the trees without and with the changes
//   changed      the paths of the documents that differ, sorted
//   touched      the kinds that the call names, and where each change ended up
//   idle         the changes that replace a value with the same
// or throws a RecipeError.
export async function tryRecipes({changes = [], source, baseHashes = {}} = {}, {home, also = [], kinds}) {
  const disk = recipesOnDisk(), served = kinds.map(({kind}) => kind);
  refuseStale(baseHashes, disk);
  const formats = new Map(await Promise.all(kinds.map(async ({kind, describe}) => [kind, await describe()])));
  const known = disk.paths(...served), places = path => served.includes(kindOf(path)) && isPlace(formats.get(kindOf(path)), path);
  // The path of a document by its short name.
  const full = id => also.includes(kindOf(id)) ? id : `${home}/${id}`;
  const short = home !== undefined && {known: known.filter(path => kindOf(path) === home || also.includes(kindOf(path))).map(path => kindOf(path) === home ? path.slice(home.length + 1) : path),
    places: id => places(full(id))};
  const form = !short ? 'full' : changes.length ? formOf(changes, {home, also, known, places, short}) : 'short';
  if (source && form === 'full') throw new RecipeError([{code: 'mixed_paths', message: 'source: not together with changes that start with a kind. ' +
    `Put the whole document in changes too: {"op":"add","path":"/${home}/<id>","value":{...}}`}]);
  const read = path => {
    try {
      return disk.read(path);
    } catch (error) {
      throw new RecipeError([{code: 'bad_json', path: '/' + path, message: `${error.message}. Give the whole document to try another`}]);
    }
  };
  const {documents, touched, idle} = patch(changes, form === 'full' ? {known, read, isNew: places, removable: true, named: id => '/' + id} :
    {source, known: short.known, read: id => read(full(id)), isNew: short.places});
  const all = Object.entries(documents).map(([id, document]) => [form === 'full' ? id : full(id), document]);
  // One that ends up as it was would only be written in another way.
  const same = ([path, document]) => document === null ? !disk.has(path) : disk.has(path) && sameText(disk, path, document);
  const different = all.filter(entry => !same(entry));
  return {disk, tried: disk.with(Object.fromEntries(different)), changed: different.map(([path]) => path).sort(), idle,
    unchanged: all.filter(same).map(([path]) => path).sort(), kinds: [...new Set(all.map(([path]) => kindOf(path)))],
    touched: touched.map(one => ({...one, id: form === 'full' ? one.id : full(one.id)}))};
}

function sameText(disk, path, document) {
  try {
    return show(disk.read(path)) === show(document);
  } catch {
    return false; // The file is no JSON.
  }
}

// What a preview shows when nobody changes anything.
export function untried() {
  const disk = recipesOnDisk();
  return {disk, tried: disk, changed: [], idle: [], unchanged: [], kinds: [], touched: []};
}
