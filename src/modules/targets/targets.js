// Attach level zero of a 2D texture or one cube face. Leaves frame bound for
// reading and drawing. The caller owns the texture, its bindings and storage.
export function attachTexture(gl, frame, target, texture) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, target, texture, 0);
}

// Call on size or format changes. Both buffers must have the same size and
// sample count. Leaves frame bound for reading and drawing and depth bound as RB.
export function resizeScene(gl, frame, colour, depth, format, samples, w, h) {
  const RB = gl.RENDERBUFFER;
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  for (const [buffer, type, attachment] of [[colour, format, gl.COLOR_ATTACHMENT0], [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
    gl.bindRenderbuffer(RB, buffer);
    gl.renderbufferStorageMultisample(RB, samples, type, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, RB, buffer);
  }
}
