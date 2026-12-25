import {checkPrograms, lit} from './render.js';

// The room mirrored in its floor, its metal and the gun: a setting, off by
// default. The level's own programs draw the player's room into the six faces of
// a small cube map, and light.glsl reads that map as if the picture were
// painted on the walls of the room's box. The mips stand in for rough surfaces.
//
// fit and fitGun look up the uniforms of the programs that read the map. They
// are programs of their own, so the setting costs nothing while it is off.
const SIDE = 128, UNIT = 21;

export function createReflections(gl, fit, fitGun) {
  const CUBE = gl.TEXTURE_CUBE_MAP, FB = gl.FRAMEBUFFER, RB = gl.RENDERBUFFER;
  const programs = lit(gl, false, true).map((start) => start());
  gl.flush();
  // One map to read while the next is drawn.
  const maps = [0, 1].map((i) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + UNIT + i);
    gl.bindTexture(CUBE, t);
    gl.texStorage2D(CUBE, 8, gl.RGBA16F, SIDE, SIDE);
    gl.texParameteri(CUBE, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return t;
  });
  const buffer = gl.createFramebuffer(), depth = gl.createRenderbuffer(), view = new Float32Array(16);
  gl.bindRenderbuffer(RB, depth);
  gl.renderbufferStorage(RB, gl.DEPTH_COMPONENT24, SIDE, SIDE);
  gl.bindFramebuffer(FB, buffer);
  gl.framebufferRenderbuffer(FB, gl.DEPTH_ATTACHMENT, RB, depth);
  // Low corner and strength, high corner, and where the map was drawn from:
  // of the map in use and of the one being drawn.
  const room = new Float32Array(12), next = new Float32Array(12);
  let face = 6, front = 0, waiting = false, stale = true, seen, fitted;

  // Takes the frame Rust wrote and shoot(view, eye), which draws the level.
  // Draws one face a frame, and none while nothing in the room changes. Returns
  // the programs to draw with, or nothing before the first map is there.
  return (F, on, shoot) => {
    if (!on) return void (stale = true);
    // The lamps' power, the door's height and the room's corners, as one number.
    let now = 0;
    for (let i = 0; i < 55; i++) now = now * 1.01 + F[i < 49 ? FRAME_LIGHTS_START + i : ROOM_START - 49 + i];
    if (now != seen || F[WORLD_CHANGES] & WORLD_REBUILT) stale = true;
    seen = now;
    if (stale && face > 5 && !waiting) {
      stale = false;
      face = 0;
      for (let k = 0; k < 3; k++) {
        const low = next[k] = F[ROOM_START + k], high = next[k + 4] = F[ROOM_START + 3 + k];
        next[k + 8] = k == 1 ? Math.min(low + 1.7, (low + high) / 2) : (low + high) / 2;
      }
    }
    if (face < 6) {
      // Right, up and ahead of each face, as WebGL lays them out.
      const s = face & 1 ? -1 : 1, axis = face >> 1;
      const axes = [[[0, 0, -s], [0, -1, 0], [s, 0, 0]], [[1, 0, 0], [0, 0, s], [0, s, 0]], [[s, 0, 0], [0, -1, 0], [0, 0, s]]][axis];
      const eye = next.subarray(8, 11);
      axes.push(axes[2]);
      axes.forEach((a, row) => {
        view[12 + row] = row == 2 ? -.1 : 0;
        a.forEach((v, k) => {
          view[k * 4 + row] = v;
          view[12 + row] -= v * eye[k];
        });
      });
      gl.bindFramebuffer(FB, buffer);
      gl.framebufferTexture2D(FB, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, maps[1 - front], 0);
      gl.viewport(0, 0, SIDE, SIDE);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      shoot(view, eye);
      if (++face > 5) {
        gl.activeTexture(gl.TEXTURE0 + UNIT + 1 - front);
        gl.generateMipmap(CUBE);
        waiting = true;
      }
    }
    // Swap at once in the same room. Another room fades out first, then in.
    let strength = room[3];
    if (waiting && (strength <= 0 || [0, 1, 2, 4, 5, 6].every((k) => room[k] == next[k]))) {
      room.set(next);
      front = 1 - front;
      waiting = false;
    }
    room[3] = strength = Math.max(0, Math.min(1, strength + (waiting || !fitted ? -.1 : .1)));
    if (!fitted) {
      if (face < 6) return;
      checkPrograms(gl, programs);
      fitted = {rooms: fit(programs.slice(0, 2)), gun: fitGun(programs[2])};
      fitted.at = programs.map((p) => [p, gl.getUniformLocation(p, 'room'), gl.getUniformLocation(p, 'cube')]);
    }
    for (const [p, corners, cube] of fitted.at) {
      gl.useProgram(p);
      gl.uniform4fv(corners, room);
      gl.uniform1i(cube, UNIT + front);
    }
    return fitted;
  };
}
