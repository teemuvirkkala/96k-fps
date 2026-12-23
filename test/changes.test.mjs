// Small changes to recipe documents (#300): tools/changes.mjs alone. The tools that
// take them are in test/mcp.test.mjs and test/weapon-parts.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyChanges, pathOf} from '../tools/changes.mjs';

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
