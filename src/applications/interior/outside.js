// What is outside the window: sky, sea, pier, and a shore of rocks and grass (outside.vert, outside.frag). It is drawn into the
// picture of the room, behind everything in it, and so only where the pane leaves a hole.
import {start} from '../../core/render.js';
import {cloudPrograms, createClouds} from './clouds.js';
/* global OV, OF */

// Texture units, by the sampler's name: the ripples, what the sun sees of the pier and of the shore, the ground, 
// the shore from above, the surfaces of stone and timber, and how open the air over the shore is. page.js and clouds.js have the others.
const UNITS = {R: 11, Z: 12, G: 13, S: 14, H: 15, C: 16, O: 26};
// Texels to the right, outwards and upwards of the last.
const AIRY = [384, 144, 48];
// Texels along a side of the ripples, and of the surfaces.
const SIDE = 256, GRAIN = 1024;
// Blades in a tuft close by and in one further off, points in such a blade, and triangles.
const BLADES = [[14, 7, 5], [9, 3, 1]];

// Parts of the clouds' first picture that a frame draws while the page still loads.
const HURRY = 24;

// Starts a program for each PART and PASS of the shaders, as start() does. Call checkPrograms first, then createOutside.
const PROGRAMS = {sky: [0, 0], water: [1, 0], ground: [2, 0], pier: [3, 0], rocks: [4, 0], ripples: [5, 0], grass: [6, 0], surface: [7, 0], airy: [8, 0],
  pierShade: [3, 1], rockShade: [4, 2], pierAshore: [3, 2], groundTop: [2, 3], rockTop: [4, 3]};
export const outsidePrograms = (gl) => [...Object.values(PROGRAMS).map(([part, pass]) =>
  start(gl, ...[OV, OF].map((text) => text.replace('PART 0', 'PART ' + part).replace('PASS 0', 'PASS ' + pass)))), ...cloudPrograms(gl)];

// first, count: the pier's vertices, in the list that is bound.
// sea: the waves, which Rust moves with every frame.
// sharp: the extension for filtering.
// air: the clear sky (air.rs). panorama: the texels of the clouds' picture from left to right.
// shore: what shore.rs lays out, ground and shapes, and what sight.rs picks of it: shown and counts. All of it at first.
export function createOutside(gl, programs, {first, count, sea, sharp, shore, air, panorama}) {
  const clouds = createClouds(gl, programs.slice(-3), air, panorama);
  const D = gl.TEXTURE_2D, A = gl.TEXTURE_2D_ARRAY, at = Object.fromEntries(Object.keys(PROGRAMS).map((name, i) => {
    const program = programs[i];
    gl.useProgram(program);
    const place = (name) => gl.getUniformLocation(program, name);
    for (const [sampler, unit] of Object.entries(UNITS)) gl.uniform1i(place(sampler), unit);
    clouds.units(program);
    return [name, {program, V: place('V'), E: place('E'), B: place('B'), K: place('K'), A: place('A'), F: place('F')}];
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

  // A texture of layers, and a framebuffer to draw each.
  const layered = (unit, format, side, n) => {
    const t = texture(unit, A, gl.LINEAR_MIPMAP_LINEAR, Math.log2(side) + 1, format, side, side, n);
    if (sharp) gl.texParameterf(A, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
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
  // The surfaces of stone, gravel, lichen and timber, once. Ripples in two sizes, with every frame.
  drawLayers(UNITS.C, at.surface, GRAIN, layered(UNITS.C, gl.RGBA8, GRAIN, 4));
  const waves = layered(UNITS.R, gl.RGBA16F, SIDE, 2);

  return {
    // While the page loads: draws some of the first picture of the clouds. Returns whether it is whole.
    prepare: () => clouds.draw(0, HURRY),
    // Before the room's picture: makes the ripples of this frame. moved: whether other things are in view than in
    // the last one. eye: with the sea's seconds behind it. passed: seconds since the last frame.
    begin(moved, eye, passed) {
      if (moved) pick();
      clouds.draw(passed);
      gl.useProgram(at.ripples.program);
      gl.uniform4fv(at.ripples.E, eye);
      drawLayers(UNITS.R, at.ripples, SIDE, waves);
    },
    // Into the room's picture, the nearest first. night: its share of the light, from 0 to 1.
    draw(view, eye, night) {
      const use = ({program, V, E, B, A, F}) => {
        gl.useProgram(program);
        gl.uniformMatrix4fv(V, false, view);
        gl.uniform4fv(E, eye);
        gl.uniform4fv(B, sea);
        gl.uniform1f(F, night);
        gl.uniform4fv(A, clouds.values);
      };
      use(at.pier);
      drawPier();
      use(at.rocks);
      drawRocks();
      // A blade has no back.
      use(at.grass);
      gl.disable(gl.CULL_FACE);
      lawns.forEach((lawn, i) => {
        gl.uniform1f(at.grass.K, i);
        drawLists([lawn]);
      });
      gl.enable(gl.CULL_FACE);
      // The sea hides the ground below it, which then need not be shaded.
      use(at.water);
      drawGrid(1);
      use(at.ground);
      drawGrid(0);
      use(at.sky);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
