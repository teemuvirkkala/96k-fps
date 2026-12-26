// What happens to a finished picture: multisampling, bloom, tone mapping, FXAA and grain.
// Bloom (ADR-0012). The scene is drawn with 4x multisampling into a linear
// RGBA16F target, resolved into a texture (unit 6), reduced to a quarter
// of the size keeping only bright light (unit 7), blurred across (unit 8)
// and down (unit 7), spread through its mips (unit 8, ADR-0104) and added
// back before tone mapping. Without float
// targets (or with #ldr in the address) the scene's shaders tone map into RGBA8 and
// the resolve goes straight to the canvas.
import {start} from '../../core/render.js';
/* global PV, PF, DIAGNOSTICS */

export const postProgram = (gl) => start(gl, PV, PF);

// Resolve the multisampled scene, bound as gl.FRAMEBUFFER, into target (null:
// the canvas). Nothing reads the samples or their depth again. Say so, or a phone
// may write both to memory every frame.
export function resolveScene(gl, target, w, h) {
  gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target);
  gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
}

// program is checked already.
export function createPost(gl, program) {
  const D = gl.TEXTURE_2D, RB = gl.RENDERBUFFER, scene = gl.createFramebuffer(), colour = gl.createRenderbuffer(),
      depth = gl.createRenderbuffer();
  let hdr = location.hash != '#ldr' &&
      (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')) ? 1 : 0;
  const targets = [6, 7, 8].map((unit) => {
    const f = gl.createFramebuffer(), t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(D, t);
    gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, unit == 7 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, D, t, 0);
    return f;
  });
  let size = '';
  const resize = (w, h) => {
    const f = hdr ? gl.RGBA16F : gl.RGBA8, samples = Math.min(4, gl.getInternalformatParameter(RB, f, gl.SAMPLES)[0] | 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene);
    [[colour, f, gl.COLOR_ATTACHMENT0], [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].forEach(([r, f, a]) => {
      gl.bindRenderbuffer(RB, r);
      gl.renderbufferStorageMultisample(RB, samples, f, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a, RB, r);
    });
    for (let i = 0; hdr && i < 3; i++) {
      gl.activeTexture(gl.TEXTURE6 + i);
      gl.texImage2D(D, 0, gl.RGBA16F, i ? w + 3 >> 2 : w, i ? h + 3 >> 2 : h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      // The first blur already reads this texture, which needs all its mips by then.
      if (i == 1) gl.generateMipmap(D);
    }
    const complete = (f) => gl.bindFramebuffer(gl.FRAMEBUFFER, f) || gl.checkFramebufferStatus(gl.FRAMEBUFFER) == gl.FRAMEBUFFER_COMPLETE;
    if (hdr && !(complete(scene) && complete(targets[0]) && complete(targets[1]))) return hdr = 0, resize(w, h);
  };
  // A pass into target f (null: the canvas), reading units t and b.
  const [uT, uB, uK] = [...'TBK'].map((name) => gl.getUniformLocation(program, name));
  const pass = (f, w, h, t, b, x, y, mode) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.viewport(0, 0, w, h);
    gl.uniform1i(uT, t);
    gl.uniform1i(uB, b);
    gl.uniform3f(uK, x, y, mode);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  return {
    // The framebuffer to draw the scene into.
    scene,
    // Fits the targets to the canvas. Returns 1 if the scene has to be linear, else 0.
    fit(w, h) {
      if (size != w + 'x' + h) size = w + 'x' + h, resize(w, h);
      return hdr;
    },
    // Takes the scene, bound as gl.FRAMEBUFFER, to the canvas. place(), if there, runs with
    // post.frag in use for the composite and returns its K.xy.
    draw(w, h, reduced, place) {
      resolveScene(gl, hdr ? targets[0] : null, w, h);
      if (hdr) {
        const qw = w + 3 >> 2, qh = h + 3 >> 2;
        gl.useProgram(program);
        pass(targets[1], qw, qh, 6, 6, 0, 0, 0);
        pass(targets[2], qw, qh, 7, 7, 1, 0, 1);
        pass(targets[1], qw, qh, 8, 8, 0, 1, 1);
        gl.activeTexture(gl.TEXTURE7);
        gl.generateMipmap(D);
        pass(targets[2], qw, qh, 7, 7, 0, 0, 3);
        pass(null, w, h, 6, 8, ...place?.() ?? [0, 0], DIAGNOSTICS || reduced ? 2 : 2 + Math.random() * .4);
      }
    },
  };
}
