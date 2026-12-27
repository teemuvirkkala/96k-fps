// What is outside the window: sky, sea, shore and pier (outside.vert, outside.frag). It is drawn into the
// picture of the room, behind everything in it, and so only where the pane leaves a hole.
import {start} from '../../core/render.js';
/* global OV, OF */

// Texture units: the ripples, and the pier as the sun sees it. page.js has the others.
const RIPPLES = 11, SHADOW = 12;
// Texels along a side of each.
const SIDE = 256, SHADE = 2048;

// Starts a program for each PART of the shaders, as start() does. Call checkPrograms first, then createOutside.
export const outsidePrograms = (gl) => [0, 1, 2, 3, 4, 5].map((part) => start(gl, OV.replace('PART 0', 'PART ' + part), OF.replace('PART 0', 'PART ' + part)));

// first, count: the pier's vertices, in the list that is bound.
// sea: the waves, which Rust moves with every frame. pane: the window's six vertices.
// boards: the unit of their texture. sharp: the extension for filtering.
export function createOutside(gl, programs, {first, count, sea, pane, boards, sharp}) {
  const D = gl.TEXTURE_2D, A = gl.TEXTURE_2D_ARRAY, [sky, water, shore, pier, shade, ripples] = programs.map((program) => {
    gl.useProgram(program);
    const at = (name) => gl.getUniformLocation(program, name);
    for (const [name, unit] of Object.entries({W: boards, R: RIPPLES, Z: SHADOW})) gl.uniform1i(at(name), unit);
    return {program, V: at('V'), E: at('E'), B: at('B'), K: at('K')};
  });
  const texture = (unit, target, filter, levels, format, side, ...layers) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, t);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
    if (layers.length) gl.texStorage3D(target, levels, format, side, side, ...layers);
    else gl.texStorage2D(target, levels, format, side, side);
    return t;
  };

  // The grid that the sea and the shore are bent from, row by row from the window outwards.
  const grid = gl.createVertexArray(), cells = new Uint16Array(6 * (GRID_ACROSS - 1) * (GRID_OUT - 1));
  for (let i = 0, n = 0; i < cells.length; i += 6, n++) {
    if (n % GRID_ACROSS == GRID_ACROSS - 1) n++;
    cells.set([n, n + 1, n + GRID_ACROSS, n + GRID_ACROSS, n + 1, n + GRID_ACROSS + 1], i);
  }
  gl.bindVertexArray(grid);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cells, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  // The sun and the pier stand still, so its shadow is drawn once.
  const shadow = texture(SHADOW, D, gl.LINEAR, 1, gl.DEPTH_COMPONENT24, SHADE);
  gl.texParameteri(D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, D, shadow, 0);
  gl.drawBuffers([gl.NONE]);
  gl.viewport(0, 0, SHADE, SHADE);
  gl.enable(gl.DEPTH_TEST);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.useProgram(shade.program);
  gl.drawArrays(gl.TRIANGLES, first, count);

  // Ripples in two sizes, a layer each.
  const waves = texture(RIPPLES, A, gl.LINEAR_MIPMAP_LINEAR, Math.log2(SIDE) + 1, gl.RGBA16F, SIDE, 2);
  if (sharp) gl.texParameterf(A, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  const layers = [0, 1].map((layer) => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, waves, 0, layer);
    return f;
  });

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
    // Before the room's picture: makes the ripples of this frame. eye: with the sea's seconds behind it.
    // Returns whether there is anything to draw.
    begin(view, eye) {
      if (!shows(view)) return false;
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(ripples.program);
      gl.uniform4fv(ripples.E, eye);
      gl.viewport(0, 0, SIDE, SIDE);
      layers.forEach((f, layer) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.uniform1f(ripples.K, layer);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      });
      gl.activeTexture(gl.TEXTURE0 + RIPPLES);
      gl.generateMipmap(A);
      return true;
    },
    // Into the room's picture, the nearest first.
    draw(view, eye) {
      const use = ({program, V, E, B}) => {
        gl.useProgram(program);
        gl.uniformMatrix4fv(V, false, view);
        gl.uniform4fv(E, eye);
        gl.uniform4fv(B, sea);
      };
      use(pier);
      gl.drawArrays(gl.TRIANGLES, first, count);
      gl.bindVertexArray(grid);
      for (const part of [shore, water]) use(part), gl.drawElements(gl.TRIANGLES, cells.length, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);
      use(sky);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
