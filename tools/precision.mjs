// What a phone's 16-bit arithmetic does to the picture. Desktops ignore mediump,
// so a screenshot cannot show a value that needed 32 bits. This draws fixed views
// twice, as written and with every mediump step rounded to 16 bits
// (glsl-half.mjs), and fails if they differ visibly.
//
// Each run also draws one view with everything in 16 bits, positions included,
// and fails if that passes. Pictures go to dist/shots/precision/. Needs Playwright.
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {server} from './serve.mjs';
import {install} from './capture.mjs';
import {halve} from './glsl-half.mjs';
import {parsePose} from './view.mjs';

export const USAGE = `Usage: npm run test:precision -- [--at x,z,yaw,pitch[,feet]] [--at ...] [--size 1532x720]
  --at    camera in render metres and radians, instead of the fixed views; repeat it
  --size  picture in pixels, 1532x720 as on the phone of the frame test`;

// The largest mean difference, of 255, and the largest share of pixels that may
// be off by more than 16. The shaders reach .5 and .00002.
export const LIMITS = {mean: 1, share: .0005};

// [camera, flashlight]: every room, the lamps from near and far, dark steel,
// pipes and the enemy.
const VIEWS = {
  start: [[0, 7, 0, .05]], rear: [[0, 8, Math.PI, .1]], service: [[0, -12.9, 0, .05]], passage: [[0, -18.5, 0, .12]],
  stores: [[.9, -26.6, -.42, .16]], stairs: [[-1.5, -33.5, -Math.PI / 2, -.12]], hall: [[1, -38, -.5, -.5]],
  crawler: [[2.5, -46.1, 0, -.55]], upper: [[-18, -35, 0, .05, 4]], health: [[-17.6, -57, -.75, .2, 4]], vault: [[0, -61, 0, .05]],
  'beam-pipes': [[0, -12.9, 1.2, .5], true], 'beam-wall': [[2, -36, -.35, -.9], true], 'beam-stores': [[.9, -26.6, -.42, .16], true],
};
const LIT = ['room.frag', 'gun.frag'];

export function parseArgs(args) {
  const rest = [...args], options = {views: VIEWS, size: {width: 1532, height: 720}}, at = [];
  while (rest.length) {
    const name = rest.shift();
    if (name == '--at') at.push(parsePose(rest.shift()));
    else if (name == '--size') {
      const [, width, height] = /^([1-9]\d{1,3})x([1-9]\d{1,3})$/.exec(rest.shift()) ?? [];
      if (!height) throw Error('Bad size: expected widthxheight, as in 1532x720');
      options.size = {width: +width, height: +height};
    } else throw Error(`Unknown option "${name}"`);
  }
  if (at.length) options.views = Object.fromEntries(at.map((view, i) => [`view-${i + 1}`, [view]]));
  return options;
}

export const visible = ({mean, share}) => mean > LIMITS.mean || share > LIMITS.share;

// The shaders to compile instead of the page's own, by the page's text. The page
// compiles room.frag twice, with one macro changed (src/modules/level/scene.js).
export function swapsFor(plain, options) {
  return Object.fromEntries(LIT.flatMap((file) => [...new Set([plain[file], plain[file].replace('METAL true', 'METAL false')])]
      .map((text) => [text, halve(text, options).text])));
}

// In the page: both pictures as base64 PNG, compared by each pixel's worst channel.
async function difference([a, b]) {
  const read = async (data) => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const g = new OffscreenCanvas(image.width, image.height).getContext('2d', {willReadFrequently: true});
    g.drawImage(image, 0, 0);
    return g.getImageData(0, 0, image.width, image.height).data;
  };
  const [p, q] = [await read(a), await read(b)], pixels = p.length / 4;
  let sum = 0, most = 0, far = 0;
  for (let i = 0; i < p.length; i += 4) {
    const d = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2]));
    sum += d;
    most = Math.max(most, d);
    far += d > 16;
  }
  return {mean: sum / pixels, most, share: far / pixels};
}

async function main({views, size}) {
  const root = new URL('..', import.meta.url).pathname, out = root + 'dist/shots/precision/';
  execFileSync(process.execPath, ['tools/build.mjs', '--diagnostics'], {cwd: root, stdio: ['ignore', 'ignore', 'inherit']});
  rmSync(out, {recursive: true, force: true});
  mkdirSync(out, {recursive: true});
  const layout = JSON.parse(readFileSync(root + 'dist/diagnostics/layout.json'));
  const {plain} = JSON.parse(readFileSync(root + 'target/shaders.json'));
  for (const file of LIT) {
    const {rounded, operations} = halve(plain[file]);
    console.log(`${file}: ${rounded} roundings, ${operations} operations`);
  }
  const {chromium} = createRequire(import.meta.url)('playwright');
  await new Promise((resolve) => server.listen(0, resolve));
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
  try {
    // One page per version of the shaders, drawn at the same time.
    const draw = async (label, swaps, names) => {
      const page = await browser.newPage({viewport: size}), shots = {};
      page.setDefaultTimeout(120000);
      page.on('pageerror', (e) => console.error(label, 'page error:', e.message));
      await page.addInitScript(install, {layout, mode: 'baseline', side: 512, scale: 1, exportMaps: false, size, swaps});
      await page.goto(`http://localhost:${server.address().port}/diagnostics/index.html`);
      await page.waitForFunction(() => {
        const status = document.querySelector('#h').textContent;
        if (status != 'loading') throw Error(status);
        return !!capture.draw;
      });
      const swapped = await page.evaluate(() => capture.swapped), expected = Object.keys(swaps).length;
      if (swapped != expected) throw Error(`${label}: ${swapped} of ${expected} shaders were replaced`);
      for (const name of names) {
        const [view, beam = false] = views[name];
        shots[name] = await page.evaluate(({view, beam}) => {
          capture.weapon = true;
          if (beam) onkeydown({code: 'KeyF'});
          const {images} = capture.draw({view});
          if (beam) onkeydown({code: 'KeyF'});
          return images.full;
        }, {view, beam});
        writeFileSync(`${out}${name}-${label}.png`, Buffer.from(shots[name], 'base64'));
      }
      return {page, shots};
    };
    const names = Object.keys(views);
    const [full, half, broken] = await Promise.all([
      draw('32', {}, names), draw('16', swapsFor(plain), names), draw('all-16', swapsFor(plain, {everything: true}), names.slice(0, 1)),
    ]);
    const report = async (name, {shots}) => {
      const d = await full.page.evaluate(difference, [full.shots[name], shots[name]]), bad = visible(d);
      console.log(name.padEnd(13) + d.mean.toFixed(3).padStart(7) + String(d.most).padStart(6) + (100 * d.share).toFixed(4).padStart(9) + '%' + (bad ? '  differs' : ''));
      return bad;
    };
    console.log(`\n${size.width} x ${size.height}   mean   most  over 16, of 255`);
    const bad = [];
    for (const name of names) if (await report(name, half)) bad.push(name);
    console.log('\nWith everything in 16 bits, which must differ:');
    const noticed = await report(names[0], broken);
    console.log(`\nPictures: ${out}`);
    if (bad.length) console.error(`16 bits change ${bad.join(', ')}: something mediump needs highp`);
    if (!noticed) console.error('The comparison misses a broken shader');
    return !bad.length && noticed;
  } finally {
    await browser.close();
    server.close();
  }
}

if (import.meta.url == `file://${process.argv[1]}`) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n\n${USAGE}`);
    process.exit(1);
  }
  process.exitCode = await main(options) ? 0 : 1;
}
