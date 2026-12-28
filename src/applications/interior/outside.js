// What is outside the window: sky, sea, pier, and a shore of rocks and grass (outside.vert, outside.frag). It is drawn into the
// picture of the room, behind everything in it, and so only where the pane leaves a hole.
import {start} from '../../core/render.js';
import {cloudPrograms, createClouds} from './clouds.js';
/* global OV, OF */

// Texture units, by the sampler's name: the ripples, what the sun sees of the pier and of the shore, the ground, 
// the shore from above, and the surfaces of stone and timber. page.js and clouds.js have the others.
const UNITS = {R: 11, Z: 12, G: 13, S: 14, H: 15, C: 16};
// Texels along a side of the ripples, and of the surfaces.
const SIDE = 256, GRAIN = 1024;
// Blades in a tuft close by and in one further off, points in such a blade, and triangles.
const BLADES = [[14, 7, 5], [9, 3, 1]];

// Parts of the clouds' first picture that a frame draws while the page still loads.
const HURRY = 24;

// Starts a program for each PART and PASS of the shaders, as start() does. Call checkPrograms first, then createOutside.
const PROGRAMS = {sky: [0, 0], water: [1, 0], ground: [2, 0], pier: [3, 0], rocks: [4, 0], ripples: [5, 0], grass: [6, 0], surface: [7, 0],
  pierShade: [3, 1], rockShade: [4, 2], groundTop: [2, 3], rockTop: [4, 3]};
export const outsidePrograms = (gl) => [...Object.values(PROGRAMS).map(([part, pass]) =>
  start(gl, ...[OV, OF].map((text) => text.replace('PART 0', 'PART ' + part).replace('PASS 0', 'PASS ' + pass)))), ...cloudPrograms(gl)];

// first, count: the pier's vertices, in the list that is bound.
// sea: the waves, which Rust moves with every frame. pane: the window's six vertices.
// sharp: the extension for filtering.
// air: the clear sky (air.rs). panorama: the texels of the clouds' picture from left to right.
// shore: what shore.rs lays out: ground, shapes, stones, tufts and lists. lush: the share of the grass to draw.
export function createOutside(gl, programs, {first, count, sea, pane, sharp, shore, lush, air, panorama}) {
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

  // The grid that the sea and the shore are bent from, row by row from the window outwards.
  const grid = gl.createVertexArray(), cells = new Uint16Array(6 * (GRID_ACROSS - 1) * (GRID_OUT - 1));
  for (let i = 0, n = 0; i < cells.length; i += 6, n++) {
    if (n % GRID_ACROSS == GRID_ACROSS - 1) n++;
    cells.set([n, n + 1, n + GRID_ACROSS, n + GRID_ACROSS, n + 1, n + GRID_ACROSS + 1], i);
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
  const [shapes, stones, tufts] = [shore.shapes, shore.stones, shore.tufts].map((data) => buffer(gl.ARRAY_BUFFER, data));
  const triangles = buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(corners));
  const LISTS = STONE_DETAILS * STONE_SHAPES;
  let before = 0;
  const heaps = Array.from({length: LISTS}, (_, i) => {
    const vao = gl.createVertexArray(), [from, size] = details[i / STONE_SHAPES | 0], start = 7 * 6 * wide * wide * (i % STONE_SHAPES);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
    gl.bindBuffer(gl.ARRAY_BUFFER, shapes);
    [[0, 3, 0], [1, 3, 3], [2, 1, 6]].forEach(([place, n, at]) => point(place, n, 7, start + at));
    gl.bindBuffer(gl.ARRAY_BUFFER, stones);
    point(4, 4, 8, 8 * before, 1);
    point(5, 4, 8, 8 * before + 4, 1);
    before += shore.lists[i];
    return [vao, size, from, shore.lists[i]];
  }).filter(([, , , n]) => n);
  // The grass: blades whose points the shader makes up, so that a tuft is its triangles alone.
  before = 0;
  const lawns = BLADES.map(([blades, points, each], i) => {
    const vao = gl.createVertexArray(), list = [];
    for (let b = 0; b < blades; b++) for (let k = 0; k < each; k++) list.push(b * points + k, b * points + k + 1, b * points + k + 2);
    gl.bindVertexArray(vao);
    buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(list));
    gl.bindBuffer(gl.ARRAY_BUFFER, tufts);
    point(4, 4, 8, 8 * before, 1);
    point(5, 4, 8, 8 * before + 4, 1);
    const n = shore.lists[LISTS + i];
    before += n;
    return [vao, list.length, 0, Math.round(n * lush)];
  });
  const drawLists = (lists) => {
    for (const [vao, size, from, n] of lists) {
      gl.bindVertexArray(vao);
      gl.drawElementsInstanced(gl.TRIANGLES, size, gl.UNSIGNED_SHORT, 2 * from, n);
    }
    gl.bindVertexArray(null);
  };
  const drawGrid = () => {
    gl.bindVertexArray(grid);
    gl.drawElements(gl.TRIANGLES, cells.length, gl.UNSIGNED_SHORT, 0);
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
  for (const [unit, w, h, draw] of [[UNITS.Z, 2048, 2048, [at.pierShade, drawPier]], [UNITS.S, most, most >> 2, [at.rockShade, drawRocks]]]) {
    const t = texture(unit, D, gl.LINEAR, 1, gl.DEPTH_COMPONENT24, w, h);
    gl.texParameteri(D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    once(w, h, gl.DEPTH_ATTACHMENT, t, draw);
  }
  once(2048, 768, gl.COLOR_ATTACHMENT0, texture(UNITS.H, D, gl.LINEAR_MIPMAP_LINEAR, 9, gl.R16F, 2048, 768), [at.groundTop, drawGrid], [at.rockTop, drawRocks]);
  gl.generateMipmap(D);
  gl.enable(gl.CULL_FACE);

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

  // Whether some of the pane may be in the picture: not if all of it is past one of its edges.
  const shows = (view) => {
    const past = [0, 0, 0, 0];
    for (let i = 0; i < 6; i++) {
      const [x, y, , w] = [0, 1, 2, 3].map((k) => view[k] * pane[i * VERTEX_STRIDE] + view[4 + k] * pane[i * VERTEX_STRIDE + 1] + view[8 + k] * pane[i * VERTEX_STRIDE + 2] + view[12 + k]);
      [x < -w, x > w, y < -w, y > w].forEach((out, k) => { past[k] += out; });
    }
    return past.every((n) => n < 6);
  };
  return {
    // While the page loads: draws some of the first picture of the clouds. Returns whether it is whole.
    prepare: () => clouds.draw(0, HURRY),
    // Before the room's picture: makes the ripples of this frame. eye: with the sea's seconds behind it.
    // passed: seconds since the last frame. Returns whether there is anything to draw.
    begin(view, eye, passed) {
      if (!shows(view)) return false;
      clouds.draw(passed);
      gl.useProgram(at.ripples.program);
      gl.uniform4fv(at.ripples.E, eye);
      drawLayers(UNITS.R, at.ripples, SIDE, waves);
      return true;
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
      for (const part of [at.ground, at.water]) use(part), drawGrid();
      use(at.sky);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
