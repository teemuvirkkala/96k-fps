// The built level from any place, as the game draws it: the picture, the lamps
// in use, how often each pixel is shaded and the frame time. Pictures go to
// dist/shots/. Needs Playwright. --check runs the browser checks of this tool.
import {strict as assert} from 'node:assert';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {server} from './serve.mjs';
import {install} from './capture.mjs';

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

// The lamps Rust chose, from the frame it wrote: {light, power, at} for each slot
// in use, by light index. Power 0 is a lamp that is broken or flickers off.
export function lampsOf(frame, layout) {
  const {FRAME_LIGHTS_START, FRAME_LIGHTS_LEN, FRAME_ROW_STRIDE, FRAME_CLIP_START, FRAME_CLIP_LEN} = layout;
  const slots = FRAME_LIGHTS_LEN / 2 / FRAME_ROW_STRIDE;
  return Array.from({length: slots}, (_, i) => {
    const row = FRAME_LIGHTS_START + i * FRAME_ROW_STRIDE;
    return {
      light: frame[FRAME_CLIP_START + i * FRAME_CLIP_LEN / slots + 11],
      power: frame[row + FRAME_LIGHTS_LEN / 2 + 3],
      at: Array.from(frame.slice(row, row + 3)),
    };
  }).filter(({light}) => light >= 0).sort((a, b) => a.light - b.light);
}

const out = new URL('../dist/shots/', import.meta.url).pathname;

// Builds the diagnostics page and returns look(options), which draws each place
// in the options parseArgs gives, and close().
async function open() {
  const {chromium} = createRequire(import.meta.url)('playwright');
  execFileSync(process.execPath, ['tools/build.mjs', '--diagnostics'], {cwd: new URL('..', import.meta.url).pathname, stdio: 'inherit'});
  const layout = JSON.parse(readFileSync(new URL('../dist/diagnostics/layout.json', import.meta.url)));
  await new Promise((resolve) => server.listen(0, resolve));
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
  // Counting changes the shaders, so it has a page of its own and the picture
  // cannot depend on it.
  const load = async (mode, hash, mirror) => {
    const page = await browser.newPage({viewport: {width: 1280, height: 720}});
    page.setDefaultTimeout(60000);
    page.on('pageerror', (e) => console.error('page error:', e.message));
    await page.addInitScript(install, {layout, mode, side: 512, scale: 1, exportMaps: false});
    if (mirror) await page.addInitScript(() => localStorage.view = '[false,true,false,true]');
    await page.goto(`http://localhost:${server.address().port}/diagnostics/index.html${hash && '#' + hash}`);
    await page.waitForFunction(() => {
      const status = document.querySelector('#h').textContent;
      if (status != 'loading') throw Error(status);
      return !!capture.draw;
    });
    return page;
  };
  return {
    async look({at, count, time, mirror, hash}) {
      const places = [];
      let page = await load('baseline', hash, mirror);
      for (const view of at) places.push(await page.evaluate(({view, time, mirror}) => {
        capture.weapon = true;
        // Six frames draw the room's faces, then ten fade them in.
        if (mirror) for (let i = 0; i < 18; i++) capture.draw({view});
        const {images, renderer} = capture.draw({view});
        return {view, renderer, picture: images.full, frame: capture.frame, time: time && capture.time({view}).median};
      }, {view, time, mirror}));
      await page.close();
      if (count) {
        page = await load('count', hash, mirror);
        for (const place of places) place.count = await page.evaluate((view) => capture.count({view}), place.view);
        await page.close();
      }
      for (const place of places) place.lamps = lampsOf(place.frame, layout);
      return places;
    },
    async close() {
      await browser.close();
      server.close();
    },
  };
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
  // Lamp 3 is behind the player and gives way to lamp 6 past the door.
  assert.deepEqual(lit(first), [0, 1, 2, 4, 5, 6]);
  assert.deepEqual(lit(counted), [0, 1, 4, 5, 6, 7]);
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
  const {look, close} = await open();
  try {
    if (checking) await check(look);
    else report(await look(options), options);
  } finally {
    await close();
  }
}
