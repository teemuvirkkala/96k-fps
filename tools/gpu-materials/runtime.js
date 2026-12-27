// Development only (#170): WebGL2 orchestration for GPU-generated material
// layers. Loaded into test pages by tools/gpu-deck.mjs as a classic script;
// the page build never includes it. Writes one layer of the production
// texture pair (SRGB8_ALPHA8 albedo and gloss, RGBA8 normal, metalness and
// emission) from the shaders of tools/gpu-materials/compile.mjs, then builds
// the same mip chains as src/modules/materials/refine.js.
//
// gpuMaterials.generate(gl, request) never throws. It returns
//   {ok, error, stage, times, gpu, transientBytes, passes}
// and always restores the GL state it changed and deletes what it created.
// request: {shaders, side, layer, albedo, normals, intermediate, inject}
//   inject (fault injection): {noFloat, incomplete, compileError, loseContext}
/* eslint-env browser */
(function () {
  const now = () => performance.now();

  // The linear value that an sRGB target stores as byte b. The target
  // encodes linear -> sRGB and rounds, so the exact decode comes back as b.
  function srgbTable() {
    const t = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const c = i / 255;
      t[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }
    return t;
  }

  // GL state that the passes change: saved before and restored after.
  function saveState(gl) {
    const caps = [gl.BLEND, gl.DITHER, gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.CULL_FACE,
      gl.RASTERIZER_DISCARD, gl.SAMPLE_ALPHA_TO_COVERAGE, gl.SAMPLE_COVERAGE, gl.POLYGON_OFFSET_FILL];
    const s = {
      caps: caps.map(c => [c, gl.isEnabled(c)]),
      draw: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
      read: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
      viewport: gl.getParameter(gl.VIEWPORT),
      program: gl.getParameter(gl.CURRENT_PROGRAM),
      vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
      active: gl.getParameter(gl.ACTIVE_TEXTURE),
      mask: gl.getParameter(gl.COLOR_WRITEMASK),
      units: [],
    };
    for (const unit of [9, 10, 11]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      s.units.push([unit, gl.getParameter(gl.TEXTURE_BINDING_2D), gl.getParameter(gl.TEXTURE_BINDING_2D_ARRAY)]);
    }
    gl.activeTexture(s.active);
    return s;
  }
  function restoreState(gl, s) {
    for (const [c, on] of s.caps) on ? gl.enable(c) : gl.disable(c);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, s.draw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, s.read);
    gl.viewport(...s.viewport);
    gl.useProgram(s.program);
    gl.bindVertexArray(s.vao);
    gl.colorMask(...s.mask);
    for (const [unit, t2, ta] of s.units) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t2);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, ta);
    }
    gl.activeTexture(s.active);
  }
  const gl0lost = (a, b) => [a.viewport, b.viewport].some(v => v == null);
  // The names of the state entries that differ between two saveState results.
  function stateDiff(a, b) {
    if (gl0lost(a, b)) return ['context lost'];
    const same = (x, y) => x === y || (ArrayBuffer.isView(x) || Array.isArray(x)) && x.length == y.length && [...x].every((v, i) => same(v, y[i]));
    return Object.keys(a).filter(k => !same(a[k], b[k]));
  }

  function generate(gl, request) {
    const {shaders, side, layer = 0, albedo, normals, intermediate = 'float', inject = {}} = request;
    const created = {programs: [], shaders: [], textures: [], framebuffers: [], vaos: [], queries: []};
    const times = {};
    const result = {ok: false, error: null, stage: 'start', times, gpu: null, transientBytes: 0,
      passes: intermediate == 'recompute' ? 1 : 2, created};
    const lost = () => gl.isContextLost();
    let t = now(), start = t;
    const mark = (name) => {
      const n = now();
      times[name] = n - t;
      t = n;
    };
    const fail = (stage, error) => {
      result.stage = stage;
      result.error = lost() ? 'context lost' : error;
      return result;
    };
    const state = saveState(gl);
    try {
      if (lost()) return fail('start', 'context lost');
      if (intermediate == 'float' && (inject.noFloat || !gl.getExtension('EXT_color_buffer_float')))
        return fail('extensions', 'EXT_color_buffer_float unavailable');
      const timer = inject.noTimer ? null : gl.getExtension('EXT_disjoint_timer_query_webgl2');

      // 1. Programs.
      result.stage = 'compile';
      const program = (fs) => {
        const p = gl.createProgram();
        created.programs.push(p);
        for (const [type, source] of [[gl.VERTEX_SHADER, shaders.vertex], [gl.FRAGMENT_SHADER, fs]]) {
          const sh = gl.createShader(type);
          created.shaders.push(sh);
          gl.shaderSource(sh, source);
          gl.compileShader(sh);
          gl.attachShader(p, sh);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          const log = gl.getProgramInfoLog(p) || created.shaders.map(s => gl.getShaderInfoLog(s)).join(' ');
          throw {stage: 'compile', error: 'link failed: ' + String(log).slice(0, 300)};
        }
        return p;
      };
      const p1 = program(inject.compileError ? shaders.pass1.replace('void main() {', 'void main() { syntax error;') : shaders.pass1);
      const p2 = shaders.pass2 ? program(shaders.pass2) : null;
      mark('compile');

      // 2. Targets: the sRGB table and the intermediate.
      result.stage = 'allocate';
      const texture = (target) => {
        const tex = gl.createTexture();
        created.textures.push(tex);
        gl.activeTexture(gl.TEXTURE10);
        gl.bindTexture(target, tex);
        return tex;
      };
      const T2 = gl.TEXTURE_2D;
      texture(T2);
      gl.texStorage2D(T2, 1, gl.R32F, 256, 1);
      gl.texSubImage2D(T2, 0, 0, 0, 256, 1, gl.RED, gl.FLOAT, srgbTable());
      // R32F does not filter: without NEAREST the texture is incomplete and reads 0.
      gl.texParameteri(T2, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(T2, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const lut = created.textures[0];
      let inter = null;
      if (intermediate != 'recompute') {
        inter = texture(T2);
        const format = inject.incomplete ? gl.RGB9_E5 : intermediate == 'float' ? gl.RGBA32F : gl.RGBA32UI;
        gl.texStorage2D(T2, 1, format, side, side);
        gl.texParameteri(T2, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(T2, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        result.transientBytes = side * side * 16;
      }
      result.transientBytes += 256 * 4;
      if (gl.getError() == gl.OUT_OF_MEMORY) throw {stage: 'allocate', error: 'out of memory'};
      const vao = gl.createVertexArray();
      created.vaos.push(vao);
      mark('allocate');

      // 3. Passes. No blending, dithering, scissor or depth while writing data.
      result.stage = 'draw';
      for (const [c] of state.caps) gl.disable(c);
      gl.colorMask(true, true, true, true);
      gl.bindVertexArray(vao);
      gl.viewport(0, 0, side, side);
      const query = timer && gl.createQuery();
      if (query) {
        created.queries.push(query);
        gl.getParameter(timer.GPU_DISJOINT_EXT); // clears the flag
        gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      }
      const framebuffer = (attach) => {
        const f = gl.createFramebuffer();
        created.framebuffers.push(f);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, f);
        attach.forEach((a, i) => a.layer == null ?
          gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, T2, a.texture, 0) :
          gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, a.texture, 0, a.layer));
        gl.drawBuffers(attach.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
        const status = gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER);
        if (status != gl.FRAMEBUFFER_COMPLETE) throw {stage: 'framebuffer', error: 'incomplete framebuffer 0x' + status.toString(16)};
      };
      const bindSampler = (p, name, unit, tex) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(T2, tex);
        gl.uniform1i(gl.getUniformLocation(p, name), unit);
      };
      framebuffer([{texture: albedo, layer}, inter ? {texture: inter} : {texture: normals, layer}]);
      gl.useProgram(p1);
      bindSampler(p1, 'L', 11, lut);
      gl.uniform1ui(gl.getUniformLocation(p1, 'Z'), 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (inject.loseContext == 'after-pass1') gl.getExtension('WEBGL_lose_context').loseContext();
      if (lost()) throw {stage: 'draw', error: 'context lost'};
      if (p2) {
        framebuffer([{texture: normals, layer}]);
        gl.useProgram(p2);
        bindSampler(p2, 'H', 10, inter);
        gl.uniform1ui(gl.getUniformLocation(p2, 'Z'), 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      mark('draws');

      // 4. Mip chains, as src/modules/materials/refine.js: generateMipmap on each array.
      result.stage = 'mipmaps';
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      for (const tex of [albedo, normals]) {
        gl.activeTexture(gl.TEXTURE9);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
        gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      }
      if (query) gl.endQuery(timer.TIME_ELAPSED_EXT);
      gl.flush();
      mark('mipmaps');
      times.submit = now() - start;
      if (lost()) throw {stage: 'mipmaps', error: 'context lost'};
      const error = gl.getError();
      if (error) throw {stage: 'mipmaps', error: 'GL error 0x' + error.toString(16)};
      result.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      result.query = query && {query, timer};
      result.ok = true;
      result.stage = 'submitted';
      return result;
    } catch (e) {
      return fail(e.stage ?? result.stage, e.error ?? String(e));
    } finally {
      restoreState(gl, state);
      // Deleting now is safe: GL keeps objects alive until queued work ends.
      if (!lost()) {
        for (const p of created.programs) gl.deleteProgram(p);
        for (const s of created.shaders) gl.deleteShader(s);
        for (const tex of created.textures) gl.deleteTexture(tex);
        for (const f of created.framebuffers) gl.deleteFramebuffer(f);
        for (const v of created.vaos) gl.deleteVertexArray(v);
      }
      // A failed run's timer query is deleted; a successful run's is read by gpuTime.
      if (!result.ok) {
        for (const q of created.queries) if (!lost()) gl.deleteQuery(q);
        result.query = null;
      }
    }
  }

  // Resolves when sync signals: polls without blocking, on a message loop
  // that the 4 ms timer clamp does not slow. Resolves the time, or null if
  // the context is lost.
  function fence(gl, sync, start = performance.now()) {
    return new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        if (gl.isContextLost()) return resolve(null);
        if (gl.getSyncParameter(sync, gl.SYNC_STATUS) == gl.SIGNALED) {
          gl.deleteSync(sync);
          return resolve(performance.now() - start);
        }
        channel.port2.postMessage(0);
      };
      channel.port2.postMessage(0);
    });
  }

  // GPU time of a successful run, in ms, once the query is available; null
  // without the timer extension or when the GPU reports a disjoint period.
  async function gpuTime(gl, q) {
    if (!q) return null;
    for (;;) {
      if (gl.isContextLost()) return null;
      if (gl.getQueryParameter(q.query, gl.QUERY_RESULT_AVAILABLE)) break;
      await new Promise(r => setTimeout(r, 1));
    }
    const disjoint = gl.getParameter(q.timer.GPU_DISJOINT_EXT);
    const ns = gl.getQueryParameter(q.query, gl.QUERY_RESULT);
    gl.deleteQuery(q.query);
    return disjoint ? null : ns / 1e6;
  }

  // The six means on the GPU: a pass that writes each texel's contributions
  // into two RGBA32F targets, then sums blocks of up to 16 x 16 texels down
  // to one texel, and reads that back. Needs EXT_color_buffer_float.
  function means(gl, shaders, side, {noFloat} = {}) {
    const state = saveState(gl);
    const made = [];
    const t0 = now();
    try {
      if (noFloat || !gl.getExtension('EXT_color_buffer_float')) return {ok: false, error: 'EXT_color_buffer_float unavailable'};
      const program = (fs) => {
        const p = gl.createProgram();
        for (const [type, source] of [[gl.VERTEX_SHADER, shaders.vertex], [gl.FRAGMENT_SHADER, fs]]) {
          const sh = gl.createShader(type);
          gl.shaderSource(sh, source);
          gl.compileShader(sh);
          gl.attachShader(p, sh);
          made.push(['Shader', sh]);
        }
        gl.linkProgram(p);
        made.push(['Program', p]);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw 'link failed: ' + gl.getProgramInfoLog(p);
        return p;
      };
      const target = (n) => {
        const tex = gl.createTexture();
        made.push(['Texture', tex]);
        gl.activeTexture(gl.TEXTURE10);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, n, n);
        // Complete without OES_texture_float_linear: texelFetch only.
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        return tex;
      };
      const fb = (textures) => {
        const f = gl.createFramebuffer();
        made.push(['Framebuffer', f]);
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        textures.forEach((tex, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0));
        gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) != gl.FRAMEBUFFER_COMPLETE) throw 'incomplete framebuffer';
        return f;
      };
      const vao = gl.createVertexArray();
      made.push(['VertexArray', vao]);
      gl.bindVertexArray(vao);
      for (const [c] of state.caps) gl.disable(c);
      const pm = program(shaders.means), pr = program(shaders.reduce);
      const compiled = now();
      let level = [target(side), target(side)];
      fb(level);
      gl.viewport(0, 0, side, side);
      gl.useProgram(pm);
      gl.uniform1ui(gl.getUniformLocation(pm, 'Z'), 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.useProgram(pr);
      gl.uniform1i(gl.getUniformLocation(pr, 'S'), 10);
      let n = side, steps = 0;
      while (n > 1) {
        const block = Math.min(16, n);
        n /= block;
        const next = [target(n), target(n)];
        gl.uniform1i(gl.getUniformLocation(pr, 'N'), block);
        gl.viewport(0, 0, n, n);
        for (let k = 0; k < 2; k++) {
          fb([next[k]]);
          gl.activeTexture(gl.TEXTURE10);
          gl.bindTexture(gl.TEXTURE_2D, level[k]);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        level = next;
        steps++;
      }
      const submitted = now();
      const out = new Float32Array(8);
      for (let k = 0; k < 2; k++) {
        fb([level[k]]);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, out, k * 4);
      }
      const done = now();
      return {ok: true, mean: [out[0], out[1], out[2], out[4], out[5], out[6]], passes: 1 + 2 * steps,
        times: {compile: compiled - t0, submit: submitted - compiled, 'readback stall': done - submitted, total: done - t0},
        transientBytes: 2 * 16 * side * side * (1 + 1 / 255)};
    } catch (e) {
      return {ok: false, error: gl.isContextLost() ? 'context lost' : String(e)};
    } finally {
      restoreState(gl, state);
      if (!gl.isContextLost()) for (const [kind, o] of made) gl['delete' + kind](o);
    }
  }

  globalThis.gpuMaterials = {generate, fence, gpuTime, means, saveState, stateDiff, srgbTable};
})();
