// Small changes to recipe documents (#300): tools/changes.mjs alone, and what a call
// tries with them (ADR-0115). The tools that take them are in test/mcp.test.mjs and
// test/weapon-parts.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {RecipeError, applyChanges, patch, pathOf} from '../tools/changes.mjs';
import {diagnose, withIndex} from '../tools/check/diagnose.mjs';
import {materialRecipes} from '../tools/mcp/materials.mjs';
import {fromRust} from '../tools/mcp/recipes.mjs';
import {recipesOnDisk, tryRecipes} from '../tools/recipe-tree.mjs';

const DISK = {gun: {rows: [['a', 1], ['b', 2], ['c', 3]], look: {'x/y~z': 1}}, 'rooms/hall': {size: [1, 2]}};
const apply = (changes, source) => applyChanges(changes, {source, known: Object.keys(DISK), read: id => structuredClone(DISK[id]), isNew: id => /^(rooms\/)?new$/.test(id)});

test('changes apply in order to the documents that they name', () => {
  assert.deepEqual(apply([{op: 'remove', path: '/gun/rows/0'}, {op: 'add', path: '/gun/rows/1', value: ['d']}, {op: 'add', path: '/gun/rows/-', value: ['e']}, {op: 'replace', path: '/gun/rows/0/1', value: 9}]),
    {gun: {...DISK.gun, rows: [['b', 9], ['d'], ['c', 3], ['e']]}});
  assert.deepEqual(apply([{op: 'add', path: '/gun/base', value: null}, {op: 'remove', path: '/gun/rows'}]).gun, {look: DISK.gun.look, base: null});
  // The names of maps have a slash, and so may a field.
  for (const path of ['/rooms/hall/size/0', '/rooms~1hall/size/0']) assert.deepEqual(apply([{op: 'replace', path, value: 5}]), {'rooms/hall': {size: [5, 2]}});
  assert.equal(pathOf('gun', 'look', 'x/y~z', 0), '/gun/look/x~1y~0z/0');
  assert.deepEqual(apply([{op: 'remove', path: pathOf('gun', 'look', 'x/y~z')}]).gun.look, {});
  // Whole documents, new ones too.
  assert.deepEqual(apply([{op: 'add', path: '/rooms/new', value: {a: []}}, {op: 'add', path: '/rooms/new/a/0', value: 1}, {op: 'replace', path: '/gun', value: {}}]), {'rooms/new': {a: [1]}, gun: {}});
});

test('they go on top of source, which stays as it was', () => {
  const source = {gun: {rows: [[1]]}, other: {}}, kept = structuredClone(source), value = [2];
  const result = apply([{op: 'add', path: '/gun/rows/-', value}, {op: 'add', path: '/gun/rows/1/-', value: 3}], source);
  assert.deepEqual(result, {gun: {rows: [[1], [2, 3]]}, other: {}});
  assert.deepEqual([source, value], [kept, [2]]);
  assert.deepEqual(apply([], source), source);
  assert.deepEqual(apply(undefined), {});
});

test('a mistake names the change and its path', () => {
  for (const [change, message] of [
    ['x', 'changes[1]: must be an object with op and path'],
    [{op: 'move', path: '/gun'}, 'changes[1].op: is "move", must be one of add, remove, replace'],
    [{op: 'remove'}, 'changes[1].path: is undefined, must start with / and a document'],
    [{op: 'remove', path: 'gun/rows/0'}, 'changes[1].path: is "gun/rows/0", must start with / and a document'],
    [{op: 'add', path: '/gun/x'}, 'changes[1].value: missing, for add /gun/x'],
    [{op: 'remove', path: '/gun/rows/3'}, 'changes[1].path: "/gun/rows/3" does not exist: /gun/rows has 3 entries'],
    [{op: 'add', path: '/gun/rows/4', value: 0}, 'changes[1].path: "/gun/rows/4" does not exist: /gun/rows has 3 entries'],
    [{op: 'remove', path: '/gun/rows/-'}, 'changes[1].path: "/gun/rows/-" does not exist: /gun/rows has 3 entries'],
    [{op: 'remove', path: '/gun/rows/01'}, 'changes[1].path: "/gun/rows/01" does not exist: /gun/rows has 3 entries'],
    [{op: 'replace', path: '/gun/lok/a', value: 0}, 'changes[1].path: "/gun/lok/a" does not exist: /gun has no such field'],
    [{op: 'replace', path: '/gun/toString', value: 0}, 'changes[1].path: "/gun/toString" does not exist: /gun has no such field'],
    [{op: 'add', path: '/gun/rows/0/1/2', value: 0}, 'changes[1].path: "/gun/rows/0/1/2" does not exist: /gun/rows/0/1 is 1'],
    [{op: 'replace', path: '/gum/rows/0', value: 0}, 'changes[1].path: "/gum/rows/0" does not exist: the document must be one of gun, rooms/hall'],
    [{op: 'replace', path: '/new', value: {}}, 'changes[1].path: "/new" does not exist: the document must be one of gun, rooms/hall'],
    [{op: 'remove', path: '/gun'}, 'changes[1].path: "/gun" is a whole document, which cannot be removed'],
    [{op: 'add', path: '/new', value: []}, 'changes[1].value: must be an object, the whole document "new"'],
  ]) assert.throws(() => apply([{op: 'replace', path: '/gun/rows/0/0', value: 'a'}, change]), {message});
});

test('unsafe and broken paths are refused, and each mistake is data too', () => {
  const at = (code, path) => error => {
    assert.ok(error instanceof RecipeError);
    assert.deepEqual(error.diagnostics.map(({code, index, path}) => ({code, index, path})), [{code, index: 0, path}]);
    assert.equal(error.message, error.diagnostics[0].message);
    return true;
  };
  for (const [code, change] of [
    ['unsafe_key', {op: 'add', path: '/gun/__proto__', value: {}}], ['unsafe_key', {op: 'add', path: '/gun/look/constructor/x', value: 1}],
    ['unsafe_key', {op: 'add', path: '/gun/look/a', value: JSON.parse('[{"b":{"__proto__":{"c":1}}}]')}],
    ['bad_path', {op: 'replace', path: '/gun/look/x~2y', value: 1}], ['bad_path', {op: 'replace', path: '/gun/look/x~', value: 1}],
    ['unknown_document', {op: 'add', path: '/rooms/../new', value: {}}], ['missing_target', {op: 'remove', path: '/gun/rows/7'}],
    ['missing_value', {op: 'replace', path: '/gun/look'}], ['bad_op', {op: 'test', path: '/gun', value: {}}], ['bad_value', {op: 'replace', path: '/gun', value: 1}],
  ]) assert.throws(() => apply([change]), at(code, change.path), JSON.stringify(change));
  assert.equal({}.c, undefined);
});

test('a patch says where each change ended up, what it removed and what it left as it was', () => {
  const options = {known: Object.keys(DISK), read: id => structuredClone(DISK[id]), isNew: id => id === 'new', removable: true};
  const {documents, touched, idle} = patch([{op: 'replace', path: '/gun/rows/2/1', value: 4}, {op: 'add', path: '/gun/rows/0', value: ['z']}, {op: 'remove', path: '/gun/rows/1'},
    {op: 'replace', path: '/gun/look/x~1y~0z', value: 1}, {op: 'remove', path: '/rooms/hall'}], options);
  assert.deepEqual(documents, {gun: {...DISK.gun, rows: [['z'], ['b', 2], ['c', 4]]}, 'rooms/hall': null});
  // The first one moved with its row.
  assert.deepEqual(touched, [{index: 0, id: 'gun', keys: ['rows', 2, 1]}, {index: 1, id: 'gun', keys: ['rows', 0]}, {index: 2, id: 'gun', keys: ['rows']},
    {index: 3, id: 'gun', keys: ['look', 'x/y~z']}, {index: 4, id: 'rooms/hall', keys: []}]);
  assert.deepEqual(idle, [3]);
  // A removed document is gone for the changes after it, until one puts it back.
  assert.throws(() => patch([{op: 'remove', path: '/gun'}, {op: 'replace', path: '/gun/rows', value: []}], options), /^Error: changes\[1\]\.path: "\/gun\/rows" does not exist/);
  assert.deepEqual(patch([{op: 'remove', path: '/gun'}, {op: 'add', path: '/gun', value: {a: 1}}, {op: 'add', path: '/gun/b', value: 2}], options).documents, {gun: {a: 1, b: 2}});
});

const KINDS = [materialRecipes, ...['meshes', 'enemies', 'plants', 'maps'].map(kind => fromRust(kind))];
const hashOf = path => createHash('sha256').update(readFileSync(`assets/${path}.json`)).digest('hex');
const assets = () => Object.fromEntries(readdirSync('assets', {recursive: true}).filter(file => file.endsWith('.json')).map(file => [file, hashOf(file.slice(0, -5))]));
const replace = (path, value) => ({op: 'replace', path, value}), refusal = async (args, options = {}) => {
  try { await tryRecipes(args, {kinds: KINDS, ...options}); } catch (error) { return error.diagnostics; }
};

test('one list of changes goes to documents of any kind, and to no file', async () => {
  const before = assets(), cached = recipesOnDisk(), columns = cached.read('materials/deck').rows[0].columns;
  // Two catalogs, nested maps with and without the escape, and a file that has the name of its kind.
  const changes = [replace('/materials/catalog/layers/9', 'deck'), replace('/maps/catalog/maps', ['level']), replace('/maps/assemblies~1start/objects/0/at/0', 7),
    replace('/plants/plants/plants/2/hang', .5), replace('/materials/deck/rows/0/columns', columns), {op: 'add', path: '/meshes/slab', value: {version: 1, id: 'slab', rows: []}}, {op: 'remove', path: '/meshes/cover'}];
  const {disk, tried, changed, unchanged, idle, kinds} = await tryRecipes({changes}, {kinds: KINDS});
  assert.deepEqual(changed, ['maps/assemblies/start', 'maps/catalog', 'materials/catalog', 'meshes/cover', 'meshes/slab', 'plants/plants']);
  assert.deepEqual([unchanged, idle, kinds.sort()], [['materials/deck'], [4], ['maps', 'materials', 'meshes', 'plants']]);
  assert.deepEqual([tried.read('materials/catalog').layers[9], tried.read('maps/catalog').maps, tried.read('maps/assemblies/start').objects[0].at[0], tried.read('plants/plants').plants[2].hang], ['deck', ['level'], 7, .5]);
  assert.deepEqual([tried.has('meshes/cover'), tried.has('meshes/slab'), disk.has('meshes/cover'), disk.has('meshes/slab')], [false, true, true, false]);
  for (const path of disk.paths()) assert.equal(disk.text(path), cached.text(path), path);
  // What a caller does with its copy, or with the changes later, stays there.
  tried.read('plants/plants').plants.length = 0;
  changes[1].value.push('depot');
  assert.deepEqual([tried.read('plants/plants').plants.length > 2, tried.read('maps/catalog').maps], [true, ['level']]);
  // Calls at once do not see each other.
  const both = await Promise.all([1, 2].map(value => tryRecipes({changes: [replace('/plants/plants/plants/2/hang', value)]}, {kinds: KINDS})));
  assert.deepEqual(both.map(({tried}) => tried.read('plants/plants').plants[2].hang), [1, 2]);

  // A later mistake drops them all, and new files only go where the kind has some.
  assert.deepEqual((await refusal({changes: [changes[0], replace('/plants/plants/plants/99/hang', 1)]})).map(({code, index}) => [code, index]), [['missing_target', 1]]);
  for (const path of ['/plants/other', '/maps/rooms/deep/cell', '/maps/rooms/../../x', '/maps/rooms/Cell', '/music/x', '/README', '/meshes/a.json'])
    assert.deepEqual((await refusal({changes: [{op: 'add', path, value: {}}]})).map(({code, path}) => [code, path]), [['unknown_document', path]], path);
  for (const path of ['/maps/rooms/spare', '/maps/spare', '/meshes/spare', '/materials/spare']) assert.deepEqual((await tryRecipes({changes: [{op: 'add', path, value: {}}]}, {kinds: KINDS})).changed, [path.slice(1)]);
  assert.deepEqual(assets(), before);
});

test('changes for a file that is another one by now are refused', async () => {
  const changes = [replace('/plants/plants/plants/2/hang', .5)], hash = hashOf('plants/plants');
  assert.deepEqual((await tryRecipes({changes, baseHashes: {'plants/plants': hash}}, {kinds: KINDS})).changed, ['plants/plants']);
  const stale = await refusal({changes, baseHashes: {'plants/plants': '0'.repeat(64), 'meshes/crate': hashOf('meshes/crate'), 'meshes/gone': hash}});
  assert.deepEqual(stale.map(({code, path, expected, actual}) => ({code, path, expected, actual})), [{code: 'stale_document', path: '/plants/plants', expected: '0'.repeat(64), actual: hash},
    {code: 'stale_document', path: '/meshes/gone', expected: hash, actual: null}]);
  for (const {message} of stale) assert.match(message, /Read it again with get_recipe/);
});

test('a tool takes short paths of its own kind too, but not both forms at once', async () => {
  const plants = {home: 'plants'}, hang = {kinds: KINDS, ...plants}, to = async (changes, more) => (await tryRecipes({changes, ...more}, hang)).tried.read('plants/plants').plants;
  const [short, long] = [replace('/plants/plants/2/hang', .5), replace('/plants/plants/plants/2/hang', .5)];
  assert.deepEqual([(await to([short]))[2].hang, (await to([long]))[2].hang], [.5, .5]);
  const all = recipesOnDisk().read('plants/plants').plants.slice(1);
  for (const path of ['/plants/plants', '/plants/plants/plants']) assert.equal((await to([replace(path, all)])).length, all.length, path);
  const mixed = await refusal({changes: [long, short]}, plants);
  assert.deepEqual(mixed.map(({code, index, path}) => [code, index, path]), [['mixed_paths', 1, short.path]]);
  assert.match(mixed[0].message, /so "\/plants\/plants\/2\/hang" becomes "\/plants\/plants\/plants\/2\/hang"$/);
  // source has short names, so the long form is not for it.
  const source = {plants: recipesOnDisk().read('plants/plants')};
  assert.equal((await to([short], {source}))[2].hang, .5);
  assert.deepEqual((await refusal({changes: [long], source}, plants)).map(({code}) => code), ['mixed_paths']);
  // Enemies have one path in both forms for the tools of maps.
  const maps = {home: 'maps', also: ['enemies']}, enemy = replace('/enemies/crawler/id', 'x');
  for (const room of ['/rooms/cell/id', '/maps/rooms/cell/id']) assert.deepEqual((await tryRecipes({changes: [enemy, replace(room, 'y')]}, {kinds: KINDS, ...maps})).changed, ['enemies/crawler', 'maps/rooms/cell']);
});

test('a compiler\'s message becomes a code, a path and the change behind it', () => {
  const tree = recipesOnDisk(['plants', 'maps', 'meshes']), id = tree.read('plants/plants').plants[2].id;
  const found = diagnose([{file: `assets/plants/plants.json: ${id}.hang`, message: 'is 99, must be 0 to 2'},
    {file: 'assets/maps/level.json: assemblies[0] → assets/maps/assemblies/start.json: objects[0].room', message: 'unknown room `x`'},
    {file: 'assets/meshes/crate.json: rows[0].wide', message: 'unknown field `wide`, expected one of `op`, `size`'}, {file: 'assets/meshes/crate.json: rows[0].wide', message: 'unknown field `wide`, expected one of `op`, `size`'}], tree);
  assert.deepEqual(found.map(({code, path, via}) => [code, path, via]), [['invalid_value', '/plants/plants/plants/2/hang', undefined],
    ['unknown_reference', '/maps/assemblies/start/objects/0/room', ['/maps/level/assemblies/0']], ['unknown_field', '/meshes/crate/rows/0/wide', undefined]]);
  assert.equal(found[0].expected, '0 to 2');
  const touched = [{index: 0, id: 'plants/plants', keys: ['plants', 2]}, {index: 1, id: 'plants/plants', keys: ['plants', 2, 'hang']}, {index: 2, id: 'meshes/crate', keys: ['rows', 1]}];
  assert.deepEqual(withIndex(found, touched).map(({index}) => index), [1, undefined, undefined]);
  // A change to the place that leads to the mistake counts if none is at the mistake itself.
  const way = {index: 3, id: 'maps/level', keys: ['assemblies', 0, 'at']}, there = {index: 4, id: 'maps/assemblies/start', keys: ['objects', 0]};
  assert.deepEqual([[way], [there, way]].map(touched => withIndex(found, touched)[1].index), [3, 4]);
});
