// The core page (CORE=1, #339): one room to walk around, made without anything
// of the game. Start-up, the frame loop and every call into Wasm, as game.js has
// them for the game. The loader passes the wasm bytes as `W`.
import {compression, savedSide} from './modules/level/refine.js';
import {createWalk} from './modules/level/walk.js';
import {createRenderer} from './modules/level/renderer.js';
import {startPrograms} from './modules/level/scene.js';
import {checkPrograms} from './core/render.js';
/* global W */
const c = document.querySelector('canvas'), h = document.getElementById('h');
window.onerror = window.onunhandledrejection = (ev) => { h.textContent = ev.reason || ev.message || ev; };
const gl = c.getContext('webgl2', {powerPreference: 'high-performance', antialias: false, depth: false});
if (!gl) throw 'WebGL2 is not available';

const programs = startPrograms(gl);
WebAssembly.instantiate(W).then(({module, instance: {exports: e}}) => {
  // 256² first, then the size chosen in the game's menu (ADR-0044).
  const packed = compression(gl, navigator.deviceMemory), target = savedSide(() => localStorage.maps, packed);
  const n = e.init(256, 0);
  if (!n) throw 'Texture allocation failed';
  const M = e.memory.buffer, F = new Float32Array(M, e.ptr(PTR_FRAME), FRAME_LEN);
  checkPrograms(gl, programs);
  const renderer = createRenderer(gl, programs, module, M, e.ptr, F, n, 256, () => {}), {materials} = renderer;
  c.addEventListener('webglcontextlost', () => materials.cancel('context lost'));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)'), walk = createWalk(c, e);
  window.onkeydown = walk.press;
  c.onpointerdown = (ev) => {
    walk.back();
    if (ev.pointerType != 'mouse') walk.begin(ev, c);
    else if (!document.pointerLockElement) c.requestPointerLock();
  };
  c.onpointermove = walk.move;
  c.onpointerup = c.onpointercancel = walk.end;
  h.textContent = navigator.maxTouchPoints ? 'Drag on the left to walk, on the right to look' : 'WASD to walk, click to look, Esc to let go';
  let starting = target > 256;
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (walk.paused) return;
    const r = Math.min(devicePixelRatio, 2), w = c.clientWidth * r | 0, h = c.clientHeight * r | 0;
    if (c.width != w || c.height != h) c.width = w, c.height = h;
    e.frame(now, w / h);
    renderer.upload(n);
    materials.frame();
    renderer.draw(w, h, 1, false, reduced.matches);
    if (starting) materials.refine(target, target > 1024 && packed);
    starting = false;
  };
  requestAnimationFrame(loop);
});
