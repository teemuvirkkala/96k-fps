// The prototype of materials that share compiled rows (#395, bench/shared-rows). `npm run bench:shared-rows`
// builds the game with it. This runs its decoder alone, with the rows of every material and with streams that
// are broken, and checks that each build still fits the sources.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileMaterial, readCatalog} from '../tools/compile-materials.mjs';
import {OPERATORS} from '../tools/operators.mjs';
import {SIZES, USE, alignPlates, alignRegisters, encode, flat, loadDecoder, matches, rowsOf} from '../tools/shared-rows.mjs';
import {BUILDS, changes, programsOf} from '../tools/shared-rows-size.mjs';

const decode = loadDecoder(), code = name => OPERATORS[name].code;
const programs = readCatalog().map(id => compileMaterial(id).bytes), rows = programs.map(rowsOf);
const FORMS = [false, true].flatMap(table => [false, true].map(patches => ({table, patches})));
const same = (stream, options, expected) => {
  for (const check of [true, false]) assert.deepEqual(decode(stream, {...options, check}), expected, JSON.stringify({...options, check}));
};

test('the decoder has the engine\'s sizes and an operator that the engine has not', () => {
  const engine = readFileSync('src/modules/materials/materials.rs', 'utf8');
  assert.deepEqual(SIZES, JSON.parse(/PARAM_COUNT: \[u8; \d+\] = (\[[^\]]+\])/.exec(engine)[1]));
  assert.equal(SIZES.length, USE);
  assert.match(readFileSync('bench/shared-rows/unpack.rs', 'utf8'), new RegExp(`USE: u8 = ${USE};`));
});

test('every build still finds what it changes', () => {
  const read = file => readFileSync(file, 'utf8');
  for (const [name, {encoding, aligned, unlike}] of Object.entries(BUILDS)) assert.equal(Object.keys(changes(name, read)).length > 0, !!(encoding || aligned || unlike), name);
});

test('every program comes back byte for byte in each form', () => {
  assert.deepEqual(flat(rows), Uint8Array.from(Buffer.concat(programs)));
  for (const form of FORMS) {
    const {stream, copies} = encode(rows, form);
    same(stream, form, flat(rows));
    assert.ok(copies.length && stream.length < flat(rows).length);
  }
  for (const [name, {encoding}] of Object.entries(BUILDS)) if (encoding) {
    const given = programsOf(name).map(rowsOf);
    same(encode(given, encoding).stream, encoding, flat(given));
  }
});

test('both plates share rows, alone and in the game', () => {
  const plates = [rows[8], rows[9]];
  for (const table of [true, false]) {
    const {stream, copies} = encode(plates, {table, patches: true});
    same(stream, {table, patches: true}, flat(plates));
    assert.ok(copies.some(({program, row, rows}) => program === 1 && row === 0 && rows > 30), 'the second takes most of the first');
    const only = encode(rows, {table, patches: true, only: [8, 9]});
    assert.ok(only.copies.length && only.copies.every(({program}) => program >= 8));
  }
});

test('materials without repeats stay as they are', () => {
  const unlike = programsOf('flat, nothing repeats').map(rowsOf);
  for (const form of FORMS) {
    const {stream, copies, fragments} = encode(unlike, form);
    assert.deepEqual([copies, fragments], [[], []]);
    assert.deepEqual(stream, Uint8Array.from([...form.table ? [0] : [], ...flat(unlike)]));
    same(stream, form, flat(unlike));
  }
});

// Two dots, a sum and a normal: 3, 3, 4 and 3 bytes.
const D = code('dots'), A = code('add'), N = code('normal'), dots = [D, 0, 4], add = [A, 1, 0, 0], normal = [N, 1, 9];

test('a copy takes rows and changes their operands', () => {
  const both = Uint8Array.from([...dots, ...add, 0, D, 0, 5, ...add, 0]);
  same([1, 7, ...dots, ...add, USE, 0, 0, 0, USE, 0, 1, 2, 5, 0], {table: true, patches: true}, both);
  same([...dots, ...add, 0, USE, 0, 0, 7, 1, 2, 5, 0], {patches: true}, both);
  same([1, 4, ...add, ...dots, USE, 0, 0, D, 0, 5, USE, 0, 0], {table: true}, both);
  same([...dots, ...add, 0, D, 0, 5, USE, 3, 0, 4, 0], {}, both);
});

test('a broken stream is refused', () => {
  const T = {table: true}, TP = {table: true, patches: true}, P = {patches: true}, E = {};
  for (const [what, form, stream, room] of [
    ['an unknown operator', E, [23, 0, 0, 0]],
    ['no end', E, dots],
    ['a row cut short', E, [D, 0]],
    ['no room', E, [...dots, 0], 3],
    ['no number of fragments', T, []],
    ['a fragment cut short', T, [1, 7, ...dots]],
    ['fewer fragments than it says', T, [2, 3, ...dots]],
    ['an empty fragment', T, [1, 0, USE, 0, 0]],
    ['a fragment that ends within a row', T, [1, 5, ...dots, A, 1, USE, 0, 0]],
    ['a fragment with an end', T, [1, 4, ...dots, 0, USE, 0, 0]],
    ['a fragment that uses one', T, [2, 3, ...dots, 2, USE, 0, USE, 1, 0]],
    ['a fragment that is not there', T, [1, 3, ...dots, USE, 1, 0]],
    ['no fragment number', T, [1, 3, ...dots, USE]],
    ['no room for a fragment', T, [1, 3, ...dots, USE, 0, 0], 2],
    ['rows that are not written yet', E, [...dots, USE, 0, 0, 4, 0]],
    ['rows from far away', E, [...dots, USE, 255, 255, 255, 0]],
    ['a copy of no rows', E, [...dots, USE, 0, 0, 0, 0]],
    ['a copy from within a row', E, [...dots, ...dots, USE, 1, 0, 3, 0]],
    ['a copy that ends within a row', E, [...dots, ...add, USE, 0, 0, 5, 0]],
    ['a copy across an end', E, [...dots, 0, ...dots, USE, 0, 0, 7, 0]],
    ['a copy cut short', E, [...dots, USE, 0, 0]],
    ['another operator', TP, [1, 7, ...dots, ...add, USE, 0, 1, 3, N, 0]],
    ['a patch after the copy', TP, [1, 3, ...dots, USE, 0, 1, 3, 1, 0]],
    ['a patch far from the copy', P, [...dots, USE, 0, 0, 3, 1, 255, 1, 0]],
    ['no number of patches', P, [...dots, USE, 0, 0, 3]],
    ['a patch cut short', TP, [1, 3, ...dots, USE, 0, 2, 1, 1, 2]],
  ]) assert.equal(decode(stream, {...form, room: room ?? 8192}), undefined, what);
});

test('a stream cut short anywhere gives whole programs or nothing', () => {
  const all = flat(rows), ends = new Set([0]);
  for (const {length} of programs) ends.add([...ends].at(-1) + length);
  for (const form of FORMS) {
    const {stream} = encode(rows, form);
    let whole = 0;
    for (let length = 0; length < stream.length; length++) {
      const given = decode(stream.subarray(0, length), form);
      if (!given) continue;
      assert.ok(given.length < all.length && ends.has(given.length), `${given.length} bytes from ${length}`);
      assert.deepEqual(given, all.slice(0, given.length));
      whole++;
    }
    assert.ok(whole >= programs.length - 1);
  }
});

test('matches are whole rows, exact or with other operands', () => {
  const short = ({exact, places, rows, bytes, registers, values}) => [exact, places, rows, bytes, registers, values];
  assert.deepEqual(matches([[dots, add, normal], [[D, 3, 5], add]], {least: 4}).map(short), [
    [false, [[0, 0], [1, 0]], 2, 7, 1, 1], [true, [[0, 1], [1, 1]], 1, 4, 0, 0]]);
  // Four equal rows: two of them can go for the other two, not three for three.
  assert.ok(matches([[dots, dots, dots, dots]]).every(({places: [[, a], [, b]], rows}) => a + rows <= b));
});

test('a program can have the registers of another', () => {
  // The first value lives on in the second program only, so all later ones moved up.
  const short = Uint8Array.from([D, 0, 1, D, 0, 2, D, 1, 3, A, 0, 0, 1, N, 0, 9, 0]);
  const long = Uint8Array.from([D, 0, 1, D, 1, 2, D, 2, 3, A, 1, 1, 2, N, 1, 9, N, 0, 9, 0]);
  assert.deepEqual(alignRegisters(short, long), Uint8Array.from([D, 0, 1, D, 1, 2, D, 2, 3, A, 1, 1, 2, N, 1, 9, 0]));
  assert.deepEqual(alignRegisters(long, long), long);
  const aligned = alignPlates(programs), differ = given => given.slice(0, 208).filter((v, k) => v !== programs[9][k]).length;
  assert.equal(aligned[8].length, programs[8].length);
  assert.ok(differ(aligned[8]) < differ(programs[8]) / 4);
  assert.deepEqual(aligned.toSpliced(8, 1), programs.toSpliced(8, 1));
});
