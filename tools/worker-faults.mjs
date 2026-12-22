// Fault injection for the material worker (#169, ADR-0056) on the packed page
// in headless Chromium, served without cross-origin isolation headers. Each
// case loads a fresh page that saves 512, 1024 or 2048 maps, injects one fault and
// checks the outcome the pause menu reports, that frame callbacks continued,
// that at most one layer was outstanding, that the worker and its object URL
// were released and that no worker script was fetched. Instrumentation lives
// here, not in the page.
//
//   node tools/worker-faults.mjs [--only fault,...] [--shard 1/2] [--json path]
//
// --shard runs every second case, so CI can run the halves at the same time.
import {createRequire} from 'node:module';
import {readFileSync, writeFileSync} from 'node:fs';
import {server} from './serve.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
const jsonArg = process.argv.indexOf('--json');
// The page's short names for the Wasm exports (ADR-0071).
const names = JSON.parse(readFileSync(new URL('../target/exports.json', import.meta.url)));

// Runs in the page before its scripts. Workers built from the page's Blob get
// a prefix that can fail inside the worker.
function instrument({side, fault, memory = 8, names}) {
  localStorage.maps = side;
  // 2048² is only offered from 8 GB up (ADR-0066).
  Object.defineProperty(Navigator.prototype, 'deviceMemory', {get: () => memory});
  const log = globalThis.faultLog = {workers: 0, terminated: 0, urls: [], revoked: [], requests: 0, replies: 0,
    outstanding: 0, maxOutstanding: 0, frames: [], isolated: globalThis.crossOriginIsolated,
    shared: typeof SharedArrayBuffer, cancelledBusy: false};
  const raf = requestAnimationFrame;
  requestAnimationFrame = f => raf(t => (log.frames.push(t), f(t)));
  const {createObjectURL, revokeObjectURL} = URL;
  URL.createObjectURL = b => {
    if (fault == 'blob') throw new DOMException('blocked', 'SecurityError');
    const url = createObjectURL(b);
    log.urls.push(url);
    return url;
  };
  URL.revokeObjectURL = url => (log.revoked.push(url), revokeObjectURL(url));
  // Faults inside the worker, keyed by the layer they hit.
  const prefix = (fault, {generate_layer: generate, encode_layer: encode, memory}) => {
    const real = WebAssembly.Instance, post = self.postMessage.bind(self);
    if (fault == 'allocation') WebAssembly.Instance = function (m) {
      const {exports: e} = new real(m);
      return {exports: {...e, [generate]: (s, l) => l == 4 ? 0 : e[generate](s, l),
        [encode]: (s, l, etc) => l == 2 ? 0 : e[encode](s, l, etc), [memory]: e[memory]}};
    };
    // A long synchronous job: layer 2 keeps the worker busy for 60 s, far longer
    // than a slow machine delays the cancel. Terminating the worker ends it early.
    if (fault == 'cancel') WebAssembly.Instance = function (m) {
      const {exports: e} = new real(m);
      return {exports: {...e, [memory]: e[memory], [generate](s, l) {
        for (const end = Date.now() + (l == 2 ? 60000 : 0); Date.now() < end;);
        return e[generate](s, l);
      }}};
    };
    self.postMessage = (m, transfer) => {
      if (fault == 'crash' && m.layer == 3) return setTimeout(() => { throw new Error('crash'); });
      if (fault == 'malformed' && m.layer == 5) return post({...m, albedo: m.albedo.slice(1)});
      if (fault == 'malformed' && m.blocks && m.layer == 1) return post({...m, blocks: m.blocks.slice(16)});
      // A late reply of an older job and a duplicate of this one, copied
      // before the real reply transfers its buffers.
      const copy = job => m.albedo && {...m, job, albedo: m.albedo.slice(0), normals: m.normals.slice(0)};
      const extra = fault == 'stale' ? [copy(m.job - 1), copy(m.job)] : [];
      post(m, transfer);
      extra.forEach(x => x && post(x));
    };
  };
  const RealBlob = Blob;
  // The boot script inflates its payload through a Blob too: only the
  // worker source, a string, gets the prefix.
  globalThis.Blob = function (parts, options) {
    const source = typeof parts[0] == 'string' && parts[0].startsWith('(');
    return new RealBlob(source ? ['(' + prefix + ')(' + JSON.stringify(fault) + ',' + JSON.stringify(names) + ');', ...parts] : parts, options);
  };
  const RealWorker = Worker;
  globalThis.Worker = function (url, options) {
    if (fault == 'denied') throw new DOMException('denied', 'SecurityError');
    const w = new RealWorker(url, options);
    log.workers++;
    const seen = new Set();
    w.addEventListener('message', ({data}) => {
      const key = data?.job + '/' + data?.layer;
      if (data?.job === log.job && !seen.has(key)) seen.add(key), log.replies++, log.outstanding--;
    });
    const send = w.postMessage.bind(w);
    w.postMessage = m => {
      if (fault == 'clone' && m.module) throw new DOMException('clone', 'DataCloneError');
      if ('layer' in m) {
        log.requests++;
        log.job = m.job;
        log.maxOutstanding = Math.max(log.maxOutstanding, ++log.outstanding);
        // Cancel while the worker is generating a 1024² layer.
        if (fault == 'cancel' && m.layer == 2) setTimeout(() =>
          document.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(), 500);
      }
      send(m);
    };
    w.terminate = () => {
      // The page cancels with the layer still in the worker.
      log.cancelledBusy = log.outstanding > 0;
      log.terminated++;
      RealWorker.prototype.terminate.call(w);
    };
    return w;
  };
}

const only = process.argv.indexOf('--only');
const CASES = [
  {fault: 'none', side: 512, expect: /Textures 512² at \d+ ms/},
  {fault: 'none', side: 1024, expect: /Textures 1024² at \d+ ms/},
  {fault: 'stale', side: 512, expect: /Textures 512² at \d+ ms/},
  {fault: 'denied', side: 512, expect: /Textures stay 256² \(worker\)/, workers: 0},
  {fault: 'blob', side: 512, expect: /Textures stay 256² \(worker\)/, workers: 0},
  {fault: 'clone', side: 512, expect: /Textures stay 256² \(worker\)/},
  {fault: 'crash', side: 512, expect: /Textures stay 256² \(worker\)/},
  {fault: 'allocation', side: 1024, expect: /Textures stay 256² \(allocation\)/},
  {fault: 'malformed', side: 512, expect: /Textures stay 256² \(malformed\)/},
  {fault: 'none', side: 2048, expect: /Textures 2048² at \d+ ms: ETC2/},
  {fault: 'none', side: 2048, memory: 4, expect: /No 2048² textures.*Textures 1024² at \d+ ms/},
  {fault: 'allocation', side: 2048, expect: /Textures stay 256² \(allocation\)/},
  {fault: 'malformed', side: 2048, expect: /Textures stay 256² \(malformed\)/},
  {fault: 'cancel', side: 1024, expect: /Textures stay 256² \(context lost\)/},
];

if (only > 0) CASES.splice(0, CASES.length, ...CASES.filter(c => process.argv[only + 1].split(',').includes(c.fault)));
const shardArg = process.argv.indexOf('--shard');
if (shardArg > 0) {
  const [, part, parts] = /^(\d+)\/(\d+)$/.exec(process.argv[shardArg + 1]) || [];
  if (!(part >= 1 && +part <= +parts)) throw Error('Usage: --shard <part>/<parts>');
  CASES.splice(0, CASES.length, ...CASES.filter((_, i) => i % parts == part - 1));
}
await new Promise(r => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
const results = [];
for (const c of CASES) {
  const context = await browser.newContext({viewport: {width: 1280, height: 720}});
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  const requests = [], workerUrls = [], errors = [];
  page.on('request', r => requests.push(r.url()));
  page.on('worker', w => workerUrls.push(w.url()));
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(instrument, {...c, names});
  const response = await page.goto(base);
  const headers = response.headers();
  // Uploads wait while the menu is open: resume after the first frame.
  await page.waitForFunction(() => /Frame submitted/.test(document.querySelector('dialog')?.textContent));
  if (await page.evaluate(() => document.querySelector('dialog').open))
    await page.getByText('Resume', {exact: true}).click();
  const text = await page.waitForFunction(() => {
    const t = document.querySelector('dialog')?.textContent || '';
    return /Textures (\d+² at|stay)/.test(t) && t;
  }).then(h => h.jsonValue());
  // Frames keep coming after the job ends, and nothing more is requested.
  const after = await page.evaluate(() => faultLog.frames.length);
  await page.waitForTimeout(300);
  const log = await page.evaluate(() => ({...faultLog, frames: faultLog.frames.length}));
  const checks = {
    outcome: c.expect.test(text),
    'no isolation': !log.isolated && !headers['cross-origin-opener-policy'] && !headers['cross-origin-embedder-policy'],
    'frames continue': log.frames > after,
    'one outstanding layer': log.maxOutstanding <= 1,
    'workers started': log.workers == (c.workers ?? 1),
    'workers released': log.terminated == log.workers,
    'urls revoked': log.urls.every(u => log.revoked.includes(u)),
    // The worker script loads from the page's own Blob URL; nothing else.
    'no fetches but the page': requests.every(u => u == base || log.urls.includes(u)),
    'blob workers only': workerUrls.every(u => u.startsWith('blob:')),
    'no page errors': errors.length == 0,
    ...c.fault == 'cancel' ? {'cancelled while busy': log.cancelledBusy} : {},
  };
  const failed = Object.keys(checks).filter(k => !checks[k]);
  if (!checks['no fetches but the page']) failed.push(...new Set(requests.filter(u => u != base && !log.urls.includes(u))));
  results.push({...c, expect: String(c.expect), text: text.slice(text.lastIndexOf('Textures'), text.lastIndexOf('Resume')), log, requests, workerUrls,
    errors, failed});
  console.log(`${c.fault.padEnd(11)}${String(c.side).padEnd(6)}${failed.length ? 'FAIL ' + failed.join(', ') : 'ok'}  ` +
      `${log.requests} requests, ${log.frames} frames: ${text.slice(text.lastIndexOf('Textures'), text.lastIndexOf('Resume')).trim()}`);
  await context.close();
}
await browser.close();
server.close();
if (jsonArg > 0) writeFileSync(process.argv[jsonArg + 1], JSON.stringify(results, null, 2));
if (results.some(r => r.failed.length)) process.exitCode = 1;
