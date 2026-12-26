// The walkable page (WALKABLE=1, #380): one room to walk around, with the game's movement,
// collision and controls and a single pass, straight to the canvas. The loader passes the
// wasm bytes as `W`.
import {checkPrograms, fitCanvas, openGl, start, uploadMesh} from '../../core/render.js';
import {createWalk, walkOnly} from '../../modules/input/walk.js';
/* global W, WV, WF */
// Each key's bit of e.walk: right, left, forward and back.
const KEYS = {KeyD: 0, ArrowRight: 0, KeyA: 1, ArrowLeft: 1, KeyW: 2, ArrowUp: 2, KeyS: 3, ArrowDown: 3};
const c = document.querySelector('canvas'), h = document.getElementById('h');
window.onerror = window.onunhandledrejection = (ev) => { h.textContent = ev.reason || ev.message || ev; };
const gl = openGl(c);

const program = start(gl, WV, WF);
WebAssembly.instantiate(W).then(({instance: {exports: e}}) => {
  const n = e.init(), M = e.memory.buffer, F = new Float32Array(M, e.ptr(PTR_FRAME), FRAME_EYE_START + 3);
  checkPrograms(gl, [program]);
  gl.useProgram(program);
  uploadMesh(gl, new Float32Array(M, e.ptr(PTR_VERTICES), n * VERTEX_STRIDE));
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  const uV = gl.getUniformLocation(program, 'V'), uE = gl.getUniformLocation(program, 'E');
  const view = F.subarray(FRAME_VIEW_START, FRAME_VIEW_START + FRAME_VIEW_LEN), eye = F.subarray(FRAME_EYE_START);
  const walk = createWalk(c, e, KEYS);
  h.textContent = walkOnly(c, walk);
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (walk.paused) return;
    const [w, h] = fitCanvas(c);
    e.frame(now, w / h);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(uV, false, view);
    gl.uniform3fv(uE, eye);
    gl.drawArrays(gl.TRIANGLES, 0, n);
  };
  requestAnimationFrame(loop);
});
