// The core page (CORE=1, #339): one room to walk around, made without anything
// of the game. Start-up, the frame loop and every call into Wasm, as game.js has
// them for the game. The loader passes the wasm bytes as `W`.
import {createRenderer} from '../../modules/level/renderer.js';
import {startPrograms} from '../../modules/level/scene.js';
import {createPost, postProgram} from '../../modules/post/post.js';
import {compression, savedSide} from '../../modules/materials/refine.js';
import {createWalk, walkOnly} from '../../modules/input/walk.js';
import {createShadows, shadowProgram} from '../../modules/shadows/shadows.js';
import {checkPrograms, fitCanvas, openGl} from '../../core/render.js';
/* global W */
// Each key's bit of e.walk: right, left, forward and back.
const KEYS = {KeyD: 0, ArrowRight: 0, KeyA: 1, ArrowLeft: 1, KeyW: 2, ArrowUp: 2, KeyS: 3, ArrowDown: 3};
const c = document.querySelector('canvas'), h = document.getElementById('h');
window.onerror = window.onunhandledrejection = (ev) => { h.textContent = ev.reason || ev.message || ev; };
const gl = openGl(c, {powerPreference: 'high-performance', antialias: false, depth: false});

const programs = startPrograms(gl, {shadow: shadowProgram(gl), post: postProgram(gl)});
WebAssembly.instantiate(W).then(({module, instance: {exports: e}}) => {
  // 256² first, then the size chosen in the game's menu (ADR-0044).
  const packed = compression(gl, navigator.deviceMemory), target = savedSide(() => localStorage.maps, packed);
  const n = e.init(256, 0);
  if (!n) throw 'Texture allocation failed';
  const M = e.memory.buffer, F = new Float32Array(M, e.ptr(PTR_FRAME), FRAME_LEN);
  checkPrograms(gl, programs);
  const renderer = createRenderer(gl, programs, module, M, e.ptr, F, n, 256, () => {}, createShadows, createPost), {materials} = renderer;
  c.addEventListener('webglcontextlost', () => materials.cancel('context lost'));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)'), walk = createWalk(c, e, KEYS);
  h.textContent = walkOnly(c, walk);
  let starting = target > 256;
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (walk.paused) return;
    const [w, h] = fitCanvas(c);
    e.frame(now, w / h);
    renderer.upload(n);
    materials.frame();
    renderer.draw(w, h, 1, false, reduced.matches);
    if (starting) materials.refine(target, target > 1024 && packed);
    starting = false;
  };
  requestAnimationFrame(loop);
});
