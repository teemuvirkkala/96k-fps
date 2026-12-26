// Compares ways to produce the 512² and 1024² material layers off the live
// game (#169, ADR-0056) in headless Chromium, with a simulated consumer that
// acknowledges each layer one frame after it arrives, as the page's uploads
// do. Each run is a fresh browser context on a bare page (no WebGL), so the
// numbers isolate the producer:
//
//   sync-init    init(side) once on the main thread (direct loading)
//   sync-layer   generate_layer for one layer per frame on the main thread
//   init-worker  one worker calling init(side), then copying layer spans
//                (the producer of 0.31.0-alpha, ADR-0044)
//   1 worker     one worker calling generate_layer (this version)
//   2 workers    two generate_layer workers with disjoint layer queues
//
// Reports medians and ranges of wall time to the last layer, worker startup
// (construction to instance), per-layer transfer (post to receipt), the
// producer's peak memory, main-thread long tasks, input delay of real mouse
// events sent during the job, and p95 and worst frame intervals. Software
// rendering is not involved, but absolute times still only compare runs on
// one machine; measure phones on real hardware. Nothing here is in the page.
//
//   node tools/worker-bench.mjs [--runs 5] [--sizes 256,512,1024] [--json path]
import {createRequire} from 'node:module';
import {readFileSync, writeFileSync} from 'node:fs';
import {server} from './serve.mjs';
import {LAYERS, produce} from '../src/modules/materials/refine.js';

const {chromium} = createRequire(import.meta.url)('playwright');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};
const runs = Number(arg('--runs', 5));
const sizes = arg('--sizes', '256,512,1024').split(',').map(Number);
const json = arg('--json', null);
const MODES = ['sync-init', 'sync-layer', 'init-worker', '1 worker', '2 workers'];
const root = new URL('..', import.meta.url).pathname;
readFileSync(root + 'dist/game.wasm'); // Fail early without a build.

// The worker body of 0.31.0-alpha: a whole init(side) in the worker.
function produceInit(self) {
  let e, made, ptrs;
  self.onmessage = ({data: d}) => {
    if (d.module) {
      e = new WebAssembly.Instance(d.module).exports;
      ptrs = d.ptrs;
      return;
    }
    const {job, side, layer} = d;
    try {
      if (made != side && !e.init(side)) throw 'allocation';
      made = side;
      const n = 4 * side * side, M = e.memory.buffer,
          [albedo, normals] = ptrs.map(p => M.slice(e.ptr(p) + layer * n, e.ptr(p) + layer * n + n));
      self.postMessage({job, side, layer, albedo, normals}, [albedo, normals]);
    } catch (x) {
      self.postMessage({job, side, layer, error: '' + x});
    }
  };
}

// Measurement prefix inside each worker: when the instance exists, and the
// post time and memory size of each reply.
function probe(self) {
  const Instance = WebAssembly.Instance, post = self.postMessage.bind(self);
  let e;
  WebAssembly.Instance = function (m) {
    const i = new Instance(m);
    e = i.exports;
    post({ready: performance.timeOrigin + performance.now(), bytes: e.memory.buffer.byteLength});
    return i;
  };
  self.postMessage = (m, transfer) =>
    post({...m, posted: performance.timeOrigin + performance.now(), bytes: e.memory.buffer.byteLength}, transfer);
}

// Runs in the page: one job, resolved with its measurements.
async function job({mode, side, layers, sources}) {
  const module = await WebAssembly.compile(await (await fetch('game.wasm')).arrayBuffer());
  const clock = () => performance.timeOrigin + performance.now();
  const longTasks = [], delays = [], frames = [];
  new PerformanceObserver(list => list.getEntries().forEach(t => longTasks.push([t.startTime, t.duration])))
      .observe({type: 'longtask'});
  addEventListener('mousemove', ev => delays.push([ev.timeStamp, performance.now() - ev.timeStamp]));
  // Let the page settle, then signal Node to start sending input.
  await new Promise(r => setTimeout(r, 200));
  globalThis.inputOn = true;
  await new Promise(r => setTimeout(r, 100));
  const start = performance.now(), got = [], transfers = [], startups = [];
  let peak = 0, done;
  const finished = new Promise(r => done = r);
  const frame = t => {
    frames.push(t);
    if (!finished.settled) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const ptrs = [0, 1], n = 4 * side * side;
  const receive = m => {
    if (m.albedo.byteLength != n || m.normals.byteLength != n) throw new Error('bad reply');
    got.push(m.layer);
    if (got.length == layers.length) finished.settled = true, done(performance.now());
  };
  if (mode.startsWith('sync')) {
    const e = new WebAssembly.Instance(module).exports;
    const M = () => e.memory.buffer;
    if (mode == 'sync-init') {
      await new Promise(r => requestAnimationFrame(r));
      if (!e.init(side)) throw new Error('init');
      peak = M().byteLength;
      for (const layer of layers) receive({layer, albedo: M().slice(e.ptr(0) + layer * n, e.ptr(0) + layer * n + n),
        normals: M().slice(e.ptr(1) + layer * n, e.ptr(1) + layer * n + n)});
    } else {
      for (const layer of layers) {
        await new Promise(r => requestAnimationFrame(r));
        if (e.generate_layer(side, layer) != n) throw new Error('generate_layer');
        peak = Math.max(peak, M().byteLength);
        receive({layer, albedo: M().slice(e.ptr(0), e.ptr(0) + n), normals: M().slice(e.ptr(1), e.ptr(1) + n)});
      }
    }
  } else {
    const count = mode == '2 workers' ? 2 : 1, body = mode == 'init-worker' ? sources.init : sources.layer;
    const url = URL.createObjectURL(new Blob(['(' + sources.probe + ')(self);(' + body + ')(self)']));
    const bytes = [];
    for (let k = 0; k < count; k++) {
      const created = clock(), w = new Worker(url), queue = layers.filter((_, i) => i % count == k);
      bytes[k] = 0;
      w.onmessage = ({data: m}) => {
        bytes[k] = Math.max(bytes[k], m.bytes);
        if (m.ready) return startups.push(m.ready - created);
        if (m.error) throw new Error(m.error);
        transfers.push(clock() - m.posted);
        receive(m);
        // The consumer uploads on the next frame, then asks for more.
        requestAnimationFrame(() => queue.length ? w.postMessage({job: 1, side, layer: queue.shift()}) : w.terminate());
      };
      w.postMessage({module, ptrs});
      w.postMessage({job: 1, side, layer: queue.shift()});
    }
    await finished;
    URL.revokeObjectURL(url);
    peak = bytes.reduce((a, b) => a + b, 0);
  }
  const end = await finished;
  globalThis.inputOn = false;
  await new Promise(r => setTimeout(r, 100));
  const during = ([t]) => t >= start && t <= end;
  const intervals = frames.filter(t => t >= start && t <= end).map((t, i, a) => t - a[i - 1]).slice(1);
  return {wall: end - start, startup: Math.max(0, ...startups), transfer: transfers, peak,
    longTasks: longTasks.filter(during).map(t => t[1]), delays: delays.filter(during).map(d => d[1]), intervals};
}

const sources = {probe: String(probe), init: String(produceInit), layer: String(produce)};
await new Promise(r => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch();
const version = browser.version();
const results = [];
for (const side of sizes) for (let run = 0; run < runs; run++) for (const mode of MODES) {
  const context = await browser.newContext({viewport: {width: 800, height: 600}});
  const page = await context.newPage();
  page.setDefaultTimeout(300000);
  await page.route(base + 'bench', r => r.fulfill({contentType: 'text/html', body: '<!doctype html><body>'}));
  await page.goto(base + 'bench');
  const running = page.evaluate(job, {mode, side, layers: LAYERS, sources});
  // Real input from outside the page: a mouse move every 10 ms.
  let x = 0;
  const input = (async () => {
    while (!await page.evaluate(() => globalThis.inputOn).catch(() => true));
    while (await page.evaluate(() => globalThis.inputOn).catch(() => false)) await page.mouse.move(100 + (x++ % 400), 300);
  })();
  const r = await running;
  await input;
  results.push({side, run, mode, ...r});
  await context.close();
}
await browser.close();
server.close();

const sorted = xs => [...xs].sort((a, b) => a - b);
const median = xs => xs.length ? sorted(xs)[xs.length >> 1] : NaN;
const p95 = xs => xs.length ? sorted(xs)[Math.min(xs.length - 1, Math.floor(xs.length * .95))] : NaN;
const cell = (xs, f = Math.round) => {
  xs = xs.filter(Number.isFinite);
  return xs.length ? `${f(median(xs))} (${f(Math.min(...xs))}–${f(Math.max(...xs))})` : '-';
};
const mib = x => (x / 2 ** 20).toFixed(1);
console.log(`Chromium ${version}, ${runs} fresh contexts per mode and side; median (range), ms unless noted.\n`);
const heads = ['side', 'mode', 'wall', 'startup', 'transfer/layer', 'peak MiB', 'long tasks', 'longest task',
  'input delay p95', 'worst input', 'frame p95', 'worst frame'];
console.log('| ' + heads.join(' | ') + ' |\n|' + heads.map(() => '---').join('|') + '|');
for (const side of sizes) for (const mode of MODES) {
  const rs = results.filter(r => r.side == side && r.mode == mode), worker = !mode.startsWith('sync');
  console.log('| ' + [side, mode, cell(rs.map(r => r.wall)), worker ? cell(rs.map(r => r.startup)) : '-',
    worker ? cell(rs.map(r => median(r.transfer)), x => x.toFixed(1)) : '-', cell(rs.map(r => r.peak), mib),
    cell(rs.map(r => r.longTasks.length)), cell(rs.map(r => Math.max(0, ...r.longTasks))),
    cell(rs.map(r => p95(r.delays))), cell(rs.map(r => r.delays.length ? Math.max(...r.delays) : NaN)), cell(rs.map(r => p95(r.intervals))), cell(rs.map(r => Math.max(0, ...r.intervals)))]
      .join(' | ') + ' |');
}
if (json) writeFileSync(json, JSON.stringify({version, results}, null, 2));
