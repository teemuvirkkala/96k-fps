// The room's detail tile drawn on the GPU (#385): bytes, size, time and the page around it.
//
//   npm run bench:gpu-detail -- [--only size,parity,time,pages,start] [--runs 5] [--reloads 5]
//                               [--sizes 256,512,1024] [--variants upload,height] [--no-build]
//                               [--json report.json] [--android [--port 8000]]
//
// Compares Rust's tile (Materials::detail_tile) with two ways to draw it, which
// `node tools/build.mjs --gpu-detail` builds from src/applications/game/gpu-detail.js:
//   upload  Rust makes the heights, and a fragment shader their slopes;
//   height  shaders make the heights too: the noise in a triangle, the pits as points.
// The sections. The last two are timings: run nothing else on the machine meanwhile.
//   size    the page with Rust's tile as a fallback, and without it, against dist/index.html
//   parity  every byte of the tile and its mips against Rust's, five times over. height-native
//           leaves the shader's roundings to the GPU, to see what the exact ones buy
//   pages   the packed pages on a desktop and a Pixel 7 with a clock that stands still: their
//           tile, pictures against the game's, and faults that must bring Rust's tile back
//   time    the tile alone, in fresh browsers and in reloads, the order alternating
//   start   the packed pages with each texture setting: their own timings and the first frame
// Nothing here reaches dist/index.html. Without --no-build it builds that page and the others.
//
// --android drives Chrome on a phone, as tools/gpu-deck.mjs does: connect one, run
// `adb reverse tcp:8000 tcp:8000` and keep its screen on. "Fresh" is then a new context.
import {strict as assert} from 'node:assert';
import {execFile, execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {arch, cpus, release, type} from 'node:os';
import {promisify} from 'node:util';
import {buildSync} from 'esbuild';
import {BUDGET} from './budget.mjs';
import {formatComparison, readBaseline, readCurrentReport} from './compare-size.mjs';
import {breakDetail, holdClock, timeStart} from './gpu-detail/watch.js';
import {OPTIMIZE, STRIP} from './wasm.mjs';

const root = new URL('..', import.meta.url).pathname;
process.chdir(root);
const has = (name) => process.argv.includes(name);
const arg = (name, fallback) => has(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const only = arg('--only', 'size,parity,pages,time,start').split(',');
const runs = Number(arg('--runs', 5)), reloads = Number(arg('--reloads', 5));
const sizes = arg('--sizes', '256,512,1024').split(',').map(Number);
const variants = arg('--variants', 'upload,height').split(',');
const json = arg('--json'), android = has('--android'), port = Number(arg('--port', android ? 8000 : 0));
const out = 'dist/shots/gpu-detail/';
const MODE = {rust: 0, upload: 1, height: 2, 'height-native': 2};
const run = promisify(execFile), git = (...a) => execFileSync('git', a, {encoding: 'utf8'}).trim();

// ---------------------------------------------------------------- builds
const bench = 'target/gpu-detail/bench/', benchWasm = bench + 'game.opt.wasm';
async function build() {
  const page = (...options) => run('node', ['tools/build.mjs', ...options]);
  const alone = async () => {
    await run('cargo', ['build', '--release', '--locked', '--quiet', '--features', 'bench,detail-heights,detail-fallback', '--target-dir', bench]);
    await run('node_modules/.bin/wasm-opt', [...OPTIMIZE, ...STRIP, bench + 'wasm32-unknown-unknown/release/game.wasm', '-o', benchWasm]);
  };
  await Promise.all([page(), alone(), ...variants.flatMap((v) => [page('--gpu-detail', v), page('--gpu-detail', v, '--no-fallback')])]);
}
if (!has('--no-build')) await build();

const report = {
  commit: git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', '--untracked-files=no') ? '+dirty' : ''),
  rustc: execFileSync('rustc', ['--version'], {encoding: 'utf8'}).trim(), node: process.version,
  os: `${type()} ${release()} ${arch()}`, cpu: `${cpus().length} x ${cpus()[0].model}`, command: ['node', 'tools/gpu-detail.mjs', ...process.argv.slice(2)].join(' '),
};
const print = (title, head, rows) => {
  const width = head.map((_, c) => Math.max(...[head, ...rows].map((r) => String(r[c] ?? '').length)));
  console.log('\n' + title + '\n' + [head, ...rows].map((r) => r.map((v, c) => String(v ?? '').padEnd(width[c])).join('  ').trimEnd()).join('\n'));
};
const summary = (values) => {
  const v = values.filter((x) => x != null).sort((a, b) => a - b);
  return v.length ? {median: v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2, min: v[0], max: v.at(-1), n: v.length} : null;
};
const summaries = (samples) => Object.fromEntries([...new Set(samples.flatMap(Object.keys))].map((key) => [key, summary(samples.map((s) => s[key]))]));
const show = (s, digits) => s ? `${s.median.toFixed(digits)} [${s.min.toFixed(digits)}, ${s.max.toFixed(digits)}]` : '-';

// ---------------------------------------------------------------- size
const signed = (n) => n > 0 ? '+' + n : String(n);
if (only.includes('size')) {
  const baseline = readBaseline('dist/size.json');
  report.size = {baseline: baseline.htmlBytes};
  const rows = [['rust', baseline.htmlBytes, '', BUDGET - baseline.htmlBytes]];
  for (const v of variants) for (const folder of [v, v + '-alone']) {
    const current = readCurrentReport(`dist/gpu-detail/${folder}/size.json`, `dist/gpu-detail/${folder}/index.html`);
    const packed = (part) => signed(current.components[part].packed - baseline.components[part].packed);
    report.size[folder] = {html: current.htmlBytes, delta: current.htmlBytes - baseline.htmlBytes, headroom: BUDGET - current.htmlBytes, components: current.components};
    rows.push([folder == v ? v : v + ', no fallback', current.htmlBytes, signed(report.size[folder].delta), BUDGET - current.htmlBytes, packed('JS + shaders'), packed('wasm')]);
    if (folder == v) console.log(`\n${v}:\n` + formatComparison(baseline, current));
  }
  print('Size of the page in bytes, limit ' + BUDGET, ['page', 'index.html', 'change', 'headroom', 'JS + shaders packed', 'wasm packed'], rows);
}

// ---------------------------------------------------------------- browser
const {chromium, devices, _android} = createRequire(import.meta.url)('playwright');
const {server} = await import('./serve.mjs');
await new Promise((r) => server.listen(port, '127.0.0.1', r));
const base = `http://localhost:${server.address().port}/`, address = {rust: '', upload: 'gpu-detail/upload/index.html', height: 'gpu-detail/height/index.html'};
let device;
async function launch() {
  if (!android) {
    const browser = await chromium.launch({args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
    report.browser = 'headless Chromium ' + browser.version();
    return browser;
  }
  [device] = device ? [device] : await _android.devices();
  if (!device) throw Error('No Android device: check adb devices');
  report.device ??= device.model() + ', Android ' + String(await device.shell('getprop ro.build.version.release')).trim();
  const context = await device.launchBrowser();
  report.browser = 'Chrome on ' + report.device;
  return {newPage: () => context.newPage(), close: () => context.close()};
}
const failures = [];
const open = async (browser, options) => {
  const page = await browser.newPage(android ? undefined : options);
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => failures.push('page error: ' + e.message));
  return page;
};

const {outputFiles: [bundle]} = buildSync({entryPoints: ['tools/gpu-detail/tile.js'], bundle: true, write: false, format: 'iife', target: 'es2022'});
const scripts = [readFileSync('tools/gpu-materials/runtime.js', 'utf8'), bundle.text];
const wasm = only.some((s) => ['parity', 'time'].includes(s)) && readFileSync(benchWasm).toString('base64');
// The packed shaders of a variant's page. native: without what makes detail.glsl exact.
function request(v) {
  if (v == 'rust') return {wasm, mode: 0, shaders: {}};
  const native = v == 'height-native', files = JSON.parse(readFileSync(`target/gpu-detail/${v.split('-')[0]}/shaders.json`, 'utf8'))[native ? 'plain' : 'small'];
  const shaders = {PV: files['post.vert'], EF: files['detail.frag'], DV: files['detail.vert'], HF: files['detail-height.frag']};
  if (native) for (const name of ['DV', 'HF']) for (const [from, to] of [
    ['uintBitsToFloat(floatBitsToUint(a*b)^ Z)', 'a*b'], ['(float(x>>16)*65536.+float(x&65535u))', '(float(x))'],
  ]) {
    assert.equal(shaders[name].split(from).length, 2, `${name} has ${from}`);
    shaders[name] = shaders[name].replace(from, to);
  }
  return {wasm, mode: MODE[v], shaders};
}
// An empty page of the same origin, with the tile's code.
async function tilePage(browser) {
  const page = await open(browser);
  for (const content of scripts) await page.addInitScript({content});
  await page.goto(base + 'size.json');
  return page;
}

try {
  if (only.includes('parity')) {
    report.parity = {};
    const browser = await launch();
    for (const v of [...variants, ...variants.includes('height') ? ['height-native'] : []]) {
      const page = await tilePage(browser);
      const {renderer, vendor, extensions, userAgent, ...result} = await page.evaluate(([r, n]) => tile.parity(r, n), [request(v), 5]);
      Object.assign(report, {renderer, vendor, extensions, userAgent});
      report.parity[v] = result;
      if (result.error) failures.push(`${v}: GL error ${result.error}`);
      await page.close();
    }
    await browser.close();
    print(`Bytes of the 256² tile against Rust, ${report.browser}, ${report.renderer}`,
        ['variant', 'texels that differ', 'on an edge', 'bytes', 'largest error', 'bytes of mips', 'same each time', 'GL state left changed'],
        Object.entries(report.parity).map(([v, r]) => [v, r.tile.texels, r.tile.edge, r.tile.bytes, r.tile.max, r.mips, r.stable ? `yes, ${r.times}` : 'NO', r.changed.join(' ')]));
  }

  if (only.includes('pages')) {
    report.pages = {};
    mkdirSync(out, {recursive: true});
    const views = android ? {phone: {}} : {desktop: {viewport: {width: 1280, height: 720}}, phone: {...devices['Pixel 7 landscape']}};
    // Two of the game itself: if those differ, the pictures say nothing.
    const cases = [['rust'], ['rust'], ['rust', 'flat'], ...variants.map((v) => [v]),
      ...variants.flatMap((v) => ['compile', 'framebuffer', ...v == 'height' ? ['format'] : []].map((fault) => [v, fault]))];
    const visit = async (browser, name, options, [v, fault], index) => {
      const page = await open(browser, options);
      await page.addInitScript(`(${holdClock})(${JSON.stringify(String(breakDetail))}, ${JSON.stringify(fault ?? null)})`);
      await page.goto(base + address[v]);
      await page.waitForFunction(() => waiting(), null, {polling: 50}); // by a timer: the page's frames stand still
      if (name == 'phone') await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent == 'Resume').click());
      const detail = await page.evaluate(() => readDetail()), fellBack = await page.evaluate(() => fellBack);
      const pictures = {};
      if (!fault || fault == 'flat') {
        pictures.start = await page.evaluate(() => step(2));
        // Look at the floor ahead and to the left, then walk.
        pictures.floor = await page.evaluate(() => {
          const touch = (type, id, x, y) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type,
              {pointerType: 'touch', pointerId: id, clientX: x * innerWidth, clientY: y * innerHeight}));
          touch('pointerdown', 1, .9, .4);
          for (let i = 1; i <= 10; i++) touch('pointermove', 1, .9 - i * .01, .4 + i * .03);
          touch('pointerup', 1, .8, .7);
          touch('pointerdown', 2, .2, .7);
          touch('pointermove', 2, .2, .2);
          return step(4, 200);
        });
        for (const [view, {png}] of Object.entries(pictures)) writeFileSync(`${out}${name}-${view}-${index == 1 ? 'again' : fault ?? v}.png`, Buffer.from(png, 'base64'));
      }
      await page.close();
      return {detail, fellBack, pictures: Object.fromEntries(Object.entries(pictures).map(([view, {png, ...rest}]) => [view, rest]))};
    };
    // Nothing is timed here, so the two devices go side by side.
    const visited = await Promise.all(Object.entries(views).map(async ([name, options]) => {
      const browser = await launch(), results = [];
      for (const [i, c] of cases.entries()) results.push(await visit(browser, name, options, c, i));
      await browser.close();
      return [name, results];
    }));
    for (const [name, results] of visited) {
      const [game] = results;
      report.pages[name] = results.slice(1).map((r, i) => {
        const [v, fault] = cases[i + 1], same = (view) => r.pictures[view] && r.pictures[view].hash == game.pictures[view].hash;
        return {page: v, fault, 'fell back': r.fellBack, 'tile is Rust\'s': r.detail == game.detail, start: same('start'), floor: same('floor'), error: Math.max(0, ...Object.values(r.pictures).map((p) => p.error))};
      });
      for (const r of report.pages[name]) {
        if (r.error) failures.push(`${name} ${r.page}: GL error ${r.error}`);
        if (r.fault == 'flat' ? r["tile is Rust's"] || r.start || r.floor : r['fell back'] != !!r.fault || r.fault && !r["tile is Rust's"])
          failures.push(`${name} ${r.page}: ${r.fault == 'flat' ? 'the pictures do not show the tile' : 'the wrong tile after a fault in ' + r.fault}`);
      }
      if (Math.min(...Object.values(game.pictures).map((p) => p.colours)) < 1000) failures.push(name + ': the pictures are blank');
      print(`The packed page as a ${name} against the game's`, ['page', 'fault', 'fell back', "tile and mips are Rust's", 'same picture at the start', 'and at the floor'],
          report.pages[name].map((r) => [r.page, r.fault, r['fell back'] ? 'yes' : 'no', r["tile is Rust's"] ? 'yes' : 'NO', ...['start', 'floor'].map((k) => r[k] == null ? '' : r[k] ? 'yes' : 'NO')]));
    }
  }

  // Rounds in both orders, each in a fresh browser, whose reloads are the warm runs.
  const rounds = async (names, visit) => {
    const samples = Object.fromEntries(names.map((name) => [name, {cold: [], warm: [], repeat: []}]));
    for (let r = 0; r < runs; r++) for (const name of r % 2 ? [...names].reverse() : names) {
      const browser = await launch();
      await visit(browser, name, samples[name]);
      await browser.close();
    }
    return Object.fromEntries(names.map((name) => [name, Object.fromEntries(Object.entries(samples[name]).filter(([, s]) => s.length).map(([kind, s]) => [kind, summaries(s)]))]));
  };
  const timings = (title, result, digits) => {
    const names = Object.keys(result), rows = [];
    for (const kind of ['cold', 'warm', 'repeat']) for (const stage of new Set(names.flatMap((n) => Object.keys(result[n][kind] ?? {}))))
      rows.push([kind, stage, ...names.map((n) => show(result[n][kind][stage], digits))]);
    print(title + '. Milliseconds: median [least, most]', ['', '', ...names], rows);
  };

  if (only.includes('time')) {
    report.time = await rounds(['rust', ...variants], async (browser, v, samples) => {
      const page = await tilePage(browser), r = request(v);
      for (let k = 0; k <= reloads; k++) {
        if (k) await page.reload();
        const {first, repeat} = await page.evaluate((r) => tile.time(r, 3), r);
        samples[k ? 'warm' : 'cold'].push(first);
        if (!k) samples.repeat.push(...repeat);
      }
    });
    timings(`The tile alone, ${runs} fresh browsers (cold), ${reloads} reloads of each (warm), 3 more in the page of a cold run (repeat)`, report.time, 2);
  }

  if (only.includes('start')) {
    report.start = {};
    for (const side of sizes) {
      report.start[side] = await rounds(['rust', ...variants], async (browser, v, samples) => {
        const page = await open(browser, {viewport: {width: 1280, height: 720}});
        await page.addInitScript(`(${timeStart})(${side})`);
        for (let k = 0; k < 2; k++) {
          if (k) await page.goto('about:blank'); // so that the clock starts after the old page is gone
          await page.goto(base + address[v]);
          samples[k ? 'warm' : 'cold'].push(await page.evaluate(() => started));
        }
      });
      timings(`The packed page with ${side}² textures, ${runs} fresh browsers (cold) and once more in each (warm)`, report.start[side], 0);
    }
  }
} finally {
  server.close();
  await device?.close();
}
report.failures = failures;
if (json) writeFileSync(json, JSON.stringify(report, null, 1) + '\n');
if (failures.length) {
  console.error('\n' + failures.join('\n'));
  process.exitCode = 1;
}
