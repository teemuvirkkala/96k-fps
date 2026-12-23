// The material compiler (#267, ADR-0088): registers, units and its messages.
// GOLDEN in test/build.test.mjs checks what the shipped materials look like.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compileMaterials, compileRows, readCatalog, shippedMaterial} from '../tools/compile-materials.mjs';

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

test('the page has every material in layer order, and the walls share one', () => {
  const layers = readCatalog().flatMap((id, layer) => id ? [layer] : []);
  assert.deepEqual(layers, [0, 1, 2, 3, 4, 5, 7]);
  assert.deepEqual(compileMaterials(), Buffer.concat(layers.map(layer => shippedMaterial(layer).bytes)));
  assert.ok(readFileSync('dist/game.wasm').includes(compileMaterials()));
  for (const layer of [8, 9]) assert.equal(shippedMaterial(layer).id, 'wall-panels');
  assert.equal(shippedMaterial(6), undefined);
});

test('a value takes the lowest register that is free', () => {
  // a's last use is where c is made, so c takes its register, and d takes b's.
  assert.deepEqual(compile(dots('a'), dots('b'), add('c', 'a', 'b'), dots('d'), add('e', 'c', 'd'), normal('e')),
    [16, 0, 4, 16, 1, 4, 4, 0, 0, 1, 16, 1, 4, 4, 0, 0, 1, 13, 0, 12, 0]);
  // One value read twice frees one register, and an unused one none for later.
  assert.deepEqual(compile(dots('a'), add('b', 'a', 'a'), dots('unused'), dots('c'), add('d', 'b', 'c'), normal('d')),
    [16, 0, 4, 4, 0, 0, 0, 16, 1, 4, 16, 1, 4, 4, 0, 0, 1, 13, 0, 12, 0]);
  // to and relief write over their input, also when a lower register is free.
  assert.deepEqual(compile(dots('a'), dots('b'), {op: 'shade', in: 'a'}, dots('m'), {op: 'shade', in: 'm'},
    {id: 'c', op: 'to', in: 'b', mask: 'b', roughness: 1}, {id: 'd', op: 'relief', in: 'c', border: 12}, normal('d')),
  [16, 0, 4, 16, 1, 4, 10, 0, 16, 0, 4, 10, 0, 17, 1, 1, 0, 18, 1, 12, 13, 1, 12, 0]);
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
    [[dots('a'), {id: 'b', op: 'relief', in: 'a', border: 12}, normal('a')], 'rows[2] normal: in is "a", which rows[1] changed into "b"'],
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
  assert.equal(run().stderr, 'assets/materials/catalog.json: layers must be 8 ids, with null for layer 6\n');
});
