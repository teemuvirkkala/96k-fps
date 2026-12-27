// What any page needs to draw what src/core/geometry.rs builds.
/* global DIAGNOSTICS */

// The canvas's WebGL2 context, with the options of getContext.
export function openGl(c, options) {
  const gl = c.getContext('webgl2', options);
  if (!gl) throw 'WebGL2 is not available';
  return gl;
}

// Gives the canvas the pixels of the screen, at most `most` for each CSS pixel (ADR-0095),
// and returns its size. Setting a size clears the picture, so the same one is not set again.
export function fitCanvas(c, most = 2) {
  const r = Math.min(devicePixelRatio, most), w = c.clientWidth * r | 0, h = c.clientHeight * r | 0;
  if (c.width != w || c.height != h) c.width = w, c.height = h;
  return [w, h];
}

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

// Draws the vertices from first up to n in the groups of `size` for which shown(i) is true.
// Groups that follow each other take one draw.
export function drawGroups(gl, first, n, size, shown) {
  for (let v = 0, from; v < n; v += size) {
    for (from = v; v < n && shown(v / size);) v += size;
    const start = Math.max(from, first), end = Math.min(v, n);
    if (end > start) gl.drawArrays(gl.TRIANGLES, start, end - start);
  }
}
