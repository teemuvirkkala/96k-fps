// Development only (#170): the test page of tools/gpu-deck.mjs. Loaded after
// runtime.js as a classic script. `deck` keeps one WebGL2 context, a
// reference texture pair that holds Rust's bytes for every layer, and a
// candidate pair whose layer 0 is generated (by the GPU or, as a fallback,
// uploaded from Rust) while layers 1 to 9 hold Rust's bytes.
/* global gpuMaterials */
(function () {
  const ORDER = [0, 8, 9, 1, 2, 3, 4, 5, 6, 7];
  const T = () => gl.TEXTURE_2D_ARRAY;
  let gl, canvas, e, side, ref, cand, aniso, af, lose;

  const fromBase64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const layerBytes = (ptr, layer) => new Uint8Array(e.memory.buffer, e.ptr(ptr) + layer * 4 * side * side, 4 * side * side);

  function context(width = 640, height = 360) {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    document.body.append(canvas);
    gl = canvas.getContext('webgl2', {antialias: false, depth: false, powerPreference: 'high-performance'});
    if (!gl) throw new Error('WebGL2 unavailable');
    // Allow restoreContext after a loss, as a page that recovers must.
    canvas.addEventListener('webglcontextlost', ev => ev.preventDefault());
    lose = gl.getExtension('WEBGL_lose_context');
    af = gl.getExtension('EXT_texture_filter_anisotropic');
    aniso = af ? Math.min(8, gl.getParameter(af.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 0;
    return gl;
  }

  // A pair as src/modules/materials/refine.js allocates it: immutable arrays with full mip
  // chains, trilinear filtering and 8x anisotropy where available.
  function pair() {
    return [gl.SRGB8_ALPHA8, gl.RGBA8].map(format => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE9);
      gl.bindTexture(T(), t);
      gl.texStorage3D(T(), Math.log2(side) + 1, format, side, side, 10);
      gl.texParameteri(T(), gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (af) gl.texParameterf(T(), af.TEXTURE_MAX_ANISOTROPY_EXT, aniso);
      return t;
    });
  }
  function upload(textures, layers) {
    textures.forEach((t, i) => {
      gl.activeTexture(gl.TEXTURE9);
      gl.bindTexture(T(), t);
      for (const m of layers) gl.texSubImage3D(T(), 0, 0, 0, m, side, side, 1, gl.RGBA, gl.UNSIGNED_BYTE, layerBytes(i, m));
    });
  }
  function mipmaps(textures) {
    for (const t of textures) {
      gl.activeTexture(gl.TEXTURE9);
      gl.bindTexture(T(), t);
      gl.generateMipmap(T());
    }
  }

  // Raw bytes of one level of one layer, through a framebuffer (an sRGB
  // attachment reads back its stored bytes: checked against Rust's in compare).
  function read(texture, level, layer = 0) {
    const n = side >> level;
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, f);
    gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, level, layer);
    const out = new Uint8Array(n * n * 4);
    gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, out);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.deleteFramebuffer(f);
    return out;
  }

  // Per-channel differences between two RGBA images of n x n texels.
  function stats(a, b, n) {
    const channels = [0, 1, 2, 3].map(() => ({mismatched: 0, max: 0, sum: 0}));
    let texels = 0, edge = 0;
    for (let i = 0; i < n * n; i++) {
      let any = false;
      for (let c = 0; c < 4; c++) {
        const d = Math.abs(a[i * 4 + c] - b[i * 4 + c]);
        if (d) {
          any = true;
          const s = channels[c];
          s.mismatched++;
          s.max = Math.max(s.max, d);
          s.sum += d;
        }
      }
      if (any) {
        texels++;
        const x = i % n, y = (i / n) | 0;
        if (x == 0 || y == 0 || x == n - 1 || y == n - 1) edge++;
      }
    }
    return {texels, edgeTexels: edge, of: n * n,
      channels: channels.map(s => ({mismatched: s.mismatched, max: s.max, mean: s.sum / (n * n)}))};
  }

  // An RGBA image as PNG (rows flipped from GL's bottom-up order). diff:
  // the largest channel difference times 32, red where any channel differs.
  function png(bytes, n, w = n, {alpha = false, diff = null} = {}) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = n;
    const ctx = c.getContext('2d');
    const image = ctx.createImageData(w, n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < w; x++) {
        const i = ((n - 1 - y) * w + x) * 4, o = (y * w + x) * 4;
        if (diff) {
          let m = 0;
          for (let k = 0; k < 4; k++) m = Math.max(m, Math.abs(bytes[i + k] - diff[i + k]));
          const v = Math.min(255, m * 32);
          image.data.set([m ? 255 : 0, v, v, 255], o);
        } else if (alpha) image.data.set([bytes[i + 3], bytes[i + 3], bytes[i + 3], 255], o);
        else image.data.set([bytes[i], bytes[i + 1], bytes[i + 2], 255], o);
      }
    }
    ctx.putImageData(image, 0, 0);
    return c.toDataURL().split(',')[1];
  }

  // Fixed cameras over an infinite deck floor, 1.65 m eye height unless
  // noted, 2 m per tile as in the level. The fragment shader casts each
  // pixel's ray onto the plane and samples layer 0 with implicit
  // derivatives, so the production sampler chooses mips and anisotropy.
  const VIEWS = {
    oblique: {pitch: -0.47, yaw: 0.3, eye: 1.65},
    grazing: {pitch: -0.12, yaw: 0.9, eye: 1.65},
    close: {pitch: -1.45, yaw: 0.0, eye: 0.25},
    far: {pitch: -0.05, yaw: -0.4, eye: 1.65},
  };
  let viewProgram;
  function viewShader() {
    if (viewProgram) return viewProgram;
    const vs = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;
    const fs = `#version 300 es
precision highp float;
uniform highp sampler2DArray A;
uniform vec3 V; // pitch, yaw, eye height
uniform vec2 R;
layout(location = 0) out vec4 o;
void main() {
  vec2 s = (gl_FragCoord.xy / R * 2.0 - 1.0) * vec2(R.x / R.y, 1.0) * 0.7;
  float cp = cos(V.x), sp = sin(V.x), cy = cos(V.y), sy = sin(V.y);
  vec3 d = vec3(s.x, s.y * cp + sp, -s.y * sp + cp);
  d = vec3(d.x * cy + d.z * sy, d.y, -d.x * sy + d.z * cy);
  if (d.y >= -1e-4) { o = vec4(0.0); return; }
  vec2 uv = vec2(d.x, d.z) * (V.z / -d.y) / 2.0;
  o = texture(A, vec3(uv, 0.0));
}`;
    const p = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return viewProgram = p;
  }
  // Draws a view of texture into a target of the same format (sRGB for the
  // albedo, so the stored bytes are the sampled colour re-encoded), or to the
  // canvas when target is null.
  function drawView(texture, view, target) {
    const p = viewShader();
    gl.useProgram(p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(T(), texture);
    gl.uniform1i(gl.getUniformLocation(p, 'A'), 0);
    gl.uniform3f(gl.getUniformLocation(p, 'V'), view.pitch, view.yaw, view.eye);
    gl.uniform2f(gl.getUniformLocation(p, 'R'), canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function renderView(texture, view, format) {
    const w = canvas.width, h = canvas.height;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    drawView(texture, view, f);
    const out = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(f);
    gl.deleteTexture(t);
    return out;
  }

  const deck = {
    // Fresh context and instance; reference pair from Rust, candidate pair
    // with layers 1 to 9 from Rust and layer 0 left zero.
    async setup({wasm, size}) {
      context();
      side = size;
      e = (await WebAssembly.instantiate(fromBase64(wasm), {})).instance.exports;
      if (e.bench_allocate(side)) throw new Error('allocation');
      for (const m of ORDER) e.bench_layer(m);
      ref = pair();
      upload(ref, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      mipmaps(ref);
      cand = pair();
      upload(cand, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return {renderer: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER), anisotropy: aniso,
        extensions: ['EXT_color_buffer_float', 'EXT_disjoint_timer_query_webgl2', 'KHR_parallel_shader_compile', 'WEBGL_lose_context']
          .filter(x => gl.getSupportedExtensions().includes(x)),
        mean: Array.from(new Float32Array(e.memory.buffer, e.bench_mean_ptr(), 6)),
        maxDrawBuffers: gl.getParameter(gl.MAX_DRAW_BUFFERS)};
    },

    // Generates candidate layer 0 on the GPU and waits for the fence.
    async generate({shaders, intermediate, inject}) {
      const before = gpuMaterials.saveState(gl);
      const r = gpuMaterials.generate(gl, {shaders, side, layer: 0, albedo: cand[0], normals: cand[1], intermediate, inject});
      const changed = gpuMaterials.stateDiff(before, gpuMaterials.saveState(gl));
      const kinds = {programs: 'isProgram', shaders: 'isShader', textures: 'isTexture', framebuffers: 'isFramebuffer', vaos: 'isVertexArray'};
      const released = gl.isContextLost() ? 0 : Object.entries(kinds).reduce((n, [k, is]) => n + r.created[k].filter(o => gl[is](o)).length, 0);
      const complete = r.ok ? await gpuMaterials.fence(gl, r.sync) : null;
      const gpu = r.ok ? await gpuMaterials.gpuTime(gl, r.query) : null;
      return {ok: r.ok, error: r.error, stage: r.stage, times: r.times, complete, gpu, transientBytes: r.transientBytes,
        passes: r.passes, stateChanged: changed, unreleased: released, glError: gl.isContextLost() ? null : gl.getError()};
    },

    // The Rust path for layer 0: upload Rust's bytes and build the mips.
    fallback() {
      upload(cand, [0]);
      mipmaps(cand);
      return gl.getError();
    },

    // Raw bytes of every mip level of layer 0, candidate against reference;
    // level 0 of the reference also against Rust's bytes, and of every other
    // layer (held fixed) against the reference.
    compare({images = true} = {}) {
      const out = {levels: [], images: {}};
      const rust = [layerBytes(0, 0), layerBytes(1, 0)];
      for (let level = 0; (side >> level) >= 1; level++) {
        const n = side >> level, row = {level, side: n};
        for (const [k, name] of [[0, 'albedo'], [1, 'normals']]) {
          const a = read(cand[k], level), b = read(ref[k], level);
          row[name] = stats(a, b, n);
          if (level == 0) {
            row[name + ' reference vs Rust'] = stats(b, rust[k], n).texels;
            if (images) {
              out.images[`${name}.png`] = png(a, n);
              out.images[`${name}-alpha.png`] = png(a, n, n, {alpha: true});
              if (row[name].texels) out.images[`${name}-diff.png`] = png(a, n, n, {diff: b});
            }
          }
        }
        out.levels.push(row);
      }
      let others = 0;
      for (let m = 1; m < 10; m++) for (const k of [0, 1]) others += stats(read(cand[k], 0, m), read(ref[k], 0, m), side).texels;
      out.otherLayersMismatched = others;
      return out;
    },

    // Fixed views of layer 0 through the production sampler, both pairs.
    views({images = true} = {}) {
      const out = {};
      for (const [name, view] of Object.entries(VIEWS)) {
        for (const [k, channel, format] of [[0, 'albedo', gl.SRGB8_ALPHA8], [1, 'normals', gl.RGBA8]]) {
          const a = renderView(cand[k], view, format), b = renderView(ref[k], view, format);
          const r = {texels: 0, channels: [0, 1, 2, 3].map(() => ({mismatched: 0, max: 0, mean: 0}))};
          for (let i = 0; i < a.length; i += 4) {
            let any = false;
            for (let c = 0; c < 4; c++) {
              const d = Math.abs(a[i + c] - b[i + c]);
              if (d) {
                any = true;
                const ch = r.channels[c];
                ch.mismatched++;
                ch.max = Math.max(ch.max, d);
                ch.mean += d;
              }
            }
            if (any) r.texels++;
          }
          r.channels.forEach(ch => ch.mean /= a.length / 4);
          r.of = a.length / 4;
          out[`${name} ${channel}`] = r;
          if (images) {
            out.images ??= {};
            out.images[`view-${name}-${channel}.png`] = png(a, canvas.height, canvas.width);
            if (r.texels) out.images[`view-${name}-${channel}-diff.png`] = png(a, canvas.height, canvas.width, {diff: b});
          }
        }
      }
      return out;
    },

    // After a loss: restore the context, rebuild both pairs from the Wasm
    // memory, which a lost context leaves intact, and return how long it took.
    async recover() {
      const start = performance.now();
      if (!gl.isContextLost()) return {restored: false, error: 'context was not lost'};
      await new Promise(r => {
        canvas.addEventListener('webglcontextrestored', r, {once: true});
        lose.restoreContext();
      });
      viewProgram = null;
      af = gl.getExtension('EXT_texture_filter_anisotropic');
      lose = gl.getExtension('WEBGL_lose_context');
      ref = pair();
      upload(ref, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      mipmaps(ref);
      cand = pair();
      upload(cand, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
      return {restored: true, ms: performance.now() - start, lost: gl.isContextLost()};
    },

    // GPU means from the candidate program against Rust's.
    means({shaders, inject}) {
      const r = gpuMaterials.means(gl, shaders, side, inject);
      return r;
    },

    // One timed run of a path in a fresh page: generation of layer 0 into a
    // zeroed pair while the canvas draws the oblique view every frame. Times
    // from t0 (ms): CPU submission, GPU completion by a polled fence, and the
    // first frame drawn with the new layer whose own fence signalled. Frame
    // intervals over the run give the longest stall. Repeat runs follow on
    // the same instance and context.
    async timed({wasm, size, path, shaders, intermediate, repeats = 3}) {
      context();
      side = size;
      const t = {};
      let start = performance.now();
      const module = await WebAssembly.compile(fromBase64(wasm));
      e = (await WebAssembly.instantiate(module, {})).exports;
      if (e.bench_allocate(side)) throw new Error('allocation');
      t['wasm setup'] = performance.now() - start;
      cand = pair();
      const frames = [];
      let running = true, target = null, firstUsable = null;
      const loop = (now) => {
        if (!running) return;
        frames.push(now);
        drawView(cand[0], VIEWS.oblique, null);
        if (target && !target.sync && target.ready) {
          target.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          gpuMaterials.fence(gl, target.sync, target.t0).then(ms => firstUsable = ms);
        }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      for (let k = 0; k < 10; k++) await new Promise(r => requestAnimationFrame(r));
      const run = async () => {
        const r = {};
        const t0 = performance.now();
        if (path == 'rust') {
          let s = performance.now();
          e.bench_layer(0);
          r.generation = performance.now() - s;
          s = performance.now();
          upload(cand, [0]);
          r.upload = performance.now() - s;
          s = performance.now();
          mipmaps(cand);
          gl.flush();
          r.mipmaps = performance.now() - s;
          r.submit = performance.now() - t0;
          r.complete = await gpuMaterials.fence(gl, gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), t0);
        } else {
          const g = gpuMaterials.generate(gl, {shaders, side, layer: 0, albedo: cand[0], normals: cand[1], intermediate});
          if (!g.ok) throw new Error(g.stage + ': ' + g.error);
          Object.assign(r, g.times);
          r.complete = await gpuMaterials.fence(gl, g.sync, t0);
          r.gpu = await gpuMaterials.gpuTime(gl, g.query);
        }
        return {r, t0};
      };
      const first = await run();
      target = {t0: first.t0, ready: true};
      while (firstUsable == null) await new Promise(r => setTimeout(r, 1));
      first.r['first usable frame'] = firstUsable;
      const during = frames.filter(f => f >= first.t0 - 50 && f <= first.t0 + firstUsable + 50);
      first.r['longest frame'] = Math.max(0, ...during.slice(1).map((f, i) => f - during[i]));
      running = false;
      const repeat = [];
      for (let k = 0; k < repeats; k++) repeat.push((await run()).r);
      return {setup: t, first: first.r, repeat};
    },
  };
  globalThis.deck = deck;
})();
