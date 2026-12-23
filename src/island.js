// Draws the island outside the exit from what src/island.rs grew: a texture of
// heights, the triangles over it and a row per plant. Shapes and colours are in
// island.vert and island.frag. counts holds the cells and the plants.
/* global EXIT_Z */
export function createIsland(gl, programs, M, ptr, [cells, plants]) {
  const at = programs.map((p) => ['V', 'E', 'X'].map((name) => gl.getUniformLocation(p, name)));
  gl.activeTexture(gl.TEXTURE13);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, ISLAND_SIDE, ISLAND_SIDE, 0, gl.RGBA, gl.FLOAT, new Float32Array(M, ptr(PTR_ISLAND), ISLAND_SIDE * ISLAND_SIDE * 4));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  for (const p of programs) {
    gl.useProgram(p);
    gl.uniform1i(gl.getUniformLocation(p, 'T'), 13);
  }
  const object = gl.createVertexArray();
  gl.bindVertexArray(object);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(M, ptr(PTR_ISLAND_CELLS), cells * 6), gl.STATIC_DRAW);
  const rows = new Float32Array(M, ptr(PTR_ISLAND_PLANTS), plants * 4), seen = new Float32Array(plants * 4), buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  gl.vertexAttribDivisor(0, 1);
  gl.bindVertexArray(null);

  // Nothing of it shows from inside before the exit starts to open.
  return (F, view, hdr) => {
    if (F[FRAME_EYE_START + 2] > EXIT_Z && !(F[DOOR_HEIGHT] && F[FRAME_EYE_START + 2] < EXIT_Z / 2)) return;
    // Only the plants in front of the eye, and the low ones close by.
    let n = 0;
    for (let i = 0; i < plants * 4; i += 4) {
      const x = rows[i], y = rows[i + 1], z = rows[i + 2], w = view[3] * x + view[7] * y + view[11] * z + view[15];
      if (w > -20 && (w < 75 || rows[i + 3] % 100 > 7) && Math.abs(view[0] * x + view[4] * y + view[8] * z + view[12]) < w + 50) {
        seen[n++] = x;
        seen[n++] = y;
        seen[n++] = z;
        seen[n++] = rows[i + 3];
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, seen.subarray(0, n), gl.STREAM_DRAW);
    gl.bindVertexArray(object);
    gl.depthFunc(gl.LEQUAL);
    programs.forEach((p, part) => {
      gl.useProgram(p);
      gl.uniformMatrix4fv(at[part][0], false, view);
      gl.uniform4fv(at[part][1], F, FRAME_EYE_START, FRAME_EYE_LEN);
      gl.uniform1f(at[part][2], hdr ? 1 : 0);
      if (!part) return gl.drawElements(gl.TRIANGLES, cells * 6, gl.UNSIGNED_SHORT, 0);
      // Leaves have two sides.
      gl.disable(gl.CULL_FACE);
      if (part == 1) gl.drawArraysInstanced(gl.TRIANGLES, 0, 108, n / 4);
      else {
        // The sea covers the ground by its depth. Leave alpha alone, as for the bolts.
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.BLEND);
      }
      gl.enable(gl.CULL_FACE);
    });
    gl.depthFunc(gl.LESS);
    gl.bindVertexArray(null);
  };
}
