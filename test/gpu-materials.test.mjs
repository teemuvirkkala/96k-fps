// The GPU material prototype's compiler (#170), checked without a GPU: its
// float32 emulation of the compiled statements must give Rust's bytes and
// means. tools/gpu-deck.mjs runs the same shaders in a browser.
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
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

test('the deck matches the page module', () => {
  const e = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(root + 'dist/game.wasm')), {}).exports;
  assert.ok(e.init(256));
  const n = 4 * 256 * 256, deck = emulate(program(bench(), 0), {side: 256});
  assert.equal(count(new Uint8Array(e.memory.buffer, e.ptr(0), n), deck.albedo), 0);
  assert.equal(count(new Uint8Array(e.memory.buffer, e.ptr(1), n), deck.normals), 0);
});

test('unsupported programs are refused', () => {
  const {END, ADD, NORMAL, NOISE, RELIEF} = OPCODES;
  const b = bench();
  assert.throws(() => decode(program(b, 1), 0), /RELIEF/);
  assert.throws(() => decode(program(b, 0), 8), /wall layers/);
  assert.throws(() => decode(program(b, 0), 1), /wall layers/);
  assert.throws(() => decode([ADD, 0, 1, 2, NORMAL, 0, 8, END]), /r1 read before written/);
  assert.throws(() => decode([NOISE, 0, 4, 2, 9, END]), /no NORMAL/);
  assert.throws(() => decode([NOISE, 0, 4, 2, 9, NORMAL, 0, 8, NORMAL, 0, 8, END]), /one NORMAL/);
  assert.throws(() => decode([RELIEF, 6, 12, END]), /RELIEF/);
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
