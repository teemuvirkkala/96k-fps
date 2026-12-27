// The interior page (INTERIOR=1): a furnished room to walk around, with curtains to draw, as true to life as it can
// be. It began as the walkable page. Rust traces the light of the room into textures while it
// is on show (rays.js), so a frame only has to look the light up. A frame mirrors the room in the
// floor and in the table, draws it, and finishes the picture. The loader passes the wasm
// bytes as `W`.
import {checkPrograms, fitCanvas, openGl, start, uploadMesh} from '../../core/render.js';
import {createWalk, walkOnly} from '../../modules/input/walk.js';
import {createPost} from '../../modules/post/post.js';
import {createHand} from './hand.js';
import {light} from './rays.js';
import {createStats} from './stats.js';
/* global W, IV, IF, PV, LF, EF */
// Each key's bit of e.walk: right, left, forward and back.
const KEYS = {KeyD: 0, ArrowRight: 0, KeyA: 1, ArrowLeft: 1, KeyW: 2, ArrowUp: 2, KeyS: 3, ArrowDown: 3};
// Texture units, by the sampler's name in interior.frag. post.js has 6 to 8.
const UNITS = {L: 0, D: 1, S: 2, W: 3, T: 4, C: 5, R: 9, Q: 10, H: 11};
// The unit of the light that a pass found, and how much of the way to it the light on show goes in
// a second.
const NEXT = 12, HASTE = 5;
// The curtains' vertices, the last ones.
const SHEETS = 2 * (DRAPE_WIDE - 1) * (DRAPE_HIGH - 1) * 6;
// Where the room is seen from for what its metal and its paint mirror, and how large that is.
const MIDDLE = [0, 1.35, 0], CUBE = 256;
const c = document.querySelector('canvas'), h = document.getElementById('h');
window.onerror = window.onunhandledrejection = (ev) => { h.textContent = ev.reason || ev.message || ev; };
const gl = openGl(c, {antialias: false, alpha: false, powerPreference: 'high-performance'});
if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw 'This page needs float render targets';
const sharp = gl.getExtension('EXT_texture_filter_anisotropic');

const room = start(gl, IV, IF), lens = start(gl, PV, LF), fade = start(gl, PV, EF);

const D = gl.TEXTURE_2D, CM = gl.TEXTURE_CUBE_MAP;
function texture(unit, target, wrap, min, mag = gl.LINEAR) {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(target, t);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, min);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, mag);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrap);
  return t;
}

// The view of one face of a cube around MIDDLE, as four columns: a quarter turn wide.
function faceView(i) {
  const f = [0, 0, 0], u = [0, 0, 0], [x, y, z] = MIDDLE, near = .05, far = 20;
  f[i >> 1] = i & 1 ? -1 : 1;
  if (i >> 1 == 1) u[2] = f[1];
  else u[1] = -1;
  const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
  const k = (far + near) / (far - near), at = (v) => -(v[0] * x + v[1] * y + v[2] * z);
  return [0, 1, 2].flatMap((a) => [r[a], u[a], k * f[a], f[a]]).concat(at(r), at(u), k * at(f) - 2 * far * near / (far - near), at(f));
}

WebAssembly.compile(W).then(async (module) => {
  const {exports: e} = await WebAssembly.instantiate(module);
  const n = e.init();
  e.hang();
  const M = e.memory.buffer, F = new Float32Array(M, e.ptr(PTR_FRAME), FRAME_EYE_START + 3);
  checkPrograms(gl, [room, lens, fade]);
  uploadMesh(gl, new Float32Array(M, e.ptr(PTR_VERTICES), n * VERTEX_STRIDE));
  gl.enable(gl.CULL_FACE);

  // The light and where it comes from, the sun's, the boards and the tile.
  const rows = e.rows(), fine = LIGHT_SIDE * LIGHT_FINE, wide = {0: [WOOD_LONG, WOOD_WIDE], 1: [TILE_SIDE, TILE_SIDE]};
  const [shown] = [UNITS.L, UNITS.D, NEXT].map((unit) => {
    const t = texture(unit, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
    gl.texStorage2D(D, 1, gl.RGBA16F, LIGHT_SIDE, rows);
    return t;
  });
  const shownTarget = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shownTarget);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, D, shown, 0);
  texture(UNITS.S, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texStorage2D(D, 1, gl.R8, fine, rows * LIGHT_FINE);
  for (const tile of [0, 1]) {
    const [w, h] = wide[tile];
    texture(UNITS.W + tile, D, tile ? gl.REPEAT : gl.MIRRORED_REPEAT, gl.LINEAR_MIPMAP_LINEAR);
    gl.texStorage2D(D, Math.log2(Math.max(w, h)) + 1, gl.RGBA8, w, h);
    if (sharp) gl.texParameterf(D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  }
  // How the curtains hang (drape.rs).
  texture(UNITS.H, D, gl.CLAMP_TO_EDGE, gl.NEAREST, gl.NEAREST);
  gl.texStorage2D(D, 1, gl.RGBA32F, 2 * DRAPE_WIDE, 2 * DRAPE_HIGH);
  // The room from its middle, twice: each is drawn with the other in its metal.
  const cubes = [0, 1].map(() => {
    const t = texture(UNITS.C, CM, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_LINEAR);
    gl.texStorage2D(CM, Math.log2(CUBE) + 1, gl.RGBA16F, CUBE, CUBE);
    return t;
  });
  // The room in the floor and in the table: a target each, half as large as the canvas.
  const mirrors = [UNITS.R, UNITS.Q].map((unit) => ({unit, t: texture(unit, D, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_LINEAR), f: gl.createFramebuffer()}));
  const depth = gl.createRenderbuffer(), cubeDepth = gl.createRenderbuffer(), cubeTarget = gl.createFramebuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, cubeDepth);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, CUBE, CUBE);

  const constants = new Float32Array(M, e.ptr(PTR_CONSTANTS), 4 * LIGHT_CONSTANTS), [uV, uE, uK, uM, uB] = ['V', 'E', 'K', 'M', 'B'].map((name) => gl.getUniformLocation(room, name));
  gl.useProgram(room);
  for (const [name, unit] of Object.entries(UNITS)) gl.uniform1i(gl.getUniformLocation(room, name), unit);
  gl.uniform4fv(uK, constants);
  const points = new Float32Array(M, e.ptr(PTR_DRAPE), DRAPE_EDGES), edges = new Float32Array(M, e.ptr(PTR_DRAPE) + 4 * DRAPE_EDGES, 4 * DRAPE_HIGH);
  const drape = () => {
    gl.useProgram(room);
    gl.uniform4fv(uB, edges);
    gl.activeTexture(gl.TEXTURE0 + UNITS.H);
    gl.texSubImage2D(D, 0, 0, 0, 2 * DRAPE_WIDE, 2 * DRAPE_HIGH, gl.RGBA, gl.FLOAT, points);
  };
  drape();
  gl.useProgram(fade);
  gl.uniform1i(gl.getUniformLocation(fade, 'T'), NEXT);
  gl.useProgram(lens);
  const post = createPost(gl, lens);

  // The room as `view` shows it to `eye`. mode: 0 for the picture, else a mirror's, which shows
  // what is above `floor`. A program may not read what it draws into, so a mirror's has none.
  const draw = (view, eye, mode, floor) => {
    gl.uniformMatrix4fv(uV, false, view);
    gl.uniform3fv(uE, eye);
    gl.uniform2f(uM, mode, floor);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, n - SHEETS);
    gl.disable(gl.CULL_FACE);
    gl.drawArrays(gl.TRIANGLES, n - SHEETS, SHEETS);
    gl.enable(gl.CULL_FACE);
  };
  const bind = (unit, target, t) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, t);
  };
  const nothing = texture(UNITS.R, D, gl.CLAMP_TO_EDGE, gl.NEAREST);
  gl.texStorage2D(D, 1, gl.RGBA8, 1, 1);
  const bindMirrors = (on) => mirrors.forEach(({unit, t}) => bind(unit, D, on ? t : nothing));

  let turn = 0;
  const look = () => {
    gl.useProgram(room);
    gl.enable(gl.DEPTH_TEST);
    bindMirrors(false);
    bind(UNITS.C, CM, cubes[turn]);
    turn ^= 1;
    gl.bindFramebuffer(gl.FRAMEBUFFER, cubeTarget);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, cubeDepth);
    gl.viewport(0, 0, CUBE, CUBE);
    for (let i = 0; i < 6; i++) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, cubes[turn], 0);
      draw(faceView(i), MIDDLE, 1, -1);
    }
    bind(UNITS.C, CM, cubes[turn]);
    gl.generateMipmap(CM);
  };

  // The light on show follows what the passes find smoothly, for this many seconds after each.
  let ready = false, follow = 0;
  const approach = (part) => {
    gl.useProgram(fade);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    gl.blendColor(0, 0, 0, part);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shownTarget);
    gl.viewport(0, 0, LIGHT_SIDE, rows);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  };
  const upload = (unit, format, type, view, w, h) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.texSubImage2D(D, 0, 0, 0, w, h, format, type, view);
  };
  const rays = light(module, e, {
    painted(tile, texels, first) {
      const [w] = wide[tile];
      gl.activeTexture(gl.TEXTURE0 + UNITS.W + tile);
      gl.texSubImage2D(D, 0, 0, first, w, texels.length / 4 / w, gl.RGBA, gl.UNSIGNED_BYTE, texels);
    },
    sunny() {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      upload(UNITS.S, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(M, e.ptr(PTR_SUNLIT), fine * rows * LIGHT_FINE), fine, rows * LIGHT_FINE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      for (const unit of [UNITS.W, UNITS.T]) gl.activeTexture(gl.TEXTURE0 + unit), gl.generateMipmap(D);
    },
    lit(colour, from, pass, calm, last) {
      upload(NEXT, gl.RGBA, gl.HALF_FLOAT, colour, LIGHT_SIDE, rows);
      upload(UNITS.D, gl.RGBA, gl.HALF_FLOAT, from, LIGHT_SIDE, rows);
      if (!ready) approach(1);
      follow = 1.5;
      // What the metal mirrors changes with the light, but less and less. While a curtain moves
      // it waits.
      if (last || calm > 1 && !(calm & calm - 1)) look();
      if (last) look();
      // The first passes are too dark and too noisy to show.
      ready ||= pass > 3;
    },
    failed(error) { h.textContent = error; },
  });

  const stats = createStats(gl, h), hint = document.getElementById('d');
  const walk = createWalk(c, e, KEYS, () => false, () => hand.release(), () => stats.rest());
  const help = walkOnly(c, walk), hand = createHand(c, e, document.getElementById('g'));
  hint.textContent = help;
  const view = F.subarray(FRAME_VIEW_START, FRAME_VIEW_START + FRAME_VIEW_LEN), eye = F.subarray(FRAME_EYE_START);
  const mirrored = new Float32Array(16), above = new Float32Array(3), still = matchMedia('(prefers-reduced-motion: reduce)');
  let size = '', last = 0;
  const loop = (now) => {
    requestAnimationFrame(loop);
    const passed = Math.min((now - last) / 1000, .25);
    last = now;
    if (walk.paused || !ready) return;
    const [w, h] = fitCanvas(c), hw = w + 1 >> 1, hh = h + 1 >> 1;
    stats.begin(now);
    const news = e.frame(now, w / h);
    if (news & 1) drape();
    if (news & 2) rays.moved();
    hand.show(news & 4);
    if (follow > 0) {
      follow -= passed;
      approach(follow > 0 ? 1 - Math.exp(-HASTE * passed) : 1);
    }
    if (size != w + 'x' + h) {
      size = w + 'x' + h;
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, hw, hh);
      for (const {unit, t, f} of mirrors) {
        bind(unit, D, t);
        gl.texImage2D(D, 0, gl.RGBA16F, hw, hh, 0, gl.RGBA, gl.HALF_FLOAT, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, D, t, 0);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      }
    }
    post.fit(w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(room);
    // What is above a level surface, seen from below it: Y runs the other way from there on.
    bindMirrors(false);
    gl.viewport(0, 0, hw, hh);
    gl.frontFace(gl.CW);
    mirrors.forEach(({f}, i) => {
      const y = i ? constants[4 * LIGHT_CONSTANTS - 2] : 0;
      mirrored.set(view);
      for (let k = 0; k < 4; k++) mirrored[4 + k] = -view[4 + k], mirrored[12 + k] = view[12 + k] + 2 * y * view[4 + k];
      above.set([eye[0], 2 * y - eye[1], eye[2]]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      draw(mirrored, above, 1, y);
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
    });
    gl.frontFace(gl.CCW);
    bindMirrors(true);
    for (const {unit} of mirrors) gl.activeTexture(gl.TEXTURE0 + unit), gl.generateMipmap(D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, post.scene);
    gl.viewport(0, 0, w, h);
    draw(view, eye, 0, -1);
    gl.disable(gl.DEPTH_TEST);
    post.draw(w, h, still.matches);
    stats.end();
  };
  requestAnimationFrame(loop);
});
