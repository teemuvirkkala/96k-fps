// The GPU material prototype's compiler (#170), checked without a GPU: its
// float32 emulation of the compiled statements must give Rust's bytes and
// means. tools/gpu-deck.mjs runs the same shaders in a browser.
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {compileRows} from '../tools/compile-materials.mjs';
import {compile, decode, emulate, OPCODES} from '../tools/gpu-materials/compile.mjs';

const root = new URL('..', import.meta.url).pathname;
const target = root + 'target/gpu-materials';
execFileSync('cargo', ['build', '--release', '--locked', '--quiet', '--features', 'bench', '--target-dir', target], {cwd: root, stdio: 'inherit'});
const module = new WebAssembly.Module(readFileSync(target + '/wasm32-unknown-unknown/release/game.wasm'));
const bench = () => new WebAssembly.Instance(module, {}).exports;
const program = (b, m) => new Uint8Array(b.memory.buffer, b.bench_program_ptr(m), b.bench_program_len(m)).slice();
const count = (a, b) => a.reduce((n, v, i) => n + (v != b[i]), 0);

for (const side of [37, 256]) {
  test(`compiled layers match Rust's bytes and means at ${side}²`, () => {
    const b = bench();
    assert.equal(b.bench_allocate(side), 0);
    const n = 4 * side * side;
    for (const m of [0, 2, 3, 4, 5, 7]) {
      b.bench_layer(m);
      const e = emulate(program(b, m), {layer: m, side});
      assert.equal(count(new Uint8Array(b.memory.buffer, b.ptr(0) + m * n, n), e.albedo), 0, `albedo of layer ${m}`);
      assert.equal(count(new Uint8Array(b.memory.buffer, b.ptr(1) + m * n, n), e.normals), 0, `normals of layer ${m}`);
      const mean = new Float32Array(b.memory.buffer, b.bench_mean_ptr() + m * 24, 6);
      assert.ok([...mean].every((v, i) => Object.is(v, e.mean[i])), `means of layer ${m}`);
    }
  });
}

// A list of rows as Rust and the emulation make it.
function matches(rows, side = 64) {
  const b = bench(), bytes = compileRows(rows), n = 4 * side * side;
  assert.equal(b.bench_allocate(side), 0);
  new Uint8Array(b.memory.buffer, b.bench_stage_ptr(), bytes.length).set(bytes);
  assert.equal(b.bench_program(0, bytes.length), 0);
  const e = emulate(bytes, {side});
  assert.equal(count(new Uint8Array(b.memory.buffer, b.ptr(0), n), e.albedo), 0, 'albedo');
  assert.equal(count(new Uint8Array(b.memory.buffer, b.ptr(1), n), e.normals), 0, 'normals');
  assert.ok(new Set(e.albedo).size > 50, 'something to compare');
}

test('warped patterns match Rust', () => {
  const warp = ['drift', 'drift', -.3], shade = id => ({op: 'shade', in: id});
  matches([
    {id: 'drift', op: 'noise', cells: 4, octaves: 2, seed: 11}, {op: 'color', in: 'drift', from: [90, 90, 90], to: [255, 200, 220]},
    {id: 'a', op: 'noise', cells: 5, octaves: 3, seed: 12, warp}, shade('a'), {id: 'b', op: 'cells', cells: 6, mode: 1, seed: 3, warp}, shade('b'),
    {id: 'c', op: 'brick', columns: 3, rows: 4, inset: 2, bevel: 5, shift: 128, warp}, shade('c'),
    {id: 'd', op: 'stripe', kx: 3, ky: -2, warp}, {op: 'gloss', in: 'd'}, {id: 'e', op: 'dots', count: 5, warp}, {op: 'normal', in: 'e', strength: 20},
  ]);
});

test('the deck matches the page module', () => {
  const e = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(root + 'dist/game.wasm')), {}).exports;
  assert.ok(e.init(256));
  const n = 4 * 256 * 256, deck = emulate(program(bench(), 0), {side: 256});
  assert.equal(count(new Uint8Array(e.memory.buffer, e.ptr(0), n), deck.albedo), 0);
  assert.equal(count(new Uint8Array(e.memory.buffer, e.ptr(1), n), deck.normals), 0);
});

test('unsupported programs are refused', () => {
  const {END, ADD, NORMAL, NOISE, RELIEF, BLUR} = OPCODES;
  const b = bench();
  assert.throws(() => decode(program(b, 1), 0), /RELIEF/);
  assert.throws(() => decode(program(b, 0), 8), /wall layers/);
  assert.throws(() => decode(program(b, 0), 1), /wall layers/);
  assert.throws(() => decode([ADD, 0, 1, 2, NORMAL, 0, 8, END]), /r1 read before written/);
  assert.throws(() => decode([NOISE, 0, 4, 2, 9, END]), /no NORMAL/);
  assert.throws(() => decode([NOISE, 0, 4, 2, 9, NORMAL, 0, 8, NORMAL, 0, 8, END]), /one NORMAL/);
  assert.throws(() => decode([RELIEF, 6, 12, END]), /RELIEF/);
  assert.throws(() => decode([NOISE, 0, 4, 2, 9, BLUR, 0, 0, 3, NORMAL, 0, 8, END]), /BLUR/);
  assert.throws(() => decode([NOISE, 0, 4]), /truncated/);
});

test('every strategy and intermediate compiles deterministically', () => {
  const deck = program(bench(), 0);
  for (const strategy of ['native', 'exact']) {
    for (const intermediate of ['float', 'uint', 'recompute']) {
      const a = compile(deck, {side: 512, strategy, intermediate}), b = compile(deck, {side: 512, strategy, intermediate});
      assert.deepEqual(a, b);
      assert.equal(a.pass1.includes('#define EXACT_DIV 1'), strategy == 'exact');
      assert.equal(a.pass2 == null, intermediate == 'recompute');
      assert.equal(a.info.passes, intermediate == 'recompute' ? 1 : 2);
      assert.ok(a.pass1.includes(intermediate == 'uint' ? 'uvec4 inter' : 'out vec4'));
    }
  }
  assert.notEqual(compile(deck, {side: 256}).pass1, compile(deck, {side: 1024}).pass1, 'side-dependent slope and texel size');
});

test('the page does not include the prototype', () => {
  const html = readFileSync(root + 'dist/index.html');
  const length = Number(/slice\(-(\d+)\)/.exec(html.toString('latin1'))[1]);
  const js = inflateRawSync(html.subarray(html.length - length)).toString('latin1');
  for (const word of ['gpuMaterials', 'divx', 'sqrtx', 'EXACT_']) assert.ok(!js.includes(word), word);
});
