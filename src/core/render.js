// What any page needs to draw what src/core/geometry.rs builds.
/* global DIAGNOSTICS */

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

export function checkPrograms(gl, programs) {
  for (const p of Object.values(programs).flat())
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw gl.getProgramInfoLog(p);
}

// Uploads vertices as src/core/geometry.rs writes them, and points the attributes 0
// to 3 at them: position, normal, UV and material. Returns the buffer.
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
