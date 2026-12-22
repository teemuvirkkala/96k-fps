// Opens dist/index.html in headless Chromium as a desktop and as a phone,
// walks a few steps, and saves screenshots to dist/shots/. Fails on page errors.
// --only desktop or --only phone opens one of the two.
// Needs Playwright (preinstalled in Claude Code cloud sessions, or npm i -g playwright).
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {server} from './serve.mjs';
import {measureLevel, annotate} from './level-map.mjs';
import {install} from './capture.mjs';

const {chromium, devices} = createRequire(import.meta.url)('playwright');
const out = new URL('../dist/shots/', import.meta.url).pathname;
mkdirSync(out, {recursive: true});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
let failed = false;

const map = process.argv.includes('--map');
const connected = map || process.argv.includes('--connected');
// --flashlight: each view with the beam off and on, <view>-off.png and <view>-on.png.
const flashlight = process.argv.includes('--flashlight');
// --weapon-light: the weapon under a panel, in a crate's shadow and against a wall.
const weaponLight = process.argv.includes('--weapon-light');
if (connected || flashlight || weaponLight || process.argv.includes('--pipe-support-x')) {
  // The diagnostics build takes an absolute camera pose (pose() in src/lib.rs).
  execFileSync(process.execPath, ['tools/build.mjs', '--diagnostics'], {stdio: 'inherit'});
  const generated = JSON.parse(readFileSync(new URL('../dist/diagnostics/layout.json', import.meta.url)));
  const overhead = map ? measureLevel(
    readFileSync(new URL('../dist/diagnostics/game.wasm', import.meta.url)), generated,
  ) : undefined;
  const {width, height} = overhead || {width: 1280, height: 720};
  const page = await browser.newPage({viewport: {width, height}});
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => { failed = true; console.error('capture page error:', e.message); });
  page.on('console', (m) => m.type() == 'error' && console.error('capture console:', m.text()));
  await page.addInitScript(install, {
    layout: generated, overhead, mode: map ? 'overhead' : 'baseline', side: 512, scale: 1, exportMaps: false,
  });
  await page.goto(base + 'diagnostics/index.html');
  await page.waitForFunction(() => {
    const status = document.querySelector('#h').textContent;
    if (status != 'loading') throw Error(status);
    return !!capture.draw;
  });
  if (weaponLight) {
    const shots = {};
    // Panel 2 hangs at (-3, 4). The first two poses are as far from it, but
    // the crate stack at z 6 to 7.2 stands between it and the second. Each is
    // drawn again with empty shadow maps, so only the shadow differs.
    const lit = [-3.7, .4, Math.PI / 2, 0], shadow = [-3.7, 7.6, Math.PI / 2, 0];
    for (const [name, view, unshadowed] of [
      ['lit', lit], ['shadow', shadow], ['wall', [3.6, 0, Math.PI / 2, 0]],
      ['lit-unshadowed', lit, true], ['shadow-unshadowed', shadow, true],
    ]) {
      // The crop is the top of the stock, which has no lights of its own.
      const shot = shots[name] = await page.evaluate(v => capture.weaponLight(v), {view, unshadowed, crop: [850, 530, 115, 50]});
      writeFileSync(out + 'weapon-light-' + name + '.png', Buffer.from(shot.image, 'base64'));
      console.log(name, `${shot.pixels} weapon pixels, stock luminance ${shot.luminance.toFixed(4)},`,
        `tone off by ${shot.tone.map(t => t.toFixed(2)).join(' (weapon) and ')} (world) / 255`);
      if (shot.tone.some(t => t > 2)) { failed = true; console.error(name, 'weapon and world differ in tone mapping'); }
      if (shot.pixels != shots.lit.pixels) { failed = true; console.error(name, 'the world covers the weapon'); }
    }
    const kept = name => shots[name].luminance / shots[name + '-unshadowed'].luminance;
    console.log(`light kept: lit ${kept('lit').toFixed(2)}, shadow ${kept('shadow').toFixed(2)}`);
    if (!(kept('lit') > .98)) { failed = true; console.error('a shadow falls on the lit weapon'); }
    if (!(kept('shadow') < .85)) { failed = true; console.error('the crate does not shade the weapon'); }
    await browser.close();
    server.close();
    process.exit(failed ? 1 : 0);
  }
  // Eye at (4.15, 1.65, 2.4), looking obliquely at the +X support centered
  // at z=2 and its collar just beyond the support's +z edge.
  const views = map ? [['overhead', [0, 0, 0, 0]]] : connected ? [
    ['hall', [0, 7, 0, .05]],
    ['service', [0, -12.9, 0, .05]],
    ['passage', [0, -18.5, 0, .12]],
    ['stores', [.9, -26.6, -.42, .16]],
    ['breach', [0, -23, 0, 0]],
    ['rear', [0, 8, Math.PI, .1]],
    ['return', [-.5, -29, Math.PI, .1]],
    // The terminal map (#156), entry at render z -30.5: [x, z, yaw, pitch, feet].
    ['fork', [0, -31.5, 0, .05]],
    ['cargo-hall', [0, -40, 0, .05]],
    ['stairs', [-1.5, -33.5, -Math.PI / 2, -.12]],
    ['upper-tunnel', [-18, -35, 0, .05, 4]],
    ['hidden-store', [-18.5, -45.5, -Math.PI / 2, .1, 4]],
    ['health', [-17.6, -57, -.75, .2, 4]],
    ['ramp', [-16.5, -57.5, Math.PI / 2, .15, 4]],
    ['join', [0, -55, 0, .05]],
    ['vault', [0, -61, 0, .05]],
  ] : flashlight ? [
    // Dim corners at several distances: steel lift slab, wall panels and deck,
    // a grazing wall, the floor at the feet and a far wall.
    ['beam-slab', [0, -9.5, 0, 0]],
    ['beam-wall', [2.6, 4, -Math.PI / 2, .05]],
    ['beam-grazing', [3.2, 0, -.35, .1]],
    ['beam-deck', [0, 6, 0, -.7]],
    ['beam-far', [0, 10, 0, 0]],
  ] : [['pipe-support-x', [4.15, 2.4, 1.27, 0.82]]];
  const shots = flashlight ? views.flatMap(([name, view]) => [[name + '-off', view], [name + '-on', view]]) : views;
  // --view <name> takes one of them.
  const one = process.argv.indexOf('--view'), chosen = one > 0 ? shots.filter(([name]) => name.startsWith(process.argv[one + 1])) : shots;
  for (const [name, view] of chosen) {
    const crop = map ? [250, Math.round(height / 2 - 100), 600, 200] : [332, 182, 616, 330];
    const lamp = flashlight && name.endsWith('-on');
    if (lamp) await page.evaluate(() => onkeydown({code: 'KeyF'}));
    const {images, renderer, resolution} = await page.evaluate(({view, crop}) => capture.draw({view, crop}), {view, crop});
    if (lamp) await page.evaluate(() => onkeydown({code: 'KeyF'}));
    if (map) {
      const png = await page.evaluate(annotate, {src: images.full, ...overhead});
      writeFileSync(out + 'level.png', Buffer.from(png, 'base64'));
      console.log(out + 'level.png');
    }
    writeFileSync(out + name + '.png', Buffer.from(images.full, 'base64'));
    console.log(name, resolution.join('x'), renderer, '|', out + name + '.png');
  }
  await page.close();
  await browser.close();
  server.close();
  if (failed) process.exit(1);
  process.exit(0);
}

// --suit: health and shield on the gun and in the lens, as suit-<viewport>-<state>.png.
if (process.argv.includes('--suit')) {
  // The page's build renames the exports (ADR-0071).
  const {hurt} = JSON.parse(readFileSync(new URL('../target/exports.json', import.meta.url)));
  await Promise.all([
    ['desktop', {viewport: {width: 1280, height: 720}}],
    ['phone', {...devices['Pixel 7 landscape']}],
  ].map(async ([name, options]) => {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(180000);
    page.on('pageerror', (e) => { failed = true; console.error(name, 'page error:', e.message); });
    await page.addInitScript(holdFrames);
    await page.addInitScript((name) => {
      localStorage.maps = '256';
      const start = WebAssembly.instantiate;
      WebAssembly.instantiate = async (...args) => {
        const made = await start(...args);
        // From the right and a little ahead of the spawn.
        globalThis.hurt = (damage) => made.instance.exports[name](damage, 5, -8, performance.now());
        return made;
      };
    }, hurt);
    await page.goto(base);
    if (options.hasTouch) await page.getByText('Resume', {exact: true}).click();
    await page.waitForFunction(() => /fps/.test(document.getElementById('h').textContent));
    const key = (code) => page.evaluate((code) => onkeydown({code}), code);
    const shot = async (state) => {
      await page.screenshot({path: `${out}suit-${name}-${state}.png`});
      console.log(`${out}suit-${name}-${state}.png`);
    };
    const hud = () => page.getByLabel('Show HUD').evaluate((box) => box.click());
    await page.evaluate(() => draw(2));
    await shot('100');
    await page.evaluate(() => (hurt(1), draw(1)));
    await shot('broken');
    await page.evaluate(() => (hurt(70), draw(1)));
    await shot('hit');
    // Rust plays at most 250 ms a frame, so this is about three seconds later.
    await page.evaluate(() => draw(12));
    await shot('30');
    await hud();
    await page.evaluate(() => draw(1));
    await shot('30-no-hud');
    await key('Digit2');
    await page.evaluate(() => draw(4));
    await page.evaluate(() => (document.querySelector('canvas').onmousedown({button: 2, preventDefault() {}}), draw(3)));
    await shot('30-lens-no-hud');
    await hud();
    await page.evaluate(() => draw(1));
    await shot('30-lens');
    await page.evaluate(() => (hurt(30), draw(4)));
    await shot('0');
    await page.evaluate(() => draw(6));
    await shot('restarted');
    await page.close();
  }));
  await browser.close();
  server.close();
  process.exit(failed ? 1 : 0);
}

// Aim and inspect captures of every equipped mode: weapon-<viewport>-<slot>-<view>.png.
if (process.argv.includes('--weapons')) {
  for (const [name, options] of [
    ['desktop', {viewport: {width: 1280, height: 720}}],
    ['phone', {...devices['Pixel 7 landscape']}],
  ]) {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(180000);
    page.on('pageerror', (e) => { failed = true; console.error(name, 'page error:', e.message); });
    // Keep material comparisons responsive on software WebGL while using the
    // same texture resolution for both viewports and all equipped modes.
    await page.addInitScript(() => { localStorage.maps = '256'; });
    await page.goto(base);
    if (options.hasTouch) await page.getByText('Resume', {exact: true}).click();
    await page.waitForFunction(() => /fps/.test(document.getElementById('h').textContent));
    const slots = await page.evaluate(() => document.querySelectorAll('.arms button').length);
    const key = code => page.evaluate(code => onkeydown({code}), code);
    for (let slot = 0; slot < slots; slot++) {
      await key('Digit' + (slot + 1));
      await page.waitForTimeout(1500);
      for (const view of ['aim', 'inspect']) {
        if (view == 'inspect') await key('KeyI');
        await page.waitForTimeout(600);
        await page.screenshot({path: `${out}weapon-${name}-${slot}-${view}.png`});
      }
      await key('KeyI');
    }
    console.log(name, slots, 'modes |', out + 'weapon-' + name + '-*.png');
    await page.close();
  }
  await browser.close();
  server.close();
  process.exit(failed ? 1 : 0);
}

// Runs in the page before its scripts. A frame takes seconds on software WebGL
// and everything else waits for it, so once the page is up it draws only the
// frames the check asks for: draw(n) resolves after n more and then holds the
// frame loop.
function holdFrames() {
  const raf = requestAnimationFrame;
  let left = Infinity, held = [], done;
  const request = f => raf(t => {
    left--;
    try { f(t); } finally { left || done(); } // An error must not hang the check.
  });
  requestAnimationFrame = f => { left ? request(f) : held.push(f); };
  globalThis.draw = n => new Promise(resolve => {
    left = n;
    done = resolve;
    held.splice(0).forEach(request);
  });
}

const onlyArg = process.argv.indexOf('--only'), only = onlyArg > 0 && process.argv[onlyArg + 1];
if (onlyArg > 0 && !['desktop', 'phone'].includes(only)) throw Error('Usage: --only desktop|phone');
for (const [name, options] of [
  ['desktop', {viewport: {width: 1280, height: 720}}],
  ['phone', {...devices['Pixel 7 landscape']}],
].filter(([name]) => !only || name == only)) {
  const page = await browser.newPage(options);
  // A full-resolution Pixel 7 frame can take seconds on software WebGL.
  // Allow slow software WebGL to finish the 512² refinement before capture.
  page.setDefaultTimeout(180000);
  page.on('pageerror', (e) => { failed = true; console.error(name, 'page error:', e.message); });
  page.on('console', (m) => m.type() == 'error' && console.error(name, 'console:', m.text()));
  await page.addInitScript(holdFrames);
  await page.goto(base);
  if (options.hasTouch) {
    const maps = page.getByLabel('Textures (reloads)');
    await maps.waitFor();
    if (await maps.inputValue() != '512') throw Error('Expected default maps');
    await Promise.all([page.waitForEvent('load'), maps.selectOption('256')]);
    await page.getByText('Resume', {exact:true}).click();
  }
  // Both start at 256². The desktop's default 512 replaces them after the first frame.
  const side = options.hasTouch ? 256 : 512;
  await page.waitForFunction(side => {
    const text = document.querySelector('dialog')?.textContent || '';
    return text.includes('(256²)') && text.includes('Frame submitted at') &&
        (side == 256 || text.includes('Textures ' + side + '² at'));
  }, side);
  await page.waitForFunction(() => /fps/.test(document.getElementById('h').textContent))
      .catch(async () => { failed = true; console.error(name, 'HUD:', await page.textContent('#h')); });
  await page.evaluate(() => draw(1));
  await page.screenshot({path: `${out}${name}-start.png`});
  // Synthetic touches: drag on the right half to turn around, then hold the
  // left-half stick forward. This exercises the phone controls on both pages.
  // Rust moves the player at most 250 ms a frame, so four frames walk a second.
  await page.evaluate(async () => {
    const touch = (type, id, x, y) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type,
        {pointerType: 'touch', pointerId: id, clientX: x * innerWidth, clientY: y * innerHeight}));
    touch('pointerdown', 1, .9, .5);
    for (let i = 1; i <= 10; i++) touch('pointermove', 1, .9 - i * .012, .5 - i * .004);
    touch('pointerup', 1, .3, .44);
    touch('pointerdown', 2, .2, .7);
    touch('pointermove', 2, .2, .2);
    await draw(4);
    touch('pointerup', 2, .2, .2);
    await draw(1);
  });
  await page.screenshot({path: `${out}${name}-walked.png`});
  // getContext returns the page's own context: a non-zero error means a draw failed.
  const glError = await page.evaluate(() => document.querySelector('canvas').getContext('webgl2').getError());
  if (glError) { failed = true; console.error(name, 'WebGL error', glError); }
  // The download link shows the page's real size.
  const size = statSync(new URL('../dist/index.html', import.meta.url)).size.toLocaleString('en') + ' bytes \u2193';
  const shown = await page.textContent('#d');
  if (shown != size) { failed = true; console.error(name, `size shows "${shown}", expected "${size}"`); }
  console.log(name, await page.textContent('#h'), '|', shown);
}
await browser.close();
server.close();
if (failed) process.exit(1);
