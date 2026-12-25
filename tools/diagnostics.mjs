import {strict as assert} from 'node:assert';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {server} from './serve.mjs';
import {install, layout} from './capture.mjs';
import {lampSizes} from './lamps.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
const views = {
  corridor: [0, 10, 0, 0],
  floor: [0, 10, 0, -.47],
  cargo: [-3.4, 7.72, 0, 0],
  wall: [5.5, 2, Math.PI / 2, 0],
};
const crops = {
  corridor: [332, 182, 616, 330],
  floor: [332, 380, 616, 330],
  cargo: [332, 300, 616, 330],
  wall: [332, 182, 616, 330],
};
const out = 'dist/shots/materials';
mkdirSync(out, {recursive: true});
const manifest = out + '/manifest.json';
rmSync(manifest, {force: true});
const git = (...args) => execFileSync('git', args, {encoding: 'utf8'}).trim();
const report = {revision: git('rev-parse', 'HEAD'), dirty: !!git('status', '--porcelain'),
  views, crops, runs: {}};

function save(folder, name, data, w, h) {
  const bytes = Buffer.from(data, 'base64');
  if (name.endsWith('.png')) {
    assert.equal(bytes.readUInt32BE(16), w, name);
    assert.equal(bytes.readUInt32BE(20), h, name);
  } else assert.equal(bytes.length, w * h * 4);
  mkdirSync(out + '/' + folder, {recursive: true});
  writeFileSync(out + '/' + folder + '/' + name, bytes);
  return createHash('sha256').update(bytes).digest('hex');
}

async function maps(page, side) {
  const folder = 'maps-' + side;
  const read = (layer, channel) => page.evaluate(args => capture.map(args), {layer, channel});
  save(folder, 'detail.png', await read(0, 'detail'), 256, 256);
  for (let layer = 0; layer < 10; layer++) {
    for (const channel of ['albedo', 'gloss', 'roughness', 'normal', 'metalness', 'emission', 'height', 'height-f32']) {
      const file = channel == 'height-f32' ? 'height.f32' : channel + '.png';
      save(folder, layer + '-' + file, await read(layer, channel), side, side);
    }
  }
}

async function run(browser, mode) {
  console.log(mode);
  const side = mode.startsWith('large') ? 1024 : 512, scale = mode == '2x' ? 2 : 1;
  const exportMaps = mode == 'baseline' || mode == 'large';
  if (exportMaps) execFileSync(process.execPath, ['tools/build.mjs', '--diagnostics',
    ...(side == 1024 ? ['--large'] : [])], {stdio: 'inherit'});
  const page = await browser.newPage({viewport: {width: 1280, height: 720}, deviceScaleFactor: scale});
  page.on('pageerror', error => console.error(mode, error));
  await page.addInitScript(install, {layout, mode, side, scale, exportMaps, lamps: lampSizes()});
  await page.goto('http://127.0.0.1:' + server.address().port + '/diagnostics/index.html');
  await page.waitForFunction(() => {
    const status = document.querySelector('#h').textContent;
    if (status != 'loading') throw Error(status);
    return !!capture.draw;
  });
  const hashes = {};
  for (const [name, view] of Object.entries(views)) {
    const crop = crops[name];
    const {images, lamps, ...settings} = await page.evaluate(args => capture.draw(args), {view, crop});
    // The same power everywhere: no lamp flickers in a capture.
    report.lamps ??= lamps;
    assert.deepEqual(lamps, report.lamps);
    report.renderer ??= settings.renderer;
    assert.equal(settings.renderer, report.renderer);
    assert.equal(settings.anisotropy.length, 3);
    report.runs[mode] = {...settings, side, hashes};
    hashes[name] = save(mode, name + '.png', images.full, 1280, 720);
    if (scale == 2) save(mode, name + '-original.png', images.original, 2560, 1440);
    for (const z of [1, 3]) save(mode, name + '-crop-' + z + '.png', images['crop-' + z], crop[2] * z, crop[3] * z);
  }
  assert.equal(new Set(Object.values(hashes)).size, 4, 'Duplicate camera views');
  if (mode == 'repeat') assert.deepEqual(hashes, report.runs.baseline.hashes, 'Baseline changed');
  else if (mode != 'baseline') assert.notDeepEqual(hashes, report.runs.baseline.hashes, mode + ' had no effect');
  if (exportMaps) await maps(page, side);
  await page.close();
}

const browser = await chromium.launch({args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
try {
  report.browser = browser.version();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  for (const mode of ['baseline', 'repeat', 'unlit', 'roughness', 'fine-only', 'no-detail', 'linear', 'nearest',
    'af16', 'bias', 'no-bloom', '2x', 'large', 'large-fine-only']) await run(browser, mode);
  writeFileSync(manifest, JSON.stringify(report, null, 2) + '\n');
  console.log(report.renderer, manifest);
} finally {
  server.close();
  await browser.close();
}
