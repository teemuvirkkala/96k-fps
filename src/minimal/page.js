// The minimal page (MINIMAL=1, #361): one solid in a flat colour, drawn with src/core/
// alone. A page chooses its own passes, and this one has a single pass, straight to the
// canvas. The loader passes the wasm bytes as `W`.
import {checkPrograms, start, uploadMesh} from '../core/render.js';
/* global W, FV, FF */
const c = document.querySelector('canvas'), h = document.getElementById('h');
window.onerror = window.onunhandledrejection = (ev) => { h.textContent = ev.reason || ev.message || ev; };
const gl = c.getContext('webgl2');
if (!gl) throw 'WebGL2 is not available';

const program = start(gl, FV, FF);
WebAssembly.instantiate(W).then(({instance: {exports: e}}) => {
  const n = e.init(), M = e.memory.buffer, view = new Float32Array(M, e.ptr(PTR_FRAME), FRAME_VIEW_LEN);
  checkPrograms(gl, [program]);
  gl.useProgram(program);
  uploadMesh(gl, new Float32Array(M, e.ptr(PTR_VERTICES), n * VERTEX_STRIDE));
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  // Nothing moves, so a picture lasts until the screen has another shape.
  const draw = () => {
    const r = Math.min(devicePixelRatio, 2), w = c.width = c.clientWidth * r | 0, h = c.height = c.clientHeight * r | 0;
    e.frame(w / h);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(gl.getUniformLocation(program, 'V'), false, view);
    gl.drawArrays(gl.TRIANGLES, 0, n);
  };
  draw();
  window.onresize = draw;
  h.textContent = '';
});
