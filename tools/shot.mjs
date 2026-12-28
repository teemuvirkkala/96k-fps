// Opens dist/index.html in headless Chromium as a desktop and as a phone,
// walks a few steps, and saves screenshots to dist/shots/. Fails on page errors.
// --only desktop or --only phone opens one of the two.
// --core opens dist/core/index.html on both instead (npm run build:core), --walkable
// dist/walkable/index.html (npm run build:walkable), --interior dist/interior/index.html (npm run
// build:interior) once its light has settled, and --minimal dist/minimal/index.html
// (npm run build:minimal), whose pixels it checks.
// Needs Playwright (preinstalled in Claude Code cloud sessions, or npm i -g playwright).
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {server} from './serve.mjs';
import {measureLevel, annotate} from './level-map.mjs';
import {install} from './capture.mjs';
import {lampSizes} from './lamps.mjs';
import {readLayout} from './layout.mjs';
import {EXIT, nextNode} from './drive.mjs';

const {chromium, devices} = createRequire(import.meta.url)('playwright');
const out = new URL('../dist/shots/', import.meta.url).pathname;
mkdirSync(out, {recursive: true});
await new Promise((r) => server.listen(0, r));
let base = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
let failed = false;
const onlyArg = process.argv.indexOf('--only'), only = onlyArg > 0 && process.argv[onlyArg + 1];
if (onlyArg > 0 && !['desktop', 'phone'].includes(only)) throw Error('Usage: --only desktop|phone');

const map = process.argv.includes('--map');
const connected = map || process.argv.includes('--connected');
// --flashlight: each view with the beam off and on, <view>-off.png and <view>-on.png.
const flashlight = process.argv.includes('--flashlight');
// --weapon-light: the weapon under a panel, in a crate's shadow, against a wall and with a red display.
const weaponLight = process.argv.includes('--weapon-light');
if (connected || flashlight || weaponLight || process.argv.includes('--pipe-support-x')) {
  // The diagnostics build takes an absolute camera pose (pose() in src/applications/game/lib.rs).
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
    layout: generated, overhead, mode: map ? 'overhead' : weaponLight ? 'no-fxaa' : 'baseline', side: 512, scale: 1, exportMaps: false, lamps: lampSizes(),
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
    for (const [name, view, unshadowed, cooling] of [
      ['lit', lit], ['shadow', shadow], ['wall', [3.6, 0, Math.PI / 2, 0]],
      ['lit-unshadowed', lit, true], ['shadow-unshadowed', shadow, true], ['cooling', lit, false, true],
    ]) {
      // The crop is the top of the stock, which has no lights of its own.
      const shot = shots[name] = await page.evaluate(v => capture.weaponLight(v), {view, unshadowed, cooling, crop: [850, 530, 115, 50]});
      writeFileSync(out + 'weapon-light-' + name + '.png', Buffer.from(shot.image, 'base64'));
      console.log(name, `${shot.pixels} weapon pixels, stock luminance ${shot.luminance.toFixed(4)},`,
        `tone off by ${shot.tone.map(t => t.toFixed(2)).join(' (weapon) and ')} (world) / 255`);
      if (shot.tone.some(t => t > 2.6)) { failed = true; console.error(name, 'weapon and world differ in tone mapping'); }
      if (shot.spill > 20) { failed = true; console.error(name, `${shot.spill} weapon pixels are redder than the scene`); }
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

// The game as a player has it on both viewports, on a clock of the check's own:
// time passes only in `play`, and `wasm` holds the exports by their real names.
async function perform(run) {
  // The page's build renames the exports (ADR-0071).
  const names = JSON.parse(readFileSync(new URL('../target/exports.json', import.meta.url)));
  await Promise.all([
    ['desktop', {viewport: {width: 1280, height: 720}}],
    ['phone', {...devices['Pixel 7 landscape']}],
  ].filter(([name]) => !only || name == only).map(async ([name, options]) => {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(180000);
    page.on('pageerror', (e) => { failed = true; console.error(name, 'page error:', e.message); });
    await page.addInitScript(holdFrames);
    await page.addInitScript((names) => {
      localStorage.maps = '256';
      const start = WebAssembly.instantiate;
      WebAssembly.instantiate = async (...args) => {
        const made = await start(...args);
        globalThis.wasm = Object.fromEntries(Object.entries(names).map(([k, short]) => [k, made.instance.exports[short]]));
        return made;
      };
    }, names);
    await page.goto(base);
    await page.waitForFunction(() => /Playable/.test(document.querySelector('dialog')?.textContent));
    await page.waitForFunction(() => /fps/.test(document.getElementById('h').textContent));
    await page.evaluate(async () => {
      await draw(2);
      let now = performance.now();
      performance.now = globalThis.held = () => now;
      // Rust plays at most 250 ms of a gap, so cross it in pieces.
      globalThis.pass = (ms) => {
        for (const end = now + ms; now < end;) wasm.resume(now = Math.min(now + 200, end));
      };
      globalThis.play = (ms) => (pass(ms), draw(1));
    });
    const shot = async (state) => {
      const path = `${out}${state}.png`.replace('*', name);
      await page.screenshot({path});
      console.log(path);
    };
    await run(page, shot, name);
    await page.close();
  }));
  await browser.close();
  server.close();
  process.exit(failed ? 1 : 0);
}

// --suit: health and shield on the gun and in the lens, as suit-<viewport>-<state>.png.
if (process.argv.includes('--suit')) await perform(async (page, shot) => {
  const key = (code) => page.evaluate((code) => onkeydown({code}), code);
  const hud = () => page.getByLabel('Show HUD').evaluate((box) => box.click());
  // From the right and a little ahead of the spawn.
  const hurt = (damage, ms) => page.evaluate(([damage, ms]) => (wasm.hurt(damage, 5, -8, performance.now()), play(ms)), [damage, ms]);
  await shot('suit-*-100');
  await hurt(1, 50);
  await shot('suit-*-broken');
  await hurt(70, 50);
  await shot('suit-*-hit');
  // The cells go out one frame at a time.
  await page.evaluate(async () => { for (let i = 0; i < 6; i++) await play(500); });
  await shot('suit-*-30');
  await hud();
  await page.evaluate(() => play(20));
  await shot('suit-*-30-no-hud');
  await key('Digit2');
  await page.evaluate(() => play(1000));
  await page.evaluate(() => (document.querySelector('canvas').onmousedown({button: 2, preventDefault() {}}), play(500)));
  await shot('suit-*-30-lens-no-hud');
  await hud();
  await page.evaluate(() => play(20));
  await shot('suit-*-30-lens');
  await hurt(30, 1000);
  await shot('suit-*-0');
  await page.evaluate(() => play(1100));
  await shot('suit-*-restarted');
});

// --island: through the airlock (ADR-0102) and over the island from fixed places, as island-<viewport>-<place>.png.
// --seed picks another island than the map's.
if (process.argv.includes('--island')) {
  const seedAt = process.argv.indexOf('--seed');
  if (seedAt > 0) base += '?seed=' + process.argv[seedAt + 1];
  const layout = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8')), exit = EXIT;
  await perform(async (page, shot) => {
    await page.evaluate(([E, H, l, next]) => {
      Object.assign(globalThis, l, {nextNode: Function('return ' + next)()});
      const memory = new Float32Array(wasm.memory.buffer);
      E = wasm.ptr(E) / 4 + l.FRAME_EYE_START, H = wasm.ptr(H) / 4;
      let turned = 0, nodded = 0;
      const eye = () => [memory[E], -memory[E + 2], memory[E + 1]], feet = [], [x, y] = eye();
      // As --walker, find the feet in memory once, by the spawn.
      for (let i = 0; i < memory.length; i++) if (memory[i] == x && memory[i + 1] == y && !memory[i + 2]) feet.push(i);
      // Put them at gameplay [x, y], on the ground if no height follows, and look along yaw and pitch.
      globalThis.stand = async ([x, y, z], yaw, pitch) => {
        const cell = Math.round(x / l.ISLAND_STEP) + l.ISLAND_SIDE / 2 + (Math.round((y - l.exit) / l.ISLAND_STEP) + l.ISLAND_ROW) * l.ISLAND_SIDE;
        for (const i of feet) memory.set([x, y, z ?? memory[H + cell * 4] + 1.5], i);
        wasm.look(yaw - turned, nodded - pitch, performance.now());
        turned = yaw, nodded = pitch;
        await play(1500);
        return eye().map((v) => +v.toFixed(2));
      };
    }, [layout.PTR_FRAME, layout.PTR_ISLAND, {...layout, exit}, String(nextNode)]);
    const stand = async (...where) => console.log('eye', await page.evaluate((where) => stand(...where), where));
    // The inner door from the vault, then the airlock as it shuts.
    await stand([0, 65.3, 0], 0, 0);
    await shot('island-*-closed');
    await page.evaluate(() => (wasm.interact(performance.now()), play(1400)));
    await shot('island-*-inner');
    await stand([0, 71, 0], Math.PI, 0);
    await shot('island-*-sealed');
    await stand([0, 71, 0], 0, 0);
    await shot('island-*-airlock');
    // A frame per step of the loading.
    console.log('loading', await page.evaluate(async () => {
      const F = new Float32Array(wasm.memory.buffer, wasm.ptr(PTR_FRAME)), text = () => [...document.querySelectorAll('dialog p')].at(-1).textContent;
      for (let i = 0; i < 400; i++) {
        await play(50);
        if (F[PLACE] >= PLACE_GROWN && /Island/.test(text())) return `${i} frames`;
      }
      return 'never ends: ' + F[PLACE];
    }));
    await stand([0, exit - 1.2, 0], 0, 0);
    await shot('island-*-lock');
    // Take nodes until the lock gives in, however many tries it takes.
    const hack = (most) => page.evaluate(async (most) => {
      const rows = new Float32Array(wasm.memory.buffer, wasm.ptr(PTR_HACK)), F = new Float32Array(wasm.memory.buffer, wasm.ptr(PTR_FRAME));
      for (let i = 0; i < 2000 && F[PLACE] != PLACE_OPEN; i++) {
        if (F[DOOR_ACTION] == 2) wasm.interact(performance.now());
        const node = nextNode(rows);
        if (node >= 0 && most-- == 0) return;
        if (node >= 0) wasm.hack_node(node, performance.now());
        await play(100);
      }
    }, most);
    // The weapon buttons, of either touch layout, give way to the net.
    const buttons = async (when, shown) => {
      const seen = await page.evaluate(() => ['.arms', '.swap'].map((s) => getComputedStyle(document.querySelector(s)).visibility == 'visible'));
      if (seen.some((s) => s != shown)) { failed = true; console.error('weapon buttons', when, seen); }
    };
    await buttons('before the hack', true);
    await hack(3);
    await page.evaluate(() => play(300));
    await buttons('during the hack', false);
    await shot('island-*-hack');
    await hack(-1);
    await page.evaluate(() => play(400));
    await buttons('after the hack', true);
    await shot('island-*-opening');
    await page.evaluate(() => play(1000));
    await shot('island-*-open');
    await stand([0, exit + 2.5, 0], 0, -.05);
    await shot('island-*-sill');
    // Back in from beside it: nothing of the hill hangs into the airlock.
    await stand([1, exit + 2.5, 0], Math.PI + .2, .1);
    await shot('island-*-doorway');
    await stand([0, exit + 20.5], Math.PI, .7);
    await shot('island-*-huasai');
    await stand([0, exit + 20.5], Math.PI, .05);
    await shot('island-*-back');
    await stand([120, 190], .5, 0);
    await shot('island-*-jungle');
    await stand([120, 190], .5, 1.2);
    await shot('island-*-up');
    await stand([0, 197], .5, -.05);
    await shot('island-*-slope');
    await stand([-60, 247], 2.6, .05);
    await shot('island-*-inland');
    await stand([2, exit + 332], .9, 0);
    await shot('island-*-beach');
    await stand([-610, exit + 170], 2.68, .3);
    await shot('island-*-mountain');
  });
}

// --lamps: the lists of lamps that Rust gives each room (ADR-0106) against a loop over all
// of them. Every scene must come out the same both ways, and not without any lamps. One that
// fails is saved as lamps-<viewport>-<scene>-rooms.png and -all.png; --save keeps every one.
// The Rust tests prove the lists. This checks what carries them to the screen: the upload and
// the shaders. --quick draws only a doorway and the room with the most lamps, as CI does.
if (process.argv.includes('--lamps')) {
  const layout = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8')), save = process.argv.includes('--save');
  await perform(async (page, _, name) => {
    await page.evaluate(([l, sizes]) => {
      const memory = new Float32Array(wasm.memory.buffer), E = wasm.ptr(l.PTR_FRAME) / 4 + l.FRAME_EYE_START, feet = [];
      const gl = document.querySelector('canvas').getContext('webgl2'), lists = sizes.count * sizes.stride;
      let turned = 0, nodded = 0;
      Math.random = () => 0; // the film grain
      // As --walker, find the feet in memory once, by the spawn.
      for (let i = 0; i < memory.length; i++) if (memory[i] == memory[E] && memory[i + 1] == -memory[E + 2] && !memory[i + 2]) feet.push(i);
      globalThis.stand = async ([x, z, yaw, pitch, height = 0]) => {
        for (const i of feet) memory.set([x, -z, height], i);
        wasm.look(yaw - turned, nodded - pitch, performance.now());
        turned = yaw, nodded = pitch;
        await play(20);
        return Math.hypot(memory[E] - x, memory[E + 2] - z);
      };
      // Read in the task that drew, before the browser clears the canvas.
      const read = async () => {
        await play(0);
        const {width: w, height: h} = gl.canvas, pixels = new Uint8Array(w * h * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return [pixels, gl.canvas.toDataURL().split(',')[1]];
      };
      const rooms = new Uint32Array(memory.buffer, wasm.ptr(l.PTR_LAMPS) + lists * 4, sizes.hosts * 4), all = rooms.slice();
      // Each row holds a room's floor after its list, which stays.
      const none = rooms.map((v, i) => i % 4 < 2 ? 0 : v);
      for (let i = 0; i < all.length; i++) if (i % 4 < 2) all[i] = 2 ** Math.min(32, Math.max(0, sizes.count - 32 * (i % 4))) - 1;
      globalThis.compare = async () => {
        await play(0);
        const draw = (to) => (gl.bufferSubData(gl.UNIFORM_BUFFER, lists * 4, to), read());
        const [a, one] = await draw(rooms), [b, two] = await draw(all), [dark] = await draw(none);
        await draw(rooms); // the glow keeps a trace of the frame before
        const [c] = await draw(rooms);
        let most = 0, changed = 0, unsteady = 0, lit = 0;
        for (let i = 0; i < a.length; i += 4) {
          const d = Math.max(...[0, 1, 2].map((k) => Math.abs(a[i + k] - b[i + k])));
          most = Math.max(most, d);
          changed += d > 0;
          lit += a[i + 1] != dark[i + 1];
          unsteady += a[i] != c[i] || a[i + 1] != c[i + 1] || a[i + 2] != c[i + 2];
        }
        return {most, changed, unsteady, lit: lit / (a.length / 4), images: [one, two], error: gl.getError()};
      };
    }, [layout, lampSizes()]);
    const same = async (scene) => {
      const {images, ...found} = await page.evaluate(() => compare()), wrong = found.most || found.unsteady || found.error || !(found.lit > .2);
      console.log(name, scene, `${found.changed} pixels differ, by ${found.most} at most; the lamps light ${Math.round(found.lit * 100)} %`, found.unsteady ? `(${found.unsteady} differ by themselves)` : '');
      failed ||= !!wrong;
      if (wrong || save) images.forEach((png, i) => writeFileSync(`${out}lamps-${name}-${scene}-${['rooms', 'all'][i]}.png`, Buffer.from(png, 'base64')));
    };
    // As --connected: x and z in render metres, yaw, pitch and the height of the feet.
    const at = async (scene, ...view) => {
      const off = await page.evaluate((view) => stand(view), view);
      if (off > .05) { failed = true; console.error(name, scene, `the eye is ${off} m off`); }
      await same(scene);
    };
    const doorway = ['bay-doorway', 0, -30.3, 0, .1], fork = ['fork', 0, -31.5, 0, .05];
    const breach = () => page.evaluate(() => (wasm.shoot(100, 2), wasm.shoot(100, 2), play(20)));
    if (process.argv.includes('--quick')) {
      await page.evaluate(() => stand([0, -25.5, 0, 0]));
      await breach();
      await at(...doorway);
      await at(...fork);
      return;
    }
    // The gun in a doorway, and what is seen through it.
    await at('hall', 0, 7, 0, .05);
    await at('lift-shut', 0, -10.8, 0, .1);
    await page.evaluate(() => (wasm.interact(performance.now()), play(700)));
    await same('lift-half-open');
    await page.evaluate(() => play(1500));
    await at('lift-doorway', 0, -12.1, 0, .1);
    await at('lift-from-bay', 0, -16, Math.PI, .2);
    await at('passage', 0, -20.3, 0, .12);
    await at('bay-door', 0, -25.5, 0, 0);
    await breach();
    await at(...doorway);
    await at(...fork);
    await at('stairs', -1.5, -33.5, -Math.PI / 2, -.12);
    await at('fork-doorway', 0, -36, 0, .1);
    await at('tunnel', -18, -35, 0, .05, 4);
    await at('store', -18.5, -45.5, -Math.PI / 2, .1, 4);
    await at('health', -17.6, -57, -.75, .2, 4);
    await at('ramp', -16.5, -57.5, Math.PI / 2, .15, 4);
    await at('join', 0, -55, 0, .05);
    await at('vault', 0, -61, Math.PI, .05);
    await at('crawler', 1, -45.4, .4, -.2);
    // A charged bolt at the crate ahead: caught as it dissolves.
    await page.evaluate(() => stand([-3.4, 7.72, 0, -.1]));
    const vanishing = await page.evaluate(async () => {
      const count = wasm.mesh_count();
      wasm.weapon_event(8, performance.now());
      wasm.weapon_event(3, performance.now());
      await play(3000);
      wasm.weapon_event(2, performance.now());
      for (let i = 0; i < 40 && wasm.mesh_count() == count; i++) await play(25);
      await play(150);
      return wasm.mesh_count() < count;
    });
    if (!vanishing) { failed = true; console.error(name, 'the crate stays'); }
    await same('dissolving-crate');
  });
}

// --crawler: the enemy in each state, seen from the hall, as crawler-<viewport>-<state>.png.
if (process.argv.includes('--crawler')) {
  const {PTR_FRAME, PTR_PARTS} = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
  await perform(async (page, shot) => {
    await page.evaluate(([frame, rows]) => {
      const memory = new Float32Array(wasm.memory.buffer), F = wasm.ptr(frame) / 4, C = wasm.ptr(rows) / 4;
      let feet = [0, -10], turned = 0, nodded = 0;
      // Put the feet at gameplay [x, y]. No export does this, so it finds them
      // in memory, from the spawn on.
      globalThis.stand = (x, y) => {
        for (let i = 0; i < memory.length; i++) {
          if (memory[i] == feet[0] && memory[i + 1] == feet[1] && !memory[i + 2]) memory.set([x, y], i);
        }
        feet = [Math.fround(x), Math.fround(y)];
      };
      // Look at the middle of the crawler.
      globalThis.face = () => {
        const d = [0, 1, 2].map(k => memory[C + 9 + k] - memory[F + 16 + k]);
        const yaw = Math.atan2(d[0], -d[2]), pitch = Math.atan2(d[1] + .3, Math.hypot(d[0], d[2]));
        wasm.look(yaw - turned, nodded - pitch, performance.now());
        turned = yaw, nodded = pitch;
      };
      globalThis.scene = async (ms) => {
        await play(ms);
        face();
        await play(0);
      };
    }, [PTR_FRAME, PTR_PARTS]);
    // The crawler goes on working while the player waits in the doorway, unseen.
    await page.evaluate(() => (stand(0, 39.3), play(1500)));
    await page.evaluate(() => (stand(1, 45.4), scene(0)));
    await shot('crawler-*-repair');
    await page.evaluate(() => scene(1010));
    await shot('crawler-*-warning');
    await page.evaluate(() => scene(620));
    await shot('crawler-*-charge');
    await page.evaluate(() => scene(900));
    await shot('crawler-*-recover');
    await page.evaluate(() => (wasm.shoot(100, 3), scene(900)));
    await shot('crawler-*-wreck');
  });
}

// --walker: the walker on its way over the floor, the stairs and the ramp, hit and as a wreck,
// as walker-<viewport>-<place>.png. Needs a build with WALKER=1.
if (process.argv.includes('--walker')) {
  const {PTR_FRAME, PTR_PARTS} = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
  await perform(async (page, shot) => {
    const found = await page.evaluate(([frame, rows]) => {
      const memory = new Float32Array(wasm.memory.buffer), F = wasm.ptr(frame) / 4;
      // Its rows follow the crawler's four. The first is its body.
      const C = wasm.ptr(rows) / 4 + 4 * 16;
      let turned = 0, nodded = 0;
      // Put the feet at gameplay [x, y, z]. As --crawler, it finds them in
      // memory by the spawn, but only once: on a slope they do not stay put.
      const feet = [];
      for (let i = 0; i < memory.length; i++) {
        if (memory[i] == 1.5 && memory[i + 1] == 32 && !memory[i + 2]) feet.push(i);
      }
      globalThis.stand = (...at) => feet.forEach((i) => memory.set(at, i));
      globalThis.walker = () => [memory[C + 9], -memory[C + 11], memory[C + 10]];
      globalThis.face = () => {
        const d = [0, 1, 2].map(k => memory[C + 9 + k] - memory[F + 16 + k]);
        const yaw = Math.atan2(d[0], -d[2]), pitch = Math.atan2(d[1] + .7, Math.hypot(d[0], d[2]));
        wasm.look(yaw - turned, nodded - pitch, performance.now());
        turned = yaw, nodded = pitch;
      };
      // Stand off the walker once it is at gameplay x, y or beyond in `along`.
      globalThis.meet = async (along, to, sign, off) => {
        // Only Rust's half of a frame, which moves its rows.
        for (let i = 0; i < 2000 && sign * (walker()[along] - to) < 0; i++) pass(50), wasm.frame(performance.now(), 1);
        const [x, y, z] = walker();
        stand(x + off[0], y + off[1], z + off[2]);
        await play(700);
        face();
        await play(0);
        return walker();
      };
      return memory[C + 13];
    }, [PTR_FRAME, PTR_PARTS]);
    if (!found) throw new Error('No walker in this build: use WALKER=1 npm run build');
    await page.evaluate(() => onkeydown({code: 'KeyF'}));
    const at = (...place) => page.evaluate(p => meet(...p), place);
    await at(0, -1, -1, [-1.3, -2, 0]);
    await shot('walker-*-floor');
    await at(0, -8, -1, [1.6, 1, -.2]);
    await shot('walker-*-stairs');
    // Round by the upper rooms to the head of the ramp, then down it.
    await at(1, 57, 1, [0, -2, 0]);
    await at(0, -10, 1, [3.4, .9, -.8]);
    await shot('walker-*-ramp');
    await page.evaluate(async () => { for (let i = 0; i < 8 && !(wasm.shoot(100, 3), 0); i++) await play(60); await play(1200); face(); await play(0); });
    await shot('walker-*-wreck');
  });
}

// --minimal: the minimal page (#361) on both viewports, as minimal-<viewport>.png. The
// picture must hold the solid of its Wasm module, where the camera sees it.
if (process.argv.includes('--minimal')) {
  const names = JSON.parse(readFileSync(new URL('../target/minimal/exports.json', import.meta.url)));
  const {PTR_FRAME, PTR_VERTICES, VERTEX_STRIDE} = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
  await Promise.all([
    ['desktop', {viewport: {width: 1280, height: 720}}],
    ['phone', {...devices['Pixel 7 landscape']}],
  ].map(async ([name, options]) => {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(60000);
    const fail = (...why) => { failed = true; console.error(name, ...why); };
    page.on('pageerror', (e) => fail('page error:', e.message));
    page.on('console', (m) => m.type() == 'error' && fail('console:', m.text()));
    page.on('request', (r) => r.url() == base + 'minimal/index.html' || fail('request:', r.url()));
    await page.addInitScript(({frame, ptr, memory, init, PTR_FRAME, PTR_VERTICES, VERTEX_STRIDE}) => {
      const start = WebAssembly.instantiate;
      WebAssembly.instantiate = async (...args) => {
        const made = await start(...args), e = made.instance.exports;
        // Where the middle of each triangle that faces the camera is on the screen, from 0
        // to 1, and which way it looks. The solid is convex, so nothing hides one of them.
        globalThis.seen = () => {
          const n = e[init](), read = (i, length) => [...new Float32Array(e[memory].buffer, e[ptr](i), length)];
          e[frame](innerWidth / innerHeight);
          const view = read(PTR_FRAME, 16), v = read(PTR_VERTICES, n * VERTEX_STRIDE), found = [];
          for (let i = 0; i < v.length; i += 3 * VERTEX_STRIDE) {
            const [a, b, c] = [0, 1, 2].map((k) => {
              const p = [...v.slice(i + k * VERTEX_STRIDE, i + k * VERTEX_STRIDE + 3), 1];
              const [x, y, , w] = [0, 1, 2, 3].map((row) => p.reduce((sum, value, column) => sum + value * view[4 * column + row], 0));
              return [x / w, y / w];
            });
            if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 0) continue;
            found.push({x: (a[0] + b[0] + c[0]) / 6 + .5, y: .5 - (a[1] + b[1] + c[1]) / 6, face: v.slice(i + 3, i + 6).join()});
          }
          return found;
        };
        return made;
      };
    }, {...names, PTR_FRAME, PTR_VERTICES, VERTEX_STRIDE});
    await page.goto(base + 'minimal/index.html');
    await page.waitForFunction(() => document.getElementById('h').textContent != 'loading');
    const status = await page.textContent('#h');
    if (status) fail('status:', status);
    // What is wrong with a picture, or with a black one of its size.
    const mistakes = (picture, blank) => page.evaluate(async ([data, blank]) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt())]));
      const {width, height} = image, canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d');
      context.fillRect(0, 0, width, height);
      if (!blank) context.drawImage(image, 0, 0);
      const {data: pixels} = context.getImageData(0, 0, width, height);
      const at = (x, y) => [...pixels.subarray(4 * ((y * height | 0) * width + (x * width | 0))).subarray(0, 3)].join();
      const wrong = [], shades = new Map(), triangles = seen();
      if (triangles.length < 6) wrong.push(`only ${triangles.length} triangles face the camera`);
      for (const {x, y, face} of triangles) {
        if (!(x > 0 && x < 1 && y > 0 && y < 1)) wrong.push(`${face} is off the screen`);
        else if (at(x, y) == '0,0,0') wrong.push(`${face} is not drawn`);
        else if (shades.has(face) && shades.get(face) != at(x, y)) wrong.push(`${face} has two shades`);
        else shades.set(face, at(x, y));
      }
      if (new Set(shades.values()).size < 3) wrong.push('its faces look alike');
      for (const x of [.01, .99]) for (const y of [.01, .99]) if (at(x, y) != '0,0,0') wrong.push(`something is in the corner ${x}, ${y}`);
      return wrong;
    }, [picture.toString('base64'), blank]);
    // As the page opens, then with the screen turned.
    const {width, height} = page.viewportSize();
    for (const [state, size] of [['', {width, height}], ['-turned', {width: height, height: width}]]) {
      await page.setViewportSize(size);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const picture = await page.screenshot({path: `${out}minimal-${name}${state}.png`}), wrong = await mistakes(picture, false);
      for (const what of wrong) fail(what + state);
      if (!(await mistakes(picture, true)).length) fail('the check passes for a blank canvas');
      console.log(name + state, wrong.length ? 'differs' : 'shows the solid');
    }
    const error = await page.evaluate(() => document.querySelector('canvas').getContext('webgl2').getError());
    if (error) fail('WebGL error', error);
    await page.close();
  }));
  await browser.close();
  server.close();
  process.exit(failed ? 1 : 0);
}

// --core, --walkable and --interior: the core page (#339), the walkable page (#380) or the
// interior page on both viewports, as core-<viewport>-<state>.png. The player walks through the page's own
// controls until the wall ahead stops them. In the interior they then draw both curtains, by mouse on
// the desktop and by touch on the phone, turn the star until the niche opens, look at the room again and swipe the light switch up.
const room = ['core', 'walkable', 'interior'].find((name) => process.argv.includes('--' + name));
if (room) {
  const names = JSON.parse(readFileSync(new URL(`../target/${room}/exports.json`, import.meta.url)));
  const {PTR_FRAME, FRAME_EYE_START, PTR_DRAPE, DRAPE_WIDE, DRAPE_HIGH, PTR_DIAL, PTR_CONSTANTS, LIGHT_CONSTANTS, STAR_X, STAR_Y, NICHE_X, NICHE_Y, NICHE_Z, NICHE_WIDE, NICHE_TALL} = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
  await Promise.all([
    ['desktop', {viewport: {width: 1280, height: 720}}],
    ['phone', {...devices['Pixel 7 landscape']}],
  ].filter(([name]) => !only || only == name).map(async ([name, options]) => {
    // A frame of the interior at a phone's full resolution takes software WebGL many seconds.
    const page = await browser.newPage(room == 'interior' ? {...options, deviceScaleFactor: 1} : options);
    page.setDefaultTimeout(180000);
    const fail = (...why) => { failed = true; console.error(name, ...why); };
    page.on('pageerror', (e) => fail('page error:', e.message));
    page.on('console', (m) => m.type() == 'error' && fail('console:', m.text()));
    await page.addInitScript(holdFrames);
    await page.addInitScript(({frame, ptr, memory, PTR_FRAME, FRAME_EYE_START, PTR_DRAPE, DRAPE_WIDE, DRAPE_HIGH, PTR_CONSTANTS, LIGHT_CONSTANTS, PTR_DIAL}) => {
      localStorage.maps = '256';
      const start = WebAssembly.instantiate;
      WebAssembly.instantiate = async (...args) => {
        const made = await start(...args), e = (made.instance ?? made).exports;
        if (!e[frame]) throw Error('No export frame');
        globalThis.eye = () => [...new Float32Array(e[memory].buffer, e[ptr](PTR_FRAME) + 4 * FRAME_EYE_START, 3)];
        // What the shader hears of the time of day, among other things.
        globalThis.values = () => new Float32Array(e[memory].buffer, e[ptr](PTR_CONSTANTS), 4 * LIGHT_CONSTANTS);
        // Where the curtains' inner edges are along the rod, 1.4 m above the floor, and where a place there is on the screen.
        const at = (curtain, i) => new Float32Array(e[memory].buffer, e[ptr](PTR_DRAPE) + 32 * (((curtain + .58) * DRAPE_HIGH | 0) * DRAPE_WIDE + i), 3);
        globalThis.edges = () => [at(0, DRAPE_WIDE - 1)[0], at(1, 0)[0]];
        // How the star is turned, and how far the niche is open.
        globalThis.dial = () => [...new Float32Array(e[memory].buffer, e[ptr](PTR_DIAL), 4)];
        globalThis.screen = (x, y = 1.4, z = -2.38) => {
          const v = new Float32Array(e[memory].buffer, e[ptr](PTR_FRAME), 16), [X, Y, , W] = [0, 1, 2, 3].map((i) => v[i] * x + v[4 + i] * y + v[8 + i] * z + v[12 + i]);
          return [(X / W + 1) / 2 * innerWidth, (1 - Y / W) / 2 * innerHeight];
        };
        return made;
      };
      // The interior page stops its workers when the light is found.
      const stop = Worker.prototype.terminate;
      Worker.prototype.terminate = function() { globalThis.settled = true, stop.call(this); };
    }, {...names, PTR_FRAME, FRAME_EYE_START, PTR_DRAPE, DRAPE_WIDE, DRAPE_HIGH, PTR_CONSTANTS, LIGHT_CONSTANTS, PTR_DIAL});
    await page.goto(`${base}${room}/index.html`);
    if (room == 'interior') {
      // Software WebGL would draw frames all the time, which leaves little for the light.
      await page.evaluate(() => draw(1));
      await page.waitForFunction(() => globalThis.settled || /error|needs/i.test(document.getElementById('h').textContent), null, {polling: 500});
      // Its line of frame times comes after a second of frames, and those after the first picture of the clouds, which takes software WebGL long.
      await page.evaluate(async () => { for (const end = Date.now() + 120000, h = document.getElementById('h'); h.textContent == 'loading' && Date.now() < end;) await draw(1); });
      if (!/^\d+ fps, [\d.]+ ms, worst [\d.]+ ms/.test(await page.textContent('#h'))) fail('frame times:', await page.textContent('#h'));
    }
    await page.waitForFunction(() => document.getElementById('h').textContent != 'loading');
    const status = await page.textContent(room == 'interior' ? '#d' : '#h');
    if (!/walk/.test(status)) fail('status:', status);
    await page.evaluate(() => draw(2));
    const shot = (state) => page.screenshot({path: `${out}${room}-${name}-${state}.png`});
    await shot('start');
    // Rust plays at most 250 ms a frame, so eight frames of walking cross the room. In the
    // interior the player starts turned towards the table: `aside` looks past it.
    const [from, near, far] = await page.evaluate(async ([touch, aside]) => {
      const send = (type, id, x, y) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type,
          {pointerType: 'touch', pointerId: id, clientX: x * innerWidth, clientY: y * innerHeight}));
      if (aside) send('pointerdown', 3, .8, .5), send('pointermove', 3, .8 + aside / .006 / innerWidth, .5), send('pointerup', 3, .8, .5);
      const from = eye();
      if (touch) send('pointerdown', 1, .2, .7), send('pointermove', 1, .2, .1);
      else dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyW'}));
      const pace = async (n) => {
        for (; n; n--) {
          await new Promise((r) => setTimeout(r, 250));
          await draw(1);
        }
        return eye();
      };
      const near = await pace(aside ? 10 : 16), far = await pace(4);
      if (touch) send('pointerup', 1, .2, .1);
      else dispatchEvent(new KeyboardEvent('keyup', {code: 'KeyW'}));
      return [from, near, far];
    }, [!!options.hasTouch, room == 'interior' ? -.34 : 0]);
    const gone = (a, b) => Math.hypot(b[0] - a[0], b[2] - a[2]);
    console.log(name, status, '| walked', gone(from, near).toFixed(2), 'm to the wall, then', gone(near, far).toFixed(2), 'm');
    if (gone(from, near) < 1) fail('the player did not move');
    if (gone(near, far) > .05) fail('the wall did not stop the player');
    if (room == 'interior') {
      // Back from the window and across until both curtains are in reach, then drag each edge to the middle.
      const [open, shut, near] = await page.evaluate(async (pointerType) => {
        const go = async (code, n) => {
          dispatchEvent(new KeyboardEvent('keydown', {code}));
          for (; n; n--) await new Promise((r) => setTimeout(r, 250)), await draw(1);
          dispatchEvent(new KeyboardEvent('keyup', {code}));
          await draw(1);
        };
        await go('KeyS', 2);
        await go('KeyD', 2);
        const open = edges(), near = [], sign = document.getElementById('g');
        for (const curtain of [0, 1]) {
          const side = curtain ? 1 : -1;
          const send = (type, x) => {
            const [clientX, clientY] = screen(x);
            document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType, pointerId: 4, clientX, clientY}));
          };
          const from = edges()[curtain] + .05 * side;
          send('pointermove', from);
          await draw(1);
          near.push(sign.className);
          send('pointerdown', from);
          for (let i = 1; i <= 8; i++) {
            send('pointermove', from * (1 - i / 8) + .03 * side);
            await new Promise((r) => setTimeout(r, 120));
            await draw(1);
          }
          near.push(sign.className);
          send('pointerup', 0);
          for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1);
        }
        return [open, edges(), near];
      }, options.hasTouch ? 'touch' : 'mouse');
      const text = (all) => all.map((x) => x.toFixed(2)).join(' to ');
      console.log(name, 'curtains open from', text(open), 'm, then from', text(shut), 'm | in reach', near.join(', '));
      if (shut[1] - shut[0] > .15 || open[1] - open[0] < .6) fail('the curtains did not close');
      // A finger is nowhere until it touches, so only a mouse is told before.
      if (!near.every((sign, i) => i % 2 ? sign.split(' ').includes('h') : options.hasTouch || sign == 'n')) fail('the sign of a curtain in reach:', near);
      await shot('curtains');
      // Look at the star and turn it by a quarter. Then try every order of colours, as the right one is a secret, look at the niche, and back.
      const face = (x, y, z) => page.evaluate(async ([x, y, z]) => {
        const send = (type, x, y) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType: 'touch', pointerId: 5, clientX: x, clientY: y}));
        const [ex, ey, ez] = eye(), [yaw, pitch] = x == null ? [0, -.1] : [Math.atan2(x - ex, ez - z), Math.atan2(y - ey, Math.hypot(x - ex, z - ez))];
        const [was, tilt] = globalThis.faced ?? [0, -.1];
        send('pointerdown', innerWidth - 9, 99);
        send('pointermove', innerWidth - 9 + (yaw - was) / .006, 99 + (tilt - pitch) / .006);
        send('pointerup', 0, 0);
        globalThis.faced = [yaw, pitch];
        await draw(1);
      }, [x, y, z]);
      await face(STAR_X, .78, -STAR_Y);
      const turned = await page.evaluate(async ([pointerType, x, z]) => {
        const [left, y] = screen(x, .78, z), turn = (quarters) => {
          const far = quarters * Math.PI / 2 / 4.5 * Math.min(innerWidth, innerHeight) / 2;
          const send = (type, x) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType, pointerId: 6, clientX: x, clientY: y}));
          send('pointerdown', left);
          send('pointermove', left + far);
          send('pointerup', left + far);
        };
        turn(1);
        for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1);
        const turned = dial().slice(0, 2).map(Math.round).join();
        // What counts is where the star is let go, so this takes no time. It starts and ends with green at the window.
        turn(-1);
        for (let i = 0; i < 4 * 27; i++) {
          const order = [i % 4, ...[4, 12, 36].map((n) => 1 + (i / n | 0) % 3)];
          order.forEach(turn);
          turn(-order.reduce((a, b) => a + b));
        }
        for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1);
        return turned;
      }, [options.hasTouch ? 'touch' : 'mouse', STAR_X, -STAR_Y]);
      await shot('star');
      await page.evaluate(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1); });
      const [, , deep, aside] = await page.evaluate(() => dial());
      console.log(name, 'star turned to', turned, '| niche open', aside.toFixed(2), 'm');
      if (turned != '0,1' || !(deep > .02 && aside > NICHE_WIDE - .01)) fail('the star did not open the niche');
      await face(NICHE_X, NICHE_Z + NICHE_TALL / 2, -NICHE_Y - NICHE_WIDE / 2);
      await shot('niche');
      await face(null);
    }
    // Turn around by touch, which both pages take.
    await page.evaluate(async () => {
      const send = (type, x) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type,
          {pointerType: 'touch', pointerId: 2, clientX: x, clientY: innerHeight / 2}));
      send('pointerdown', innerWidth - 9);
      send('pointermove', innerWidth - 9 - 2.6 / .006);
      send('pointerup', innerWidth - 9 - 2.6 / .006);
      await draw(2);
    });
    await shot('walked');
    if (room == 'interior') {
      // Back along the wall to the light switch, face to it. A swipe up is night with the lamp on.
      const [day, near, night, held] = await page.evaluate(async ([pointerType, K]) => {
        const go = async (code, n) => {
          dispatchEvent(new KeyboardEvent('keydown', {code}));
          for (; n; n--) await new Promise((r) => setTimeout(r, 250)), await draw(1);
          dispatchEvent(new KeyboardEvent('keyup', {code}));
          await draw(1);
        };
        const send = (type, x, y, kind = 'touch', pointerId = 5) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType: kind, pointerId, clientX: x, clientY: y}));
        const turn = async (x, y) => (send('pointerdown', innerWidth - 9, 9), send('pointermove', innerWidth - 9 + x / .006, 9 + y / .006), send('pointerup', 0, 0), await draw(1));
        // The player looks 2.6 to the left of the window. To its left wall first, then along that to the one behind.
        await turn(2.6 - Math.PI / 2, 0);
        await go('KeyW', 6);
        await turn(-Math.PI / 2, 0);
        await go('KeyW', 6);
        await go('KeyS', 1);
        await turn(0, .25);
        const night = () => values()[K], day = night(), near = [], sign = document.getElementById('g');
        const [x, y] = screen(-1.2, 1.15, 2.49);
        send('pointermove', x, y, pointerType);
        await draw(1);
        near.push(sign.className);
        send('pointerdown', x, y, pointerType);
        for (let i = 1; i <= 5; i++) send('pointermove', x, y - i * innerHeight / 30, pointerType), await draw(1);
        near.push(sign.className);
        send('pointerup', x, y, pointerType);
        for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1);
        return [day, near, night(), near.pop()];
      }, [options.hasTouch ? 'touch' : 'mouse', 4 * 9 + 3]);
      console.log(name, 'the light switch: night', day, 'to', night, '| in reach', near[0], '| held', held);
      if (day || night != 1 || !held.split(' ').includes('h') || !options.hasTouch && near[0] != 'n') fail('the light switch did not turn day into night');
      await shot('switch');
      await page.evaluate(async () => {
        const send = (type, x) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType: 'touch', pointerId: 6, clientX: x, clientY: innerHeight / 2}));
        send('pointerdown', innerWidth - 9);
        send('pointermove', innerWidth - 9 + 2.8 / .006);
        send('pointerup', 0);
        await draw(2);
      });
      await shot('night');
    }
    if (room == 'interior') {
      // The top-left corner opens the options, over a picture that shows what each one does.
      await page.mouse.click(30, 30);
      if (!await page.evaluate(() => document.querySelector('dialog').open)) fail('the corner did not open the options');
      for (const size of ['512', '2048']) {
        await page.selectOption('select', size);
        await page.waitForFunction(() => !document.querySelector('select').disabled, null, {polling: 100});
        await page.evaluate(() => draw(1));
        await shot('textures-' + size);
      }
      await page.getByLabel('Reflections').uncheck();
      await page.evaluate(() => draw(1));
      await shot('plain');
      // The dialog stays on top in fullscreen, where a click reaches it, and the picture fills the screen.
      const wide = page.getByLabel('Fullscreen');
      for (const on of [true, false]) {
        await wide.click();
        await page.waitForFunction((on) => !!document.fullscreenElement == on && [...document.querySelectorAll('input')].at(-1).checked == on, on, {polling: 100});
        await page.evaluate(() => draw(1));
        if (on) await shot('fullscreen');
      }
      await page.getByLabel('Show FPS').uncheck();
      await page.getByLabel('Show help').uncheck();
      await page.evaluate(() => draw(1));
      if (await page.evaluate(() => document.body.innerText.includes('fps') || document.getElementById('d').checkVisibility())) fail('the texts are still on show');
      await page.getByRole('button', {name: 'Close'}).click();
      if (await page.evaluate(() => document.querySelector('dialog').open)) fail('the options did not close');
      await page.evaluate(() => draw(1));
      await shot('bare');
    }
    const error = await page.evaluate(() => document.querySelector('canvas').getContext('webgl2').getError());
    if (error) fail('WebGL error', error);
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
    await page.waitForFunction(() => /Playable/.test(document.querySelector('dialog')?.textContent));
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
    try { f(globalThis.held?.() ?? t); } finally { left || done(); } // An error must not hang the check.
  });
  requestAnimationFrame = f => { left ? request(f) : held.push(f); };
  globalThis.draw = n => new Promise(resolve => {
    left = n;
    done = resolve;
    held.splice(0).forEach(request);
  });
}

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
    await page.waitForFunction(() => /Playable/.test(document.querySelector('dialog')?.textContent));
    await page.getByText('II', {exact: true}).click();
    const maps = page.getByLabel('Textures (reloads)');
    await maps.waitFor();
    if (await maps.inputValue() != '512') throw Error('Expected default maps');
    await Promise.all([page.waitForEvent('load'), maps.selectOption('256')]);
  }
  // Both start at 256². The desktop's default 512 replaces them after the first frame.
  const side = options.hasTouch ? 256 : 512;
  await page.waitForFunction(side => {
    const text = document.querySelector('dialog')?.textContent || '';
    return text.includes('(256²)') && text.includes('Playable at') &&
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
