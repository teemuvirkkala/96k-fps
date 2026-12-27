// An experiment (#385): the room's detail map drawn on the GPU in place of Rust's bytes.
// Only `node tools/build.mjs --gpu-detail` takes this file in. GPU_DETAIL is 1 to upload Rust's
// heights and draw their slopes, or 2 to draw the heights too. GPU_FALLBACK keeps
// Rust's own tile for a device where a program or a target fails.
import {start} from '../../core/render.js';
/* global PV, EF, DV, HF, GPU_DETAIL, GPU_FALLBACK */

// Started beside the page's other programs, and asked about only in createDetail.
export const startDetail = (gl) => [start(gl, PV, EF), ...GPU_DETAIL > 1 ? [start(gl, DV, HF)] : []];

// Leaves the map on unit 4, as renderer.js does. Call it after createRenderer: it needs
// the depth test on and blending off. Changes the program and the viewport, which every pass sets.
export function createDetail(gl, programs, e) {
  const T = gl.TEXTURE_2D, F = gl.FRAMEBUFFER, made = [];
  const texture = (unit, levels, format, min, mag) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(T, t);
    gl.texStorage2D(T, levels, format, 256, 256);
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, mag);
    return t;
  };
  // Draws into t, or returns false where the device cannot.
  const into = (t, p, draw, depth) => {
    const f = gl.createFramebuffer();
    made.push(f);
    gl.bindFramebuffer(F, f);
    gl.framebufferTexture2D(F, gl.COLOR_ATTACHMENT0, T, t, 0);
    if (depth) gl.framebufferRenderbuffer(F, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (GPU_FALLBACK && gl.checkFramebufferStatus(F) != gl.FRAMEBUFFER_COMPLETE) return;
    gl.useProgram(p);
    draw();
    return true;
  };
  const [slopes, strokes] = programs;
  const detail = texture(4, 9, gl.RGBA8, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR);
  // As the bits of floats: WebGL2 draws into those without an extension.
  const heights = texture(9, 1, gl.R32UI, gl.NEAREST, gl.NEAREST);
  // Without the mesh's attributes, which would be read for every vertex.
  const vao = gl.createVertexArray(), depth = GPU_DETAIL > 1 && gl.createRenderbuffer();
  gl.bindVertexArray(vao);
  gl.viewport(0, 0, 256, 256);
  gl.disable(gl.DITHER);
  const drawHeights = () => {
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, 256, 256);
    return into(heights, strokes, () => {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.drawArrays(gl.POINTS, 3, 3280);
    }, depth);
  };
  const upload = () => (gl.texSubImage2D(T, 0, 0, 0, 256, 256, gl.RED_INTEGER, gl.UNSIGNED_INT,
      new Uint32Array(e.memory.buffer, e.detail_heights(), 65536)), true);
  const drawn = (!GPU_FALLBACK || programs.every((p) => gl.getProgramParameter(p, gl.LINK_STATUS))) &&
      (GPU_DETAIL > 1 ? drawHeights() : upload()) &&
      into(detail, slopes, () => {
        gl.uniform1i(gl.getUniformLocation(slopes, 'T'), 9);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      });
  gl.bindFramebuffer(F, null);
  gl.bindVertexArray(null);
  gl.enable(gl.DITHER);
  gl.deleteTexture(heights);
  gl.deleteVertexArray(vao);
  if (GPU_DETAIL > 1) gl.deleteRenderbuffer(depth);
  made.forEach((f) => gl.deleteFramebuffer(f));
  programs.forEach((p) => gl.deleteProgram(p));
  gl.activeTexture(gl.TEXTURE4);
  if (GPU_FALLBACK && !drawn)
    gl.texSubImage2D(T, 0, 0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(e.memory.buffer, e.detail_make(), 262144));
  gl.generateMipmap(T);
  return drawn;
}
