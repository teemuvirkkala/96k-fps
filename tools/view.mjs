// The built level from any place, as the game draws it: the picture, the lamps
// in use, how often each pixel is shaded and the frame time. Pictures go to
// dist/shots/. Needs Playwright. --check runs the browser checks of this tool.
import {strict as assert} from 'node:assert';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {install} from './capture.mjs';
import {lampSizes, readLamps} from './lamps.mjs';

// What the page reads from its address (docs/development.md).
const HASHES = ['nodepth', 'bilinear', 'shadows'];
export const USAGE = `Usage: npm run view -- --at x,z,yaw,pitch[,feet] [--at ...] [--count] [--time] [--mirror] [--hash ${HASHES.join('|')}]
  --at     camera in render metres and radians, feet being their height; repeat it to compare places
  --count  shadings per pixel of the room and the gun, with heat maps
  --time   median frame time, only comparable on one machine
  --mirror turns the Reflections setting on
  --hash   opens the page with a switch in its address`;

// [x, z, yaw, pitch] or [x, z, yaw, pitch, feet], as capture.mjs takes it.
export function parsePose(text) {
  const parts = (text ?? '').split(',');
  if (![4, 5].includes(parts.length) || !parts.every((part) => /^[-+]?(\d+\.?\d*|\.\d+)$/.test(part)))
    throw Error(`Bad pose "${text ?? ''}": expected x,z,yaw,pitch[,feet]`);
  return parts.map(Number);
}

export function parseArgs(args) {
  const options = {at: [], count: false, time: false, mirror: false, hash: ''}, rest = [...args];
  while (rest.length) {
    const name = rest.shift();
    if (name == '--at') options.at.push(parsePose(rest.shift()));
    else if (['--count', '--time', '--mirror'].includes(name)) options[name.slice(2)] = true;
    else if (name == '--hash') {
      options.hash = rest.shift() ?? '';
      if (!HASHES.includes(options.hash)) throw Error(`Unknown switch "${options.hash}": expected ${HASHES.join(', ')}`);
    } else throw Error(`Unknown option "${name}"`);
  }
  if (!options.at.length) throw Error('No place given');
  return options;
}

// The lamps that shine in the room the eye is in: {light, power, at} by number.
// Power 0 is a lamp that is broken or flickers off. words is the lamps' buffer
// and sizes its sizes (lamps.mjs).
export function lampsOf(frame, words, sizes, layout) {
  const {lamps, lists} = readLamps(words, sizes);
  return lists[frame[layout.ROOM]].map((i) => ({light: i, power: lamps[i].power, at: lamps[i].at}));
}

const out = new URL('../dist/shots/', import.meta.url).pathname;

// Playwright, or an error that says what needs it.
export function findPlaywright(what) {
  try {
    return createRequire(import.meta.url)('playwright');
  } catch {
    throw Error(`${what} draws in a browser and Playwright is not installed, see docs/development.md`);
  }
}

// Builds the diagnostics page in dist/ and returns it for openBrowser().
function buildPage() {
  execFileSync(process.execPath, ['tools/build.mjs', '--diagnostics'], {cwd: new URL('..', import.meta.url).pathname, stdio: 'inherit'});
  const read = (file) => readFileSync(new URL('../dist/diagnostics/' + file, import.meta.url));
  return {html: read('index.html'), layout: JSON.parse(read('layout.json')), sizes: lampSizes(), install: String(install)};
}

// Returns look(build, options), which draws each place in the options parseArgs
// gives, compare(a, b) for two of its pictures, and close(). build: a diagnostics
// page's {html, layout, sizes of its lamps, the text of its own install()}. One
// older than the lamps' buffer has no sizes, and its places no lamps.
export async function openBrowser({chromium}) {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
  // Counting changes the shaders, so it has a page of its own and the picture
  // cannot depend on it.
  const load = async ({html, layout, sizes, install}, mode, hash, mirror) => {
    const page = await browser.newPage({viewport: {width: 1280, height: 720}});
    page.setDefaultTimeout(60000);
    page.on('pageerror', (e) => console.error('page error:', e.message));
    await page.addInitScript({content: `(${install})(${JSON.stringify({layout, mode, side: 512, scale: 1, exportMaps: false, lamps: sizes})})`});
    if (mirror) await page.addInitScript(() => localStorage.view = '[false,true,false,true]');
    // The page fetches itself. No server runs, so any number of builds can be open.
    await page.route('http://localhost/', (route) => route.fulfill({body: html, contentType: 'text/html'}));
    await page.goto('http://localhost/' + (hash && '#' + hash));
    await page.waitForFunction(() => {
      const status = document.querySelector('#h').textContent;
      if (status != 'loading') throw Error(status);
      return !!capture.draw;
    });
    return page;
  };
  return {
    async look(build, {at, count = false, time = false, mirror = false, hash = ''}) {
      const {layout, sizes} = build, places = [];
      let page = await load(build, 'baseline', hash, mirror);
      for (const view of at) places.push(await page.evaluate(({view, time, mirror}) => {
        capture.weapon = true;
        // Six frames draw the room's faces, then ten fade them in.
        if (mirror) for (let i = 0; i < 18; i++) capture.draw({view});
        // The first frame at a place keeps a trace of the one before, of 1 in 255.
        capture.draw({view});
        const {images, renderer} = capture.draw({view});
        return {view, renderer, picture: images.full, frame: capture.frame, words: capture.lamps, time: time && capture.time({view}).median};
      }, {view, time, mirror}));
      await page.close();
      if (count) {
        page = await load(build, 'count', hash, mirror);
        for (const place of places) place.count = await page.evaluate((view) => capture.count({view}), place.view);
        await page.close();
      }
      if (sizes) for (const place of places) place.lamps = lampsOf(place.frame, place.words, sizes, layout);
      return places;
    },
    async compare(a, b) {
      const page = await browser.newPage();
      const result = await page.evaluate(difference, [a, b]);
      await page.close();
      return result;
    },
    close: () => browser.close(),
  };
}

// Runs in the browser. Of two PNGs in base64: how many pixels differ, by how much of
// 255 at most, the box that holds them, and a picture. It is black where they are the
// same and lighter the more they differ, up to white at the most.
async function difference(pngs) {
  const [a, b] = await Promise.all(pngs.map(async (png) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [image.width, image.height];
    const pen = canvas.getContext('2d', {willReadFrequently: true});
    pen.drawImage(image, 0, 0);
    return pen.getImageData(0, 0, image.width, image.height);
  }));
  const {width, height} = a, apart = new Uint8Array(width * height), box = [width, height, 0, 0];
  let count = 0, most = 0;
  for (let i = 0; i < apart.length; i++) {
    for (let k = i * 4; k < i * 4 + 3; k++) apart[i] = Math.max(apart[i], Math.abs(a.data[k] - b.data[k]));
    if (!apart[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    count++;
    most = Math.max(most, apart[i]);
    [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  }
  // Even a step of 1 shows.
  apart.forEach((v, i) => a.data.fill(v && 64 + 191 * v / most, i * 4, i * 4 + 3));
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width, height];
  canvas.getContext('2d').putImageData(a, 0, 0);
  return {count, most, of: apart.length, box, picture: canvas.toDataURL().split(',')[1]};
}

function report(places, {hash, mirror}) {
  mkdirSync(out, {recursive: true});
  const save = (name, data) => {
    const path = `${out}${name}.png`;
    writeFileSync(path, Buffer.from(data, 'base64'));
    return path;
  };
  console.log(places[0].renderer + (hash && `, #${hash}`));
  places.forEach(({view, picture, lamps, count, time}, i) => {
    const name = `view-${i + 1}${hash && '-' + hash}${mirror ? '-mirror' : ''}`;
    console.log(`\n${view.join()}\n  picture  ${save(name, picture)}`);
    console.log(`  lamps    ${lamps.map(({light}) => light).join(', ') || 'none'}`);
    for (const {light, power, at} of lamps)
      console.log(`    ${String(light).padStart(2)}  power ${power.toFixed(2).padStart(5)}  at ${at.map((v) => v.toFixed(2)).join(', ')}`);
    if (count) for (const [part, over] of [['room', 'the screen, without the gun'], ['gun', 'the pixels it touches']])
      console.log(`  ${part.padEnd(7)}  ${count.means[part].toFixed(2)} shadings per pixel, over ${over}  ${save(name + '-' + part, count.maps[part])}`);
    if (time) console.log(`  frame    ${time.toFixed(1)} ms, median`);
  });
  if (places[0].count) console.log('\nThe counts follow the depth test. They are not phone measurements: a GPU that shades before that test shades more.');
}

// The numbers of #280, around the bay door whose strip lamp 6 lit (#279).
async function check(look) {
  const doorway = [0, -12.2, 0, -.33], inside = [0, -13.3, 0, -.33];
  // Each has pages of its own, and nothing here is timed.
  const [[first, counted], [plain], [hidden]] = await Promise.all([
    look({at: [doorway, inside], count: true, hash: ''}),
    look({at: [inside], hash: ''}),
    look({at: [inside], count: true, hash: 'nodepth'}),
  ]);
  const lit = ({lamps}) => lamps.filter(({power}) => power > 0).map(({light}) => light);
  console.log('lamps', lit(first).join(), 'and', lit(counted).join());
  console.log('shadings', counted.count.means, 'and with #nodepth', hidden.count.means);
  // The lists of the corridor and of the bay past its door.
  assert.deepEqual(lit(first), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(lit(counted), [0, 1, 4, 5, 6]);
  for (const [part, mean] of Object.entries(counted.count.means))
    assert.ok(mean > .9 && mean <= 1.1, `the ${part} is shaded ${mean} times`);
  assert.ok(hidden.count.means.gun > 3, 'the gun\'s hidden parts are not counted');
  assert.ok(hidden.count.means.room > counted.count.means.room + .02, 'the room\'s hidden surfaces are not counted');
  assert.ok(plain.picture == counted.picture, '--count changes the picture');
}

if (import.meta.url == `file://${process.argv[1]}`) {
  const args = process.argv.slice(2), checking = args.join() == '--check';
  let options;
  try {
    options = checking || parseArgs(args);
  } catch (error) {
    console.error(`${error.message}\n\n${USAGE}`);
    process.exit(1);
  }
  const {look, close} = await openBrowser(findPlaywright('npm run view')), build = buildPage();
  try {
    if (checking) await check((options) => look(build, options));
    else report(await look(build, options), options);
  } finally {
    await close();
  }
}
