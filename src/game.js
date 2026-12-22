// Modules are bundled in this order. overlay.js and this file both hold
// light.glsl in their shaders: keep them within deflate's 32 KiB window, with
// what can go before the overlay before it.
import {compression, createMaterials, savedSide, workerProducer} from './refine.js';
import {boltRadius, recoilAt} from './bolt.js';
import {createHud} from './hud.js';
import {createOverlay} from './overlay.js';
import {createInput} from './input.js';
import {weapons} from './weapons.js';
import {compileProgram, createPostPass} from './render.js';
// Runs inside the packed page. The loader passes the wasm bytes as `W`;
// the build replaces VS and FS with the minified shaders.
/* global W, Z, VS, FS, SV, SF, PV, PF, BV, BF, DIAGNOSTICS */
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
const gl = c.getContext('webgl2', {powerPreference: 'high-performance', antialias: false, depth: false});
if (!gl) throw 'WebGL2 is not available';

stage('WebGL');
WebAssembly.instantiate(W).then(({module, instance: {exports: e}}) => {
  stage('Wasm');
  // The game always starts at 256²; a larger selection follows in the
  // background after the first frame (ADR-0044). Diagnostics use the build default.
  const packed = compression(gl, navigator.deviceMemory);
  const target = savedSide(() => localStorage.maps, packed);
  let side = 256, n = e.init(DIAGNOSTICS ? 0 : side);
  if (!n) throw hud.textContent = 'Texture allocation failed';
  stage('Generation');
  const boost = document.createElement('div');
  boost.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);color:#8f8;font:14px monospace;pointer-events:none';
  boost.className = 'boost';
  document.body.append(boost);
  if (DIAGNOSTICS) side = globalThis.capture.prepare(e);
  const M = e.memory.buffer;
  const F = new Float32Array(M, e.ptr(PTR_FRAME), FRAME_LEN);

  const Q = compileProgram(gl, SV, SF), uQ = gl.getUniformLocation(Q, 'Q');
  // #bilinear in the address compiles room.frag without cubic magnification (ADR-0055).
  const P = compileProgram(gl, VS, FS.replace('CUBIC 1', 'CUBIC ' + +(location.hash != '#bilinear')));
  gl.useProgram(P);
  const u = (s) => gl.getUniformLocation(P, s);
  const damage = u('W'), origins = u('T'), impact = u('J'), uV = u('V'), uE = u('E'), uL = u('L'), uH = u('H'), qH = gl.getUniformLocation(Q, 'H');
  const O = compileProgram(gl, PV, PF), uT = gl.getUniformLocation(O, 'T'), uB = gl.getUniformLocation(O, 'B'),
      uK = gl.getUniformLocation(O, 'K');

  const lamp = u('Y');
  const plasma = compileProgram(gl, BV, BF);
  const pw = gl.getUniformLocation(plasma, 'W'), pv = gl.getUniformLocation(plasma, 'V'), pg = gl.getUniformLocation(plasma, 'G'),
      pr = gl.getUniformLocation(plasma, 'R');
  const vapor = u('Z'), uO = u('O'), uG = u('G'), glass = [];
  let mask = 0;
  let age = 1, removed = 0, x, y, z;
  let hitUntil = 0, hitPower = 0;

  stage('Shaders');
  const meshBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(M, e.ptr(PTR_VERTICES), n * VERTEX_STRIDE), gl.STATIC_DRAW);
  [3, 3, 2, 1].reduce((o, s, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, s, gl.FLOAT, false, VERTEX_STRIDE * 4, o);
    return o + s * 4;
  }, 0);

  // 8x anisotropic filtering on both arrays, or what the device allows. The
  // detail map gets trilinear filtering but no AF, and no mip bias anywhere:
  // neither helped on the oblique deck (issue #34).
  const af = gl.getExtension('EXT_texture_filter_anisotropic'),
      aniso = af && Math.min(8, gl.getParameter(af.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
  const materials = createMaterials(gl, (T) => {
    if (DIAGNOSTICS) globalThis.capture.filter(gl, af, T);
    else if (af) gl.texParameterf(T, af.TEXTURE_MAX_ANISOTROPY_EXT, aniso);
  }, workerProducer(module, [PTR_ALBEDO, PTR_NORMALS, PTR_BLOCKS]));
  const layers = (i) => new Uint8Array(M, e.ptr(i), 10 * side * side * 4);
  materials.fill(side, layers(PTR_ALBEDO), layers(PTR_NORMALS));
  // A lost context invalidates the job; the live pair stays as it was.
  c.addEventListener('webglcontextlost', () => materials.cancel('context lost'));
  for (let i = 0; i < 2; i++) gl.uniform1i(u('AB'[i]), i);
  gl.uniform1i(u('surface'), 12);

  // Linear RGBA8 images from wasm: the repeating detail map for all
  // non-luminous surfaces, and the contact map (no mipmaps).
  const D = gl.TEXTURE_2D, image = (unit, name, i, w, h) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(D, gl.createTexture());
    gl.texImage2D(D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(M, e.ptr(i), w * h * 4));
    gl.uniform1i(u(name), unit);
  };
  image(4, 'D', PTR_DETAIL, 256, 256);
  gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(D);
  if (DIAGNOSTICS) globalThis.capture.filter(gl, af, D);
  image(5, 'C', PTR_CONTACT, CONTACT_W, CONTACT_H);
  gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

  // Bounce light: a grid of probes (see lib.rs), blended by the hardware.
  const T3 = gl.TEXTURE_3D;
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(T3, gl.createTexture());
  gl.texImage3D(T3, 0, gl.RGBA16F, 3 * PROBE_X, PROBE_Y, PROBE_Z, 0, gl.RGBA, gl.FLOAT, new Float32Array(M, e.ptr(PTR_PROBES), 3 * PROBE_X * PROBE_Y * PROBE_Z * 4));
  gl.texParameteri(T3, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.uniform1i(u('I'), 3);

  // The terminal's own bounce light, one layer per floor level (lighting.rs).
  const [FW, FH, FD] = FILL_SIZE;
  gl.activeTexture(gl.TEXTURE11);
  gl.bindTexture(T3, gl.createTexture());
  gl.texImage3D(T3, 0, gl.RGBA16F, FW, FH, FD, 0, gl.RGBA, gl.FLOAT, new Float32Array(M, e.ptr(PTR_FILL), FW * FH * FD * 4));
  gl.texParameteri(T3, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(T3, wrap, gl.CLAMP_TO_EDGE);
  gl.uniform1i(u('probes'), 11);
  const lamps = new Float32Array(M, e.ptr(PTR_LAMPS), LAMP_COUNT * 3);

  stage('Uploads');
  // Shadow maps: one depth layer per light slot, sampled with hardware comparison.
  // The light's projection mirrors the image, so back-face culling keeps the
  // faces turned away from the light: surfaces facing it never shadow themselves.
  const SM = 1024, T = gl.TEXTURE_2D_ARRAY, shadowTexture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(T, shadowTexture);
  gl.texStorage3D(T, 1, gl.DEPTH_COMPONENT24, SM, SM, LIGHT_COUNT);
  gl.texParameteri(T, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.uniform1i(u('S'), 2);
  const FB = gl.FRAMEBUFFER, shadowBuffer = gl.createFramebuffer();
  // Refresh cached shadows during door motion (ADR-0007), and a slot's when Rust
  // gives it another light. #shadows in the address redraws them every frame, to
  // measure what that costs. drawn: the light each layer holds.
  const everyFrame = location.hash == '#shadows', drawn = Array(LIGHT_COUNT);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  // Bloom (ADR-0012). The scene is drawn with 4x multisampling into a linear
  // RGBA16F target, resolved into a texture (unit 6), reduced to a quarter
  // of the size keeping only bright light (unit 7), blurred across (unit 8)
  // and down (unit 7), and added back before tone mapping. Without float
  // targets (or with #ldr in the address) room.frag tone maps into RGBA8 and
  // the resolve goes straight to the canvas.
  const RB = gl.RENDERBUFFER, sceneBuffer = gl.createFramebuffer(), colour = gl.createRenderbuffer(),
      depth = gl.createRenderbuffer();
  let hdr = location.hash != '#ldr' &&
      (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const targets = [6, 7, 8].map((unit) => {
    const f = gl.createFramebuffer(), t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(D, t);
    gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(FB, f);
    gl.framebufferTexture2D(FB, gl.COLOR_ATTACHMENT0, D, t, 0);
    return f;
  });
  let size = '';
  const resize = (w, h) => {
    const f = hdr ? gl.RGBA16F : gl.RGBA8, samples = Math.min(4, gl.getInternalformatParameter(RB, f, gl.SAMPLES)[0] | 0);
    gl.bindFramebuffer(FB, sceneBuffer);
    [[colour, f, gl.COLOR_ATTACHMENT0], [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].forEach(([r, f, a]) => {
      gl.bindRenderbuffer(RB, r);
      gl.renderbufferStorageMultisample(RB, samples, f, w, h);
      gl.framebufferRenderbuffer(FB, a, RB, r);
    });
    for (let i = 0; hdr && i < 3; i++) {
      gl.activeTexture(gl.TEXTURE6 + i);
      gl.texImage2D(D, 0, gl.RGBA16F, i ? w + 3 >> 2 : w, i ? h + 3 >> 2 : h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    }
    const complete = (f) => gl.bindFramebuffer(FB, f) || gl.checkFramebufferStatus(FB) == gl.FRAMEBUFFER_COMPLETE;
    if (hdr && !(complete(sceneBuffer) && complete(targets[0]) && complete(targets[1]))) return hdr = 0, resize(w, h);
    gl.uniform1f(u('X'), hdr ? 1 : 0);
  };
  // A post pass into target f (null: the canvas), reading units t and b.
  const pass = createPostPass(gl, {FB, uT, uB, uK});

  // Device input and weapon feedback are independent modules bundled into this page.
  const {overlay, drawGun, render, contact, select, narrow, accent, hot} = createOverlay(c, e, gl);
  // The weapon on screen and the time its switch began. The scene is drawn
  // through view: the camera with Rust's scope zoom applied.
  let slot = 0, switched = -Infinity;
  const view = new Float32Array(16);
  let last = 0, frames = 0, second = 0, worst = 0, gpu = 0, gpuFrames = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const input = createInput(c, e, bytes, accent, hot, () => {
    last = frames = worst = gpu = gpuFrames = 0;
  }, DIAGNOSTICS ? side : target, showStats, packed);
  // HUD, once a second: frames, average and worst frame time, and the GPU's
  // time per frame where the browser offers a timer query (most desktops).
  // The idle frame loop reuses its buffers, so garbage collection cannot stall it:
  // queries are reused, uniforms are read from F at an offset.
  const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2'), queries = [], spare = [];
  const MESH = 1, SHADOW = 2;
  stage('Setup');
  const ready = 'Ready at ' + Math.round(previous) + ' ms (' + side + '²). ' + (packed ? '' : 'No 2048² textures: needs ETC2 or BC and 8 GB of reported memory. ');
  let submitted = '';
  (materials.onchange = () => input.startup.textContent = ready + timings + submitted + materials.text)();
  let starting = true;
  const loop = (now) => {
    if (!DIAGNOSTICS) requestAnimationFrame(loop);
    if (input.paused) return;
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
    let sx = 0, sz = 0;
    for (const id in input.touches) {
      const t = input.touches[id];
      if (t[4]) sx += (t[0] - t[2]) / 50, sz -= (t[1] - t[3]) / 50;
    }
    const r = Math.min(devicePixelRatio, 2);
    const w = c.clientWidth * r | 0, h = c.clientHeight * r | 0;
    if (c.width != w || c.height != h) c.width = w, c.height = h;
    if (DIAGNOSTICS) globalThis.capture.camera(e, F, w / h);
    else e.frame(dt, input.movement, sx, sz, 0, 0, w / h);
    age += dt;
    for (const g of glass) g.age += dt;
    while (glass.length && glass[0].age >= 4) glass.shift();
    let shotCount = 0;
    // Rust advances snapshotted trajectories before a newly accepted shot.
    e.projectile_advance(dt);
    const boltEvents = new Float32Array(M, e.projectile_event_ptr(), e.projectile_event_count() * 5);
    for (let i = 0; i < boltEvents.length; i += 5) {
      const result = boltEvents[i + 4];
      if (result >= 0) {
        const next = e.broken_lights();
        if (next != mask) {
          const i = 31 - Math.clz32(next ^ mask);
          glass.push({age: 0, pos: [0, 1, 2].map((k) => e.light_at(i, k))});
          mask = next;
        }
        if (result) {
          removed = (shotCount || n) - result;
          shotCount = result;
          age = 0;
          x = boltEvents[i];
          y = boltEvents[i + 1];
          z = boltEvents[i + 2];
        }
        hitUntil = now + 150;
        hitPower = Math.min(1, boltEvents[i + 3] / 100);
      }
    }
    // The layout and Rust's scope place the muzzle; Rust commits and launches
    // the shot itself, so drawing can never fire or move a bolt.
    e.aim_pose(narrow(w, h));
    const weapon = e.weapon_update(now), cooling = weapon >>> STATE_RELOADING & 1, hud = e.weapon_hud();
    if (weapon >>> STATE_SLOT != slot) {
      select(slot, weapon >>> STATE_SLOT);
      slot = weapon >>> STATE_SLOT;
      switched = now;
    }
    const recipe = weapons[slot], equip = Math.min(1, (now - switched) / e.weapon_rule(slot, 5));
    input.morph = reduced.matches ? +(equip == 1) : equip;
    // Rust's scope sets the zoom, aim and range. Reduced motion only skips
    // drawing the gun between rest and the lens; it never reaches Rust.
    const scope = e.weapon_scope(now, 0), zoom = e.weapon_scope(now, 1);
    input.scope = reduced.matches ? +(scope == 1) : scope;
    if (scope == 1) input.range = e.aim_distance();
    view.set(F.subarray(FRAME_VIEW_START, FRAME_VIEW_START + FRAME_VIEW_LEN));
    for (let k = 0; k < 16; k += 4) view[k] *= zoom, view[k + 1] *= zoom;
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
    if (fired || input.dirty || recoil || animateOrb || equip < 1 || scope || overlay.width != w || overlay.height != h) {
      drawGun(w, h, input, recoil, reduced.matches);
      // Draw once more after a switch ends or the scope comes down.
      input.dirty = recoil || scope || equip < 1;
    }
    input.audio.frame(F[DOOR_HEIGHT]);
    input.setDoorPrompt(F[DOOR_ACTION]);
    const boostTime = e.boost_time();
    boost.textContent = boostTime > 0 ? 'SPEED BOOST ' + Math.ceil(boostTime) + 's' : '';

    // Keep the Wasm world's changes independent of the action that caused them.
    // Rust currently has a fixed backing array of MAX_VERTICES. Reallocate only
    // when the mesh changes so the GPU store follows its current vertex count.
    const changes = F[WORLD_CHANGES];
    let changed = changes & LIFT_MOVED ? SHADOW : 0;
    if (changes & WORLD_REBUILT) {
      if (!shotCount) removed = 0;
      n = e.mesh_count();
      changed |= MESH | SHADOW;
    }
    if (changed & MESH) {
      if (n > MAX_VERTICES) throw new RangeError('mesh exceeds Wasm vertex capacity');
      gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(M, e.ptr(PTR_VERTICES), (n + removed) * VERTEX_STRIDE), gl.DYNAMIC_DRAW);
    }
    // A panel went dark or came back: Rust summed the bounce light again.
    if (changes & PROBES_CHANGED) {
      gl.activeTexture(gl.TEXTURE3);
      gl.texSubImage3D(T3, 0, 0, 0, 0, 3 * PROBE_X, PROBE_Y, PROBE_Z, gl.RGBA, gl.FLOAT, new Float32Array(M, e.ptr(PTR_PROBES), 3 * PROBE_X * PROBE_Y * PROBE_Z * 4));
    }
    // Footprints moved or vanished: Rust baked their part of the map again.
    if (changes & CONTACT_CHANGED) {
      gl.activeTexture(gl.TEXTURE5);
      gl.texSubImage2D(D, 0, 0, 0, CONTACT_W, CONTACT_H, gl.RGBA, gl.UNSIGNED_BYTE,
          new Uint8Array(M, e.ptr(PTR_CONTACT), CONTACT_W * CONTACT_H * 4));
    }
    if (changed & SHADOW || everyFrame) drawn.fill();

    materials.frame();
    if (tq) {
      queries.push(spare.pop() || gl.createQuery());
      gl.beginQuery(tq.TIME_ELAPSED_EXT, queries.at(-1));
    }
    for (let i = 0; i < LIGHT_COUNT; i++) {
      const row = FRAME_CLIP_START + i * CLIP_STRIDE, light = F[row + 11];
      // Skip an empty slot (-1) and a light without shadows.
      if (light < 0 || !F[row + 9] || drawn[i] == light) continue;
      drawn[i] = light;
      gl.useProgram(Q);
      gl.uniform1f(qH, F[DOOR_HEIGHT]);
      gl.bindFramebuffer(FB, shadowBuffer);
      gl.viewport(0, 0, SM, SM);
      gl.framebufferTextureLayer(FB, gl.DEPTH_ATTACHMENT, shadowTexture, 0, i);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniform3fv(uQ, F, FRAME_LIGHTS_START + i * FRAME_ROW_STRIDE, 3);
      gl.drawArrays(gl.TRIANGLES, 0, n);
    }
    gl.useProgram(P);
    if (size != w + 'x' + h) size = w + 'x' + h, resize(w, h);
    gl.bindFramebuffer(FB, sceneBuffer);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // The weapon takes the nearest hundredth of the depth range, so walls never
    // cut into it. Drawn first, it saves shading the room behind it.
    if (!DIAGNOSTICS || globalThis.capture.weapon) {
      gl.depthRange(0, .01);
      render(F, hdr ? 1 : 0);
      gl.useProgram(P);
    }
    gl.depthRange(.01, 1);
    gl.uniformMatrix4fv(uV, false, view);
    gl.uniform4fv(uE, F, FRAME_EYE_START, FRAME_EYE_LEN);
    gl.uniform4fv(uL, F, FRAME_LIGHTS_START, FRAME_LIGHTS_LEN);
    gl.uniform4fv(uO, F, FRAME_CLIP_START, FRAME_CLIP_LEN);
    gl.uniform3fv(uG, lamps);
    gl.uniform4f(impact, F[HIT_X], F[HIT_Y], F[HIT_Z], Math.max(0, (hitUntil - now) / 150) * (1 + hitPower * 5));
    const on = input.light && !input.inspect;
    gl.uniform3f(lamp, on ? F[3] : 0, on ? F[7] : 0, on ? F[11] : 0);
    gl.uniform4fv(origins, F, DOOR_ORIGINS, 4);
    gl.uniform2f(damage, F[DOOR_DAMAGE], F[DOOR_DAMAGE + 1]);
    gl.uniform1f(uH, F[DOOR_HEIGHT]);
    gl.drawArrays(gl.TRIANGLES, 0, n);
    // Only the colour pass sees the removed objects at the end of the buffer.
    if (age < .65) {
      gl.uniform4f(vapor, x, y, z, .01 + age * 8);
      gl.drawArrays(gl.TRIANGLES, n, removed);
      gl.uniform4f(vapor, 0, 0, 0, 0);
    }
    if (e.projectile_count() || age < 1 || glass.length) {
      gl.useProgram(plasma);
      gl.uniformMatrix4fv(pv, false, view);
      const scale = FOCAL * Math.min(w, h) * zoom;
      gl.uniform2f(pr, scale / w, scale / h);
      gl.enable(gl.BLEND);
      // Leave alpha alone: post.frag reads the weapon's depth there.
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
      gl.depthMask(false);
      const projectiles = new Float32Array(M, e.projectile_ptr(), e.projectile_count() * 6);
      for (let i = 0; i < projectiles.length; i += 6) {
        const [px, py, pz, power, caliber, distance] = projectiles.subarray(i, i + 6);
        gl.uniform1f(pw, power);
        gl.uniform4f(pg, px, py, pz, boltRadius(power, distance, caliber));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      if (glass.length) {
        gl.disable(gl.CULL_FACE);
        gl.uniform1f(pw, 2);
        for (const {age, pos} of glass) {
          gl.uniform4f(pg, ...pos, age);
          gl.drawArrays(gl.TRIANGLES, 0, 18 * 3);
        }
        gl.enable(gl.CULL_FACE);
      }
      // Stagger a few soft steam puffs at the original impact.
      for (let i = 0; i < 5; i++) {
        const t = (age - i * .06) / .76;
        if (t <= 0 || t >= 1) continue;
        gl.uniform1f(pw, -t);
        gl.uniform4f(pg, x + Math.sin(i * 4 + t * 2) * (.07 + .17*t),
            y + .95*t, z + Math.cos(i * 4) * .15, .12 + .36*t);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.depthRange(0, 1);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, hdr ? targets[0] : null);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    if (hdr) {
      const qw = w + 3 >> 2, qh = h + 3 >> 2;
      gl.useProgram(O);
      pass(targets[1], qw, qh, 6, 6, 0, 0, 0);
      pass(targets[2], qw, qh, 7, 7, 1, 0, 1);
      pass(targets[1], qw, qh, 8, 8, 0, 1, 1);
      pass(null, w, h, 6, 7, ...contact, 2);
    }
    if (tq) gl.endQuery(tq.TIME_ELAPSED_EXT);
    if (starting) {
      starting = false;
      stage('Draw');
      submitted = 'Frame submitted at ' + Math.round(previous) + ' ms. ';
      if (!DIAGNOSTICS && target > side) materials.refine(target, target > 1024 && packed);
      materials.onchange();
    }
  };
  if (DIAGNOSTICS) globalThis.capture.ready(loop, gl, () => !!hdr);
  else requestAnimationFrame(loop);
});
