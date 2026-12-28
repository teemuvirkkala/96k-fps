// What is outside the window: sky, sea, pier, and a shore of rocks and grass (outside.vert, outside.frag). It is drawn into the
// picture of the room, behind everything in it, and so only where the pane leaves a hole.
import {start} from '../../core/render.js';
import {cloudPrograms, createClouds} from './clouds.js';
/* global OV, OF */

// Texture units, by the sampler's name: the ripples, what the sun sees of the pier and of the shore, the ground, 
// the shore from above, the surfaces of stone, timber and foam, how open the air over the shore is, the sea's chart, what is kept
// of its foam and small waves, and what it mirrors of the sky. The last is the foam as it moves on. page.js and clouds.js have the others.
const UNITS = {R: 11, Z: 12, G: 13, S: 14, H: 15, C: 16, O: 26, M: 27, Q: 28, T: 29}, MOVING = 30;
// Texels to the right, outwards and upwards of the last.
const AIRY = [384, 144, 48];
// Texels along a side of the ripples, and of the surfaces.
const SIDE = 256, GRAIN = 1024;
// Texels of the mirrored sky, and how many of its columns a frame draws anew.
const SKY = [512, 256], COLUMNS = 64;
// Seconds that ripples and foam wait at least before they move on. At 60 frames a second they take turns, and a slow page moves both in each.
const PAUSE = .024;
// Blades in a tuft close by and in one further off, points in such a blade, and triangles.
const BLADES = [[14, 7, 5], [9, 3, 1]];

// The most drops in the air and splashes that are drawn. A touch screen has half of each.
const FALLING = 5200, SPLASHES = 1800;

// Parts of the clouds' first picture that a frame draws while the page still loads.
const HURRY = 48;

// Starts a program for each PART and PASS of the shaders, as start() does. Call checkPrograms first, then createOutside.
const PROGRAMS = {sky: [0, 0], water: [1, 0], ground: [2, 0], pier: [3, 0], rocks: [4, 0], ripples: [5, 0], grass: [6, 0], surface: [7, 0], airy: [8, 0], mirrored: [0, 4], chart: [2, 4], stir: [5, 5], thrown: [9, 0], boat: [10, 0], falling: [11, 0], splashes: [12, 0], glass: [13, 0],
  pierShade: [3, 1], rockShade: [4, 2], pierAshore: [3, 2], groundTop: [2, 3], rockTop: [4, 3]};
export const outsidePrograms = (gl) => [...Object.values(PROGRAMS).map(([part, pass]) =>
  start(gl, ...[OV, OF].map((text) => text.replace('PART 0', 'PART ' + part).replace('PASS 0', 'PASS ' + pass)))), ...cloudPrograms(gl)];

// first, count: the pier's vertices, in the list that is bound. craft: how many of the boat follow, those of its lid at the end.
// boat: how it floats, and whether it is there (boat.rs).
// sea: the waves, which Rust moves with every frame.
// sharp: the extension for filtering.
// air: the clear sky (air.rs). panorama: the texels of the clouds' picture from left to right.
// weather: how much of the sky is overcast, how hard it rains and how wet all is (weather.rs). strike: how bright lightning is, where it stands and which one it is (lightning.rs).
// shore: what shore.rs lays out, ground and shapes, and what sight.rs picks of it: shown and counts. All of it at first.
export function createOutside(gl, programs, {first, count, craft, boat, sea, sharp, shore, weather, strike, air, panorama}) {
  const clouds = createClouds(gl, programs.slice(-3), air, panorama);
  const D = gl.TEXTURE_2D, A = gl.TEXTURE_2D_ARRAY, at = Object.fromEntries(Object.keys(PROGRAMS).map((name, i) => {
    const program = programs[i];
    gl.useProgram(program);
    const place = (name) => gl.getUniformLocation(program, name);
    for (const [sampler, unit] of Object.entries(UNITS)) gl.uniform1i(place(sampler), unit);
    clouds.units(program);
    return [name, {program, V: place('V'), E: place('E'), B: place('B'), K: place('K'), A: place('A'), F: place('F'), EV: place('EV'), RAIN: place('RAIN'), STRIKE: place('STRIKE'), BO: place('BO')}];
  }));
  const texture = (unit, target, filter, levels, format, ...size) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, t);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
    if (target == D) {
      for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(D, wrap, gl.CLAMP_TO_EDGE);
      gl.texStorage2D(D, levels, format, ...size);
    } else gl.texStorage3D(target, levels, format, ...size);
    return t;
  };
  const buffer = (target, data) => {
    const b = gl.createBuffer();
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return b;
  };
  // Attribute i of what is bound: `size` floats from the float `from`, each `stride` floats after the last.
  const point = (i, size, stride, from, each = 0) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, 4 * stride, 4 * from);
    gl.vertexAttribDivisor(i, each);
  };

  // The grid that the sea and the shore are bent from, strip by strip, and each from the window outwards (sight.rs).
  const grid = gl.createVertexArray(), cells = new Uint16Array(6 * (GRID_ACROSS - 1) * (GRID_OUT - 1));
  for (let from = 0, at = 0; from < GRID_ACROSS - 1; from += GRID_STRIP) for (let row = 0; row < GRID_OUT - 1; row++)
    for (let i = from; i < Math.min(from + GRID_STRIP, GRID_ACROSS - 1); i++, at += 6) {
      const n = row * GRID_ACROSS + i;
      cells.set([n, n + 1, n + GRID_ACROSS, n + GRID_ACROSS, n + 1, n + GRID_ACROSS + 1], at);
    }
  gl.bindVertexArray(grid);
  buffer(gl.ELEMENT_ARRAY_BUFFER, cells);
  gl.bindVertexArray(null);

  texture(UNITS.G, D, gl.LINEAR, 1, gl.RGBA16F, GROUND_ACROSS, GROUND_OUT);
  gl.texSubImage2D(D, 0, 0, 0, GROUND_ACROSS, GROUND_OUT, gl.RGBA, gl.FLOAT, shore.ground);

  // The rocks. All shapes share their triangles, once for each detail: a cube's sides, of which a coarser
  // detail leaves out points. Each list of rocks is of one shape and one detail.
  const wide = STONE_CELLS + 1, corners = [], details = Array.from({length: STONE_DETAILS}, (_, detail) => {
    const from = corners.length, step = 1 << detail;
    for (let side = 0; side < 6; side++) for (let j = 0; j < STONE_CELLS; j += step) for (let i = 0; i < STONE_CELLS; i += step) {
      const at = wide * (side * wide + j) + i, up = at + step * wide;
      corners.push(at, at + step, up, up, at + step, up + step);
    }
    return [from, corners.length - from];
  });
  const shapes = buffer(gl.ARRAY_BUFFER, shore.shapes), instances = gl.createBuffer();
  const triangles = buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(corners));
  const LISTS = STONE_DETAILS * STONE_SHAPES;
  const heaps = Array.from({length: LISTS}, (_, i) => {
    const vao = gl.createVertexArray(), [from, size] = details[i / STONE_SHAPES | 0], start = 7 * 6 * wide * wide * (i % STONE_SHAPES);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
    gl.bindBuffer(gl.ARRAY_BUFFER, shapes);
    [[0, 3, 0], [1, 3, 3], [2, 1, 6]].forEach(([place, n, at]) => point(place, n, 7, start + at));
    return [vao, size, from, 0];
  });
  // The grass: blades whose points the shader makes up, so that a tuft is its triangles alone.
  const lawns = BLADES.map(([blades, points, each]) => {
    const vao = gl.createVertexArray(), list = [];
    for (let b = 0; b < blades; b++) for (let k = 0; k < each; k++) list.push(b * points + k, b * points + k + 1, b * points + k + 2);
    gl.bindVertexArray(vao);
    buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(list));
    return [vao, list.length, 0, 0];
  });
  // Each list's rocks or tufts, one list after the other in one buffer: those that are in view.
  const pick = () => {
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.bufferData(gl.ARRAY_BUFFER, shore.shown.subarray(0, 8 * shore.counts.subarray(0, LISTS + 2).reduce((a, b) => a + b)), gl.DYNAMIC_DRAW);
    let before = 0;
    [...heaps, ...lawns].forEach((list, i) => {
      list[3] = shore.counts[i];
      if (!list[3]) return;
      gl.bindVertexArray(list[0]);
      point(4, 4, 8, 8 * before, 1);
      point(5, 4, 8, 8 * before + 4, 1);
      before += list[3];
    });
    gl.bindVertexArray(null);
  };
  pick();
  const drawLists = (lists) => {
    for (const [vao, size, from, n] of lists) if (n) {
      gl.bindVertexArray(vao);
      gl.drawElementsInstanced(gl.TRIANGLES, size, gl.UNSIGNED_SHORT, 2 * from, n);
    }
    gl.bindVertexArray(null);
  };
  // Those strips of the ground (0) or the sea (1) that are in view, as far as they are.
  const drawGrid = (which) => {
    gl.bindVertexArray(grid);
    for (let i = 0, at = LISTS + 2 + 2 * which * GRID_STRIPS; i < GRID_STRIPS; i++, at += 2)
      if (shore.counts[at + 1]) gl.drawElements(gl.TRIANGLES, shore.counts[at + 1], gl.UNSIGNED_SHORT, 2 * shore.counts[at]);
    gl.bindVertexArray(null);
  };

  // The sun, the pier and the rocks stand still, so what shades them is found once.
  // The picture t is unbound meanwhile, as a shader that could read it may not draw to it.
  const once = (w, h, attachment, t, ...draws) => {
    gl.bindTexture(D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, D, t, 0);
    if (attachment == gl.DEPTH_ATTACHMENT) gl.drawBuffers([gl.NONE]);
    else {
      const depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    }
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    for (const [{program}, draw] of draws) gl.useProgram(program), draw();
    gl.bindTexture(D, t);
  };
  const drawPier = () => gl.drawArrays(gl.TRIANGLES, first, count), drawRocks = () => drawLists(heaps);
  // The rocks alone, and what lies between them.
  const [stony, thrown] = [false, true].map((other) => heaps.filter((_, i) => i % STONE_SHAPES >= STONE_LOGS == other));
  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);
  const most = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  for (const [unit, w, h, ...draws] of [[UNITS.Z, 2048, 2048, [at.pierShade, drawPier]], [UNITS.S, most, most >> 2, [at.rockShade, drawRocks], [at.pierAshore, drawPier]]]) {
    const t = texture(unit, D, gl.LINEAR, 1, gl.DEPTH_COMPONENT24, w, h);
    gl.texParameteri(D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    once(w, h, gl.DEPTH_ATTACHMENT, t, ...draws);
  }
  once(2048, 768, gl.COLOR_ATTACHMENT0, texture(UNITS.H, D, gl.LINEAR_MIPMAP_LINEAR, 9, gl.R16F, 2048, 768), [at.groundTop, () => drawGrid(0)], [at.rockTop, drawRocks]);
  gl.generateMipmap(D);
  gl.enable(gl.CULL_FACE);

  // From that, how much of the sky each place over the shore sees.
  const [wide_, deep, high] = AIRY, air_ = texture(UNITS.O, gl.TEXTURE_3D, gl.LINEAR, 1, gl.R8, ...AIRY), slice = gl.createFramebuffer();
  for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, side, gl.CLAMP_TO_EDGE);
  gl.disable(gl.DEPTH_TEST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, slice);
  gl.useProgram(at.airy.program);
  gl.viewport(0, 0, wide_, deep);
  for (let i = 0; i < high; i++) {
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, air_, 0, i);
    gl.uniform1f(at.airy.K, (i + .5) / high);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  gl.deleteFramebuffer(slice);

  // What the sea needs to know of the land and of its shadows, also once.
  const draw = (f, w, h, {program}, x = 0, wide = w) => {
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.viewport(0, 0, w, h);
    gl.useProgram(program);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x, 0, wide, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
  };
  const onto = (...textures) => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    textures.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, D, t, 0));
    gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return f;
  };
  const stirred = [STIRRED_SIDE, STIRRED_SIDE];
  draw(onto(texture(UNITS.M, D, gl.LINEAR, 1, gl.RGBA16F, ...stirred)), ...stirred, at.chart);
  // The sky for the sea to mirror, of which each frame draws a part.
  const sky = onto(texture(UNITS.T, D, gl.LINEAR_MIPMAP_LINEAR, 8, gl.RGBA16F, ...SKY));
  let column = -1, shown = 0;
  // The foam and the small waves: what the sea shows of them, and two pictures that they go back and forth between as they move.
  const seen = texture(UNITS.Q, D, gl.LINEAR, 1, gl.RGBA8, ...stirred);
  const moving = [0, 1].map(() => texture(MOVING, D, gl.LINEAR, 1, gl.RGBA16F, ...stirred)).map((t) => [t, onto(t, seen)]);
  gl.useProgram(at.stir.program);
  gl.uniform1i(gl.getUniformLocation(at.stir.program, 'Q'), MOVING);
  const waited = [0, PAUSE / 2];

  // A texture of layers, and a framebuffer to draw each.
  // most: how many times each lookup may cost, to stay sharp where a surface is seen flat.
  const layered = (unit, format, side, n, most) => {
    const t = texture(unit, A, gl.LINEAR_MIPMAP_LINEAR, Math.log2(side) + 1, format, side, side, n);
    if (sharp) gl.texParameterf(A, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(most, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return Array.from({length: n}, (_, layer) => {
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, layer);
      return f;
    });
  };
  const drawLayers = (unit, {program, K}, side, layers) => {
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(program);
    gl.viewport(0, 0, side, side);
    layers.forEach((f, layer) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.uniform1f(K, layer);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.generateMipmap(A);
  };
  // The surfaces of stone, gravel, lichen, timber and foam, once. Ripples in two sizes, again and again.
  drawLayers(UNITS.C, at.surface, GRAIN, layered(UNITS.C, gl.RGBA8, GRAIN, 5, 4));
  const waves = layered(UNITS.R, gl.RGBA16F, SIDE, 2, 2);
  // Moves the foam and the small waves on by `seconds`.
  const stir = (eye, seconds) => {
    const {program, B, E, K} = at.stir;
    gl.useProgram(program);
    gl.uniform4fv(B, sea);
    gl.uniform4fv(E, eye);
    gl.uniform1f(K, seconds);
    gl.disable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE0 + MOVING);
    gl.bindTexture(D, moving[0][0]);
    moving.reverse();
    gl.bindFramebuffer(gl.FRAMEBUFFER, moving[0][1]);
    gl.viewport(0, 0, ...stirred);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 130, 64);
  };

  // The rain makes up its own corners, and the drops on the window have one row each: glass.rs.
  const none = gl.createVertexArray(), pane = gl.createVertexArray(), beads = gl.createBuffer(), many = navigator.maxTouchPoints ? .5 : 1;
  gl.bindVertexArray(pane);
  gl.bindBuffer(gl.ARRAY_BUFFER, beads);
  gl.bufferData(gl.ARRAY_BUFFER, 16 * GLASS_DROPS, gl.DYNAMIC_DRAW);
  point(4, 4, 4, 0, 1);
  gl.bindVertexArray(null);
  // Starts a program for the picture. Returns its places.
  const use = (which, view, eye, night, camera) => {
    gl.useProgram(which.program);
    gl.uniformMatrix4fv(which.V, false, view);
    gl.uniform4fv(which.E, eye);
    gl.uniform4fv(which.B, sea);
    gl.uniform1f(which.F, night);
    gl.uniform4fv(which.EV, camera);
    gl.uniform4fv(which.A, clouds.values);
    gl.uniform3fv(which.RAIN, weather);
    gl.uniform3fv(which.STRIKE, strike);
    gl.uniform4fv(which.BO, boat);
    return which;
  };
  // How wide a pixel is, a metre away.
  const pixel = (view, high = gl.drawingBufferHeight) => 2 / high / Math.hypot(view[1], view[5], view[9]);

  return {
    // While the page loads: draws some of the first picture of the clouds. Returns whether it is whole.
    prepare: () => clouds.draw(0, HURRY),
    stir,
    // Before the room's picture: moves the clouds and the water on. moved: whether other things are in view than in
    // the last one. eye: with the sea's seconds behind it. passed: seconds since the last frame.
    begin(moved, eye, passed) {
      if (moved) pick();
      clouds.draw(passed);
      gl.useProgram(at.mirrored.program);
      gl.uniform4fv(at.mirrored.A, clouds.values);
      gl.uniform4fv(at.mirrored.E, eye);
      gl.uniform3fv(at.mirrored.RAIN, weather);
      // The first time all of it, and also when the weather has changed while nobody looked.
      if (Math.abs(weather[0] - shown) > .1) column = -1;
      if (column <= 0) shown = weather[0];
      column < 0 ? draw(sky, ...SKY, at.mirrored) : draw(sky, ...SKY, at.mirrored, column, COLUMNS);
      column += column < 0 ? 1 : COLUMNS;
      if (column % SKY[0] == 0) {
        column = 0;
        gl.activeTexture(gl.TEXTURE0 + UNITS.T);
        gl.generateMipmap(D);
      }
      if ((waited[0] += passed) > PAUSE) {
        waited[0] = 0;
        gl.useProgram(at.ripples.program);
        gl.uniform4fv(at.ripples.E, eye);
        drawLayers(UNITS.R, at.ripples, SIDE, waves);
      }
      if ((waited[1] += passed) > PAUSE) {
        stir(eye, Math.min(waited[1], .07));
        waited[1] = 0;
      }
    },
    // Into the picture that is bound, the nearest first. high: its rows. night: its share of the light, from 0 to 1. camera: eye.rs has it.
    draw(view, eye, high, night, camera) {
      const put = (which) => use(which, view, eye, night, camera);
      put(at.pier);
      drawPier();
      if (boat[3]) {
        const lid = 6 * BOAT_LIDS;
        put(at.boat);
        gl.drawArrays(gl.TRIANGLES, first + count, craft - lid);
        // The lid is only there in depth: it keeps the sea, which knows of no boat, out of it.
        gl.colorMask(false, false, false, false);
        gl.drawArrays(gl.TRIANGLES, first + count + craft - lid, lid);
        gl.colorMask(true, true, true, true);
      }
      put(at.rocks);
      drawLists(stony);
      put(at.thrown);
      drawLists(thrown);
      // A blade has no back.
      put(at.grass);
      gl.disable(gl.CULL_FACE);
      lawns.forEach((lawn, i) => {
        gl.uniform1f(at.grass.K, i);
        drawLists([lawn]);
      });
      gl.enable(gl.CULL_FACE);
      // The sea hides the ground below it, which then need not be shaded.
      gl.uniform1f(put(at.water).K, pixel(view, high));
      drawGrid(1);
      put(at.ground);
      drawGrid(0);
      put(at.sky);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    // Over that, with the same arguments: the rain in the air and where it lands, then `drops`, those on the outer pane. These
    // stand among the window's frames, so they use the room's half of the depth. Nothing while it is dry.
    rain(view, eye, night, camera, drops) {
      if (!weather[1] && !drops.length) return;
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      if (weather[1]) for (const [which, most] of [[at.falling, FALLING], [at.splashes, SPLASHES]]) {
        gl.bindVertexArray(none);
        gl.uniform1f(use(which, view, eye, night, camera).K, pixel(view));
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, most * many * weather[1] | 0);
      }
      if (drops.length) {
        gl.bindVertexArray(pane);
        gl.bindBuffer(gl.ARRAY_BUFFER, beads);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, drops);
        gl.depthRange(0, .5);
        gl.uniform1f(use(at.glass, view, eye, night, camera).K, pixel(view));
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, drops.length / 4);
      }
      gl.bindVertexArray(null);
      gl.enable(gl.CULL_FACE);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    },
  };
}
