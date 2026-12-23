/* global GV, GF, VS, FS, SV, SF, PV, PF, BV, BF, IV, IF, ISLAND, DIAGNOSTICS */

// Starts every program without waiting for one, so that the driver compiles them
// side by side and while Wasm generates the level. Asking anything about a
// program, even a uniform's location, waits for it: call checkPrograms first.
export function startPrograms(gl) {
  const start = (vs, fs) => {
    const p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([t, s]) => {
      const o = gl.createShader(t);
      gl.shaderSource(o, DIAGNOSTICS ? globalThis.capture.shader(s) : s);
      gl.compileShader(o);
      gl.attachShader(p, o);
    });
    gl.linkProgram(p);
    return p;
  };
  const programs = {
    // room.frag twice, with and without the metal finish: on a phone its code
    // slows down every pixel of a shader that holds it, used or not (#293).
    // #bilinear in the address leaves out cubic magnification (ADR-0055).
    rooms: [true, false].map((metal) => start(VS,
        FS.replace('CUBIC 1', 'CUBIC ' + +(location.hash != '#bilinear')).replace('METAL true', 'METAL ' + metal))),
    // room.vert again for the depth alone.
    depth: start(VS, SF),
    gun: start(GV, GF),
    gunDepth: start(GV, SF),
    shadow: start(SV, SF),
    post: start(PV, PF),
    bolt: start(BV, BF),
    // Ground, plants, sea and sky.
    island: ISLAND ? [0, 1, 2, 3].map((part) => start(IV.replace('PART 0', 'PART ' + part), IF.replace('PART 0', 'PART ' + part))) : [],
  };
  // Without this the browser may hold the work back until the first question.
  gl.flush();
  return programs;
}

export function checkPrograms(gl, programs) {
  for (const p of Object.values(programs).flat())
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw gl.getProgramInfoLog(p);
}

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

export function createPostPass(gl, {FB, uT, uB, uK}) {
  return (f, w, h, t, b, x, y, mode) => {
    gl.bindFramebuffer(FB, f);
    gl.viewport(0, 0, w, h);
    gl.uniform1i(uT, t);
    gl.uniform1i(uB, b);
    gl.uniform3f(uK, x, y, mode);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
