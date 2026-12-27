// Modules are bundled in this order, chosen by the packed size with deflate, which
// the page no longer uses (ADR-0117).
import {recoilAt} from './bolt.js';
import {weapons} from './weapons.js';
import {compression, savedSide} from '../../modules/materials/refine.js';
import {startPrograms} from './programs.js';
import {createPost, resolveScene} from '../../modules/post/post.js';
import {createRenderer} from '../../modules/level/renderer.js';
import {createShadows} from '../../modules/shadows/shadows.js';
import {NAMES, SAMPLERS, createPasses} from './passes.js';
import {createOverlay} from './overlay.js';
import {checkPrograms, fitCanvas, openGl} from '../../core/render.js';
import {createHud} from './hud.js';
import {createLoader} from './load.js';
import {createHack} from './hack.js';
import {createInput} from './input.js';
import {createEffects} from './effects.js';
// Start-up, the frame loop and every call into Wasm. Runs inside the packed
// page. The loader passes the wasm bytes as `W` and the page's size as `Z`.
/* global W, Z, ISLAND, DIAGNOSTICS */
// Milliseconds from navigation. Upload and frame times measure CPU submission.
let previous = 0, timings = '';
function stage(name) {
  const end = performance.now();
  timings += name + ' ' + Math.round(end - previous) + ' ms. ';
  previous = end;
}
stage('Boot');
const c = document.querySelector('canvas');
const {hud, bytes, updateFrameStats, showStats} = createHud();
// Laptops with two GPUs may otherwise give the page the slower one. The scene
// is drawn into its own multisampled target, so the canvas needs neither.
const gl = openGl(c, {powerPreference: 'high-performance', antialias: false, depth: false});

// The driver or the browser may drop the context, even while the shaders compile, and
// the canvas then stays blank, white on Windows. Say so, with the times of the start so
// far, and load the page again once the browser can draw. A page that was loaded for
// this and is lost within a minute too does not ask for the context back, or it could
// reload for ever. The hidden canvas stops the frame loop below.
c.addEventListener('webglcontextlost', (ev) => {
  if (!history.state || performance.now() > 6e4) ev.preventDefault();
  c.hidden = true;
  hud.hidden = false;
  hud.textContent = 'Graphics lost at ' + Math.round(performance.now()) + ' ms. Reload to try again. ' + timings;
});
c.addEventListener('webglcontextrestored', () => {
  history.replaceState(1, '');
  location.reload();
});

stage('WebGL');
const programs = startPrograms(gl);
WebAssembly.instantiate(W).then(async ({module, instance: {exports: e}}) => {
  stage('Wasm');
  // The game always starts at 256²; a larger selection follows in the
  // background after the first frame (ADR-0044). Diagnostics use the build default.
  const packed = compression(gl, navigator.deviceMemory);
  const target = savedSide(() => localStorage.maps, packed);
  const seed = ISLAND ? new URLSearchParams(location.search).get('seed') : 0;
  // The loading screen, until the player can move.
  let loader = DIAGNOSTICS ? null : createLoader(gl, c, e, resolveScene);
  let side = 256, n = DIAGNOSTICS ? e.init(0, seed) : await loader.make(side, seed);
  if (!n) throw hud.textContent = 'Texture allocation failed';
  stage('Generation');
  const boost = document.createElement('div');
  boost.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);color:#8f8;font:14px monospace;pointer-events:none';
  boost.className = 'boost';
  document.body.append(boost);
  if (DIAGNOSTICS) side = globalThis.capture.prepare(e);
  const M = e.memory.buffer;
  const F = new Float32Array(M, e.ptr(PTR_FRAME), FRAME_LEN);

  // A lost context has no programs to check, and its message is up already.
  if (gl.isContextLost()) return;
  // What is left of the shaders' compiling.
  checkPrograms(gl, programs);
  stage('Shaders');
  const effects = createEffects();
  const renderer = createRenderer(gl, programs, module, M, e.ptr, F, n, side, stage, createShadows, createPost, NAMES, SAMPLERS), {materials} = renderer;
  // How many of the mesh's first vertices are the windows' glass: Rust puts them there.
  const mesh = new Float32Array(M, e.ptr(PTR_VERTICES), MAX_VERTICES * VERTEX_STRIDE);
  const glazed = () => {
    let i = 0;
    while (mesh[i * VERTEX_STRIDE + 8] % LAYER_SPAN == GLASS) i += 3;
    return i;
  };
  let panes = glazed();
  // A lost context invalidates the job; the live pair stays as it was.
  c.addEventListener('webglcontextlost', () => materials.cancel('context lost'));

  // Device input and weapon feedback are independent modules bundled into this page.
  const gun = createOverlay(c, e, gl, programs), {overlay, drawGun, select, narrow, accent, hot} = gun;
  const passes = createPasses(gl, programs, renderer, M, e.ptr, F, effects, gun);
  const drawHack = ISLAND && createHack(overlay, new Float32Array(M, e.ptr(PTR_HACK), HACK_COLS * HACK_ROWS * 4 + 4), (i) => e.hack_node(i, performance.now()));
  // The weapon on screen, the milliseconds since its switch began, pauses left
  // out, and Rust's bits of broken lamps.
  let slot = 0, equipping = Infinity, broken = 0;
  // When the display lights its next cell of restored health.
  let lightAt = 0;
  let last = 0, frames = 0, second = 0, worst = 0, gpu = 0, gpuFrames = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const input = createInput(c, e, bytes, accent, hot, () => {
    last = frames = worst = gpu = gpuFrames = 0;
  }, DIAGNOSTICS ? side : target, showStats, packed, !!loader);
  // HUD, once a second: frames, average and worst frame time, and the GPU's
  // time per frame where the browser offers a timer query (most desktops).
  // The idle frame loop reuses its buffers, so garbage collection cannot stall it:
  // queries are reused, uniforms are read from F at an offset.
  const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2'), queries = [], spare = [], none = [];
  stage('Setup');
  const ready = 'Ready at ' + Math.round(previous) + ' ms (' + side + '²). ' + (packed ? '' : 'No 2048² textures: needs ETC2 or BC and 8 GB of reported memory. ');
  let submitted = '';
  (materials.onchange = () => input.startup.textContent = ready + timings + submitted + materials.text)();
  let starting = true;
  const loop = (now) => {
    if (!DIAGNOSTICS) requestAnimationFrame(loop);
    if (input.paused && !loader || c.hidden) return;
    if (starting) stage('Wait');
    const dt = last ? (now - last) / 1000 : 0;
    if (!last) second = now;
    last = now;
    worst = Math.max(worst, dt);
    while (queries[0] && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = queries.shift();
      if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) gpu += gl.getQueryParameter(q, gl.QUERY_RESULT), gpuFrames++;
      spare.push(q);
    }
    if (++frames && now - second > 1000) {
      updateFrameStats(frames, now - second, worst, gpu, gpuFrames);
      frames = worst = gpu = gpuFrames = 0;
      second = now;
    }
    // Twice the CSS pixels at most, unless the player asks for all of the screen's (ADR-0095).
    const [w, h] = fitCanvas(c, input.full ? Infinity : 2);
    // Rust brings the game to this moment; dt below only drives drawing.
    const weapon = DIAGNOSTICS ? globalThis.capture.camera(e, F, w / h) : e.frame(now, w / h);
    effects.advance(dt);
    let shotCount = 0;
    // Everything hit since the last frame.
    const boltEvents = new Float32Array(M, e.projectile_event_ptr(), e.projectile_event_count() * 5);
    for (let i = 0; i < boltEvents.length; i += 5) {
      const result = boltEvents[i + 4];
      if (result >= 0) {
        const next = e.broken_lights();
        if (next != broken) {
          const i = 31 - Math.clz32(next ^ broken);
          effects.shatter([0, 1, 2].map((k) => e.light_at(i, k)));
          broken = next;
        }
        if (result) {
          effects.vaporize((shotCount || n) - result, boltEvents[i], boltEvents[i + 1], boltEvents[i + 2]);
          shotCount = result;
        }
        effects.hit(now, boltEvents[i + 3]);
      }
    }
    // The suit (ADR-0089), the crawler (ADR-0090) and the lock: one cue per event, and
    // the suit's marks on the view.
    const health = F[HEALTH], suit = F[SUIT_EVENTS], restarted = F[WORLD_CHANGES] & RESTARTED;
    for (let i = 0; i < 4; i++) {
      if (suit >> i & 1) input.audio.shot(7 + i);
      if (F[ENEMY_EVENTS] >> i & 1) input.audio.shot(12 + i);
      if (F[HACK_EVENTS] >> i & 1) input.audio.shot([16, 12, 14, 10][i]);
    }
    if (suit & (SHIELD_BROKEN | HEALTH_LOST)) effects.struck(now, suit & SHIELD_BROKEN, F[HURT_RIGHT], F[HURT_AHEAD]);
    if (!health) input.audio.trigger(EVENT_SECONDARY); // a charge ends with the player
    if (restarted) {
      input.restart();
      input.cells = 10;
      broken = e.broken_lights();
      effects.age = 1;
      effects.glass.length = 0;
    }
    // Cells go out at once and light up one after another.
    let cells = Math.ceil(health / 10), shield = F[SHIELD] * 8 | 0;
    if (cells > input.cells) {
      if (now >= lightAt) lightAt = now + 90, cells = input.cells + 1;
      else cells = input.cells;
    }
    if (cells != input.cells || shield != input.shield) input.dirty = true;
    input.cells = cells;
    input.shield = shield;
    // The layout and Rust's scope place the muzzle; Rust commits and launches
    // the shot itself, so drawing can never fire or move a bolt.
    e.aim_pose(narrow(w, h));
    const cooling = weapon >>> STATE_RELOADING & 1, hud = e.weapon_hud();
    equipping += dt * 1000;
    if (weapon >>> STATE_SLOT != slot) {
      select(slot, weapon >>> STATE_SLOT);
      slot = weapon >>> STATE_SLOT;
      equipping = 0;
    }
    const recipe = weapons[slot], equip = Math.min(1, equipping / e.weapon_rule(slot, 5));
    input.morph = reduced.matches ? +(equip == 1) : equip;
    // Rust's scope sets the zoom, aim and range. Reduced motion only skips
    // drawing the gun between rest and the lens; it never reaches Rust.
    const scope = e.weapon_scope(0), zoom = e.weapon_scope(1);
    input.scope = reduced.matches ? +(scope == 1) : scope;
    if (scope == 1) input.range = e.aim_distance();
    // Displayed shots of the active mode, its capacity and the reload state.
    const count = hud & 255, capacity = hud >> 8;
    const charge = input.feedback(now, count, capacity, cooling, (weapon & STATE_FRACTION_MASK) / STATE_FRACTION_ONE);
    if (charge != input.charge || count != input.count || cooling != input.cooling) input.dirty = true;
    input.charge = charge;
    input.count = count;
    input.capacity = capacity;
    input.cooling = cooling;
    const fired = weapon & 1 << STATE_SHOT;
    const power = (weapon >>> STATE_POWER & STATE_FRACTION_MASK) / STATE_FRACTION_ONE;
    if (fired) {
      input.audio.shot(power ? 2 : recipe.cue);
      input.kickPower = power;
      input.kick = recipe.kick;
      input.firedAt = reduced.matches ? -Infinity : now;
    }
    const recoil = recoilAt(now - input.firedAt, input.kickPower, reduced.matches, input.kick);
    // At READY the charge stops changing, but the arcs and sparks still move.
    const animateOrb = !cooling && charge && !input.inspect && !reduced.matches;
    if (!loader && (fired || input.dirty || recoil || animateOrb || equip < 1 || scope || overlay.width != w || overlay.height != h)) {
      drawGun(w, h, input, recoil, reduced.matches);
      // Draw once more after a switch ends or the scope comes down.
      input.dirty = recoil || scope || equip < 1;
    }
    input.audio.frame(F[DOOR_HEIGHT], health && health <= 30, restarted);
    input.setDoorPrompt(F[DOOR_ACTION]);
    const boostTime = e.boost_time();
    boost.textContent = boostTime > 0 ? 'SPEED BOOST ' + Math.ceil(boostTime) + 's' : '';

    // Only a rebuild by a shot, and by no pickup after it, leaves the removed
    // objects behind the mesh.
    if (F[WORLD_CHANGES] & WORLD_REBUILT) {
      n = e.mesh_count();
      if (shotCount != n) effects.removed = 0;
      panes = glazed();
    }
    if (ISLAND) drawHack();
    renderer.upload(n, effects.removed, panes);
    const piece = passes.load();
    materials.frame();
    if (tq) {
      queries.push(spare.pop() || gl.createQuery());
      gl.beginQuery(tq.TIME_ELAPSED_EXT, queries.at(-1));
    }
    const bolts = e.projectile_count();
    passes.draw(w, h, now, n, panes, zoom, input.light && !input.inspect,
        bolts ? new Float32Array(M, e.projectile_ptr(), bolts * 6) : none, reduced.matches, input.mirror, loader?.over);
    if (tq) gl.endQuery(tq.TIME_ELAPSED_EXT);
    // Rust names the next piece of the island once this one is done and drawn.
    if (piece) {
      e.island_loaded(piece, performance.now());
      if (piece == LOAD_SHOW) {
        submitted += 'Island loaded at ' + Math.round(performance.now()) + ' ms. ';
        materials.onchange();
      }
    }
    if (starting) {
      starting = false;
      stage('Draw');
      submitted = 'Frame submitted at ' + Math.round(previous) + ' ms. ';
      // The island's programs compile now, behind the loading screen, for they could hold up
      // frames in the airlock. The timer lets the first frame reach the screen before them.
      setTimeout(passes.start);
      materials.onchange();
    }
    if (loader?.done(now)) {
      loader = null;
      input.play();
      submitted += 'Playable at ' + Math.round(performance.now()) + ' ms. ';
      if (target > side) materials.refine(target, target > 1024 && packed);
      materials.onchange();
    }
  };
  if (DIAGNOSTICS) globalThis.capture.ready(loop, gl, renderer.hdr);
  else requestAnimationFrame(loop);
});
