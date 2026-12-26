// Development only (#385): the tile alone, for tools/gpu-detail.mjs. It bundles the code that
// the experiment's page runs, and gives it the page's packed shaders and switches as globals.
import {createDetail, startDetail} from '../../src/applications/game/gpu-detail.js';
/* global gpuMaterials, GPU_DETAIL */

const SIDE = 256, BYTES = SIDE * SIDE * 4;
let gl, e, T;

async function setup({wasm, shaders, mode}) {
  Object.assign(globalThis, {DIAGNOSTICS: false, GPU_FALLBACK: true, GPU_DETAIL: mode, ...shaders});
  gl = document.body.appendChild(document.createElement('canvas')).getContext('webgl2', {powerPreference: 'high-performance', antialias: false, depth: false});
  T = gl.TEXTURE_2D;
  e = (await WebAssembly.instantiate(Uint8Array.from(atob(wasm), (c) => c.charCodeAt(0)), {})).instance.exports;
  if (e.bench_allocate(SIDE)) throw Error('allocation');
  // What createRenderer leaves on.
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
}

// The tile as renderer.js uploads it.
function rust() {
  e.bench_detail();
  gl.activeTexture(gl.TEXTURE4);
  gl.bindTexture(T, gl.createTexture());
  gl.texImage2D(T, 0, gl.RGBA8, SIDE, SIDE, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(e.memory.buffer, e.ptr(5), BYTES));
  gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(T);
}
const gpu = () => createDetail(gl, startDetail(gl), e);

// Every level of the texture on unit 4.
function read() {
  gl.activeTexture(gl.TEXTURE4);
  const t = gl.getParameter(gl.TEXTURE_BINDING_2D), f = gl.createFramebuffer(), levels = [];
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  for (let level = 0, n = SIDE; n; level++, n >>= 1) {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, T, t, level);
    gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, levels[level] = new Uint8Array(n * n * 4));
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(f);
  return levels;
}

function difference(a, b, n) {
  const channels = [0, 0, 0, 0], places = [];
  let texels = 0, edge = 0, max = 0;
  for (let i = 0; i < n * n; i++) {
    let any = 0;
    for (let c = 0; c < 4; c++) {
      const d = Math.abs(a[i * 4 + c] - b[i * 4 + c]);
      if (d) any = 1, channels[c]++, max = Math.max(max, d);
    }
    const x = i % n, y = i / n | 0;
    if (any && places.length < 8) places.push([x, y]);
    texels += any;
    edge += any && +(!x || !y || x == n - 1 || y == n - 1);
  }
  return {texels, edge, max, bytes: channels.reduce((s, c) => s + c, 0), channels, places};
}

globalThis.tile = {
  // Draws the tile `times` times and compares every byte of it with Rust's.
  async parity(request, times) {
    await setup(request);
    rust();
    const want = read(), own = new Uint8Array(e.memory.buffer, e.ptr(5), BYTES);
    if (want[0].some((v, i) => v != own[i])) throw Error('the reference is not what Rust made');
    const before = gpuMaterials.saveState(gl);
    let first, stable = true, result;
    for (let k = 0; k < times; k++) {
      if (!gpu()) throw Error('the GPU path fell back');
      if (!k) result = {changed: gpuMaterials.stateDiff(before, gpuMaterials.saveState(gl)), error: gl.getError()};
      const got = read();
      first ??= got;
      stable &&= got.every((level, i) => level.every((v, j) => v == first[i][j]));
    }
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const levels = first.map((level, i) => difference(level, want[i], SIDE >> i));
    return {...result, stable, times, tile: levels[0], mips: levels.slice(1).reduce((s, l) => s + l.bytes, 0),
      renderer: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER), vendor: gl.getParameter(info ? info.UNMASKED_VENDOR_WEBGL : gl.VENDOR),
      extensions: gl.getSupportedExtensions(), userAgent: navigator.userAgent};
  },

  // One run in a fresh page, and `repeats` more on the same context. Milliseconds that the CPU
  // spent in each kind of call, then until the GPU was done, and its own time where a timer
  // query exists. Nothing is read back.
  async time(request, repeats) {
    await setup(request);
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2'), spent = {};
    const watch = (to, name, kind) => {
      const own = to[name].bind(to);
      to[name] = (...a) => {
        const start = performance.now(), result = own(...a);
        spent[kind] = (spent[kind] ?? 0) + performance.now() - start;
        return result;
      };
    };
    e = {...e};
    for (const name of ['bench_detail', 'detail_heights']) watch(e, name, 'Rust');
    for (const name of ['shaderSource', 'compileShader', 'linkProgram', 'getProgramParameter']) watch(gl, name, 'compile and link');
    for (const name of ['texImage2D', 'texSubImage2D']) watch(gl, name, 'upload');
    for (const name of ['drawArrays', 'clear']) watch(gl, name, 'draws');
    watch(gl, 'generateMipmap', 'mipmaps');
    watch(gl, 'checkFramebufferStatus', 'framebuffer checks'); // waits for what was sent before it
    const run = async () => {
      for (const key in spent) delete spent[key];
      const query = timer && gl.createQuery();
      if (query) gl.getParameter(timer.GPU_DISJOINT_EXT), gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      const start = performance.now();
      if (GPU_DETAIL) {
        if (!gpu()) throw Error('the GPU path fell back');
      } else rust();
      if (query) gl.endQuery(timer.TIME_ELAPSED_EXT);
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const submitted = performance.now() - start, done = await gpuMaterials.fence(gl, sync, start);
      return {...spent, submitted, done, 'GPU time': await gpuMaterials.gpuTime(gl, query && {query, timer})};
    };
    const first = await run(), repeat = [];
    for (let k = 0; k < repeats; k++) repeat.push(await run());
    return {first, repeat};
  },
};
