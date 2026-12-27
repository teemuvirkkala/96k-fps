// The material compiler (#267, ADR-0088): registers, units and its messages.
// GOLDEN in test/build.test.mjs checks what the shipped materials look like.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compileMaterial, compileMaterials, compileRows, compileSource, expandRows, readCatalog, shippedMaterial} from '../tools/compile-materials.mjs';

const dots = id => ({id, op: 'dots', count: 4});
const add = (id, a, b) => ({id, op: 'add', a, b});
const normal = (id, strength = 12) => ({op: 'normal', in: id, strength});
const compile = (...rows) => [...compileRows(rows)];

// A folder with a copy of the materials to break.
function copy(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'materials-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  cpSync('assets/materials', join(cwd, 'assets/materials'), {recursive: true});
  cpSync('tools', join(cwd, 'tools'), {recursive: true});
  return cwd;
}

test('the light panel compiles to the bytes it had in Rust', () => {
  assert.deepEqual([...shippedMaterial(4).bytes], [
    3, 0, 1, 1, 14, 18, 0, 0, 8, 0, 40, 42, 46, 255, 255, 255, 12, 0, 7, 1, 0, 0, 16, 11, 1, 13, 0, 12, 0]);
});

test('the page has every material in layer order', () => {
  const layers = readCatalog().flatMap((id, layer) => id ? [layer] : []);
  assert.deepEqual(layers, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(compileMaterials(), Buffer.concat(layers.map(layer => shippedMaterial(layer).bytes)));
  assert.ok(readFileSync('dist/game.wasm').includes(compileMaterials()));
  assert.equal(shippedMaterial(6).id, 'station');
});

test('a value takes the lowest register that is free', () => {
  // a's last use is where c is made, so c takes its register, and d takes b's.
  assert.deepEqual(compile(dots('a'), dots('b'), add('c', 'a', 'b'), dots('d'), add('e', 'c', 'd'), normal('e')),
    [16, 0, 4, 16, 1, 4, 4, 0, 0, 1, 16, 1, 4, 4, 0, 0, 1, 13, 0, 12, 0]);
  // One value read twice frees one register, and an unused one none for later.
  assert.deepEqual(compile(dots('a'), add('b', 'a', 'a'), dots('unused'), dots('c'), add('d', 'b', 'c'), normal('d')),
    [16, 0, 4, 4, 0, 0, 0, 16, 1, 4, 16, 1, 4, 4, 0, 0, 1, 13, 0, 12, 0]);
  // to writes over its input, also when a lower register is free.
  assert.deepEqual(compile(dots('a'), dots('b'), {op: 'shade', in: 'a'}, dots('m'), {op: 'shade', in: 'm'},
    {id: 'c', op: 'to', in: 'b', mask: 'b', roughness: 1}, normal('c')),
  [16, 0, 4, 16, 1, 4, 10, 0, 16, 0, 4, 10, 0, 17, 1, 1, 0, 13, 1, 12, 0]);
  // Eight values at once fit.
  const eight = [...'abcdefgh'], sums = eight.slice(1).map((id, i) => add('s' + i, i ? 's' + (i - 1) : 'a', id));
  assert.equal(compile(...eight.map(dots), ...sums, normal('s6')).length, 8 * 3 + 7 * 4 + 3 + 1);
});

test('decimals become the bytes that S(), B() and G() gave', () => {
  const sb = (scale, bias) => compile(dots('a'), {id: 'b', op: 'sb', in: 'a', scale, bias}).slice(6, 8);
  for (const [scale, bias, bytes] of [[0.4, 3.9, [3, 124]], [-2.625, 2.28125, [235, 73]], [-1.2, -0.05, [247, 255]],
    [-0.1, -0.01, [0, 0]], [-16, -4, [128, 128]], [15.875, 3.96875, [127, 127]]]) assert.deepEqual(sb(scale, bias), bytes);
  const to = roughness => compile(dots('a'), {id: 'b', op: 'to', in: 'a', mask: 'a', roughness})[6];
  assert.deepEqual([0.08, 0.1, 0.22, 0.35, 0.6, 0.85, 0.95, 1].map(to), [255, 249, 216, 180, 111, 42, 14, 0]);
  assert.deepEqual(compile({id: 'a', op: 'stripe', kx: -128, ky: 127}), [15, 0, 128, 127, 0]);
});

test('a warp goes before its pattern', () => {
  const warped = (id, warp, extra) => ({id, op: 'noise', cells: 16, octaves: 3, seed: 12, warp, ...extra});
  // The issue's example (#269): 0.1 is 25/256, and the pattern takes over the register it reads.
  assert.deepEqual(compile(dots('drift'), warped('streak', ['drift', 'drift', .1]), normal('streak')),
    [16, 0, 4, 19, 0, 0, 25, 1, 0, 16, 3, 12, 13, 0, 12, 0]);
  assert.deepEqual(compile(dots('a'), dots('b'), warped('c', ['b', 'a', -.5]), add('d', 'c', 'a'), normal('d')),
    [16, 0, 4, 16, 1, 4, 19, 1, 0, 128, 1, 1, 16, 3, 12, 4, 0, 1, 0, 13, 0, 12, 0]);
  // A warp keeps its values alive, and no other operator takes one.
  for (const [rows, message] of [
    [[warped('a', ['b', 'b', .1])], 'rows[0] noise: warp[0] is "b", which no row makes'],
    [[dots('a'), warped('b', ['a', 'c', .1])], 'rows[1] noise: warp[1] is "c", which no row makes'],
    [[dots('a'), warped('b', ['a', 'a', .5])], 'rows[1] noise: warp[2] is 0.5, must be -0.5 to 0.49609375'],
    [[dots('a'), warped('b', ['a', .1])], 'rows[1] noise: warp is ["a",0.1], must be [dx, dy, amount]'],
    [[dots('a'), {...add('b', 'a', 'a'), warp: ['a', 'a', .1]}], 'rows[1] add: unknown field "warp", must be one of id, op, a, b'],
    [[dots('a'), warped('b', ['a', 'a', .1]), {...dots('c'), warp: ['a', 'a', .1]}, warped('d', ['a', 'a', .1], {octaves: 2})],
      'rows[3] noise: the material has 5 warped octaves of noise, the limit is 4'],
  ]) assert.throws(() => compileRows(rows), {message});
});

test('the blurs of a material have a limit together', () => {
  const blur = (id, from, radius) => ({id, op: 'blur', in: from, radius});
  assert.deepEqual(compile(dots('a'), blur('b', 'a', 3), add('c', 'a', 'b'), blur('d', 'c', 1), normal('d')),
    [16, 0, 4, 20, 1, 0, 3, 4, 0, 0, 1, 20, 0, 0, 1, 13, 0, 12, 0]);
  assert.throws(() => compileRows([dots('a'), blur('b', 'a', 3), blur('c', 'a', 2)]),
    {message: 'rows[2] blur: the blurs of the material reach 5 together, the limit is 4'});
});

test('mistakes name the row and the field', () => {
  const nine = [...'abcdefghi'].map(dots);
  for (const [rows, message] of [
    [{}, /^rows: must be a list of rows/],
    [[null], 'rows[0]: is null, must be an object'],
    [[{op: 'BRICK'}], /^rows\[0\]: unknown op "BRICK", must be one of noise, cells, brick, /],
    [[{op: 'toString'}], /^rows\[0\]: unknown op "toString"/],
    [[{...dots('a'), cuont: 4}], 'rows[0] dots: unknown field "cuont", must be one of id, op, count, warp'],
    [[dots('a'), {...normal('a'), id: 'n'}], 'rows[1] normal: unknown field "id", must be one of op, in, strength'],
    [[{op: 'dots', count: 4}], 'rows[0] dots: id is missing'],
    [[{id: 'a', op: 'brick', columns: 2, rows: 2, inset: 3}], 'rows[0] brick: bevel is missing'],
    [[dots('A')], /^rows\[0\] dots: id is "A", must be 1 to 32 lowercase/],
    [[dots('a'), dots('a')], 'rows[1] dots: id is "a", which rows[0] has'],
    // Values.
    [[normal('height')], 'rows[0] normal: in is "height", which no row makes'],
    [[normal('constructor')], 'rows[0] normal: in is "constructor", which no row makes'],
    [[dots('a'), add('c', 'a', 'b'), dots('b')], 'rows[1] add: b is "b", which does not exist before rows[2]'],
    [[add('a', 'a', 'a')], 'rows[0] add: a is "a", which does not exist before rows[0]'],
    [[dots('a'), {id: 'b', op: 'to', in: 'a', mask: 'a', roughness: 1}, normal('a')], 'rows[2] normal: in is "a", which rows[1] changed into "b"'],
    [[...nine, ...[...'abcdefghi'].map(id => normal(id))],
      'rows[8] dots: "i" is live value 9, the limit is 8. Still needed: a, b, c, d, e, f, g, h'],
    // Numbers.
    [[{...dots('a'), count: 129}], 'rows[0] dots: count is 129, must be a whole number 1 to 128'],
    [[{...dots('a'), count: 1.5}], 'rows[0] dots: count is 1.5, must be a whole number 1 to 128'],
    [[{...dots('a'), count: '4'}], 'rows[0] dots: count is "4", must be a whole number 1 to 128'],
    [[dots('a'), {id: 'b', op: 'sb', in: 'a', scale: 16, bias: 0}], 'rows[1] sb: scale is 16, must be -16 to 15.875'],
    [[dots('a'), {id: 'b', op: 'to', in: 'a', mask: 'a', roughness: 0}], 'rows[1] to: roughness is 0, must be 0.08 to 1'],
    [[dots('a'), {op: 'color', in: 'a', from: [0, 0], to: [0, 0, 0]}], 'rows[1] color: from is [0,0], must be 3 whole numbers 0 to 255'],
    [[dots('a'), {op: 'color', in: 'a', from: [0, 0, 0], to: [0, 0, 256]}], 'rows[1] color: to is [0,0,256], must be 3 whole numbers 0 to 255'],
    [Array.from({length: 257}, (_, i) => dots('d' + i)), 'rows: has 257 rows, the limit is 256'],
  ]) assert.throws(() => compileRows(rows), ({message: found}) => {
    typeof message === 'string' ? assert.equal(found, message) : assert.match(found, message);
    return true;
  });
});

test('a file that no layer has is checked and left out', t => {
  const cwd = copy(t), run = () => spawnSync(process.execPath, ['tools/compile-materials.mjs', cwd], {cwd, encoding: 'utf8'});
  const add = (path, change) => writeFileSync(join(cwd, `assets/materials/${path}.json`), JSON.stringify({version: 1, id: path.split('/').at(-1), ...change}));
  add('brass', {rows: [dots('a'), normal('a')]});
  assert.equal(run().status, 0);
  assert.deepEqual(readFileSync(join(cwd, 'materials.bin')), compileMaterials());
  assert.deepEqual(readFileSync(join(cwd, 'materials.txt'), 'utf8').trim().split('\n').map(Number), readCatalog().map((_, layer) => shippedMaterial(layer).bytes.length));
  add('brass', {rows: [dots('a'), normal('b')]});
  assert.match(run().stderr, /^assets\/materials\/brass\.json: rows\[1\] normal: in is "b", which no row makes/);
  add('brass', {rows: [dots('a'), normal('a')]});
  add('fragments/studs', {parameters: {count: 'length'}, exports: [], rows: [dots('a')]});
  assert.match(run().stderr, /^assets\/materials\/fragments\/studs\.json: parameters\.count is "length"/);
  // No fragments at all, and no folder of them.
  rmSync(join(cwd, 'assets/materials/fragments'), {recursive: true});
  for (const id of ['tall-wall-plates', 'full-wall-plate']) add(id, {rows: [dots('a'), normal('a')]});
  assert.equal(run().status, 0);
});

test('mistakes in a file name it, and stop the build', t => {
  const cwd = copy(t), panel = join(cwd, 'assets/materials/light-panel.json'), source = readFileSync(panel, 'utf8');
  const run = () => spawnSync(process.execPath, ['tools/compile-materials.mjs', cwd], {cwd, encoding: 'utf8'});
  assert.equal(run().status, 0);
  assert.deepEqual(readFileSync(join(cwd, 'materials.bin')), compileMaterials());
  for (const [from, to, message] of [
    ['"in":"panel","strength"', '"in":"pane","strength"', 'rows[5] normal: in is "pane", which no row makes'],
    [/,\n[^\n]*"op":"normal".*/, '', 'rows: has no normal'],
    ['"version":1', '"version":2', 'version is 2, must be 1'],
    ['"id":"light-panel"', '"id":"lamp"', 'id is "lamp", must be "light-panel"'],
    ['"rows":[', '"row":[', 'unknown field "row", must be one of version, id, rows'],
  ]) {
    writeFileSync(panel, source.replace(from, to));
    const {status, stderr} = run();
    assert.deepEqual([status, stderr], [1, `assets/materials/light-panel.json: ${message}\n`]);
  }
  writeFileSync(panel, '{');
  assert.match(run().stderr, /^assets\/materials\/light-panel\.json: .*JSON/);
  rmSync(panel);
  assert.equal(run().stderr, 'assets/materials/light-panel.json: does not exist\n');
  writeFileSync(join(cwd, 'assets/materials/catalog.json'), '{"version":1,"layers":["deck"]}');
  assert.equal(run().stderr, 'assets/materials/catalog.json: layers must be 10 ids\n');
});

// ----------------------------------------------------------------- fragments (#391)
const sha256 = data => createHash('sha256').update(data).digest('hex');
const use = (id, args, as) => ({use: id, ...args && {args}, ...as && {as}});
const fragment = (rows, given = [], parameters = {}) => ({version: 1, parameters, exports: given, rows});
// The loader that a preview has: documents by id, those of fragments by fragments/<id>.
const loader = fragments => path => {
  const id = path.replace('fragments/', '');
  if (id === path || !fragments[id]) throw Object.assign(new Error(path), {code: 'ENOENT'});
  return JSON.stringify({id, ...fragments[id]});
};
const FILE = id => `assets/materials/fragments/${id}.json`;

test('the plates are the rows they were before they shared a fragment', () => {
  // Of the rows as JSON and of the bytes, at 210d4a0. Update them when the plates change on purpose.
  for (const [id, rows, bytes] of [
    ['tall-wall-plates', 'cdbdfcb206f04123b4dd25a419749112a27596cb5a448c9f69d98ad38f4783a9', '828775bcaf4aa5b884a31ef75883c9fd41bdf5d4681234c6546a91f7ef903800'],
    ['full-wall-plate', 'fde5c0e9115ac934d25bd25ab5318740b960d93990c00f99dd63c7e006e6d767', '5cfaea4e32116a1a92376b767f17d53affcf9a561a99ea2dd43557918fd10c58'],
  ]) {
    const made = compileMaterial(id);
    assert.deepEqual([made.rows[0].use, made.fragments], ['plate-base', ['plate-base']]);
    assert.deepEqual([sha256(JSON.stringify(made.expanded)), sha256(made.bytes)], [rows, bytes], id);
    // From files and from a function.
    assert.deepEqual(compileMaterial(id, path => readFileSync(`assets/materials/${path}.json`, 'utf8')), made);
  }
});

test('whitespace in a recipe or a fragment changes no byte', () => {
  const read = path => readFileSync(`assets/materials/${path}.json`, 'utf8'), bytes = compileMaterials();
  for (const indent of [0, 1, '\t']) assert.deepEqual(compileMaterials(path => `\n${JSON.stringify(JSON.parse(read(path)), null, indent)}\r\n`), bytes);
});

test('a fragment takes arguments and gives only its exports', () => {
  const base = loader({
    spots: fragment([dots('dots'), {id: 'dull', op: 'sb', in: '$from', scale: '$scale', bias: 0}, add('sum', 'dots', 'dull'),
      {op: 'color', in: 'sum', from: '$tint', to: [255, '$blue', 0]}], ['sum'], {from: 'value', scale: 'number', tint: 'color', blue: 'integer'}),
    outer: fragment([use('spots', {from: '$mask', scale: 1, tint: '$tint', blue: 9}, {sum: 'dots'}), {id: 'bent', op: 'noise', cells: 4, octaves: 1, seed: 1, warp: ['$mask', 'dots', '$by']}],
      ['bent', 'dots'], {mask: 'value', tint: 'color', by: 'number'}),
  });
  const args = {from: 'dots', scale: .5, tint: [1, 2, 3], blue: 4}, color = (id, tint, blue) => ({op: 'color', in: id, from: tint, to: [255, blue, 0]});
  const sb = (id, from, scale) => ({id, op: 'sb', in: from, scale, bias: 0});
  // The material's names stay, and those in the fragment that are taken get a number.
  assert.deepEqual(expandRows([dots('dots'), use('spots', args), use('spots', args, {sum: 'other'}), add('dull', 'sum', 'other'), normal('dull')], base).rows, [
    dots('dots'), dots('dots-2'), sb('dull-2', 'dots', .5), add('sum', 'dots-2', 'dull-2'), color('sum', [1, 2, 3], 4),
    dots('dots-3'), sb('dull-3', 'dots', .5), add('other', 'dots-3', 'dull-3'), color('other', [1, 2, 3], 4), add('dull', 'sum', 'other'), normal('dull')]);
  // One within another, with the arguments and exports passed on.
  const nested = expandRows([dots('a'), use('outer', {mask: 'a', tint: [7, 8, 9], by: .1}, {dots: 'b'}), normal('bent')], base);
  assert.deepEqual(nested.rows, [dots('a'), dots('dots'), sb('dull', 'a', 1), add('b', 'dots', 'dull'), color('b', [7, 8, 9], 9),
    {id: 'bent', op: 'noise', cells: 4, octaves: 1, seed: 1, warp: ['a', 'b', .1]}, normal('bent')]);
  assert.deepEqual(nested.fragments, ['outer', 'spots']);
  // The names never reach the program.
  assert.deepEqual(compileRows(nested.rows), compileSource([dots('a'), use('outer', {mask: 'a', tint: [7, 8, 9], by: .1}, {dots: 'z'}), normal('bent')], base).bytes);
  // A name with a number is still an id.
  const long = 'x'.repeat(32), two = expandRows([use('long'), use('long')], loader({long: fragment([dots(long)])})).rows;
  assert.deepEqual(two.map(({id}) => id), [long, 'x'.repeat(30) + '-2']);
});

test('mistakes with fragments name the row that uses one and the place in it', () => {
  const eight = [...'abcdefgh'], plate = fragment([dots('face'), dots('hidden')], ['face'], {columns: 'integer'});
  const nest = (rows, more) => [[use('it')], {it: fragment(rows), ...more}];
  for (const [rows, fragments, message] of [
    // The row with use.
    [[use('../deck')], {}, 'rows[0] use: use is "../deck", must be the id of a fragment'],
    [[{...use('plate', {columns: 1}), op: 'dots'}], {plate}, 'rows[0] use: unknown field "op", must be one of use, args, as'],
    [[use('none')], {}, `rows[0] → ${FILE('none')}: does not exist`],
    [[use('plate')], {plate}, 'rows[0] use: args.columns is missing'],
    [[use('plate', {columns: 1, rows: 2})], {plate}, 'rows[0] use: unknown field "args.rows", must be one of columns'],
    [[use('plate', {a: 1})], {plate: fragment([dots('a')])}, 'rows[0] use: unknown field "args.a", plate has none'],
    [[use('plate', [])], {plate}, 'rows[0] use: args is [], must be an object'],
    [[use('plate', {columns: 1}, {hidden: 'x'})], {plate}, 'rows[0] use: unknown field "as.hidden", must be one of face'],
    [[use('plate', {columns: 1}, {face: 'X'})], {plate}, 'rows[0] use: as.face is "X", must be an id'],
    // The types.
    ...[['integer', 1.5, 'a whole number'], ['integer', '2', 'a whole number'], ['number', 'a', 'a number'], ['number', null, 'a number'], ['color', [1, 2], '3 whole numbers 0 to 255'],
      ['color', [1, 2, 256], '3 whole numbers 0 to 255'], ['value', 'b', 'the id of an earlier row'], ['value', 4, 'the id of an earlier row']]
      .map(([type, value, words]) => [[dots('a'), use('it', {x: value}), dots('b')], {it: fragment([dots('a')], [], {x: type})}, `rows[1] use: args.x is ${JSON.stringify(value)}, must be ${words}`]),
    // Scopes: neither side sees the names of the other.
    [[use('plate', {columns: 1}), normal('hidden')], {plate}, 'rows[1] normal: in is "hidden", which no row makes'],
    [[dots('a'), use('it')], {it: fragment([normal('a')])}, `rows[1] → ${FILE('it')}: rows[0] normal: in is "a", which no row makes`],
    [[normal('face'), use('plate', {columns: 1})], {plate}, 'rows[0] normal: in is "face", which does not exist before rows[0] of plate'],
    [[dots('face'), use('plate', {columns: 1})], {plate}, `rows[1] → ${FILE('plate')}: rows[0] dots: id is "face", which rows[0] of the material has`],
    [[dots('a'), use('it', {x: 'a'}), normal('a')], {it: fragment([{id: 'b', op: 'to', in: '$x', mask: '$x', roughness: 1}], [], {x: 'value'})},
      'rows[2] normal: in is "a", which rows[0] of it changed into "b"'],
    // Within a fragment, by the names it has there.
    [[dots('a'), ...nest([dots('a'), dots('a')])[0]], nest([dots('a'), dots('a')])[1], `rows[1] → ${FILE('it')}: rows[1] dots: id is "a", which rows[0] has`],
    [[use('it', {}, {a: 'z'})], {it: fragment([dots('a'), dots('a')], ['a'])}, `rows[0] → ${FILE('it')}: rows[1] dots: id is "a", which rows[0] has`],
    [[use('it', {n: 0})], {it: fragment([{...dots('a'), count: '$n'}], [], {n: 'integer'})}, `rows[0] → ${FILE('it')}: rows[0] dots: count is 0, must be a whole number 1 to 128`],
    [...nest([{...dots('a'), count: '$n'}]), `rows[0] → ${FILE('it')}: rows[0] dots: count is "$n", which is not one of the parameters: there are none`],
    [[{...dots('a'), count: '$n'}], {}, 'rows[0] dots: count is "$n", must be a whole number 1 to 128'],
    [...nest([null]), `rows[0] → ${FILE('it')}: rows[0]: is null, must be an object`],
    [...nest([{op: 'dot'}]), /^rows\[0\] → assets\/materials\/fragments\/it\.json: rows\[0\]: unknown op "dot"/],
    [...nest([dots('a'), use('plate', {columns: true})], {plate}), `rows[0] → ${FILE('it')}: rows[1] use: args.columns is true, must be a whole number`],
    // The file of a fragment.
    [[use('it')], {it: fragment([dots('a')], ['b'])}, `rows[0] → ${FILE('it')}: exports[0] is "b", which no row makes`],
    [[use('it')], {it: fragment([dots('a')], ['a', 'a'])}, `rows[0] → ${FILE('it')}: exports is ["a","a"], must be a list of different ids`],
    [[use('it')], {it: fragment([])}, `rows[0] → ${FILE('it')}: rows: must be a list of rows`],
    [[use('it')], {it: fragment([dots('a')], [], {n: 'int'})}, `rows[0] → ${FILE('it')}: parameters.n is "int", must be one of integer, number, color, value`],
    [[use('it')], {it: {...fragment([dots('a')]), id: 'other'}}, `rows[0] → ${FILE('it')}: id is "other", must be "it"`],
    // Cycles, and growth without one.
    [...nest([use('it')]), `rows[0] → ${FILE('it')}: rows[0] use: use is "it", which must not use itself: it uses it`],
    [...nest([use('b')], {b: fragment([dots('a'), use('it')])}), `rows[0] → ${FILE('it')}: rows[0] → ${FILE('b')}: rows[1] use: use is "it", which must not use itself: it uses b uses it`],
    [[use('f0')], Object.fromEntries(Array.from({length: 40}, (_, i) => ['f' + i, fragment(i < 39 ? [use('f' + (i + 1)), use('f' + (i + 1))] : [dots('a')])])),
      'rows: has more than 256 rows with those of its fragments, the limit is 256'],
    // A ninth value, in the fragment and after it.
    [[...eight.map(dots), use('plate', {columns: 1}), ...[...eight, 'face'].map(id => normal(id))], {plate},
      `rows[8] → ${FILE('plate')}: rows[0] dots: "face" is live value 9, the limit is 8. Still needed: ${eight.map(id => id + ' of the material').join(', ')}`],
    [[use('plate', {columns: 1}), ...eight.map(dots), ...['face', ...eight].map(id => normal(id))], {plate},
      'rows[8] dots: "h" is live value 9, the limit is 8. Still needed: face of plate, a, b, c, d, e, f, g'],
  ]) assert.throws(() => compileSource(rows, loader(fragments)), ({message: found}) => {
    typeof message === 'string' ? assert.equal(found, message) : assert.match(found, message);
    return true;
  });
});

test('mistakes in the file of a fragment stop the build, and name the material', t => {
  const cwd = copy(t), file = join(cwd, 'assets/materials/fragments/plate-base.json'), source = readFileSync(file, 'utf8');
  const run = () => spawnSync(process.execPath, ['tools/compile-materials.mjs', cwd], {cwd, encoding: 'utf8'});
  const document = JSON.parse(source), way = `assets/materials/tall-wall-plates.json: rows[0] → ${FILE('plate-base')}: `;
  document.rows[2].scale = 99;
  writeFileSync(file, JSON.stringify(document));
  assert.deepEqual([run().status, run().stderr], [1, way + 'rows[2] sb: scale is 99, must be -16 to 15.875\n']);
  rmSync(file);
  assert.equal(run().stderr, way + 'does not exist\n');
  // A normal can come from a fragment, and it is missing if no row anywhere makes one.
  const read = rows => path => JSON.stringify(path === 'flat' ? {version: 1, id: 'flat', rows: [use('it')]} : {id: 'it', ...fragment(rows)});
  assert.equal(compileMaterial('flat', read([dots('a'), normal('a')])).bytes.length, 7);
  assert.throws(() => compileMaterial('flat', read([dots('a')])), {message: 'assets/materials/flat.json: rows: has no normal'});
});
