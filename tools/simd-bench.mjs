// Compares compiler settings and Wasm SIMD for material generation (#168).
//
//   node tools/simd-bench.mjs [--variants A,B,C,D,E,F] [--runs 5] [--sizes 256,512,1024]
//                             [--json out.json] [--wat dir] [--no-time] [--browser]
//
// Run `npm run build` first: page sizes splice each variant's Wasm into the
// payload of dist/index.html. Every variant is built twice from this checkout,
// in its own target directory: the page module (production features) and the
// benchmark module (`bench`, never in the page). Both go through wasm-opt with
// the variant's level, as tools/build.mjs does with OPTIMIZE. The experimental
// flags exist only here; the page build never sets them.
//
// For each variant the tool
//   1. counts vector instructions in the optimised module and lists the loops
//      that hold them, by function, from a copy that keeps the name section;
//   2. checks the page module against variant A: content hashes over two init
//      calls at every size (textures, detail, vertices, probes, contact map),
//      and the benchmark module's means, every layer and staged streaming
//      instructions on boundary values, aliased operands and a 37² plane whose
//      texel count leaves a scalar tail (registers, colour plane, means and
//      output bytes, bit for bit);
//   3. times fresh Node processes (or, with --browser, fresh headless
//      Chromium pages) in alternation: compile, instantiate, init
//      (first and repeat), 600 frames, instance memory, every layer, the
//      detail tile, and each hot instruction in ns per texel.
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync, copyFileSync} from 'node:fs';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {deflateRawSync, inflateRawSync, constants} from 'node:zlib';
import {drive, sealIn} from './drive.mjs';
import {readLayout} from './layout.mjs';
import {OPTIMIZE, renameExports} from './wasm.mjs';

const root = new URL('..', import.meta.url).pathname;
const script = new URL(import.meta.url).pathname;
Object.assign(globalThis, readLayout(readFileSync(join(root, 'src/layout.rs'), 'utf8'))); // for drive.mjs
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};

// Opcodes from src/modules/materials/materials.rs.
const END = 0, NOISE = 1, BRICK = 3, ADD = 4, MUL = 5, MIX = 6, SB = 7, COLOR = 8, PAINT = 9, SHADE = 10,
  GLOSS = 11, EMIT = 12, NORMAL = 13, METAL = 14, STRIPE = 15, TO = 17;
const ORDER = [0, 8, 9, 1, 2, 3, 4, 5, 6, 7];
// Hot instructions, as the recipes use them (S(2.0) = 16, B(-0.5) = -16).
const KERNELS = {
  'ADD 3,3,4': [ADD, 3, 3, 4],
  'MUL 5,3,4': [MUL, 5, 3, 4],
  'MIX 6,6,7,5': [MIX, 6, 6, 7, 5],
  'SB 3,3': [SB, 3, 3, 16, 240],
  'TO 7,6': [TO, 7, 6, 166],
  'COLOR 1': [COLOR, 1, 67, 94, 99, 117, 137, 137],
  'PAINT 5,5': [PAINT, 5, 5, 20, 22, 24, 20, 22, 24],
  'SHADE 3': [SHADE, 3],
  'GLOSS 7': [GLOSS, 7],
  'STRIPE 3': [STRIPE, 3, 0, 48],
  'NOISE 3,4,3': [NOISE, 3, 4, 3, 61],
  'BRICK 0': [BRICK, 0, 2, 2, 3, 2, 0, 0],
  'NORMAL 4': [NORMAL, 4, 24],
};

// One sample on a fresh engine: a child Node process or a new browser page.
// Self-contained so that it can be sent to the browser as source.
async function sample(page, bench, side, ORDER, KERNELS, END) {
  const t = {};
  let start = performance.now();
  const module = await WebAssembly.compile(page);
  t.compile = performance.now() - start;
  start = performance.now();
  const e = (await WebAssembly.instantiate(module, {})).exports;
  t.instantiate = performance.now() - start;
  start = performance.now();
  if (!e.init(side)) throw new Error('init failed');
  t['init (first)'] = performance.now() - start;
  start = performance.now();
  e.init(side);
  t['init (repeat)'] = performance.now() - start;
  t.memory = e.memory.buffer.byteLength;
  start = performance.now();
  e.walk(1 << 2, 0, 0, 0);
  for (let k = 1; k <= 600; k++) {
    e.look(0.002, 0, k * 1000 / 60);
    e.frame(k * 1000 / 60, 16 / 9);
  }
  t['frame (µs)'] = (performance.now() - start) / 600 * 1000;

  const b = (await WebAssembly.instantiate(await WebAssembly.compile(bench), {})).exports;
  if (b.bench_allocate(side) !== 0) throw new Error('allocate failed');
  let all = 0;
  for (const m of ORDER) {
    start = performance.now();
    b.bench_layer(m);
    all += t['layer ' + m] = performance.now() - start;
  }
  start = performance.now();
  b.bench_detail();
  t.detail = performance.now() - start;
  t['all materials'] = all + t.detail;
  // ns per texel: 16 copies of the instruction against the empty program
  // (register setup and the final pass), best of 3 of each.
  const stage = (bytes) => {
    new Uint8Array(b.memory.buffer, b.bench_stage_ptr(), bytes.length).set(bytes);
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      const s = performance.now();
      b.bench_program(6, bytes.length);
      best = Math.min(best, performance.now() - s);
    }
    return best;
  };
  const empty = stage([END]);
  for (const [name, op] of Object.entries(KERNELS)) {
    const ms = stage([...Array(16).fill(op).flat(), END]) - empty;
    t[name + ' (ns/texel)'] = ms * 1e6 / 16 / side ** 2;
  }
  return t;
}

// node tools/simd-bench.mjs --child <page.wasm> <bench.wasm> <side>
if (process.argv[2] === '--child') {
  const t = await sample(readFileSync(process.argv[3]), readFileSync(process.argv[4]), Number(process.argv[5]), ORDER, KERNELS, END);
  process.stdout.write(JSON.stringify(t));
  process.exit(0);
}

// ---------------------------------------------------------------- variants
// wasm-opt passes, separated by spaces.
const RELEASE = OPTIMIZE.join(' ');
const VARIANTS = {
  A: {rust: 'z', opt: RELEASE, note: 'existing scalar release'},
  B: {rust: 's', opt: '-Os', note: 'size-oriented scalar'},
  C: {rust: '3', opt: '-O3', note: 'speed-oriented scalar'},
  'C/Oz': {rust: '3', opt: RELEASE, note: 'attribution: Rust 3, release wasm-opt'},
  'z/O3': {rust: 'z', opt: '-O3', note: 'attribution: Rust z, wasm-opt -O3'},
  D: {rust: '3', opt: '-O3', simd: true, note: '+simd128, auto-vectorisation'},
  E: {rust: '3', opt: '-O3', simd: true, kernels: true, note: '+simd128, explicit kernels'},
  F: {rust: 'z', opt: RELEASE, simd: true, kernels: true, note: 'explicit kernels, release size policy'},
  'F/auto': {rust: 'z', opt: RELEASE, simd: true, note: '+simd128 alone, release size policy'},
};
const names = arg('--variants', 'A,B,C,C/Oz,z/O3,D,E,F,F/auto').split(',');
for (const n of names) if (!VARIANTS[n]) throw new Error('unknown variant ' + n);
if (names[0] !== 'A') names.unshift('A');
const runs = Number(arg('--runs', 5));
const sizes = arg('--sizes', '256,512,1024').split(',').map(Number);
const jsonPath = arg('--json', null);
const watDir = arg('--wat', null);
const wasmOpt = join(root, 'node_modules/.bin/wasm-opt');

// The stack flag from .cargo/config.toml stays: --config appends to
// build.rustflags rather than replacing it, as RUSTFLAGS would.
function cargo(v, dir, features, names = false) {
  const args = ['build', '--release', '--locked', '--quiet', '--target-dir', dir + (names ? '-names' : ''),
    ...(names ? ['--config', 'profile.release.strip=false'] : []),
    '--config', `profile.release.opt-level=${/^\d$/.test(v.rust) ? v.rust : `"${v.rust}"`}`];
  if (v.simd) args.push('--config', 'build.rustflags=["-C","target-feature=+simd128"]');
  const f = [...features, ...(v.kernels ? ['simd'] : [])];
  if (f.length) args.push('--features', f.join(','));
  execFileSync('cargo', args, {cwd: root, stdio: ['ignore', 'inherit', 'inherit']});
  return join(dir, 'wasm32-unknown-unknown/release/game.wasm');
}

function optimise(v, input, output, strip = true) {
  execFileSync(wasmOpt, [...v.opt.split(' '), ...(strip ? ['--strip-debug'] : ['-g']), '--strip-producers', '--strip-target-features',
    ...(v.simd ? ['--enable-simd'] : []), input, '-o', output], {stdio: 'inherit'});
  return readFileSync(output);
}

const VECTOR = /\b(v128|[if](?:8x16|16x8|32x4|64x2))\.[a-z0-9_]+/g;
// Vector instructions per function, and the innermost loops that hold any.
function inspect(watText) {
  const total = {}, functions = {};
  let fn = null, stack = [];
  for (const line of watText.split('\n')) {
    const m = /^ \(func \$(\S+)/.exec(line);
    if (m) {
      fn = m[1];
      stack = [];
      continue;
    }
    if (!fn) continue;
    const depth = line.search(/\S/);
    while (stack.length && depth <= stack.at(-1).depth) {
      const loop = stack.pop();
      if (!loop.inner && Object.keys(loop.ops).length) (functions[fn] ??= {ops: {}, loops: []}).loops.push(loop.ops);
      if (stack.length) stack.at(-1).inner ||= Object.keys(loop.ops).length > 0;
    }
    if (/^\s*\(loop\b/.test(line)) {
      stack.push({depth, ops: {}, inner: false});
      continue;
    }
    for (const [op] of line.matchAll(VECTOR)) {
      total[op] = (total[op] ?? 0) + 1;
      const f = (functions[fn] ??= {ops: {}, loops: []});
      f.ops[op] = (f.ops[op] ?? 0) + 1;
      for (const loop of stack) loop.ops[op] = (loop.ops[op] ?? 0) + 1;
    }
  }
  return {total, functions};
}

// The payload of dist/index.html with another Wasm module, packed as
// tools/build.mjs packs it.
const html = readFileSync(join(root, 'dist/index.html'));
const htmlText = html.toString('latin1');
const payloadLength = Number(/slice\(-(\d+)\)/.exec(htmlText)[1]);
const raw = inflateRawSync(html.subarray(html.length - payloadLength));
const jsLength = raw[0] | raw[1] << 8 | raw[2] << 16;
const js = raw.subarray(3, 3 + jsLength);
const head = htmlText.slice(0, html.length - payloadLength);
const z = (b) => deflateRawSync(b, {level: 9, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY}).length;
// The page's short export names (ADR-0071), which js uses.
const exportMap = JSON.parse(readFileSync(join(root, 'target/exports.json')));
function pageBytes(wasm, script = js) {
  const body = Buffer.concat([Buffer.from([script.length & 255, script.length >> 8 & 255, script.length >> 16]), script, wasm]);
  const packed = z(body);
  return head.replace(`slice(-${payloadLength})`, `slice(-${packed})`).length + packed;
}

// Content hash of test/build.test.mjs: textures, detail, vertices, probes, contact, island.
function contentHash(e, nv, side) {
  const mem = new Uint8Array(e.memory.buffer), textureBytes = 10 * side * side * 4;
  const hash = createHash('sha256')
      .update(mem.subarray(e.ptr(0), e.ptr(0) + textureBytes))
      .update(mem.subarray(e.ptr(1), e.ptr(1) + textureBytes))
      .update(mem.subarray(e.ptr(5), e.ptr(5) + 256 * 256 * 4))
      .update(mem.subarray(e.ptr(2), e.ptr(2) + nv * 9 * 4))
      .update(mem.subarray(e.ptr(4), e.ptr(4) + 27 * 6 * 13 * 4 * 4))
      .update(mem.subarray(e.ptr(6), e.ptr(6) + 256 * 512 * 4))
      .update(mem.subarray(e.ptr(9), e.ptr(9) + 20 * 25 * 2 * 4 * 4));
  sealIn(e);
  return hash
      .update(mem.subarray(e.ptr(13), e.ptr(13) + 256 * 256 * 4 * 4))
      .update(mem.subarray(e.ptr(14), e.ptr(14) + e.island_count(0) * 6 * 2))
      .update(mem.subarray(e.ptr(15), e.ptr(15) + e.island_count(1) * 4 * 4))
      .digest('hex');
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

// Boundary values for the staged instructions: signed zeros, the clamp
// edges and their neighbours, subnormals, infinities and NaN.
const EDGES = Float32Array.from([0, -0, 1, -1, 0.5, 1 + 2 ** -23, 1 - 2 ** -24, 2 ** -24, -(2 ** -24),
  1e-45, -1e-45, 1.17549435e-38, 3.4e38, -3.4e38, Infinity, -Infinity, NaN, 255, 1 / 3, -7.75]);
function fill(b, side, seed) {
  let s = seed >>> 0;
  const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);
  for (let k = 0; k < 8; k++) {
    const p = new Float32Array(b.memory.buffer, b.bench_reg_ptr(k), side * side);
    for (let i = 0; i < p.length; i++) {
      const r = next();
      p[i] = r % 3 === 0 ? EDGES[(r >>> 8) % EDGES.length] : ((r >>> 8) / 2 ** 23 - 0.5) * 4;
    }
  }
}
// Streaming instructions with every aliasing pattern, and each SB scale.
const STAGED = [
  [ADD, 3, 3, 4], [ADD, 3, 4, 4], [ADD, 3, 3, 3], [ADD, 2, 0, 1],
  [MUL, 2, 2, 2], [MUL, 5, 3, 4], [MUL, 4, 5, 4],
  [MIX, 6, 6, 7, 5], [MIX, 5, 6, 7, 5], [MIX, 1, 1, 1, 1], [MIX, 0, 1, 2, 3],
  ...[16, 240, 255, 128, 127, 0].flatMap(s => [[SB, 3, 3, s, 240], [SB, 4, 1, s, 16]]),
  [TO, 7, 6, 166], [TO, 7, 7, 0], [TO, 3, 1, 255],
  // Colour, from the 0.5 grey that each program starts with: COLOR and
  // PAINT on edge-valued registers, SHADE by them (NaN and infinities reach
  // the colour), then PAINT and COLOR over that.
  [COLOR, 1, 67, 94, 99, 117, 137, 137, PAINT, 5, 5, 20, 22, 24, 200, 0, 255, SHADE, 3, PAINT, 2, 4, 255, 0, 9, 9, 0, 255,
    SHADE, 6, COLOR, 7, 0, 255, 128, 255, 0, 1],
  [COLOR, 0, 0, 0, 0, 0, 0, 0, PAINT, 1, 1, 255, 255, 255, 255, 255, 255, SHADE, 1, SHADE, 1],
  [GLOSS, 0, EMIT, 1, METAL, 2], [GLOSS, 7, EMIT, 7, METAL, 7],
];
// Hash per staged program: the 8 registers, the colour plane, layer 6's
// means and output bytes.
//
// Float planes are compared with every NaN as 0x7fc00000. Wasm leaves the
// sign and payload of a NaN result to the engine, for scalar instructions
// too (x86 and ARM differ), so they are no part of ADR-0004's bytes; the
// raw float hashes are kept to report such differences. Output bytes,
// which a NaN reaches only as 0, are compared as they are.
function canonical(view) {
  const u = new Uint32Array(view.slice().buffer);
  for (let i = 0; i < u.length; i++) if ((u[i] & 0x7f800000) === 0x7f800000 && u[i] & 0x7fffff) u[i] = 0x7fc00000;
  return new Uint8Array(u.buffer);
}
function staged(b, side) {
  const hashes = [], nan = [];
  const bytes = (p, n) => new Uint8Array(b.memory.buffer, p, n);
  const run = (prog) => {
    bytes(b.bench_stage_ptr(), prog.length).set(prog);
    if (b.bench_program(6, prog.length) !== 0) throw new Error('staged program rejected');
  };
  // The issue's example: ADD,3,3,4 on [1,2,3,4] and [4,3,2,1].
  new Float32Array(b.memory.buffer, b.bench_reg_ptr(3), 4).set([1, 2, 3, 4]);
  new Float32Array(b.memory.buffer, b.bench_reg_ptr(4), 4).set([4, 3, 2, 1]);
  run([ADD, 3, 3, 4, END]);
  const example = [...new Float32Array(b.memory.buffer, b.bench_reg_ptr(3), 4)].join() === '5,5,5,5' &&
      [...new Float32Array(b.memory.buffer, b.bench_reg_ptr(4), 4)].join() === '4,3,2,1';
  for (const [k, prog] of STAGED.entries()) {
    fill(b, side, 1000 + k);
    run([...prog, END]);
    const out = createHash('sha256'), raw = createHash('sha256');
    for (const [p, n] of [[b.bench_reg_ptr(0), side * side * 32], [b.bench_col_ptr(), side * side * 12], [b.bench_mean_ptr() + 6 * 24, 24]]) {
      out.update(canonical(bytes(p, n)));
      raw.update(bytes(p, n));
    }
    out.update(bytes(b.ptr(0) + 6 * side * side * 4, side * side * 4));
    out.update(bytes(b.ptr(1) + 6 * side * side * 4, side * side * 4));
    hashes.push(out.digest('hex').slice(0, 16));
    nan.push(raw.digest('hex').slice(0, 16));
  }
  return {example, hashes, nan};
}

function check(page, bench) {
  const result = {};
  for (const side of sizes) {
    const e = drive(new WebAssembly.Instance(new WebAssembly.Module(page), {}).exports);
    result['content ' + side] = [0, 1].map(() => contentHash(e, e.init(side), side)).join(' ');
    const b = new WebAssembly.Instance(new WebAssembly.Module(bench), {}).exports;
    b.bench_allocate(side);
    const layers = createHash('sha256');
    for (const m of ORDER) {
      b.bench_layer(m);
      layers.update(new Uint8Array(b.memory.buffer, b.ptr(0) + m * side * side * 4, side * side * 4));
      layers.update(new Uint8Array(b.memory.buffer, b.ptr(1) + m * side * side * 4, side * side * 4));
    }
    result['layers ' + side] = layers.digest('hex');
    result['means ' + side] = sha(new Uint8Array(b.memory.buffer, b.bench_mean_ptr(), 10 * 6 * 4));
  }
  for (const side of [37, 256]) {
    const b = new WebAssembly.Instance(new WebAssembly.Module(bench), {}).exports;
    b.bench_allocate(side);
    const {example, hashes, nan} = staged(b, side);
    hashes.forEach((h, k) => result[`staged ${side} #${k}`] = h);
    nan.forEach((h, k) => result[`NaN bits ${side} #${k}`] = h);
    result['ADD,3,3,4 example ' + side] = example;
  }
  result.imports = WebAssembly.Module.imports(new WebAssembly.Module(page)).length;
  return result;
}

// ---------------------------------------------------------------- build
const builds = [];
const out = join(root, 'target', 'simd-bench');
mkdirSync(out, {recursive: true});
if (watDir) mkdirSync(watDir, {recursive: true});
const tools = {
  rustc: execFileSync('rustc', ['--version'], {cwd: root, encoding: 'utf8'}).trim(),
  'wasm-opt': execFileSync(wasmOpt, ['--version'], {encoding: 'utf8'}).trim(),
  node: process.version,
  commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim(),
};
for (const name of names) {
  const v = VARIANTS[name], id = name.replace('/', '-'), dir = join(root, 'target', 'simd-' + id);
  const pageIn = cargo(v, dir, []);
  copyFileSync(pageIn, join(out, id + '.page.raw.wasm'));
  const page = optimise(v, pageIn, join(out, id + '.page.wasm'));
  // Symbolised companion: the same code with its name section, for wasm-dis.
  optimise(v, cargo(v, dir, [], true), join(out, id + '.names.wasm'), false);
  const bench = optimise(v, cargo(v, dir, ['bench']), join(out, id + '.bench.wasm'));
  const wat = execFileSync(join(root, 'node_modules/.bin/wasm-dis'), [join(out, id + '.names.wasm')], {encoding: 'utf8', maxBuffer: 1 << 28});
  if (watDir) writeFileSync(join(watDir, id + '.wat'), wat);
  const {total, functions} = inspect(wat);
  const shipped = inspect(execFileSync(join(root, 'node_modules/.bin/wasm-dis'), [join(out, id + '.page.wasm')], {encoding: 'utf8', maxBuffer: 1 << 28})).total;
  if (JSON.stringify(shipped) !== JSON.stringify(total)) console.error(`warning: ${name}: the named companion has other vector counts than the page module`);
  builds.push({name, id, v, page, bench, total, functions,
    sizes: {wasm: page.length, 'wasm deflated': z(page), page: pageBytes(renameExports(page, exportMap))}});
  console.error(`built ${name}: ${page.length} bytes, ${Object.values(total).reduce((a, b) => a + b, 0)} vector instructions`);
}

// ---------------------------------------------------------------- checks
const golden = readFileSync(join(root, 'test/build.test.mjs'), 'utf8');
const reference = check(builds[0].page, builds[0].bench);
for (const side of sizes) {
  const expected = side === 512 ? /const GOLDEN = '([0-9a-f]+)'/.exec(golden)[1] : new RegExp(`${side}: '([0-9a-f]+)'`).exec(golden)[1];
  if (reference['content ' + side] !== `${expected} ${expected}`) throw new Error(`variant A does not match the golden hash at ${side}²`);
}
for (const b of builds) {
  b.check = b === builds[0] ? reference : check(b.page, b.bench);
  const differ = Object.keys(reference).filter(k => b.check[k] !== reference[k]);
  b.mismatches = differ.filter(k => !k.startsWith('NaN bits'));
  b.nanBits = differ.filter(k => k.startsWith('NaN bits'));
}

// Capability detection: a 31-byte module with one v128 constant; engines
// without SIMD fail to validate it. The SIMD build is rejected whole by such
// an engine, so a fallback ships both modules.
const PROBE = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11);
const detectJs = `WebAssembly.validate(Uint8Array.of(${PROBE.join()}))`;
const capability = {probe: WebAssembly.validate(PROBE), 'probe JS bytes': detectJs.length};
const mvp = (file) => {
  try {
    execFileSync(wasmOpt, ['--mvp-features', '--enable-sign-ext', '--enable-mutable-globals', '--enable-nontrapping-float-to-int',
      '--enable-bulk-memory', '--enable-multivalue', '--enable-reference-types', file, '-o', '/dev/null'], {stdio: 'pipe'});
    return 'valid';
  } catch (error) {
    return 'rejected: ' + (/\[wasm-validator error[^\n]*/.exec(String(error.stderr))?.[0] ?? 'invalid').slice(0, 90);
  }
};
for (const b of builds) {
  b.withoutSimd = mvp(join(out, b.id + '.page.wasm'));
  if (b.v.simd) {
    // Both modules in the payload and the probe in the script.
    const dual = Buffer.concat([builds[0].page, b.page].map(m => renameExports(m, exportMap)));
    b.sizes['page with scalar fallback'] = pageBytes(dual, Buffer.concat([js, Buffer.from(';' + detectJs)]));
  }
}

// ---------------------------------------------------------------- timing
// With --browser, each sample runs in a new page of a fresh headless
// Chromium context (Playwright's bundled build) instead of a Node process.
const browserMode = process.argv.includes('--browser');
let browser = null;
if (browserMode && !process.argv.includes('--no-time')) {
  // As tools/shot.mjs: preinstalled in cloud sessions, or npm i -g playwright.
  const {chromium} = createRequire(import.meta.url)('playwright');
  browser = await chromium.launch();
  tools.browser = 'Chromium ' + browser.version() + ' (headless)';
}
async function measure(b, side) {
  const page = readFileSync(join(out, b.id + '.page.wasm')), bench = readFileSync(join(out, b.id + '.bench.wasm'));
  if (!browser) {
    return JSON.parse(execFileSync(process.execPath, [script, '--child', join(out, b.id + '.page.wasm'), join(out, b.id + '.bench.wasm'), side],
      {encoding: 'utf8', maxBuffer: 1 << 24}));
  }
  const context = await browser.newContext();
  const tab = await context.newPage();
  try {
    return await tab.evaluate(async ([source, page, bench, side, ORDER, KERNELS, END]) => {
      const run = (0, eval)('(' + source + ')');
      return run(Uint8Array.from(atob(page), c => c.charCodeAt(0)), Uint8Array.from(atob(bench), c => c.charCodeAt(0)), side, ORDER, KERNELS, END);
    }, [sample.toString(), page.toString('base64'), bench.toString('base64'), side, ORDER, KERNELS, END]);
  } finally {
    await context.close();
  }
}
const results = {};
if (!process.argv.includes('--no-time')) {
  for (const side of sizes) {
    const samples = builds.map(() => []);
    for (let r = 0; r < runs; r++) {
      for (const [k, b] of builds.entries()) samples[k].push(await measure(b, side));
    }
    results[side] = builds.map((b, k) => Object.fromEntries(Object.keys(samples[k][0]).map(key => {
      const v = samples[k].map(s => s[key]).sort((x, y) => x - y);
      return [key, {median: v[v.length >> 1], min: v[0], max: v.at(-1)}];
    })));
  }
}

if (browser) await browser.close();

// ---------------------------------------------------------------- report
const table = (head, rows) => {
  const width = head.map((_, c) => Math.max(...[head, ...rows].map(r => String(r[c] ?? '').length)));
  return [head, ...rows].map(r => r.map((v, c) => String(v ?? '').padEnd(width[c])).join('  ')).join('\n');
};
console.log(`${tools.commit}, ${tools.rustc}, ${tools['wasm-opt']}, node ${tools.node}${tools.browser ? ', ' + tools.browser : ''}, ${runs} runs`);
console.log('\nVariants and sizes (bytes)');
console.log(table(['variant', 'Rust', 'wasm-opt', 'simd128', 'kernels', 'wasm', 'deflated', 'page', 'page + fallback', 'vector ops', 'matches A', 'engine without SIMD'],
  builds.map(b => [b.name, b.v.rust, b.v.opt, b.v.simd ? 'yes' : '', b.v.kernels ? 'yes' : '', b.sizes.wasm, b.sizes['wasm deflated'], b.sizes.page,
    b.sizes['page with scalar fallback'] ?? '', Object.values(b.total).reduce((x, y) => x + y, 0),
    (b.mismatches.length ? 'NO: ' + b.mismatches.join(', ') : 'yes') + (b.nanBits.length ? ` (NaN bits differ: ${b.nanBits.join(', ')})` : ''), b.withoutSimd])));
console.log(`\nSIMD probe validates here: ${capability.probe}; detection adds ${capability['probe JS bytes']} bytes of JS before packing.`);
for (const b of builds.filter(b => Object.keys(b.total).length)) {
  console.log(`\n${b.name}: vector loops by function (innermost loops holding vector instructions)`);
  const fns = Object.entries(b.functions).sort((x, y) => y[1].loops.length - x[1].loops.length).slice(0, 8);
  for (const [fn, f] of fns) {
    const sum = Object.values(f.ops).reduce((x, y) => x + y, 0);
    console.log(`  ${fn.slice(0, 70)}: ${sum} ops, ${f.loops.length} loops`);
    for (const ops of f.loops.slice(0, 12)) console.log('    ' + Object.entries(ops).map(([o, c]) => `${o}×${c}`).join(' '));
  }
}
for (const side of Object.keys(results)) {
  console.log(`\n${side}² (ms unless noted: median [min, max]; memory in MiB)`);
  const keys = Object.keys(results[side][0]);
  const fmt = (s, key) => key === 'memory' ? (s.median / 2 ** 20).toFixed(1) :
    key.includes('ns/') || key.includes('µs') ? `${s.median.toFixed(2)} [${s.min.toFixed(2)}, ${s.max.toFixed(2)}]` :
    `${s.median.toFixed(1)} [${s.min.toFixed(1)}, ${s.max.toFixed(1)}]`;
  console.log(table(['', ...builds.map(b => b.name)], keys.map(key => [key, ...results[side].map(r => fmt(r[key], key))])));
}
if (jsonPath) {
  writeFileSync(jsonPath, JSON.stringify({tools, runs, capability, builds: builds.map(({name, v, sizes, total, functions, check, mismatches, nanBits, withoutSimd}) =>
    ({name, ...v, sizes, vector: total, functions, check, mismatches, nanBits, withoutSimd})), results}, null, 2));
}
