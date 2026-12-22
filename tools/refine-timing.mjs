// Times progressive material maps (ADR-0044) in headless Chromium: for each
// saved side, fresh pages report the first frame, the swap and the frame
// intervals in between, plus WebGL errors. Instrumentation lives here, not in
// the packed page. Software WebGL makes absolute times meaningful only for
// comparing runs on the same machine; measure phones on real hardware.
//
// 2048² (ADR-0066) runs as on a device that reports 8 GB of memory.
//
//   node tools/refine-timing.mjs [runs] [--sizes 256,512,1024,2048] [--json path]
import {createRequire} from 'node:module';
import {writeFileSync} from 'node:fs';
import {server} from './serve.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
const runs = Number(process.argv[2]) || 3;
const jsonArg = process.argv.indexOf('--json'), sizesArg = process.argv.indexOf('--sizes');
const SIZES = sizesArg > 0 ? process.argv[sizesArg + 1].split(',').map(Number) : [256, 512, 1024, 2048];
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
const results = [];
const median = (xs) => xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1] : NaN;
const range = (xs) => xs.length ? Math.round(Math.min(...xs)) + '–' + Math.round(Math.max(...xs)) : '-';

for (const side of SIZES) {
  for (let run = 0; run < runs; run++) {
    const context = await browser.newContext({viewport: {width: 1280, height: 720}});
    const page = await context.newPage();
    page.setDefaultTimeout(180000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((side) => {
      localStorage.maps = side;
      Object.defineProperty(Navigator.prototype, 'deviceMemory', {get: () => 8});
      // Frame callback times, for intervals during refinement.
      const raf = requestAnimationFrame;
      globalThis.frameTimes = [];
      requestAnimationFrame = (f) => raf((t) => (frameTimes.push(t), f(t)));
    }, side);
    await page.goto(base);
    const text = await page.waitForFunction((side) => {
      const t = document.querySelector('dialog')?.textContent || '';
      return t.includes('Frame submitted at') && (side == 256 || /Textures \d+² (at|stay)/.test(t)) && t;
    }, side).then((h) => h.jsonValue());
    const glError = await page.evaluate(() => document.querySelector('canvas').getContext('webgl2').getError());
    const times = await page.evaluate(() => frameTimes);
    const number = (re) => Number(re.exec(text)?.[1] ?? NaN);
    const first = number(/Frame submitted at (\d+) ms/), swap = number(/Textures \d+² at (\d+) ms/);
    const during = times.filter((t) => t > first && t <= swap).map((t, i, a) => i ? t - a[i - 1] : NaN).slice(1)
        .sort((a, b) => a - b);
    results.push({side, run, ready: number(/Ready at (\d+) ms/), first, swap,
      generation: number(/generation (\d+) ms/), uploads: number(/uploads (\d+) ms/), mipmaps: number(/mipmaps (\d+) ms/),
      p95: during[Math.floor(during.length * .95)] ?? NaN, worst: during.at(-1) ?? NaN, frames: during.length,
      failed: /stay/.test(text) || errors.length > 0 || glError != 0, errors, glError, text});
    await context.close();
  }
}
await browser.close();
server.close();
const heads = ['first frame', 'to target', 'generation', 'uploads', 'mipmaps', 'p95 frame', 'worst frame'];
console.log('Median (range) in ms over ' + runs + ' fresh pages per side.');
console.log('side  ' + heads.map((h) => h.padEnd(18)).join('') + 'failures');
for (const side of SIZES) {
  const rows = results.filter((r) => r.side == side), ok = rows.filter((r) => !r.failed);
  const col = (k) => {
    const xs = ok.map((r) => r[k]).filter(Number.isFinite);
    return (xs.length ? Math.round(median(xs)) + ' (' + range(xs) + ')' : '-').padEnd(18);
  };
  console.log(String(side).padEnd(6) + col('first') + col('swap') + col('generation') + col('uploads') + col('mipmaps') +
      col('p95') + col('worst') + (rows.length - ok.length) + '/' + rows.length);
}
if (jsonArg > 0) writeFileSync(process.argv[jsonArg + 1], JSON.stringify(results, null, 2));
if (results.some((r) => r.failed)) process.exitCode = 1;
