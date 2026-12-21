// GPU-generated deck prototype (#170): correctness, faults, timing and size.
//
//   node tools/gpu-deck.mjs [--sizes 256,512,1024] [--variants native-float,exact-uint,...]
//                           [--runs 5] [--reloads 5] [--no-time] [--time-variants exact-uint]
//                           [--out dist/shots/gpu-deck] [--json report.json]
//                           [--android [--port 8000]]
//
// Variants are strategy-intermediate: native or exact (or exact parts such as
// div or div+u2f), and float, uint or recompute; see gpu-materials/compile.mjs.
//
// --android drives Chrome on a phone over adb with Playwright's experimental
// Android support instead of local headless Chromium: connect one device,
// run `adb reverse tcp:8000 tcp:8000`, keep the screen on and the browser in
// the foreground. Each "fresh browser" is then a new context in the running
// Chrome, not a new process. Not yet run: no phone was available (#170).
//
// Development only: nothing here reaches dist/index.html. Run `npm run build`
// first (the size estimate splices into the built payload). The tool
//   1. builds the `bench` Wasm module (never in the page) and reads the deck's
//      program bytes from it, so the shaders come from the recipe itself;
//   2. checks the compiler with a float32 JavaScript emulation against Rust's
//      bytes and means at every size, without a GPU;
//   3. in headless Chromium, generates layer 0 with each variant (strategy x
//      intermediate) and compares raw bytes per channel at every mip level
//      (wrapped edges counted), fixed oblique views through the production
//      sampler, the GPU means and the untouched layers 1 to 9;
//   4. injects faults (missing extension, incomplete framebuffer, compile
//      failure, context loss), checks GL state and resources, and shows the
//      Rust path working afterwards;
//   5. times both paths in fresh browsers (cold) and reloads (warm),
//      alternating, with a fence for completion and timer queries when the
//      GPU offers them; validation readback is never in the timed path;
//   6. estimates the packed bytes the prototype would add to the page.
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {deflateRawSync, inflateRawSync, constants} from 'node:zlib';
import {buildSync} from 'esbuild';
import {compile, emulate} from './gpu-materials/compile.mjs';

const root = new URL('..', import.meta.url).pathname;
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};
const sizes = arg('--sizes', '256,512,1024').split(',').map(Number);
const variants = arg('--variants', 'native-float,native-uint,native-recompute,exact-float,exact-uint,exact-recompute').split(',');
const timeVariants = arg('--time-variants', 'native-float,exact-uint').split(',');
const runs = Number(arg('--runs', 5)), reloads = Number(arg('--reloads', 5));
const out = join(root, arg('--out', 'dist/shots/gpu-deck'));
const jsonPath = arg('--json', null);
const timing = !process.argv.includes('--no-time');
const android = process.argv.includes('--android');
const port = Number(arg('--port', android ? 8000 : 0));
const ORDER = [0, 8, 9, 1, 2, 3, 4, 5, 7];
const parse = (v) => {
  const [strategy, intermediate] = v.split('-');
  return {strategy, intermediate};
};

// ---------------------------------------------------------------- Wasm
const target = join(root, 'target', 'gpu-materials');
execFileSync('cargo', ['build', '--release', '--locked', '--quiet', '--features', 'bench', '--target-dir', target],
  {cwd: root, stdio: ['ignore', 'inherit', 'inherit']});
const wasmPath = join(target, 'game.opt.wasm');
execFileSync(join(root, 'node_modules/.bin/wasm-opt'), ['-Oz', '--strip-debug', '--strip-producers', '--strip-target-features',
  join(target, 'wasm32-unknown-unknown/release/game.wasm'), '-o', wasmPath], {stdio: 'inherit'});
const wasm = readFileSync(wasmPath);
const exportsFor = () => new WebAssembly.Instance(new WebAssembly.Module(wasm), {}).exports;
const probe = exportsFor();
const deckBytes = new Uint8Array(probe.memory.buffer, probe.bench_program_ptr(0), probe.bench_program_len(0)).slice();
const tools = {
  commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim() +
    (execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {cwd: root, encoding: 'utf8'}).trim() ? '+dirty' : ''),
  rustc: execFileSync('rustc', ['--version'], {cwd: root, encoding: 'utf8'}).trim(),
  node: process.version,
  deck: Buffer.from(deckBytes).toString('hex'),
};
const report = {tools, compiler: {}, correctness: {}, means: {}, faults: {}, timing: {}, size: {}};
mkdirSync(out, {recursive: true});

// ---------------------------------------------------------------- 2. compiler
for (const side of sizes) {
  const b = exportsFor();
  b.bench_allocate(side);
  for (const m of ORDER) b.bench_layer(m);
  const n = 4 * side * side;
  const e = emulate(deckBytes, {layer: 0, side});
  const diff = (p, x) => {
    const r = new Uint8Array(b.memory.buffer, b.ptr(p), n);
    let k = 0;
    for (let i = 0; i < n; i++) k += r[i] != x[i];
    return k;
  };
  const rustMean = Array.from(new Float32Array(b.memory.buffer, b.bench_mean_ptr(), 6));
  // Exact sums in double from the emulated colours, to place both float32 means.
  const exact = new Float64Array(6);
  for (let i = 0; i < side * side; i++) {
    const metal = 1 - e.normals[i * 4 + 2] / 510, emit = e.normals[i * 4 + 3];
    for (let j = 0; j < 3; j++) {
      const v = Math.min(1, Math.max(0, e.colour[i * 3 + j])), l = v * v / (side * side);
      exact[j] += l * metal;
      exact[3 + j] += l * emit * 4 / 255;
    }
  }
  report.compiler[side] = {'albedo bytes differing': diff(0, e.albedo), 'normal bytes differing': diff(1, e.normals),
    'means bit-identical': rustMean.every((v, i) => Object.is(v, e.mean[i]))};
  report.means[side] = {rust: rustMean, exact: Array.from(exact)};
  console.error(`compiler check ${side}²:`, JSON.stringify(report.compiler[side]));
}

// ---------------------------------------------------------------- browser
const {chromium, _android} = createRequire(import.meta.url)('playwright');
const scripts = ['runtime.js', 'page.js'].map(f => readFileSync(join(root, 'tools/gpu-materials', f), 'utf8'));
const html = `<!doctype html><body style="margin:0;background:#000"><script>${scripts.join('\n</script><script>')}</script>`;
const server = createServer((req, res) => res.writeHead(200, {'content-type': 'text/html', 'cache-control': 'no-store'}).end(html));
await new Promise(r => server.listen(port, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
// A browser: {newPage, version, close}. On Android, a new context in Chrome.
let device = null;
async function launch() {
  if (!android) return chromium.launch({args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
  if (!device) {
    [device] = await _android.devices();
    if (!device) throw new Error('no Android device: check adb devices');
    tools.device = device.model() + ' ' + device.serial();
  }
  const context = await device.launchBrowser();
  return {newPage: () => context.newPage(), version: () => 'Chrome on Android (' + tools.device + ')', close: () => context.close()};
}
const wasm64 = wasm.toString('base64');
const shadersFor = (v, side) => compile(deckBytes, {layer: 0, side, ...parse(v)});
const save = (folder, images) => {
  mkdirSync(join(out, folder), {recursive: true});
  for (const [name, data] of Object.entries(images ?? {})) writeFileSync(join(out, folder, name), Buffer.from(data, 'base64'));
};

async function freshPage(browser) {
  const page = await browser.newPage();
  page.on('pageerror', e => console.error('page error:', e));
  await page.goto(url);
  return page;
}

let browser = await launch();
try {
  tools.browser = android ? browser.version() : 'Chromium ' + browser.version() + ' (headless)';
  // ------------------------------------------------------------ 3. correctness
  for (const side of sizes) {
    for (const v of variants) {
      const page = await freshPage(browser);
      const setup = await page.evaluate(a => deck.setup(a), {wasm: wasm64, size: side});
      tools.renderer ??= setup.renderer;
      tools.extensions ??= setup.extensions;
      tools.anisotropy ??= setup.anisotropy;
      const shaders = shadersFor(v, side);
      const g = await page.evaluate(a => deck.generate(a), {shaders, intermediate: parse(v).intermediate});
      const row = {generate: g};
      if (g.ok) {
        const images = side <= 512;
        const cmp = await page.evaluate(a => deck.compare(a), {images});
        const views = await page.evaluate(a => deck.views(a), {images});
        save(`${side}/${v}`, {...cmp.images, ...views.images});
        delete cmp.images;
        delete views.images;
        row.compare = cmp;
        row.views = views;
        if (parse(v).intermediate == 'float') {
          const m = await page.evaluate(a => deck.means(a), {shaders});
          report.means[side][v] = m;
        }
      }
      report.correctness[side] ??= {};
      report.correctness[side][v] = row;
      const l0 = row.compare?.levels[0];
      console.error(`${side}² ${v}: ${g.ok ? `albedo ${l0.albedo.texels} / normals ${l0.normals.texels} texels differ at level 0` : 'failed ' + g.stage + ': ' + g.error}`);
      await page.close();
    }
  }

  // ------------------------------------------------------------ 4. faults
  const faults = {
    'missing EXT_color_buffer_float': {v: 'exact-float', inject: {noFloat: true}},
    'incomplete framebuffer': {v: 'exact-uint', inject: {incomplete: true}},
    'compile failure': {v: 'exact-uint', inject: {compileError: true}},
    'context loss': {v: 'exact-uint', inject: {loseContext: 'after-pass1'}},
  };
  const side = sizes[0];
  for (const [name, {v, inject}] of Object.entries(faults)) {
    const page = await freshPage(browser);
    await page.evaluate(a => deck.setup(a), {wasm: wasm64, size: side});
    const shaders = shadersFor(v, side);
    const g = await page.evaluate(a => deck.generate(a), {shaders, intermediate: parse(v).intermediate, inject});
    const r = {variant: v, result: {ok: g.ok, stage: g.stage, error: g.error, stateChanged: g.stateChanged, unreleased: g.unreleased}};
    if (name == 'context loss') r.recover = await page.evaluate(() => deck.recover());
    r['rust path GL error'] = await page.evaluate(() => deck.fallback());
    const cmp = await page.evaluate(() => deck.compare({images: false}));
    r['after recovery: layer 0 texels differing (all levels)'] = cmp.levels.reduce((s, l) => s + l.albedo.texels + l.normals.texels, 0);
    r['after recovery: other layers differing'] = cmp.otherLayersMismatched;
    // And the GPU path again on the same context, where it can work.
    if (name != 'compile failure') {
      const again = await page.evaluate(a => deck.generate(a), {shaders: shadersFor('exact-uint', side), intermediate: 'uint'});
      r['GPU path afterwards'] = again.ok ? 'ok' : again.stage + ': ' + again.error;
    }
    report.faults[name] = r;
    console.error(`fault ${name}:`, JSON.stringify(r));
    await page.close();
  }
} finally {
  await browser.close();
}
const closeDevice = () => device?.close();

// ---------------------------------------------------------------- 5. timing
const median = (xs) => {
  const v = xs.filter(x => x != null).sort((a, b) => a - b);
  return v.length ? {median: v[v.length >> 1], min: v[0], max: v.at(-1), n: v.length} : null;
};
if (timing) {
  const paths = ['rust', ...timeVariants];
  for (const side of sizes) {
    const samples = Object.fromEntries(paths.map(p => [p, {cold: [], warm: [], repeat: [], failures: []}]));
    for (let r = 0; r < runs; r++) {
      // Alternate the order of the paths between rounds.
      const order = r % 2 ? [...paths].reverse() : paths;
      for (const p of order) {
        const b = await launch();
        try {
          const page = await freshPage(b);
          const request = {wasm: wasm64, size: side, path: p == 'rust' ? 'rust' : 'gpu',
            shaders: p == 'rust' ? null : shadersFor(p, side), intermediate: p == 'rust' ? null : parse(p).intermediate};
          for (let k = 0; k <= reloads; k++) {
            if (k) await page.reload();
            try {
              const t = await page.evaluate(a => deck.timed(a), request);
              (k ? samples[p].warm : samples[p].cold).push(t.first);
              if (!k) samples[p].repeat.push(...t.repeat);
            } catch (error) {
              samples[p].failures.push(String(error).slice(0, 200));
            }
          }
        } finally {
          await b.close();
        }
        console.error(`timed ${side}² ${p} round ${r + 1}/${runs}`);
      }
    }
    report.timing[side] = Object.fromEntries(paths.map(p => {
      const s = samples[p];
      const keys = [...new Set([...s.cold, ...s.warm, ...s.repeat].flatMap(Object.keys))];
      const sum = (rows) => Object.fromEntries(keys.map(k => [k, median(rows.map(x => x[k]))]));
      return [p, {cold: sum(s.cold), warm: sum(s.warm), repeat: sum(s.repeat), failures: s.failures}];
    }));
  }
}
server.close();
await closeDevice();

// ---------------------------------------------------------------- 6. size
// As tools/build.mjs: shaders lose comments and spaces; the runtime is
// minified; both join the page's JS before packing.
const minGlsl = (src) => {
  const lines = src.replace(/\/\/.*|\/\*[^]*?\*\//g, '').split('\n').map(l => l.trim()).filter(Boolean);
  return lines.filter(l => l[0] == '#').join('\n') + '\n' + lines.filter(l => l[0] != '#').join(' ')
    .replace(/\s*([-+*\/=<>!&|,;:?(){}\[\]])\s*/g, '$1').replace(/\s+/g, ' ');
};
const page = readFileSync(join(root, 'dist/index.html'));
const text = page.toString('latin1');
const payloadLength = Number(/slice\(-(\d+)\)/.exec(text)[1]);
const raw = inflateRawSync(page.subarray(page.length - payloadLength));
const jsLength = raw[0] | raw[1] << 8 | raw[2] << 16;
const js = raw.subarray(3, 3 + jsLength), pageWasm = raw.subarray(3 + jsLength);
const head = text.slice(0, page.length - payloadLength);
const pack = (script) => {
  const body = Buffer.concat([Buffer.from([script.length & 255, script.length >> 8 & 255, script.length >> 16]), script, pageWasm]);
  const packed = deflateRawSync(body, {level: 9, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY}).length;
  return head.replace(`slice(-${payloadLength})`, `slice(-${packed})`).length + packed;
};
const runtime = buildSync({stdin: {contents: readFileSync(join(root, 'tools/gpu-materials/runtime.js'), 'utf8')}, minify: true, write: false, target: 'es2022'})
  .outputFiles[0].text;
report.size.page = page.length;
for (const v of [...new Set([...timeVariants, ...variants])]) {
  const s = shadersFor(v, 512);
  const shaders = [s.vertex, s.pass1, s.pass2, s.means, s.reduce].filter(Boolean).map(minGlsl);
  const added = Buffer.from(';' + runtime + JSON.stringify(shaders.slice(0, s.pass2 ? 3 : 2)));
  const withMeans = Buffer.from(';' + runtime + JSON.stringify(shaders));
  report.size[v] = {'shader bytes (minified)': shaders.slice(0, s.pass2 ? 3 : 2).join('').length,
    'page delta': pack(Buffer.concat([js, added])) - page.length,
    'page delta with GPU means': pack(Buffer.concat([js, withMeans])) - page.length};
}
// Build-time means: six float32 per supported size.
report.size['build-time means (3 sizes)'] = {'page delta': pack(Buffer.concat([js, Buffer.from(';' + JSON.stringify(sizes.map(s => report.means[s]?.rust ?? [])))])) - page.length};

// ---------------------------------------------------------------- report
const table = (head, rows) => {
  const width = head.map((_, c) => Math.max(...[head, ...rows].map(r => String(r[c] ?? '').length)));
  return [head, ...rows].map(r => r.map((v, c) => String(v ?? '').padEnd(width[c])).join('  ')).join('\n');
};
const fmt = (x, d = 1) => x == null ? '' : typeof x == 'number' ? x.toFixed(d) : x;
console.log(`${tools.commit}, ${tools.rustc}, node ${tools.node}, ${tools.browser}, ${tools.renderer}`);
console.log(`extensions: ${tools.extensions.join(' ')}; anisotropy ${tools.anisotropy}`);
console.log('\nCompiler (float32 JS emulation against Rust)');
console.log(table(['side', 'albedo bytes', 'normal bytes', 'means'], sizes.map(s => [s, report.compiler[s]['albedo bytes differing'],
  report.compiler[s]['normal bytes differing'], report.compiler[s]['means bit-identical'] ? 'bit-identical' : 'differ'])));
console.log('\nGPU against Rust, layer 0: texels differing at level 0 (edge texels), max |byte error| per channel R,G,B,A, mean |error|');
const rows = [];
for (const side of sizes) for (const v of variants) {
  const r = report.correctness[side][v];
  if (!r.generate.ok) {
    rows.push([side, v, 'failed: ' + r.generate.stage + ' ' + r.generate.error]);
    continue;
  }
  const l0 = r.compare.levels[0];
  const ch = (s) => `${s.texels} (${s.edgeTexels}) max ${s.channels.map(c => c.max).join(',')} mean ${s.channels.map(c => c.mean.toExponential(1)).join(',')}`;
  const mips = r.compare.levels.slice(1).reduce((s, l) => s + l.albedo.texels + l.normals.texels, 0);
  const views = Object.values(r.views).reduce((s, x) => s + x.texels, 0);
  rows.push([side, v, ch(l0.albedo), ch(l0.normals), mips, views, r.compare.otherLayersMismatched, r.generate.passes, r.generate.transientBytes,
    r.generate.stateChanged.length ? 'changed: ' + r.generate.stateChanged.join(',') : 'restored', r.generate.unreleased]);
}
console.log(table(['side', 'variant', 'albedo', 'normals', 'mip texels', 'view pixels', 'other layers', 'passes', 'transient bytes', 'GL state', 'unreleased'], rows));
console.log('\nMeans of layer 0 (diffuse r,g,b, emitted r,g,b): Rust float32, exact double, GPU tree sum');
for (const side of sizes) {
  const m = report.means[side];
  console.log(`${side}²  Rust  ${m.rust.map(x => x.toPrecision(7)).join(' ')}`);
  console.log(`${side}²  exact ${m.exact.map(x => x.toPrecision(7)).join(' ')}`);
  for (const [k, g] of Object.entries(m)) {
    if (!g?.ok) continue;
    const rel = g.mean.map((x, i) => m.rust[i] ? Math.abs(x - m.rust[i]) / m.rust[i] : Math.abs(x));
    console.log(`${side}²  ${k} ${g.mean.map(x => x.toPrecision(7)).join(' ')}  max rel. difference to Rust ${Math.max(...rel).toExponential(2)}; ` +
      `${g.passes} passes, ${Math.round(g.transientBytes / 1024)} KiB, readback stall ${g.times['readback stall'].toFixed(2)} ms, total ${g.times.total.toFixed(1)} ms`);
  }
}
console.log('\nFaults (at ' + sizes[0] + '²)');
for (const [name, r] of Object.entries(report.faults)) {
  console.log(`  ${name}: ${r.result.ok ? 'NOT DETECTED' : `${r.result.stage}: ${r.result.error}`}; GL state ${r.result.stateChanged.length ? 'changed' : 'restored'}, ` +
    `${r.result.unreleased} objects left; ${r.recover ? `context restored in ${r.recover.ms.toFixed(1)} ms; ` : ''}` +
    `Rust path error ${r['rust path GL error']}, ${r['after recovery: layer 0 texels differing (all levels)']} texels differ; GPU afterwards: ${r['GPU path afterwards'] ?? 'not retried'}`);
}
if (timing) {
  for (const side of sizes) {
    console.log(`\n${side}² timing, ms from t0: median [min, max] (n). Cold = first page of a fresh browser, warm = reloads, repeat = same instance and context`);
    const t = report.timing[side];
    const keys = [...new Set(Object.values(t).flatMap(p => Object.keys(p.cold)))];
    const r2 = [];
    for (const kind of ['cold', 'warm', 'repeat']) for (const k of keys) {
      r2.push([kind, k, ...Object.keys(t).map(p => {
        const s = t[p][kind][k];
        return s ? `${fmt(s.median)} [${fmt(s.min)}, ${fmt(s.max)}] (${s.n})` : '';
      })]);
    }
    console.log(table(['', 'stage', ...Object.keys(t)], r2.filter(r => r.slice(2).some(Boolean))));
    for (const [p, s] of Object.entries(t)) if (s.failures.length) console.log(`  ${p} failures: ${s.failures.join('; ')}`);
  }
}
console.log('\nPacked size (bytes added to dist/index.html of ' + report.size.page + ')');
console.log(table(['variant', 'shader bytes', 'page delta', 'with GPU means'], Object.entries(report.size).filter(([k]) => k != 'page')
  .map(([k, s]) => [k, s['shader bytes (minified)'] ?? '', s['page delta'], s['page delta with GPU means'] ?? ''])));
if (jsonPath) writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n');
