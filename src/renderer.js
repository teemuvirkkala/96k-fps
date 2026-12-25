import {createMaterials, workerProducer} from './refine.js';
import {boltRadius} from './bolt.js';
import {loadIsland} from './island.js';
import {createReflections} from './reflections.js';
import {createPostPass, drawVisible, resolveScene} from './render.js';
/* global FULL, ISLAND, DIAGNOSTICS */

// Programs, textures, targets and passes. It reads Wasm memory M at the
// addresses ptr gives, and the frame F that Rust wrote there; game.js makes
// every call into gameplay. programs come from startPrograms, already checked.
// n is the mesh's vertex count, side the maps' size, count what loadIsland takes.
// Without FULL, on the core page, there are no effects, moving parts, shots or gun.
export function createRenderer(gl, programs, module, M, ptr, F, n, side, effects, stage, count) {
  const {shadow: Q, post: O, bolt: plasma, depth: Z} = programs, uQ = gl.getUniformLocation(Q, 'Q'), qH = gl.getUniformLocation(Q, 'H');
  const still = (at) => gl.uniformMatrix4x3fv(at, false, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  // Two programs that draw rooms, for the metal finish and the rest, each with
  // the locations of its uniforms and its samplers pointed at their units.
  // cube is an empty unit until reflections.js gives it a map: a driver may keep
  // a sampler that no pixel reads, and it must not share a unit with another kind.
  const fit = (rooms) => rooms.map((p, i) => {
    gl.useProgram(p);
    const u = (s) => gl.getUniformLocation(p, s);
    for (const [name, unit] of Object.entries({A: 0, B: 1, S: 2, I: 3, D: 4, C: 5, probes: 11, surface: 12, cube: 23})) gl.uniform1i(u(name), unit);
    gl.uniform1f(u('F'), i ? -1 : 1);
    still(u('K'));
    return {p, damage: u('W'), origins: u('T'), impact: u('J'), view: u('V'), eye: u('E'), height: u('H'), lamp: u('Y'),
      vapor: u('Z'), glare: u('G'), linear: u('X'), model: u('K'), glow: u('Q')};
  });
  // The pair in use, and the one for the island once it is loaded. both(fn) calls
  // fn with the uniforms of each program while that is in use.
  const indoors = fit(programs.rooms);
  let rooms = indoors, outdoors, outdoorGun, sunlight, island, shown;
  const both = (fn) => rooms.forEach((u) => {
    gl.useProgram(u.p);
    fn(u);
  });
  const loading = ISLAND && loadIsland(gl, M, ptr, F, count);
  const uT = gl.getUniformLocation(O, 'T'), uB = gl.getUniformLocation(O, 'B'),
      uK = gl.getUniformLocation(O, 'K'), uR = gl.getUniformLocation(O, 'R');

  const pw = FULL && gl.getUniformLocation(plasma, 'W'), pv = FULL && gl.getUniformLocation(plasma, 'V'), pg = FULL && gl.getUniformLocation(plasma, 'G'),
      pr = FULL && gl.getUniformLocation(plasma, 'R');
  const zV = gl.getUniformLocation(Z, 'V'), zH = gl.getUniformLocation(Z, 'H'), zK = gl.getUniformLocation(Z, 'K');

  const meshBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(M, ptr(PTR_VERTICES), n * VERTEX_STRIDE), gl.STATIC_DRAW);
  const attributes = () => [3, 3, 2, 1].reduce((o, s, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, s, gl.FLOAT, false, VERTEX_STRIDE * 4, o);
    return o + s * 4;
  }, 0);
  attributes();
  // What moves on its own (ADR-0090): the enemies' model, which never changes,
  // and Rust's rows of 16 floats, one per drawn part.
  const parts = FULL && new Float32Array(M, ptr(PTR_ENEMIES), ENEMY_PARTS * 17), model = FULL && gl.createVertexArray();
  gl.useProgram(Z);
  still(zK);
  if (FULL) {
    gl.bindVertexArray(model);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(M, ptr(PTR_ENEMY_MESH), ENEMY_VERTICES * VERTEX_STRIDE), gl.STATIC_DRAW);
    attributes();
    gl.bindVertexArray(null);
  }

  // 8x anisotropic filtering on both arrays, or what the device allows. The
  // detail map gets trilinear filtering but no AF, and no mip bias anywhere:
  // neither helped on the oblique deck (issue #34).
  const af = gl.getExtension('EXT_texture_filter_anisotropic'),
      aniso = af && Math.min(8, gl.getParameter(af.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
  const materials = createMaterials(gl, (T) => {
    if (DIAGNOSTICS) globalThis.capture.filter(gl, af, T);
    else if (af) gl.texParameterf(T, af.TEXTURE_MAX_ANISOTROPY_EXT, aniso);
  }, workerProducer(module, [PTR_ALBEDO, PTR_NORMALS, PTR_BLOCKS]));
  const layers = (i) => new Uint8Array(M, ptr(i), 10 * side * side * 4);
  materials.fill(side, layers(PTR_ALBEDO), layers(PTR_NORMALS));

  // Linear RGBA8 images from wasm: the repeating detail map for all
  // non-luminous surfaces, and the contact map (no mipmaps).
  const D = gl.TEXTURE_2D, image = (unit, i, w, h) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(D, gl.createTexture());
    gl.texImage2D(D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(M, ptr(i), w * h * 4));
  };
  image(4, PTR_DETAIL, 256, 256);
  gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(D);
  if (DIAGNOSTICS) globalThis.capture.filter(gl, af, D);
  image(5, PTR_CONTACT, CONTACT_W, CONTACT_H);
  gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

  // Bounce light: a grid of probes (see lib.rs), blended by the hardware.
  const T3 = gl.TEXTURE_3D;
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(T3, gl.createTexture());
  gl.texImage3D(T3, 0, gl.RGBA16F, 3 * PROBE_X, PROBE_Y, PROBE_Z, 0, gl.RGBA, gl.FLOAT, new Float32Array(M, ptr(PTR_PROBES), 3 * PROBE_X * PROBE_Y * PROBE_Z * 4));
  gl.texParameteri(T3, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

  // The terminal's own bounce light, one layer per floor level (lighting.rs).
  const [FW, FH, FD] = FILL_SIZE;
  gl.activeTexture(gl.TEXTURE11);
  gl.bindTexture(T3, gl.createTexture());
  gl.texImage3D(T3, 0, gl.RGBA16F, FW, FH, FD, 0, gl.RGBA, gl.FLOAT, new Float32Array(M, ptr(PTR_FILL), FW * FH * FD * 4));
  gl.texParameteri(T3, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(T3, wrap, gl.CLAMP_TO_EDGE);
  // Every lamp and each room's list of them (lamps.glsl). A program reads its only
  // uniform block from binding 0 unless told otherwise. stale has a bit for each
  // lamp whose shadow map Rust wants drawn again.
  const lamps = new Float32Array(M, ptr(PTR_LAMPS), LAMP_BUFFER), stale = new Uint32Array(M, ptr(PTR_STALE), 2);
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, gl.createBuffer());
  let reflect;

  stage('Uploads');
  // Shadow maps: one depth layer per lamp that casts shadows, sampled with hardware comparison.
  // The light's projection mirrors the image, so back-face culling keeps the
  // faces turned away from the light: surfaces facing it never shadow themselves.
  const SM = 512, T = gl.TEXTURE_2D_ARRAY, shadowTexture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(T, shadowTexture);
  gl.texStorage3D(T, 1, gl.DEPTH_COMPONENT24, SM, SM, SHADOW_COUNT);
  gl.texParameteri(T, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const FB = gl.FRAMEBUFFER, shadowBuffer = gl.createFramebuffer();
  // Maps stay as drawn until something moves (ADR-0007). all: draw every one, in
  // the first frame, or in each with #shadows in the address, to measure the cost.
  let all = true;
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  // Bloom (ADR-0012). The scene is drawn with 4x multisampling into a linear
  // RGBA16F target, resolved into a texture (unit 6), reduced to a quarter
  // of the size keeping only bright light (unit 7), blurred across (unit 8)
  // and down (unit 7), spread through its mips (unit 8, ADR-0104) and added
  // back before tone mapping. Without float
  // targets (or with #ldr in the address) room.frag tone maps into RGBA8 and
  // the resolve goes straight to the canvas.
  const RB = gl.RENDERBUFFER, sceneBuffer = gl.createFramebuffer(), colour = gl.createRenderbuffer(),
      depth = gl.createRenderbuffer();
  let hdr = location.hash != '#ldr' &&
      (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const targets = [6, 7, 8].map((unit) => {
    const f = gl.createFramebuffer(), t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(D, t);
    gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, unit == 7 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(FB, f);
    gl.framebufferTexture2D(FB, gl.COLOR_ATTACHMENT0, D, t, 0);
    return f;
  });
  let size = '';
  const resize = (w, h) => {
    const f = hdr ? gl.RGBA16F : gl.RGBA8, samples = Math.min(4, gl.getInternalformatParameter(RB, f, gl.SAMPLES)[0] | 0);
    gl.bindFramebuffer(FB, sceneBuffer);
    [[colour, f, gl.COLOR_ATTACHMENT0], [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].forEach(([r, f, a]) => {
      gl.bindRenderbuffer(RB, r);
      gl.renderbufferStorageMultisample(RB, samples, f, w, h);
      gl.framebufferRenderbuffer(FB, a, RB, r);
    });
    for (let i = 0; hdr && i < 3; i++) {
      gl.activeTexture(gl.TEXTURE6 + i);
      gl.texImage2D(D, 0, gl.RGBA16F, i ? w + 3 >> 2 : w, i ? h + 3 >> 2 : h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      // The first blur already reads this texture, which needs all its mips by then.
      if (i == 1) gl.generateMipmap(D);
    }
    const complete = (f) => gl.bindFramebuffer(FB, f) || gl.checkFramebufferStatus(FB) == gl.FRAMEBUFFER_COMPLETE;
    if (hdr && !(complete(sceneBuffer) && complete(targets[0]) && complete(targets[1]))) return hdr = 0, resize(w, h);
  };
  // A post pass into target f (null: the canvas), reading units t and b.
  const pass = createPostPass(gl, {FB, uT, uB, uK});

  // The scene is drawn through view: the camera with Rust's scope zoom applied.
  const view = new Float32Array(16);
  const renderer = {
    materials,
    // Bring the island a step closer. Returns whether it can be shown from now on,
    // once, after it has been drawn the first time.
    load({fit: fitGun}) {
      if (!ISLAND || shown) return;
      if (island) return shown = true;
      const {value, done} = loading.next();
      if (!done) return;
      outdoors = fit(value[0]);
      outdoorGun = fitGun(value[1]);
      [, , sunlight, island] = value;
    },
    // Follow the changes Rust flagged in the frame, whatever action caused
    // them. count is the mesh's vertex count now.
    upload(count) {
      const changes = F[WORLD_CHANGES];
      n = count;
      // Rust currently has a fixed backing array of MAX_VERTICES. Reallocate only
      // when the mesh changes so the GPU store follows its current vertex count.
      if (changes & WORLD_REBUILT) {
        if (n > MAX_VERTICES) throw new RangeError('mesh exceeds Wasm vertex capacity');
        gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(M, ptr(PTR_VERTICES), (n + (FULL ? effects.removed : 0)) * VERTEX_STRIDE), gl.DYNAMIC_DRAW);
      }
      // A panel went dark or came back: Rust summed the bounce light again.
      if (changes & PROBES_CHANGED) {
        gl.activeTexture(gl.TEXTURE3);
        gl.texSubImage3D(T3, 0, 0, 0, 0, 3 * PROBE_X, PROBE_Y, PROBE_Z, gl.RGBA, gl.FLOAT, new Float32Array(M, ptr(PTR_PROBES), 3 * PROBE_X * PROBE_Y * PROBE_Z * 4));
      }
      // Footprints moved or vanished: Rust baked their part of the map again.
      if (changes & CONTACT_CHANGED) {
        gl.activeTexture(gl.TEXTURE5);
        gl.texSubImage2D(D, 0, 0, 0, CONTACT_W, CONTACT_H, gl.RGBA, gl.UNSIGNED_BYTE,
            new Uint8Array(M, ptr(PTR_CONTACT), CONTACT_W * CONTACT_H * 4));
      }
      // A lamp flickered, broke or went behind a door.
      if (all || changes & LAMPS_CHANGED) gl.bufferData(gl.UNIFORM_BUFFER, lamps, gl.DYNAMIC_DRAW);
    },
    // gun is the overlay with its posed weapon, lit whether the flashlight is
    // on, and projectiles Rust's rows of six floats, one per bolt in flight.
    // mirror is the Reflections setting.
    draw(w, h, now, zoom, lit, projectiles, gun, reduced, mirror) {
      const sealed = F[PLACE] != PLACE_LEVEL, daylight = sealed && island;
      rooms = daylight ? outdoors : indoors;
      for (let i = 0; i < LAMP_COUNT; i++) {
        // The layer of its map, or -1 without shadows.
        const row = i * LAMP_STRIDE, layer = lamps[row + 17];
        if (layer < 0 || !(all || stale[i >> 5] >> i & 1)) continue;
        gl.useProgram(Q);
        gl.uniform1f(qH, F[DOOR_HEIGHT]);
        gl.bindFramebuffer(FB, shadowBuffer);
        gl.viewport(0, 0, SM, SM);
        gl.framebufferTextureLayer(FB, gl.DEPTH_ATTACHMENT, shadowTexture, 0, layer);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.uniform3fv(uQ, lamps, row, 3);
        gl.drawArrays(gl.TRIANGLES, 0, n);
      }
      all = location.hash == '#shadows';
      if (daylight) sunlight();
      if (size != w + 'x' + h) size = w + 'x' + h, resize(w, h);
      // What the level is lit by, for a camera at eye.
      const light = (view, eye, glare, flash, lit) => both((u) => {
        gl.uniformMatrix4fv(u.view, false, view);
        gl.uniform4f(u.eye, ...eye, F[FRAME_EYE_START + 3]);
        gl.uniform1f(u.glare, glare);
        gl.uniform4f(u.impact, F[HIT_X], F[HIT_Y], F[HIT_Z], flash);
        gl.uniform3f(u.lamp, lit ? F[3] : 0, lit ? F[7] : 0, lit ? F[11] : 0);
        gl.uniform4fv(u.origins, F, DOOR_ORIGINS, 4);
        gl.uniform2f(u.damage, F[DOOR_DAMAGE], F[DOOR_DAMAGE + 1]);
        gl.uniform1f(u.height, F[DOOR_HEIGHT]);
        gl.uniform1f(u.linear, hdr ? 1 : 0);
      });
      const level = () => gl.drawArrays(gl.TRIANGLES, 0, n);
      if (FULL && mirror && hdr) reflect ??= createReflections(gl, fit, gun.fit);
      const mirrored = FULL && reflect?.(F, mirror && hdr && !sealed, (view, eye) => {
        light(view, eye, 0, 0, false);
        both(level);
      });
      if (mirrored) rooms = mirrored.rooms;
      gl.bindFramebuffer(FB, sceneBuffer);
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // The weapon takes the nearest hundredth of the depth range, so walls never
      // cut into it. Drawn first, it saves shading the room behind it.
      if (FULL && (!DIAGNOSTICS || globalThis.capture.weapon)) {
        gl.depthRange(0, .01);
        gun.render(F, hdr ? 1 : 0, daylight ? outdoorGun : mirrored?.gun);
      }
      gl.depthRange(.01, 1);
      view.set(F.subarray(FRAME_VIEW_START, FRAME_VIEW_START + FRAME_VIEW_LEN));
      const [jx, jy] = FULL ? effects.jolt(now, reduced) : [0, 0];
      for (let k = 0; k < 16; k += 4) view[k] = view[k] * zoom + jx * view[k + 3], view[k + 1] = view[k + 1] * zoom + jy * view[k + 3];
      gl.useProgram(Z);
      gl.uniformMatrix4fv(zV, false, view);
      gl.uniform1f(zH, F[DOOR_HEIGHT]);
      const flash = FULL && effects.flash(now), {age, at, glass} = FULL && effects;
      light(view, F.subarray(FRAME_EYE_START, FRAME_EYE_START + 3), 1, flash, lit);
      drawVisible(gl, Z, level, () => both(level));
      if (FULL) both((u) => {
        // Moving parts take the room's light and cast no shadow (ADR-0090). They
        // left with the level.
        gl.bindVertexArray(model);
        for (let i = 0; !sealed && i < ENEMY_PARTS * 16; i += 16) {
          gl.uniformMatrix4x3fv(u.model, false, parts, i, 12);
          gl.uniform2f(u.glow, parts[i + 14], parts[i + 15] + 2 * parts[i / 16 + ENEMY_PARTS * 16]);
          gl.drawArrays(gl.TRIANGLES, parts[i + 12], parts[i + 13]);
        }
        gl.bindVertexArray(null);
        still(u.model);
        gl.uniform2f(u.glow, 0, 0);
        // Only the colour pass sees the removed objects at the end of the buffer.
        if (age < .65) {
          gl.uniform4f(u.vapor, ...at, .01 + age * 8);
          gl.drawArrays(gl.TRIANGLES, n, effects.removed);
          gl.uniform4f(u.vapor, 0, 0, 0, 0);
        }
      });
      if (daylight) island(view, hdr);
      if (FULL && (projectiles.length || age < 1 || glass.length)) {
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
      }
      gl.depthRange(0, 1);
      resolveScene(gl, hdr ? targets[0] : null, w, h);
      if (hdr) {
        const qw = w + 3 >> 2, qh = h + 3 >> 2;
        gl.useProgram(O);
        pass(targets[1], qw, qh, 6, 6, 0, 0, 0);
        pass(targets[2], qw, qh, 7, 7, 1, 0, 1);
        pass(targets[1], qw, qh, 8, 8, 0, 1, 1);
        gl.activeTexture(gl.TEXTURE7);
        gl.generateMipmap(D);
        pass(targets[2], qw, qh, 7, 7, 0, 0, 3);
        gl.uniform4f(uR, ...FULL ? effects.ripple(now, reduced) : [0, 0, 0], F[DOWN]);
        pass(null, w, h, 6, 8, ...FULL ? gun.contact : [0, 0], DIAGNOSTICS || reduced ? 2 : 2 + Math.random() * .4);
      }
    },
  };
  if (DIAGNOSTICS) renderer.hdr = () => !!hdr;
  return renderer;
}
