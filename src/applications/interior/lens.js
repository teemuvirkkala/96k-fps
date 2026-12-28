// The camera: a multisampled target for the picture, and what lens.frag makes of it. As src/modules/post/post.js does for the game,
// but the picture takes half of the memory, which a phone moves several times in every frame: its light is squeezed
// below 1 and kept as a root (interior.frag, outside.frag), so that 10 bits for each colour do.
/* global DIAGNOSTICS */

// Units 6 to 8: the picture, and its glow in two textures a quarter as wide and high.
export function createLens(gl, program) {
  const D = gl.TEXTURE_2D, RB = gl.RENDERBUFFER, F = gl.FRAMEBUFFER, scene = gl.createFramebuffer(), colour = gl.createRenderbuffer(), depth = gl.createRenderbuffer();
  const targets = [6, 7, 8].map((unit) => {
    const f = gl.createFramebuffer(), t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(D, t);
    gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, unit == 7 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(D, side, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(F, f);
    gl.framebufferTexture2D(F, gl.COLOR_ATTACHMENT0, D, t, 0);
    return f;
  });
  let size = '';
  const [uT, uB, uK] = [...'TBK'].map((name) => gl.getUniformLocation(program, name));
  // A pass into target f (null: the canvas), reading units t and b.
  const pass = (f, w, h, t, b, x, y, mode) => {
    gl.bindFramebuffer(F, f);
    gl.viewport(0, 0, w, h);
    gl.uniform1i(uT, t);
    gl.uniform1i(uB, b);
    gl.uniform3f(uK, x, y, mode);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  return {
    // The framebuffer to draw the picture into.
    scene,
    // Fits the targets to the canvas.
    fit(w, h) {
      if (size == w + 'x' + h) return;
      size = w + 'x' + h;
      gl.bindFramebuffer(F, scene);
      for (const [r, format, a] of [[colour, gl.RGB10_A2, gl.COLOR_ATTACHMENT0], [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
        gl.bindRenderbuffer(RB, r);
        gl.renderbufferStorageMultisample(RB, 4, format, w, h);
        gl.framebufferRenderbuffer(F, a, RB, r);
      }
      gl.activeTexture(gl.TEXTURE6);
      gl.texImage2D(D, 0, gl.RGB10_A2, w, h, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, null);
      for (const unit of [7, 8]) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.texImage2D(D, 0, gl.RGBA16F, w + 3 >> 2, h + 3 >> 2, 0, gl.RGBA, gl.HALF_FLOAT, null);
        // The first blur already reads this texture, which needs all its mips by then.
        if (unit == 7) gl.generateMipmap(D);
      }
    },
    // Takes the picture, bound as gl.FRAMEBUFFER, to the canvas. reduced: grain that stands still.
    draw(w, h, reduced) {
      // Nothing reads the samples or their depth again. Say so, or a phone may write both to memory in every frame.
      gl.invalidateFramebuffer(F, [gl.DEPTH_ATTACHMENT]);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets[0]);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
      const qw = w + 3 >> 2, qh = h + 3 >> 2;
      gl.useProgram(program);
      pass(targets[1], qw, qh, 6, 6, 0, 0, 0);
      pass(targets[2], qw, qh, 7, 7, 1, 0, 1);
      pass(targets[1], qw, qh, 8, 8, 0, 1, 1);
      gl.activeTexture(gl.TEXTURE7);
      gl.generateMipmap(D);
      pass(targets[2], qw, qh, 7, 7, 0, 0, 3);
      pass(null, w, h, 6, 8, 0, 0, DIAGNOSTICS || reduced ? 2 : 2 + Math.random() * .4);
    },
  };
}
