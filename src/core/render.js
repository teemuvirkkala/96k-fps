/* global VS, FS, SV, SF, PV, PF, DIAGNOSTICS */

// Starts every program without waiting for one, so that the driver compiles them
// side by side and while Wasm generates the level. Asking anything about a
// program, even a uniform's location, waits for it: call checkPrograms first.
export function start(gl, vs, fs) {
  const p = gl.createProgram();
  [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([t, s]) => {
    const o = gl.createShader(t);
    gl.shaderSource(o, DIAGNOSTICS ? globalThis.capture.shader(s) : s);
    gl.compileShader(o);
    gl.attachShader(p, o);
  });
  gl.linkProgram(p);
  return p;
}

// The two programs that draw rooms, one function to start each. On a phone, code
// slows down every pixel of a shader that holds it, used or not (#293). So
// room.frag comes twice, with and without the metal finish. #bilinear in the
// address leaves out cubic magnification (ADR-0055). A page whose slots have
// switches of their own sets them with change.
export const roomPrograms = (gl, change = (text) => text) => [true, false].map((metal) => () =>
  start(gl, VS, change(FS.replace('CUBIC 1', 'CUBIC ' + +(location.hash != '#bilinear')).replace('METAL true', 'METAL ' + metal))));

// more: what else the page has started, by name.
export function startPrograms(gl, more) {
  const programs = {
    rooms: roomPrograms(gl).map((start) => start()),
    // room.vert again for the depth alone.
    depth: start(gl, VS, SF),
    shadow: start(gl, SV, SF),
    post: start(gl, PV, PF),
    ...more,
  };
  // Without this the browser may hold the work back until the first question.
  gl.flush();
  return programs;
}

export function checkPrograms(gl, programs) {
  for (const p of Object.values(programs).flat())
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw gl.getProgramInfoLog(p);
}

// Uploads vertices as src/core/geometry.rs writes them, and points the attributes
// of room.vert and shadow.vert at them. Returns the buffer.
export function uploadMesh(gl, vertices) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  [3, 3, 2, 1].reduce((o, s, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, s, gl.FLOAT, false, VERTEX_STRIDE * 4, o);
    return o + s * 4;
  }, 0);
  return buffer;
}

// Sets room.vert's K to the identity, for what does not move.
export const still = (gl, at) => gl.uniformMatrix4x3fv(at, false, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);

// Lay down the depth of what draw() draws with `depth`, the vertex shader alone,
// then shade only the pixels that show (ADR-0091). shade() picks its own programs
// and draws with each. #nodepth in the address leaves the first pass out, to
// measure on a device what it saves.
export function drawVisible(gl, depth, draw, shade) {
  if (location.hash != '#nodepth') {
    gl.useProgram(depth);
    gl.colorMask(false, false, false, false);
    draw();
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    gl.depthFunc(gl.LEQUAL);
  }
  shade();
  gl.depthMask(true);
  gl.depthFunc(gl.LESS);
}

// Resolve the multisampled scene, bound as gl.FRAMEBUFFER, into target (null:
// the canvas). Nothing reads the samples or their depth again. Say so, or a phone
// may write both to memory every frame.
export function resolveScene(gl, target, w, h) {
  gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target);
  gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
}

export function createPostPass(gl, program) {
  const [uT, uB, uK] = [...'TBK'].map((name) => gl.getUniformLocation(program, name));
  return (f, w, h, t, b, x, y, mode) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.viewport(0, 0, w, h);
    gl.uniform1i(uT, t);
    gl.uniform1i(uB, b);
    gl.uniform3f(uK, x, y, mode);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
