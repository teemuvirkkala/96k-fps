// The interior page (INTERIOR=1): a furnished room to walk around, with curtains to draw, a star to turn, a puzzle to finish and a light switch, as true to life as it can
// be. It began as the walkable page. Rust traces the light of the room into textures while it
// is on show (rays.js), so a frame only has to look the light up. A frame mirrors the room in the
// floor and in the table, draws it, puts the sea and the pier behind the window (outside.js), and
// finishes the picture. The loader passes the wasm bytes as `W`.
import {checkPrograms, fitCanvas, openGl, start, uploadMesh} from '../../core/render.js';
import {createWalk, walkOnly} from '../../modules/input/walk.js';
import {createHand} from './hand.js';
import {createLens} from './lens.js';
import {createMenu} from './menu.js';
import {createOutside, outsidePrograms} from './outside.js';
import {light, paint, textureSize} from './rays.js';
import {createStats} from './stats.js';
/* global W, IV, IF, PV, LF, EF */
// Each key's bit of e.walk: right, left, forward and back.
const KEYS = {KeyD: 0, ArrowRight: 0, KeyA: 1, ArrowLeft: 1, KeyW: 2, ArrowUp: 2, KeyS: 3, ArrowDown: 3};
// Texture units, by the sampler's name in interior.frag. lens.js has 6 to 8, outside.js 11 to 16 and 26 to 30, and clouds.js 20 to 24.
// The puzzle's picture shares 16, and GREY below 11, with a texture of layers, as every unit holds one of each kind.
const UNITS = {L: 0, D: 1, S: 2, W: 3, T: 4, C: 5, R: 9, Q: 10, H: 17, A: 19, Y: 20, O: 23, F: 31, I: 16};
// The units of the light that a pass found, by day, by night and without sun, and how much of the way to it the light on show goes in
// a second.
const NEXT = 18, NIGHT = 25, GREY = 11, HASTE = 5;
// While the time of day or the weather changes, what the metal mirrors is drawn anew in every one of so many frames.
const GLIMPSE = 4;
// The curtains' vertices, the first ones, and those of the window's panes, the last of the room and the farthest
// first: one that fills the opening, and two in each sash. The last two stand for all of them.
const SHEETS = 2 * (DRAPE_WIDE - 1) * (DRAPE_HIGH - 1) * 6, PANE = 6, PANES = 5 * PANE, INNER = 2 * PANE;
// The parts of interior.frag, and which materials are not of the first one.
const PAINT = 0, CLOTH = 1, STAR = 2, PANED = 3, WOOD = 4, PUZZLE = 5;
const PARTS = {[MAT_STAR]: STAR, [MAT_PIECE]: PUZZLE, [MAT_FLOOR]: WOOD, [MAT_TABLE]: WOOD, [MAT_TABLE_UP]: WOOD, [MAT_TABLE_ACROSS]: WOOD, [MAT_NICHE]: WOOD};
// Where the room is seen from for what its metal and its paint mirror, and how large that is.
const MIDDLE = [0, 1.35, 0], CUBE = 256, PLAIN = [1, 1, 0, 0];
// Texels of the puzzle's picture, and of the table's top as its pieces lie on it. Before the picture is taken the sea moves on in so many steps
// of so many seconds, for its foam to gather.
const PRINT = [1152, 640], SPREAD = [512, 1024], STEPS = 30, STEP = .07;
const c = document.querySelector('canvas'), h = document.getElementById('h');
window.onerror = window.onunhandledrejection = (ev) => { h.textContent = ev.reason || ev.message || ev; };
const gl = openGl(c, {antialias: false, alpha: false, powerPreference: 'high-performance'});
if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw 'This page needs float render targets';
const sharp = gl.getExtension('EXT_texture_filter_anisotropic');

// The programs of the room, by their part: for the player's own view, and for what the mirrors and the cube see.
const room = [[0, 1, 2, 3, 4, 5], [0, 1, 4]].map((parts, pass) => parts.map((part) => [part, start(gl, IV, IF.replace('PART 0', 'PART ' + part).replace('PASS 0', 'PASS ' + pass))]));
// The puzzle from above.
const above_ = start(gl, IV, IF.replace('PART 0', 'PART ' + PUZZLE).replace('PASS 0', 'PASS 2'));
const lens = start(gl, PV, LF), fade = start(gl, PV, EF), outdoors = outsidePrograms(gl);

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
  const n = e.init(), beyond = e.pier(), craft = e.boat(beyond);
  e.hang();
  const M = e.memory.buffer, F = new Float32Array(M, e.ptr(PTR_FRAME), FRAME_EYE_START + FRAME_EYE_LEN);
  const vertices = new Float32Array(M, e.ptr(PTR_VERTICES), (n + beyond + craft) * VERTEX_STRIDE);
  checkPrograms(gl, [room.flat().map(([, program]) => program), above_, lens, fade, outdoors]);
  uploadMesh(gl, vertices);
  gl.enable(gl.CULL_FACE);

  // The light and where it comes from, and the sun's.
  const rows = e.rows(), fine = LIGHT_SIDE * LIGHT_FINE;
  const [glow, , , , ...froms] = [UNITS.L, NEXT, NIGHT, GREY, UNITS.D, UNITS.D, UNITS.D].map((unit) => {
    const t = texture(unit, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
    gl.texStorage2D(D, 1, gl.RGBA16F, LIGHT_SIDE, rows);
    return t;
  });
  const shownTarget = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shownTarget);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, D, glow, 0);
  texture(UNITS.S, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texStorage2D(D, 1, gl.R8, fine, rows * LIGHT_FINE);
  // How the curtains hang (drape.rs).
  texture(UNITS.H, D, gl.CLAMP_TO_EDGE, gl.NEAREST, gl.NEAREST);
  gl.texStorage2D(D, 1, gl.RGBA32F, 2 * DRAPE_WIDE, 2 * DRAPE_HIGH);
  // The light on the table around the star.
  texture(UNITS.A, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texStorage2D(D, 1, gl.RGBA16F, CAST_SIDE, CAST_SIDE + SOFT_SIDE);
  // The puzzle: its picture and its pieces from above, with a target to draw those.
  const sheet = (unit, format, size) => {
    const t = texture(unit, D, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_LINEAR), f = gl.createFramebuffer();
    gl.texStorage2D(D, Math.floor(Math.log2(Math.max(...size))) + 1, format, ...size);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, D, t, 0);
    return f;
  };
  const printed = sheet(UNITS.I, gl.RGBA8, PRINT), spread = sheet(UNITS.F, gl.RG8, SPREAD);
  if (sharp) {
    gl.activeTexture(gl.TEXTURE0 + UNITS.I);
    gl.texParameterf(D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  }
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

  const constants = new Float32Array(M, e.ptr(PTR_CONSTANTS), 4 * LIGHT_CONSTANTS);
  // By pass and part. The star has one program for both.
  const surfaces = room.map((programs) => Object.fromEntries(programs.map(([part, program]) => {
    gl.useProgram(program);
    for (const [name, unit] of Object.entries(UNITS)) gl.uniform1i(gl.getUniformLocation(program, name), unit);
    return [part, {program, ...Object.fromEntries([...'VEKMBJZ', 'DJ', 'EV'].map((name) => [name, gl.getUniformLocation(program, name)]))}];
  })));
  surfaces[1][STAR] = surfaces[0][STAR];
  // Hands values to every program of the room: the constants (K) or the curtains' edges (B).
  const tell = (name, values) => room.forEach((programs, pass) => programs.forEach(([part, program]) => {
    gl.useProgram(program);
    gl.uniform4fv(surfaces[pass][part][name], values);
  }));
  tell('K', constants);
  const points = new Float32Array(M, e.ptr(PTR_DRAPE), DRAPE_EDGES), edges = new Float32Array(M, e.ptr(PTR_DRAPE) + 4 * DRAPE_EDGES, 4 * DRAPE_HIGH);
  const dial = new Float32Array(M, e.ptr(PTR_DIAL), DIAL_FLOATS);
  const pieces = new Float32Array(M, e.ptr(PTR_PIECES), 4 * (PIECES + 1));
  // The pieces as they lie now: for their own shader, and as a picture of what they shade.
  gl.useProgram(above_);
  const [uAbove, uPieces] = [...'VZ'].map((name) => gl.getUniformLocation(above_, name));
  gl.uniform4fv(gl.getUniformLocation(above_, 'K'), constants);
  // The table's top fills it, and the far end is up.
  gl.uniformMatrix4fv(uAbove, false, [1 / constants[4 * 5], 0, 0, 0, 0, 0, 0, 0, 0, -1 / constants[4 * 5 + 1], 0, 0, 0, 0, 0, 1]);
  const lay = () => {
    tell('Z', pieces);
    gl.useProgram(above_);
    gl.uniform4fv(uPieces, pieces);
    gl.bindFramebuffer(gl.FRAMEBUFFER, spread);
    gl.viewport(0, 0, ...SPREAD);
    gl.disable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // Of those that lie on each other the highest counts.
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    for (const run of runs[PUZZLE]) gl.drawArrays(gl.TRIANGLES, ...run);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0 + UNITS.F);
    gl.generateMipmap(D);
  };
  const drape = () => {
    tell('B', edges);
    gl.activeTexture(gl.TEXTURE0 + UNITS.H);
    gl.texSubImage2D(D, 0, 0, 0, 2 * DRAPE_WIDE, 2 * DRAPE_HIGH, gl.RGBA, gl.FLOAT, points);
  };
  drape();
  gl.useProgram(fade);
  gl.uniform1i(gl.getUniformLocation(fade, 'T'), NEXT);
  gl.uniform1i(gl.getUniformLocation(fade, 'N'), NIGHT);
  gl.uniform1i(gl.getUniformLocation(fade, 'G'), GREY);
  const uN = gl.getUniformLocation(fade, 'F');
  const post = createLens(gl, lens);
  // The vertices of each part but the curtains, in runs of [first, how many]. The last run is the outer pane, which is the view in a mirror.
  const runs = [[], , [], , [], []];
  for (let i = SHEETS; i < n - PANES; i += 3) {
    const run = runs[PARTS[vertices[(i + 1) * VERTEX_STRIDE - 1]] ?? PAINT], last = run.at(-1);
    if (last && last[0] + last[1] == i) last[1] += 3;
    else run.push([i, 3]);
  }
  runs[PAINT].push([n - PANES, PANE]);
  e.shore();
  const list = (at, length) => new Float32Array(M, e.ptr(at), length), counts = list(PTR_COUNTS, STONE_SHAPES * STONE_DETAILS + 2 + 4 * GRID_STRIPS);
  const shore = {ground: list(PTR_GROUND, 4 * GROUND_ACROSS * GROUND_OUT), shapes: list(PTR_SHAPES, 7 * 6 * (STONE_CELLS + 1) ** 2 * STONE_SHAPES), counts,
    shown: list(PTR_SHOWN, 8 * counts.subarray(0, -4 * GRID_STRIPS).reduce((a, b) => a + b))};
  // A phone draws half of the grass. #grass=0.2 in the address draws a fifth of it, and #grass=0 none.
  const wanted = /grass=([\d.]+)/.exec(location.hash), lush = wanted ? Math.min(1, +wanted[1]) : navigator.maxTouchPoints ? .5 : 1;
  const weather = constants.subarray(4 * 11, 4 * 11 + 3), drops = list(PTR_GLASS, 4 * GLASS_DROPS), strike = constants.subarray(4 * 13, 4 * 13 + 3);
  const outside = createOutside(gl, outdoors, {first: n, count: beyond, craft, boat: new Float32Array(M, e.ptr(PTR_BOAT), BOAT_FLOATS), sea: new Float32Array(M, e.ptr(PTR_SEA), 4 * SWELLS), sharp, shore, weather, strike,
    air: list(PTR_AIR, 4 * AIR_SIDE * AIR_ROWS), panorama: navigator.maxTouchPoints ? 1536 : 2048});

  // How the star was turned when the light around it was found.
  let found = [1, 0];
  // Takes the puzzle's picture: the view from the window by day, with the boat.
  const print = () => {
    const [view, eye] = [[FRAME_VIEW_START, FRAME_VIEW_LEN], [FRAME_EYE_START, FRAME_EYE_LEN]].map(([from, length]) => new Float32Array(M, e.ptr(PTR_PRINT) + 4 * from, length));
    for (let i = 0; i < STEPS; i++) e.print(i * STEP), outside.stir(eye, STEP);
    outside.begin(false, eye, STEP);
    const f = gl.createFramebuffer(), buffers = [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].map(([format, at]) => {
      const r = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, ...PRINT);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r);
      return r;
    });
    gl.enable(gl.DEPTH_TEST);
    gl.viewport(0, 0, ...PRINT);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    outside.draw(view, eye, PRINT[1], 0, PLAIN);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, printed);
    gl.blitFramebuffer(0, 0, ...PRINT, 0, 0, ...PRINT, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.deleteFramebuffer(f);
    buffers.forEach((r) => gl.deleteRenderbuffer(r));
    gl.activeTexture(gl.TEXTURE0 + UNITS.I);
    gl.generateMipmap(D);
  };

  const camera = new Float32Array(M, e.ptr(PTR_LENS), 4);
  // The room as `view` shows it to `eye`. mode: 0 for the picture, 1 for a mirror's, which shows
  // what is above `floor`, or -1 for the picture without mirrors, whose floor and table mirror the
  // cube. A program may not read what it draws into, so a mirror's has none. parts: which ones, in that order.
  const draw = (view, eye, mode, floor, ...parts) => {
    const [c, s] = dial;
    for (const part of parts) {
      const {program, V, E, M, J, DJ, EV} = surfaces[+(mode > 0)][part];
      gl.useProgram(program);
      gl.uniformMatrix4fv(V, false, view);
      gl.uniform3fv(E, eye);
      gl.uniform2f(M, mode, floor);
      gl.uniform4fv(J, dial);
      gl.uniform2f(DJ, c * found[0] + s * found[1], s * found[0] - c * found[1]);
      // What a mirror shows is exposed with what mirrors it.
      gl.uniform4fv(EV, mode > 0 ? PLAIN : camera);
      if (part == CLOTH) {
        gl.disable(gl.CULL_FACE);
        gl.drawArrays(gl.TRIANGLES, 0, SHEETS);
        gl.enable(gl.CULL_FACE);
      } else if (part == PANED) gl.drawArrays(gl.TRIANGLES, n - INNER, INNER);
      else for (const [first, count] of runs[part]) if (mode > 0 || first < n - PANES) gl.drawArrays(gl.TRIANGLES, first, count);
    }
  };
  // Whether some of a level rectangle around the room's middle, x and z metres to each side and y up, may be in the picture of `view`.
  const inView = (view, x, y, z) => {
    const corners = [[x, z], [-x, z], [x, -z], [-x, -z]].map(([x, z]) => [0, 1, 3].map((i) => view[i] * x + view[4 + i] * y + view[8 + i] * z + view[12 + i]));
    return [0, 1].every((axis) => [-1, 1].every((side) => corners.some((c) => side * c[axis] < c[2])));
  };
  const bind = (unit, target, t) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, t);
  };
  // The boards and the tile. New ones are painted beside those on show, which they then replace.
  let shown = [], fresh;
  const hang = (long) => {
    fresh = [0, 1].map((tile) => {
      const [w, h] = textureSize(tile, long), t = texture(UNITS.W + tile, D, tile ? gl.REPEAT : gl.MIRRORED_REPEAT, gl.LINEAR_MIPMAP_LINEAR);
      gl.texStorage2D(D, Math.log2(Math.max(w, h)) + 1, gl.RGBA8, w, h);
      if (sharp) gl.texParameterf(D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      if (shown[tile]) bind(UNITS.W + tile, D, shown[tile]);
      return {t, w};
    });
  };
  const painted = (tile, texels, first) => {
    const {t, w} = fresh[tile];
    bind(UNITS.W + tile, D, t);
    gl.texSubImage2D(D, 0, 0, first, w, texels.length / 4 / w, gl.RGBA, gl.UNSIGNED_BYTE, texels);
    if (shown[tile]) bind(UNITS.W + tile, D, shown[tile]);
  };
  const show = () => {
    fresh.forEach(({t}, tile) => {
      bind(UNITS.W + tile, D, t);
      gl.generateMipmap(D);
      if (shown[tile]) gl.deleteTexture(shown[tile]);
      shown[tile] = t;
    });
    menu.painted();
  };
  const nothing = texture(UNITS.R, D, gl.CLAMP_TO_EDGE, gl.NEAREST);
  gl.texStorage2D(D, 1, gl.RGBA8, 1, 1);
  const bindMirrors = (on) => mirrors.forEach(({unit, t}) => bind(unit, D, on ? t : nothing));

  let turn = 0;
  const look = () => {
    gl.enable(gl.DEPTH_TEST);
    bindMirrors(false);
    bind(UNITS.C, CM, cubes[turn]);
    turn ^= 1;
    gl.bindFramebuffer(gl.FRAMEBUFFER, cubeTarget);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, cubeDepth);
    gl.viewport(0, 0, CUBE, CUBE);
    for (let i = 0; i < 6; i++) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, cubes[turn], 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // Without the star, which would show where it is not to whatever is close to it.
      draw(faceView(i), MIDDLE, 1, -1, CLOTH, PAINT, WOOD);
    }
    bind(UNITS.C, CM, cubes[turn]);
    gl.generateMipmap(CM);
    stained = flash > 0;
  };

  // The light on show follows what the passes find smoothly, for this many seconds after each.
  // night: its share of the light, grey: that of an overcast sky by day, and lamp: how much of it is on. Rust says them, and the light on show has them.
  // flash: how much light of the latter lightning adds, and stained: whether what the metal mirrors has some of that.
  let ready = false, follow = 0, night = 0, grey = 0, lamp = 0, glimpse = 0, flash = 0, stained = false;
  // Which light most of what is on show comes from.
  const main = () => night >= .5 ? 1 : grey >= .5 ? 2 : 0;
  const approach = (part) => {
    gl.useProgram(fade);
    gl.uniform4f(uN, night, grey, lamp, flash);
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
  const failed = (error) => { h.textContent = error; };
  const stats = createStats(gl, h), hint = document.getElementById('d');
  const menu = createMenu(gl, () => walk, (long) => {
    hang(long);
    paint(module, long, painted).then(show).catch(failed);
  }, hint);
  const walk = createWalk(c, e, KEYS, () => menu.open, () => hand.release(), () => stats.rest());
  hint.textContent = walkOnly(c, walk) + ', top-left corner for options';
  window.onkeydown = menu.press;
  const hand = createHand(c, e, document.getElementById('g'));
  hang(menu.long);
  const rays = light(module, e, menu.long, {
    painted,
    sunny() {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      upload(UNITS.S, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(M, e.ptr(PTR_SUNLIT), fine * rows * LIGHT_FINE), fine, rows * LIGHT_FINE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      upload(UNITS.A, gl.RGBA, gl.FLOAT, new Float32Array(M, e.ptr(PTR_CAST), 4 * CAST_SIDE * (CAST_SIDE + SOFT_SIDE)), CAST_SIDE, CAST_SIDE + SOFT_SIDE);
      show();
    },
    cast(light, turn) {
      upload(UNITS.A, gl.RGBA, gl.FLOAT, light, CAST_SIDE, CAST_SIDE + SOFT_SIDE);
      found = turn;
    },
    lit(lights, pass, calm, last) {
      [NEXT, NIGHT, GREY].forEach((unit, i) => {
        upload(unit, gl.RGBA, gl.HALF_FLOAT, lights[2 * i], LIGHT_SIDE, rows);
        bind(UNITS.D, D, froms[i]);
        upload(UNITS.D, gl.RGBA, gl.HALF_FLOAT, lights[2 * i + 1], LIGHT_SIDE, rows);
      });
      bind(UNITS.D, D, froms[main()]);
      if (!ready) approach(1);
      follow = 1.5;
      // What the metal mirrors changes with the light, but less and less. While a curtain moves
      // it waits.
      if (last || calm > 1 && !(calm & calm - 1)) look();
      if (last) look();
      // The first passes are too dark and too noisy to show.
      ready ||= pass > 3;
    },
    failed,
  });

  const view = F.subarray(FRAME_VIEW_START, FRAME_VIEW_START + FRAME_VIEW_LEN), moment = F.subarray(FRAME_EYE_START), eye = moment.subarray(0, 3);
  const mirrored = new Float32Array(16), above = new Float32Array(3), still = matchMedia('(prefers-reduced-motion: reduce)');
  let size = '', last = 0, clear = false;
  const loop = (now) => {
    requestAnimationFrame(loop);
    const passed = Math.min((now - last) / 1000, .25);
    last = now;
    // Behind the menu the picture stands still, but shows what an option does.
    // The clouds are drawn before anything is on show, while the workers find the first light.
    if (!clear && (clear = outside.prepare())) print();
    if (walk.paused && !menu.changed || !ready || !clear) return;
    menu.changed = false;
    const [w, h] = fitCanvas(c, menu.full ? Infinity : 2), hw = w + 1 >> 1, hh = h + 1 >> 1, mirror = menu.mirror;
    stats.begin(now, menu.fps);
    const news = e.frame(now, w / h);
    if (news & 1) drape();
    if (news & 2) rays.moved();
    if (news & 16) rays.turned();
    if (news & 32) lay();
    hand.show(news & 4);
    if (news & 8) {
      // A switch, the time of day, the weather, lightning or the mirror ball. All lights are known, so the one on show follows at once.
      tell('K', constants);
      const before = [night, grey, lamp] + '', bright = flash;
      flash = constants[4 * 13 + 3];
      [night, grey, lamp] = [constants[4 * 9 + 3], constants[4 * 11], constants[4 * 11 + 3]];
      if ([night, grey, lamp] + '' != before) {
        bind(UNITS.D, D, froms[main()]);
        approach(1);
        const there = [night, grey, lamp].every(Number.isInteger);
        if (there || !(++glimpse % GLIMPSE)) look();
        if (there) look();
      } else if (flash != bright) approach(1);
      if (stained && !flash) look(), look();
    }
    if (follow > 0) {
      follow -= passed;
      approach(follow > 0 ? 1 - Math.exp(-HASTE * passed) : 1);
    }
    if (mirror && size != w + 'x' + h) {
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
    // What is above a level surface, seen from below it: Y runs the other way from there on.
    bindMirrors(false);
    gl.viewport(0, 0, hw, hh);
    gl.frontFace(gl.CW);
    if (mirror) mirrors.forEach(({unit, t, f}, i) => {
      // The table's half sides and its height, and the floor's.
      const [x, z, y] = i ? constants.subarray(4 * 5) : [constants[4 * 4], -constants[4 * 4 + 2], 0];
      // Nobody sees what a floor out of view mirrors.
      if (!inView(view, x, y, z)) return;
      mirrored.set(view);
      for (let k = 0; k < 4; k++) mirrored[4 + k] = -view[4 + k], mirrored[12 + k] = view[12 + k] + 2 * y * view[4 + k];
      above.set([eye[0], 2 * y - eye[1], eye[2]]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      draw(mirrored, above, 1, y, CLOTH, PAINT, WOOD, STAR);
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
      bind(unit, D, t);
      gl.generateMipmap(D);
      bind(unit, D, nothing);
    });
    gl.frontFace(gl.CCW);
    bindMirrors(mirror);
    const open = e.sight(lush);
    if (open) outside.begin(open & 2, moment, passed);
    gl.enable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, post.scene);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // The room keeps the near half of the depth, and what is outside the far one.
    gl.depthRange(0, .5);
    draw(view, eye, mirror ? 0 : -1, -1, CLOTH, PAINT, PUZZLE, WOOD, STAR);
    if (open) {
      gl.depthRange(.5, 1);
      outside.draw(view, moment, h, night, camera);
      outside.rain(view, moment, night, camera, drops.subarray(0, 4 * e.drops()));
      // The panes dim what is behind them a little and add what they mirror.
      gl.depthRange(0, .5);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE);
      draw(view, eye, 0, -1, PANED);
      gl.disable(gl.BLEND);
    }
    gl.depthRange(0, 1);
    gl.disable(gl.DEPTH_TEST);
    post.draw(w, h, still.matches);
    stats.end();
  };
  requestAnimationFrame(loop);
});
