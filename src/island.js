import {checkPrograms, outdoorPrograms} from './render.js';
/* global EXIT_Z */

// Draws the island outside the exit from what src/island.rs grew: a texture of
// heights, the triangles over it and a row per plant. Shapes and colours are in
// island.vert and island.frag. count(0) is the number of cells, count(1) of plants.
//
// It loads while the player is shut in the airlock (ADR-0102), one short step per
// call of next(), so that no frame waits for it. It returns the daylight programs
// for the room and the gun, and the function that draws the island.
export function* loadIsland(gl, M, ptr, F, count) {
  while (F[PLACE] < PLACE_SEALED) yield;
  const all = [];
  for (const start of outdoorPrograms(gl)) {
    all.push(start());
    gl.flush();
    yield;
  }
  // Asking about a program that still compiles would wait for it.
  const COMPLETION_STATUS = gl.getExtension('KHR_parallel_shader_compile') && 0x91B1;
  for (const p of all) {
    while (COMPLETION_STATUS && !gl.getProgramParameter(p, COMPLETION_STATUS)) yield;
    checkPrograms(gl, [p]);
    yield;
  }
  while (F[PLACE] < PLACE_GROWN) yield;
  const [metal, rest, gun, ...programs] = all, cells = count(0), plants = count(1);
  const at = programs.map((p) => ['V', 'E', 'X'].map((name) => gl.getUniformLocation(p, name)));
  gl.activeTexture(gl.TEXTURE13);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, ISLAND_SIDE, ISLAND_SIDE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  for (const p of programs) {
    gl.useProgram(p);
    gl.uniform1i(gl.getUniformLocation(p, 'T'), 13);
  }
  // Eight parts of the ground.
  const ground = new Float32Array(M, ptr(PTR_ISLAND), ISLAND_SIDE * ISLAND_SIDE * 4), band = ISLAND_SIDE / 8;
  for (let y = 0; y < ISLAND_SIDE; y += band) {
    gl.activeTexture(gl.TEXTURE13);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, ISLAND_SIDE, band, gl.RGBA, gl.FLOAT, ground, y * ISLAND_SIDE * 4);
    yield;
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

  // Nothing of it shows from inside before the exit starts to open. But draw it
  // behind the closed door once: a driver may finish a program at its first use.
  let drawn = false;
  return [[metal, rest], gun, (view, hdr) => {
    if (drawn && !(F[PLACE] == PLACE_OPEN && (F[DOOR_HEIGHT] || F[FRAME_EYE_START + 2] < EXIT_Z))) return;
    drawn = true;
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
  }];
}
