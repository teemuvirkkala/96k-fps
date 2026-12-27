import {fitCanvas, start, uploadMesh} from '../../core/render.js';
/* global LV, LF */

// The loading screen: a simulation that comes up as its parts are made. The boot script
// (tools/cm/pack.mjs) begins it with a grid and the first line of its text, in #l, while it
// unpacks the page. Here the level itself appears: its geometry as wires, then every
// material as Rust makes it. Once the real picture is ready it spreads over that from the
// player, and the text ends with "loading completed". Nothing of it is left in the game.

// Seconds that the real picture takes to spread, and that the last words stand before the player can move.
const SPREAD = .8, WORDS = .3;

export function createLoader(gl, c, e, resolve) {
  const text = document.getElementById('l'), lines = [text.textContent.replace(/\d+%/, 'ready')];
  const D = gl.TEXTURE_2D_ARRAY, RB = gl.RENDERBUFFER, UNIT = 22;
  const p = start(gl, LV, LF), at = (name) => gl.getUniformLocation(p, name);
  const made = new Float32Array(10).fill(-1), target = gl.createFramebuffer(), buffers = [gl.createRenderbuffer(), gl.createRenderbuffer()];
  const colours = gl.createTexture();
  let F, mesh, count, size, began, spread = 0, last;
  const say = (...now) => text.textContent = [...lines, ...now].join('\n');
  const draw = (view, eye, now, real, ldr) => {
    gl.useProgram(p);
    gl.uniform1i(at('S'), UNIT);
    gl.uniformMatrix4fv(at('V'), false, view);
    gl.uniform3fv(at('E'), eye);
    gl.uniform3f(at('u'), 1 + (now - began) * .05, real, ldr);
    gl.uniform1fv(at('A'), made.map((t) => t < 0 ? -1 : now / 1000 - t));
    gl.drawArrays(gl.TRIANGLES, 0, count);
  };
  const eye = () => F.subarray(FRAME_EYE_START, FRAME_EYE_START + 3);
  // One picture of what there is so far. The canvas has no depth, so it goes by way of a target.
  const show = () => {
    const now = performance.now(), [w, h] = fitCanvas(c);
    e.frame(now, w / h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    if (size != (size = w + 'x' + h)) [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].forEach(([format, a], i) => {
      gl.bindRenderbuffer(RB, buffers[i]);
      gl.renderbufferStorageMultisample(RB, 4, format, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a, RB, buffers[i]);
    });
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    draw(F.subarray(FRAME_VIEW_START, FRAME_VIEW_START + FRAME_VIEW_LEN), eye(), now, 0, 1);
    resolve(gl, null, w, h);
  };
  // A page in the background gets no frames, but loads on.
  const frame = () => new Promise((next) => document.hidden ? setTimeout(next) : requestAnimationFrame(next));

  return {
    // Makes the level with maps of side² texels, like Rust's init, and draws it in between.
    async make(side, seed) {
      count = e.raise(side, seed);
      if (!count) return 0;
      const M = e.memory.buffer;
      F = new Float32Array(M, e.ptr(PTR_FRAME), FRAME_LEN);
      mesh = uploadMesh(gl, new Float32Array(M, e.ptr(PTR_VERTICES), count * VERTEX_STRIDE));
      gl.activeTexture(gl.TEXTURE0 + UNIT);
      gl.bindTexture(D, colours);
      gl.texStorage3D(D, Math.log2(side) + 1, gl.SRGB8_ALPHA8, side, side, 10);
      // Nothing moves before the player can.
      began = performance.now();
      e.pause(began);
      text.className = 'g';
      lines.push('geometry  ' + count / 3 + ' triangles');
      for (let i = 0; i < BUILD_STEPS;) {
        await frame();
        // The browser draws after a fiftieth of a second of work, or after one longer step.
        const from = performance.now();
        do {
          const layer = e.build(i++);
          if (layer >= 0) {
            gl.activeTexture(gl.TEXTURE0 + UNIT);
            gl.texSubImage3D(D, 0, 0, 0, layer, side, side, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(M, e.ptr(PTR_ALBEDO) + 4 * side * side * layer, 4 * side * side));
            gl.generateMipmap(D);
            made[layer] = performance.now() / 1000;
          }
        } while (i < BUILD_STEPS && performance.now() < from + 20);
        say('materials ' + Math.min(i, 10) + ' of 10', ...i > 10 ? ['light     ' + Math.round((i - 11) / (BUILD_STEPS - 11) * 100) + '%'] : []);
        show();
      }
      lines.push('materials ready', 'light     ready');
      say('starting');
      await frame();
      return count;
    },
    // Draws what the real picture has not reached yet over it, in the target it is drawn into.
    over(view, hdr) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1, -1);
      draw(view, eye(), performance.now(), .01 + (spread / SPREAD) ** 2 * 32, +!hdr);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    },
    // After each frame of the game: whether the player can move now.
    done(now) {
      // The first frame can take long, and a late one must not skip the rest.
      spread += Math.min(now - (last ?? now), 200) / 1000;
      last = now;
      if (spread < SPREAD) return;
      text.className = 'e';
      text.textContent = 'LOADING COMPLETED';
      if (spread < SPREAD + WORDS) return;
      text.className = 'o';
      setTimeout(() => text.remove(), 900);
      gl.deleteProgram(p);
      gl.deleteTexture(colours);
      gl.deleteBuffer(mesh);
      gl.deleteFramebuffer(target);
      buffers.forEach((b) => gl.deleteRenderbuffer(b));
      return true;
    },
  };
}
