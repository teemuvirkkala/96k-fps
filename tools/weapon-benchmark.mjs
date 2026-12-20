// Isolated variant-C benchmark. It never imports the release entry point or
// changes src/overlay.js, so the normal page remains variant A.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {deflateRawSync} from 'node:zlib';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {dirname, join, resolve} from 'node:path';
import {allA} from '../bench/weapon-mesh/a.mjs';
import {compile} from '../bench/weapon-mesh/recipe.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'bench/weapon-mesh');
mkdirSync(out, {recursive: true});
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : Number(process.argv[i + 1]);
};
const runs = Math.max(1, arg('--runs', 7) || 7);
const connected = process.env.CONNECTED === '1' || process.argv.includes('--connected');
const cargo = existsSync('/workspace/.cargo-local/bin/cargo') ? '/workspace/.cargo-local/bin/cargo' : 'cargo';
const wasmOpt = existsSync(join(root, 'node_modules/.bin/wasm-opt')) ? join(root, 'node_modules/.bin/wasm-opt') : 'wasm-opt';
const toolEnv = {...process.env, PATH: `${dirname(cargo)}:${process.env.PATH ?? ''}`,
  CARGO_HOME: process.env.CARGO_HOME ?? '/workspace/.cargo-local',
  RUSTUP_HOME: process.env.RUSTUP_HOME ?? '/workspace/.rustup-local'};

function buildWasm() {
  const target = join(root, 'target/weapon-bench');
  execFileSync(cargo, ['build', '--manifest-path', join(out, 'c/Cargo.toml'), '--release',
    '--target', 'wasm32-unknown-unknown', '--target-dir', target], {cwd: root, env: toolEnv, stdio: 'inherit'});
  const raw = join(target, 'wasm32-unknown-unknown/release/weapon_recipe_c.wasm');
  const optimized = join(out, 'c-latest.wasm');
  execFileSync(wasmOpt, ['-Oz', '--strip-debug', '--strip-producers', '--strip-target-features', raw, '-o', optimized]);
  return readFileSync(optimized);
}

function buildProduction() {
  execFileSync(process.execPath, ['tools/build.mjs'], {cwd: root, env: toolEnv, stdio: 'inherit'});
  return {htmlBytes: readFileSync(join(root, 'dist/index.html')).length,
    components: JSON.parse(readFileSync(join(root, 'dist/size.json'), 'utf8'))};
}

function hash(bytes) { return createHash('sha256').update(bytes).digest('hex').slice(0, 8); }

function geometryStats(data) {
  const groups = new Set(), materials = new Set();
  let finite = true, inverted = 0, zeroWinding = 0, maxNormalError = 0;
  for (let i = 0; i < data.length; i += 7) {
    const m = data[i + 6];
    finite &&= data.subarray(i, i + 7).every(Number.isFinite);
    materials.add(m % 10); groups.add(Math.floor(m / 10));
    const l = Math.hypot(data[i + 3], data[i + 4], data[i + 5]);
    maxNormalError = Math.max(maxNormalError, Math.abs(l - 1));
    if (i % 21) continue;
    const ax = data[i + 7] - data[i], ay = data[i + 8] - data[i + 1], az = data[i + 9] - data[i + 2];
    const bx = data[i + 14] - data[i], by = data[i + 15] - data[i + 1], bz = data[i + 16] - data[i + 2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    const area = Math.hypot(cx, cy, cz);
    if (!area) zeroWinding++;
    else if (cx * data[i + 3] + cy * data[i + 4] + cz * data[i + 5] <= 0.999 * area) inverted++;
  }
  return {vertices: data.length / 7, finite, groups: [...groups].sort((a, b) => a - b),
    materials: [...materials].sort((a, b) => a - b), inverted, zeroWinding, maxNormalError};
}

function compare(a, c) {
  if (a.length !== c.length) throw new Error(`C vertex count ${c.length / 7} differs from A ${a.length / 7}`);
  let max = 0, sum = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - c[i]); max = Math.max(max, d); sum += d; }
  const am = geometryStats(a), cm = geometryStats(c);
  if (!cm.finite || cm.inverted) throw new Error(`C geometry failed finite/winding checks: ${JSON.stringify(cm)}`);
  return {maxFloatError: max, meanFloatError: sum / a.length, sameVertexOrder: true,
    groupsMatch: JSON.stringify(am.groups) === JSON.stringify(cm.groups),
    anchors: {A: [2.78, .56, 0], C: [2.78, .56, 0]}, A: am, C: cm};
}

function generate(module, recipe, config) {
  const e = new WebAssembly.Instance(module).exports;
  const ptr = e.memory.buffer.byteLength - recipe.length - 16;
  new Uint8Array(e.memory.buffer).set(recipe, ptr);
  const start = performance.now();
  const count = e.weapon_generate(ptr, recipe.length, config);
  const generationMs = performance.now() - start;
  if (count < 0) throw new Error(`C generator rejected valid recipe for configuration ${config}`);
  // The copy is the upload boundary. The Wasm scratch may now be reused.
  const vertices = new Float32Array(e.memory.buffer, e.weapon_ptr(), count * 7).slice();
  return {vertices, generationMs, wasmBytes: e.memory.buffer.byteLength};
}

function run(recipe, wasm, expected) {
  const module = new WebAssembly.Module(wasm), samples = [], outputs = [];
  for (let i = 0; i < runs; i++) {
    const before = process.memoryUsage().heapUsed;
    const t = performance.now();
    const a = generate(module, recipe.bytes, 0), b = generate(module, recipe.bytes, 1);
    const rawHeapDelta = process.memoryUsage().heapUsed - before;
    samples.push({coldMs: performance.now() - t, baseMs: a.generationMs, longrailMs: b.generationMs,
      wasmMemory: Math.max(a.wasmBytes, b.wasmBytes), observedJsHeapDelta: Math.max(0, rawHeapDelta), rawJsHeapDelta: rawHeapDelta});
    outputs.push([a.vertices, b.vertices]);
  }
  const final = outputs.at(-1);
  if (final[0].length / 7 !== expected.vertices || final[1].length / 7 !== expected.vertices)
    throw new Error('C output count does not match the host expansion');
  const med = (key) => [...samples].map(x => x[key]).sort((a, b) => a - b)[Math.floor(samples.length / 2)];
  return {samples, median: Object.fromEntries(Object.keys(samples[0]).map(k => [k, med(k)])), outputs: final,
    gpuBytes: final.reduce((n, v) => n + v.byteLength, 0)};
}

function page(recipe, wasm, title) {
  const r = Buffer.from(recipe.bytes).toString('base64'), w = wasm.toString('base64');
  return `<!doctype html><meta charset=utf-8><title>${title}</title><pre id=o>loading</pre><script>` +
    `const R=Uint8Array.from(atob('${r}'),c=>c.charCodeAt(0)),W=Uint8Array.from(atob('${w}'),c=>c.charCodeAt(0));` +
    `WebAssembly.instantiate(W).then(({instance:e})=>{let p=e.memory.buffer.byteLength-R.length-16;new Uint8Array(e.memory.buffer).set(R,p);` +
    `[0,1].map(k=>e.weapon_generate(p,R.length,k));o.textContent='C ${connected ? 'connected' : 'isolated'} recipe ready';});` +
    `</script>`;
}

function sizes(base, full, wasm) {
  const packed = x => deflateRawSync(x, {level: 9}).length;
  const row = (recipe, html) => ({recipeRaw: recipe.bytes.length, recipePacked: packed(recipe.bytes),
    wasmRaw: wasm.length, wasmPacked: packed(wasm), payloadRaw: recipe.bytes.length + wasm.length,
    payloadPacked: packed(Buffer.concat([recipe.bytes, wasm])), htmlBytes: html.length});
  const baseHtml = Buffer.from(page(base, wasm, 'weapon recipe C base'));
  const fullHtml = Buffer.from(page(full, wasm, 'weapon recipe C base plus Longrail'));
  return {base: row(base, baseHtml), basePlusLongrail: row(full, fullHtml),
    signedLongrailDeltaBytes: fullHtml.length - baseHtml.length};
}

const base = compile({includeLongrail: false});
const full = compile();
writeFileSync(join(out, 'c-recipe.bin'), full.bytes);
const wasm = buildWasm();
const production = buildProduction();
const a = allA();
const measured = run(full, wasm, full.report);
const checks = a.map((reference, k) => compare(reference, measured.outputs[k]));
const sizeReport = sizes(base, full, wasm);
const basePage = Buffer.from(page(base, wasm, 'weapon recipe C base'));
const fullPage = Buffer.from(page(full, wasm, 'weapon recipe C base plus Longrail'));
writeFileSync(join(out, 'c-base.html'), basePage);
writeFileSync(join(out, 'c-latest.html'), fullPage);
const report = {
  variant: 'C', version: 1, connected, runs, stream: full.report,
  baseStream: base.report, measurements: measured.samples, median: measured.median,
  gpuBytes: measured.gpuBytes, hashes: measured.outputs.map(v => hash(Buffer.from(v.buffer, v.byteOffset, v.byteLength))),
  checks, sizes: sizeReport,
  production,
  optimizationAttempt: {name: 'varint stream plus shared Rust operators',
    signedBaseToLongrailBytes: sizeReport.signedLongrailDeltaBytes,
    reviewThresholdBytes: 100},
  note: 'Observed JS heap delta is a Node diagnostic estimate; GPU bytes are two uploaded 7-float buffers.',
};
writeFileSync(join(out, 'c-latest.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({variant: 'C', connected, vertices: full.report.vertices, hashes: report.hashes,
  median: report.median, maxFloatError: checks.map(x => x.maxFloatError), sizes: report.sizes}, null, 2));
