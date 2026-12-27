// Development only (#385): runs in a packed page before its own script, for tools/gpu-detail.mjs.
// The page needs no instrumentation of its own. Each function is stringified, so it uses nothing from here.

// Breaks the GPU path at one stage, to see the page fall back to Rust's tile, which
// globalThis.fellBack then says. flat spoils that tile in the game's own page: its pictures must change.
export function breakDetail(gl, fault) {
  const upload = gl.texSubImage2D;
  globalThis.fellBack = false;
  gl.texSubImage2D = (...a) => {
    if (a[4] == 256 && a[5] == 256 && a[6] == gl.RGBA && a[7] == gl.UNSIGNED_BYTE) globalThis.fellBack = true;
    upload.apply(gl, a);
  };
  if (fault == 'flat') {
    const image = gl.texImage2D;
    gl.texImage2D = (...a) => image.apply(gl, a[3] == 256 && a[4] == 256 ? [...a.slice(0, 8), new Uint8Array(262144).fill(127)] : a);
  } else if (fault == 'compile') {
    const source = gl.shaderSource;
    gl.shaderSource = (shader, text) => source.call(gl, shader, /usampler2D/.test(text) ? text + 'error' : text);
  } else if (fault == 'format') {
    // A format that no WebGL2 device draws into without an extension.
    const storage = gl.texStorage2D;
    gl.texStorage2D = (t, levels, format, ...size) => storage.call(gl, t, levels, format == gl.R32UI ? gl.RGB9_E5 : format, ...size);
  } else if (fault == 'framebuffer') {
    // Only the detail map itself, on unit 4.
    const check = gl.checkFramebufferStatus, attach = gl.framebufferTexture2D;
    let last;
    gl.framebufferTexture2D = (...a) => attach.apply(gl, (last = a[3], a));
    gl.checkFramebufferStatus = (target) => {
      const unit = gl.getParameter(gl.ACTIVE_TEXTURE);
      gl.activeTexture(gl.TEXTURE4);
      const own = gl.getParameter(gl.TEXTURE_BINDING_2D) == last;
      gl.activeTexture(unit);
      return own ? gl.FRAMEBUFFER_UNSUPPORTED : check.call(gl, target);
    };
  }
}

// Times the start: globalThis.started resolves when the GPU has finished the first frame.
export function timeStart(side) {
  if (location.protocol == 'about:') return; // the empty page between two starts
  localStorage.maps = side;
  const raf = requestAnimationFrame;
  let resolve;
  globalThis.started = new Promise((r) => resolve = r);
  requestAnimationFrame = (f) => raf((t) => {
    f(t);
    if (!resolve) return;
    const text = document.querySelector('dialog')?.textContent ?? '';
    if (!text.includes('Frame submitted at')) return;
    const gl = document.querySelector('canvas').getContext('webgl2'), sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), done = resolve;
    resolve = null;
    gl.flush();
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      if (gl.getSyncParameter(sync, gl.SYNC_STATUS) != gl.SIGNALED) return channel.port2.postMessage(0);
      const usable = performance.now(), times = {};
      for (const [, name, ms] of text.matchAll(/(Boot|WebGL|Wasm|Generation|Shaders|Uploads|Setup|Wait|Draw) (\d+) ms/g)) times[name] = +ms;
      done({...times, Ready: +/Ready at (\d+) ms/.exec(text)[1], 'First frame': usable});
    };
    channel.port2.postMessage(0);
  });
}

// Gives the page a clock that only step() moves, so that two builds draw the same pictures.
export function holdClock(breaking, fault) {
  localStorage.maps = 256;
  let now = 1000, queue = [];
  performance.now = () => now;
  Math.random = () => .5;
  requestAnimationFrame = (f) => queue.push(f);
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(kind, ...options) {
    const gl = getContext.call(this, kind, ...options);
    if (kind == 'webgl2' && !globalThis.gl) {
      globalThis.gl = gl;
      (0, eval)('(' + breaking + ')')(gl, fault);
    }
    return gl;
  };
  globalThis.waiting = () => queue.length;
  // Draws n frames, and returns the last as a PNG and as a hash of its pixels.
  globalThis.step = async (n, ms = 50) => {
    for (; n--;) {
      now += ms;
      queue.splice(0).forEach((f) => f(now));
    }
    const c = gl.canvas, pixels = new Uint8Array(c.width * c.height * 4);
    gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const png = c.toDataURL().split(',')[1];
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))].map((b) => b.toString(16).padStart(2, 0)).join('');
    return {hash, png, colours: new Set(new Uint32Array(pixels.buffer)).size, error: gl.getError()};
  };
  // Draws until the loading screen is gone. A page that waits for the browser has no frame to draw.
  globalThis.load = async () => {
    while (!/Playable/.test(document.querySelector('dialog')?.textContent)) {
      await new Promise((r) => setTimeout(r));
      if (queue.length) await step(1);
    }
  };
  globalThis.readDetail = () => {
    gl.activeTexture(gl.TEXTURE4);
    const t = gl.getParameter(gl.TEXTURE_BINDING_2D), f = gl.createFramebuffer();
    let all = '';
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    for (let level = 0; level < 9; level++) {
      const n = 256 >> level, bytes = new Uint8Array(n * n * 4);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, level);
      gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      for (const byte of bytes) all += String.fromCharCode(byte);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(f);
    return btoa(all);
  };
}
