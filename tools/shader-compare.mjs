// Checks that the minified shaders (ADR-0065) draw the same pixels as the
// readable ones, in headless Chromium. Run it when tools/glsl-min.mjs or a
// shader changes. Needs Playwright.
//
//   play:  the shipped page twice, with a stepped clock and scripted input:
//          every weapon, shots, a breaking light, the flashlight, walking
//   views: fixed cameras in the diagnostics build, with the rarer effects
//          forced on through their uniforms
//
// Both canvases must match in every byte of every compared frame. On a
// mismatch it saves both frames to dist/shots/shaders/ and fails. --save keeps
// every frame, to see what was compared.
import {strict as assert} from 'node:assert';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {server} from './serve.mjs';
import {install, layout} from './capture.mjs';
import {lampSizes} from './lamps.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
const out = new URL('../dist/shots/shaders/', import.meta.url).pathname;
rmSync(out, {recursive: true, force: true});
mkdirSync(out, {recursive: true});
const size = {width: 640, height: 360};

function build(...args) {
  execFileSync(process.execPath, ['tools/build.mjs', ...args], {stdio: ['ignore', 'ignore', 'inherit']});
  return JSON.parse(readFileSync(new URL('../target/shaders.json', import.meta.url)));
}

// Runs in the page. Compiles `want` in place of whichever version the page
// ships, and hashes what the canvases hold right after a frame.
function shim({plain, small, want}) {
  const swaps = new Map();
  for (const f of Object.keys(plain)) {
    const target = (want == 'small' ? small : plain)[f];
    swaps.set(plain[f], [f, target]).set(small[f], [f, target]);
  }
  const compiled = new Set(), errors = [], force = {}, names = new WeakMap();
  const proto = WebGL2RenderingContext.prototype, {shaderSource, compileShader, attachShader} = proto;
  proto.shaderSource = function (shader, source) {
    // The page sets macros at run time: one of room.frag with #bilinear, one in the program
    // for surfaces without the metal finish, one for daylight and the parts of the island.
    const off = [['CUBIC 1', 'CUBIC 0'], ['METAL true', 'METAL false'], ['SKY false', 'SKY true'],
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => ['PART 0', 'PART ' + n])].filter(([, to]) => source.includes('#define ' + to));
    const swap = swaps.get(off.reduce((s, [from, to]) => s.replace(to, from), source));
    if (!swap) errors.push('unknown shader ' + source.slice(0, 80));
    else {
      compiled.add(swap[0]);
      names.set(shader, swap[0]);
    }
    shaderSource.call(this, shader, swap ? off.reduce((s, [from, to]) => s.replace(from, to), swap[1]) : source);
  };
  proto.compileShader = function (shader) {
    compileShader.call(this, shader);
    if (!this.getShaderParameter(shader, this.COMPILE_STATUS)) errors.push(this.getShaderInfoLog(shader));
  };
  // force['uniform2f W'] = [..] sets that uniform of the room's programs for
  // each draw and then puts the page's value back. The program of its depth
  // pass, the last with room.vert, gets those it has too (ADR-0091).
  // Programs that start after the first draw are the island's, where no run goes.
  const programs = {}, rooms = [];
  let drawn = false;
  proto.attachShader = function (program, shader) {
    attachShader.call(this, program, shader);
    if (drawn) return;
    if (names.has(shader)) programs[names.get(shader)] = program;
    if (names.get(shader) == 'room.frag') rooms.push(program);
  };
  function forced(gl, draw) {
    drawn = true;
    const now = gl.getParameter(gl.CURRENT_PROGRAM), undo = [];
    if (rooms.includes(now) || now == programs['room.vert']) for (const [k, values] of Object.entries(force)) {
      const [fn, name] = k.split(' '), at = gl.getUniformLocation(now, name);
      if (!rooms.some((p) => gl.getUniformLocation(p, name))) throw Error('room.frag has no uniform ' + name);
      if (!at) continue;
      const old = gl.getUniform(now, at);
      gl[fn](at, ...values);
      undo.push(() => gl[fn](at, ...(old.length ? old : [old])));
    }
    draw();
    undo.forEach((f) => f());
  }
  // Frames nobody compares need no picture of the room, which is most of the
  // time on software WebGL. Shadow maps persist, so they are always drawn.
  const {drawArrays} = proto;
  proto.drawArrays = function (...args) {
    if (!compare.skip || this.canvas != document.querySelector('canvas') || this.getParameter(this.CURRENT_PROGRAM) == programs['shadow.vert']) forced(this, () => drawArrays.apply(this, args));
  };
  const hash = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
  window.compare = {
    compiled, errors, force, skip: false,
    // Every mode of the bolt shader over the last frame: a normal and a
    // charged bolt, steam of three ages, and the shards of a broken light.
    effects() {
      const gl = document.querySelector('canvas').getContext('webgl2'), bolt = programs['bolt.frag'], room = programs['room.frag'];
      const at = (name) => gl.getUniformLocation(bolt, name), old = gl.getParameter(gl.CURRENT_PROGRAM);
      const view = gl.getUniform(room, gl.getUniformLocation(room, 'V'));
      gl.useProgram(bolt);
      gl.uniformMatrix4fv(at('V'), false, view);
      gl.uniform2f(at('R'), .8, 1.43);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DEPTH_TEST);
      for (const [mode, x, y, z, w, count] of [[0, -1, 2, 5, .3, 3], [1, 1, 2, 5, .4, 3], [-.2, -1, 1, 5, .3, 3],
        [-.5, 0, 1, 5, .4, 3], [-.8, 1, 1, 5, .5, 3], [2, -.7, 3, 6, .3, 54], [2, .7, 3, 6, .6, 54], [2, 0, 2, 6, 3.3, 54]]) {
        gl.uniform1f(at('W'), mode);
        gl.uniform4f(at('G'), x, y, z, w);
        gl.drawArrays(gl.TRIANGLES, 0, count);
      }
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.useProgram(old);
      const error = gl.getError();
      if (error) errors.push('WebGL error ' + error);
    },
    // Synchronous reads, before the browser clears the drawing buffers.
    grab(keep) {
      const canvases = [...document.querySelectorAll('canvas')].filter((c) => c.width);
      const read = canvases.map((c) => {
        const copy = new OffscreenCanvas(c.width, c.height).getContext('2d', {willReadFrequently: true});
        copy.drawImage(c, 0, 0);
        return copy.getImageData(0, 0, c.width, c.height).data;
      });
      const images = keep ? canvases.map((c) => c.toDataURL().split(',')[1]) : [];
      const colours = read.map((d) => new Set(new Uint32Array(d.buffer)).size);
      return Promise.all(read.map(hash)).then((hashes) => ({hashes, colours, images}));
    },
  };
}

// A clock that moves only when told to, so both runs see the same times.
function clock() {
  let now = 1000, queue = [];
  performance.now = () => now;
  Math.random = () => 0; // the film grain
  window.requestAnimationFrame = (fn) => queue.push(fn);
  localStorage.maps = '256';
  window.step = (n = 1, ms = 20) => {
    for (; n; n--) {
      now += ms;
      const run = queue;
      queue = [];
      run.forEach((fn) => fn(now));
    }
  };
  // Desktop input only acts while the canvas holds the pointer.
  const canvas = () => document.querySelector('canvas');
  Object.defineProperty(document, 'pointerLockElement', {get: canvas});
  window.mouse = (type) => (type == 'down' ? canvas().onmousedown : onmouseup)({button: 0, preventDefault() {}});
  window.framesWaiting = () => queue.length;
}

const key = (code, type = 'down') => ['key', code, type];
const step = (n) => ['step', n];
const shot = (name) => ['shot', name];
const drag = (x, y) => ['drag', x, y];
const equip = (n) => [key('Digit' + n), step(1), step(12), shot(n + '-switch'), step(60), shot(n + '-aim')];
const fire = (n) => [['mouse', 'down'], step(1), ['mouse', 'up'], step(1), shot(n + '-fired'),
  step(3), shot(n + '-recoil'), step(8), shot(n + '-bolt')];
const script = [
  step(3), shot('start'),
  key('KeyF'), step(1), shot('flashlight'),
  ...[1, 2, 3].flatMap((n) => [...equip(n), ...fire(n), step(60), key('KeyI'), step(5), shot(n + '-inspect'), key('KeyI'), step(5)]),
  // Up at the nearest panel: a shot breaks it.
  key('KeyF'), drag(0, -.6), step(2), shot('up'), ...fire('panel'), step(20), shot('shards'), step(60), shot('after-shards'),
  drag(0, .6), key('KeyW'), step(50), shot('walk'), step(70), shot('walk-far'), key('KeyW', 'up'), step(5), shot('end'),
];

async function perform(page, [kind, a, b]) {
  if (kind == 'key') await page.evaluate(([code, type]) => window['onkey' + type]({code, preventDefault() {}}), [a, b]);
  else if (kind == 'step') await page.evaluate((n) => {
    compare.skip = true;
    step(n);
    compare.skip = false;
  }, a);
  else if (kind == 'mouse') await page.evaluate((type) => window.mouse(type), a);
  // The page turns .0025 radians per pixel.
  else await page.evaluate(([x, y]) => onmousemove({movementX: x / .0025, movementY: y / .0025}), [a, b]);
}

async function open(url, data, scripts) {
  const page = await browser.newPage({viewport: size});
  const errors = [];
  page.setDefaultTimeout(120000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() == 'error' && errors.push(m.text()));
  await page.addInitScript(shim, data);
  for (const [fn, arg] of scripts) await page.addInitScript(fn, arg);
  await page.goto(url);
  return {page, check: async () => {
    assert.deepEqual([...errors, ...await page.evaluate(() => compare.errors)], []);
    assert.deepEqual(await page.evaluate(() => [...compare.compiled].sort()), Object.keys(data.plain).sort());
  }};
}

async function play(shaders, want, keep) {
  const {page, check} = await open(base, {...shaders, want}, [[clock]]);
  await page.waitForFunction(() => framesWaiting(), null, {polling: 100});
  const frames = {};
  for (const action of script) {
    if (action[0] != 'shot') await perform(page, action);
    // Draw and read in one task, or the buffers may already be cleared. The
    // weapon canvas keeps its last drawing until something changes.
    else frames['play-' + action[1]] = await page.evaluate((keep) => {
      step(1);
      return compare.grab(keep);
    }, keep && keep.has('play-' + action[1]));
  }
  await check();
  await page.close();
  return frames;
}

// [x, z, yaw, pitch, feet], and uniforms to force.
const cameras = {
  corridor: [[0, 10, 0, 0]], floor: [[0, 10, 0, -.47]], cargo: [[-3.4, 7.72, 0, 0]], wall: [[5.5, 2, Math.PI / 2, 0]],
  close: [[5.75, 2, Math.PI / 2, 0]], ceiling: [[0, 8, 0, 1]], service: [[0, -12.9, 0, .05]], passage: [[0, -18.5, 0, .12]],
  stores: [[.9, -26.6, -.42, .16]], return: [[-.5, -29, Math.PI, .1]], hall: [[0, -40, 0, .05]], upper: [[-18, -35, 0, .05, 4]],
  vault: [[0, -61, 0, .05]],
  flashlight: [[0, 6, 0, -.3], {'uniform3f Y': [0, -.2955, -.9553]}],
  // Every lamp shows its fracture.
  broken: [[0, 8, 0, .9]],
  impact: [[0, 10, 0, 0], {'uniform4f J': [0, 1.5, 5, 4]}],
  vapor: [[0, 10, 0, 0], {'uniform4f Z': [0, 1, 4, 3.5]}],
  slab: [[0, -9.5, 0, 0], {'uniform2f W': [.7, .7], 'uniform4f T': [.2, 1.6, -.2, 1.5]}],
  lift: [[0, -9.5, 0, .2], {'uniform1f H': [1.8]}],
  effects: [[0, 10, 0, 0]],
  gamma: [[0, 10, 0, -.2], {'uniform1f X': [0]}],
};

async function views(shaders, want, keep, hash = '') {
  const options = {layout, mode: 'baseline', side: 512, scale: 1, exportMaps: false};
  const {page, check} = await open(base + 'diagnostics/index.html' + hash, {...shaders, want}, [[install, options]]);
  await page.waitForFunction(() => {
    const status = document.querySelector('#h').textContent;
    if (status != 'loading') throw Error(status);
    return !!capture.draw;
  });
  const frames = {};
  for (const [name, [view, force = {}]] of Object.entries(cameras)) {
    if (hash && name != 'close') continue;
    const id = 'view-' + name + hash.replace('#', '-');
    frames[id] = await page.evaluate(({view, force, effects, broken, keep, sizes}) => {
      Object.assign(compare.force, force);
      // The first clip box of each lamp says whether it is broken (lamps.glsl).
      const gl = document.querySelector('canvas').getContext('webgl2');
      const mark = (value) => {
        for (let i = 0; broken && i < sizes.count; i++) gl.bufferSubData(gl.UNIFORM_BUFFER, (i * sizes.stride + 18) * 4, new Float32Array([value]));
      };
      mark(1);
      // capture.time draws at any size and reads one pixel back.
      capture.time({view, frames: 1, warm: 0});
      if (effects) compare.effects();
      mark(0);
      for (const k in force) delete compare.force[k];
      return compare.grab(keep);
    }, {view, force, effects: name == 'effects', broken: name == 'broken', sizes: lampSizes(), keep: keep && keep.has(id)});
  }
  await check();
  await page.close();
  return frames;
}

async function compare(run) {
  const both = (keep) => Promise.all(['plain', 'small'].map((want) => run(want, keep)));
  const save = (runs, names) => runs.forEach((frames, i) => names.forEach((n) => frames[n].images.forEach((png, k) =>
    writeFileSync(`${out}${n}-${k}-${['plain', 'small'][i]}.png`, Buffer.from(png, 'base64')))));
  const every = process.argv.includes('--save') && {has: () => true};
  const runs = await both(every), [plain, small] = runs, names = Object.keys(plain);
  assert.deepEqual(Object.keys(small), names);
  const different = names.filter((n) => plain[n].hashes.join() != small[n].hashes.join());
  for (const n of names) assert(plain[n].colours[0] > 50, n + ' is blank');
  if (different.length) console.error(`${different.length} of ${names.length} frames differ: ${different.join(' ')}`);
  if (every) save(runs, names);
  else if (different.length) save(await both(new Set(different)), different);
  return {names, different, distinct: new Set(names.map((n) => plain[n].hashes.join())).size};
}

// The diagnostics build ships the readable shaders and the page the minified
// ones, so each run swaps one side. The production build goes last.
const diagnostic = build('--diagnostics'), production = build();
const browser = await chromium.launch({args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port + '/';
try {
  const results = await Promise.all([
    compare((want, keep) => play(production, want, keep)),
    compare((want, keep) => views(diagnostic, want, keep)),
    compare((want, keep) => views(diagnostic, want, keep, '#bilinear')),
  ]);
  const different = results.flatMap((r) => r.different);
  for (const {names, distinct} of results) console.log(`${names.length} frames compared, ${distinct} distinct: ${names.join(' ')}`);
  if (different.length) {
    console.error('see ' + out);
    process.exitCode = 1;
  } else console.log('minified and readable shaders draw identical pixels, ' + browser.version());
} finally {
  server.close();
  await browser.close();
}
