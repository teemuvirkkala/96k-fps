// Compares cubic magnification of the material maps (ADR-0055) with plain
// bilinear (#bilinear) on close views, at 512² maps on the diagnostics build.
// Writes dist/shots/cubic/<view>-<cubic|bilinear>.png and crops, and prints
// the mean difference and the mean absolute luma gradient (texel-grid edges)
// in each crop. Needs Playwright.
import {execFileSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {server} from './serve.mjs';
import {install, layout} from './capture.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
const out = 'dist/shots/cubic';
mkdirSync(out, {recursive: true});
// (x, z, yaw, pitch); the eye is at 1.65 m. The +X wall is at x = 6.
const views = {
  'wall-0.5m': [5.5, 2, Math.PI / 2, 0],
  'wall-1m': [5, 2, Math.PI / 2, 0],
  'wall-slant': [5.3, 2, Math.PI / 2 + .7, -.1],
  deck: [0, 10, 0, -1.2],
};
const crop = [440, 200, 400, 320];

execFileSync(process.execPath, ['tools/build.mjs', '--diagnostics'], {stdio: 'inherit'});
const browser = await chromium.launch({args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port + '/';

const stats = (page, a, b, [x, y, w, h]) => page.evaluate(async ({a, b, x, y, w, h}) => {
  const read = async (s) => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
    const ctx = new OffscreenCanvas(w, h).getContext('2d');
    ctx.drawImage(bitmap, -x, -y);
    return ctx.getImageData(0, 0, w, h).data;
  };
  const luma = (p, i) => .2126 * p[i] + .7152 * p[i + 1] + .0722 * p[i + 2];
  const grad = (p) => {
    let s = 0;
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
      const k = 4 * (j * w + i);
      s += Math.abs(luma(p, k + 4) - luma(p, k)) + Math.abs(luma(p, k + 4 * w) - luma(p, k));
    }
    return s / ((w - 1) * (h - 1));
  };
  const [p, q] = [await read(a), await read(b)];
  let sum = 0;
  for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) sum += Math.abs(p[i + c] - q[i + c]);
  return {difference: sum / (p.length * .75), gradientBilinear: grad(p), gradientCubic: grad(q)};
}, {a, b, x, y, w, h});

const images = {};
try {
  for (const variant of ['bilinear', 'cubic']) {
    const page = await browser.newPage({viewport: {width: 1280, height: 720}, deviceScaleFactor: 1});
    page.on('pageerror', error => { console.error(variant, error); process.exitCode = 1; });
    await page.addInitScript(install, {layout, mode: 'baseline', side: 512, scale: 1, exportMaps: false});
    await page.goto(base + 'diagnostics/index.html' + (variant == 'bilinear' ? '#bilinear' : ''));
    await page.waitForFunction(() => {
      const status = document.querySelector('#h').textContent;
      if (status != 'loading') throw Error(status);
      return !!capture.draw;
    });
    for (const [view, pose] of Object.entries(views)) {
      const {images: {full}} = await page.evaluate(args => capture.draw(args), {view: pose, crop});
      writeFileSync(`${out}/${view}-${variant}.png`, Buffer.from(full, 'base64'));
      (images[view] ??= {})[variant] = full;
    }
    if (variant == 'cubic') for (const view in views)
      console.log(view, JSON.stringify(await stats(page, images[view].bilinear, images[view].cubic, crop)));
    await page.close();
  }
} finally {
  server.close();
  await browser.close();
}
