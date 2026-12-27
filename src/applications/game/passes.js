import {boltRadius} from './bolt.js';
import {createIsland} from './island.js';
import {createReflections} from './reflections.js';
import {uploadMesh} from '../../core/render.js';
import {still} from '../../modules/level/scene.js';
/* global ISLAND, DIAGNOSTICS */

// What the game draws around the level: the gun, moving parts, removed objects,
// bolts, glass and steam, the island and the reflections. They go into the places
// that renderer.js leaves in a frame.

// The uniforms and samplers that the game adds to room.frag, for createRenderer:
// first impacts and damage of the doors, the light of a hit and the vapor. cube is
// an empty unit until reflections.js gives it a map: a driver may keep a sampler
// that no pixel reads, and it must not share a unit with another kind.
export const NAMES = 'TWJZ', SAMPLERS = {23: 'cube'};

export function createPasses(gl, {bolt: plasma, post: O}, renderer, M, ptr, F, effects, gun) {
  const {fit} = renderer, uR = gl.getUniformLocation(O, 'R');
  const [pw, pv, pg, pr] = [...'WVGR'].map((name) => gl.getUniformLocation(plasma, name));
  const seen = new Uint8Array(M, ptr(PTR_SEEN), MAX_VERTICES / GROUP_VERTICES);
  const island = ISLAND && createIsland(gl, M, ptr, F);
  // The programs of the rooms and the gun in daylight, once the island is loaded.
  let outdoors, reflect;
  // What moves on its own (ADR-0090): the parts' vertices, which never
  // change, and Rust's rows of 16 floats, one per part.
  const parts = new Float32Array(M, ptr(PTR_PARTS), PART_ROWS * 17), model = gl.createVertexArray();
  gl.bindVertexArray(model);
  uploadMesh(gl, new Float32Array(M, ptr(PTR_PART_MESH), PART_VERTICES * VERTEX_STRIDE));
  gl.bindVertexArray(null);
  // The marks of shots in the rooms: on the doors, and the light of a hit.
  const mark = (rooms, flash) => rooms.forEach((u) => {
    gl.useProgram(u.p);
    gl.uniform4f(u.J, F[HIT_X], F[HIT_Y], F[HIT_Z], flash);
    gl.uniform4fv(u.T, F, DOOR_ORIGINS, 4);
    gl.uniform2f(u.W, F[DOOR_DAMAGE], F[DOOR_DAMAGE + 1]);
  });

  return {
    // Compile the island's programs (game.js).
    start() {
      if (ISLAND) island.start();
    },
    // Load what Rust names next of the island. Returns which LOAD_* that was a part of,
    // once it is done, for game.js to tell Rust.
    load() {
      const piece = ISLAND && island.load();
      if (piece == LOAD_SHOW) outdoors = {rooms: fit(island.all.slice(0, 2)), gun: gun.fit(island.all[2])};
      return piece;
    },
    // n is the mesh's vertex count, panes how many of the first are the windows' glass, lit whether the flashlight is on, and projectiles
    // Rust's rows of six floats, one per bolt in flight. mirror is the Reflections setting.
    // over(view, hdr) draws the loading screen over the level, without the gun, until it is gone.
    draw(w, h, now, n, panes, zoom, lit, projectiles, reduced, mirror, over) {
      const sealed = F[PLACE] != PLACE_LEVEL, daylight = sealed && outdoors, {age, at, glass} = effects;
      let fitted;
      renderer.draw(w, h, zoom, lit, reduced, {
        shift: effects.jolt(now, reduced),
        seen,
        before(rooms, hdr, shoot) {
          if (ISLAND) island.shade();
          if (daylight) island.light();
          if (mirror && hdr) reflect ??= createReflections(gl, fit, gun.fit);
          const mirrored = reflect?.(F, mirror && hdr && !sealed, (view, eye) => {
            mark(rooms, 0);
            shoot(view, eye);
          });
          fitted = daylight || mirrored || {rooms};
          mark(fitted.rooms, effects.flash(now));
          return fitted.rooms;
        },
        nearest(hdr) {
          if (!over && (!DIAGNOSTICS || globalThis.capture.weapon)) gun.render(F, hdr, fitted.gun);
        },
        after(view, hdr, both) {
          both((u) => {
            // Moving parts take the room's light and cast no shadow (ADR-0090).
            // Rust says how many there are now.
            gl.bindVertexArray(model);
            for (let i = 0; i < F[PART_COUNT] * 16; i += 16) {
              gl.uniformMatrix4x3fv(u.K, false, parts, i, 12);
              gl.uniform2f(u.Q, parts[i + 14], parts[i + 15] + 2 * parts[i / 16 + PART_ROWS * 16]);
              gl.drawArrays(gl.TRIANGLES, parts[i + 12], parts[i + 13]);
            }
            gl.bindVertexArray(null);
            still(gl, u.K);
            gl.uniform2f(u.Q, 0, 0);
            // Only the colour pass sees the removed objects at the end of the buffer.
            if (age < .65) {
              gl.uniform4f(u.Z, ...at, .01 + age * 8);
              gl.drawArrays(gl.TRIANGLES, n, effects.removed);
              gl.uniform4f(u.Z, 0, 0, 0, 0);
            }
          });
          if (daylight) island.draw(view, hdr);
          // The windows' glass, in the light of the rooms (film.glsl). It tints what is
          // behind it. Alpha stays, as below.
          if (panes) {
            gl.enable(gl.BLEND);
            gl.blendColor(.72, .86, .88, 1);
            gl.blendFuncSeparate(gl.ONE, gl.CONSTANT_COLOR, gl.ZERO, gl.ONE);
            gl.depthMask(false);
            both(() => gl.drawArrays(gl.TRIANGLES, 0, panes));
            gl.depthMask(true);
            gl.disable(gl.BLEND);
          }
          over?.(view, hdr);
          if (!projectiles.length && age >= 1 && !glass.length) return;
          gl.useProgram(plasma);
          gl.uniformMatrix4fv(pv, false, view);
          const scale = FOCAL * Math.min(w, h) * zoom;
          gl.uniform2f(pr, scale / w, scale / h);
          gl.enable(gl.BLEND);
          // Leave alpha alone: post.frag reads the weapon's depth there.
          gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
          gl.depthMask(false);
          for (let i = 0; i < projectiles.length; i += 6) {
            const [px, py, pz, power, caliber, distance] = projectiles.subarray(i, i + 6);
            gl.uniform1f(pw, power);
            gl.uniform4f(pg, px, py, pz, boltRadius(power, distance, caliber));
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          }
          if (glass.length) {
            gl.disable(gl.CULL_FACE);
            gl.uniform1f(pw, 2);
            for (const {age, pos} of glass) {
              gl.uniform4f(pg, ...pos, age);
              gl.drawArrays(gl.TRIANGLES, 0, 18 * 3);
            }
            gl.enable(gl.CULL_FACE);
          }
          // Stagger a few soft steam puffs at the original impact.
          const [x, y, z] = at;
          for (let i = 0; i < 5; i++) {
            const t = (age - i * .06) / .76;
            if (t <= 0 || t >= 1) continue;
            gl.uniform1f(pw, -t);
            gl.uniform4f(pg, x + Math.sin(i * 4 + t * 2) * (.07 + .17*t),
                y + .95*t, z + Math.cos(i * 4) * .15, .12 + .36*t);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          }
          gl.depthMask(true);
          gl.disable(gl.BLEND);
        },
        // The ripple of the suit and the restart, and the radius of the gun's contact shade.
        post() {
          gl.uniform4f(uR, ...effects.ripple(now, reduced), F[DOWN]);
          return gun.contact;
        },
      });
    },
  };
}
