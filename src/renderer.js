import {createMaterials, workerProducer} from './refine.js';
import {boltRadius} from './bolt.js';
import {compileProgram, createPostPass, drawVisible, resolveScene} from './render.js';
/* global VS, FS, SV, SF, PV, PF, BV, BF, DIAGNOSTICS */

// Programs, textures, targets and passes. It reads Wasm memory M at the
// addresses ptr gives, and the frame F that Rust wrote there; game.js makes
// every call into gameplay. n is the mesh's vertex count, side the maps' size.
export function createRenderer(gl, module, M, ptr, F, n, side, effects, stage) {
  const Q = compileProgram(gl, SV, SF), uQ = gl.getUniformLocation(Q, 'Q');
  // room.frag twice, with and without the metal finish: on a phone its code
  // slows down every pixel of a shader that holds it, used or not (#293).
  // #bilinear in the address leaves out cubic magnification (ADR-0055).
  const rooms = [true, false].map((metal) => compileProgram(gl, VS,
      FS.replace('CUBIC 1', 'CUBIC ' + +(location.hash != '#bilinear')).replace('METAL true', 'METAL ' + metal)));
  // Both take every uniform: u finds the two locations of one, and both(fn)
  // calls fn(i) with program i in use.
  const u = (s) => rooms.map((p) => gl.getUniformLocation(p, s));
  const both = (fn) => rooms.forEach((p, i) => {
    gl.useProgram(p);
    fn(i);
  });
  const uF = u('F');
  both((i) => gl.uniform1f(uF[i], i ? -1 : 1));
  const damage = u('W'), origins = u('T'), impact = u('J'), uV = u('V'), uE = u('E'), uL = u('L'), uH = u('H'), qH = gl.getUniformLocation(Q, 'H');
  const O = compileProgram(gl, PV, PF), uT = gl.getUniformLocation(O, 'T'), uB = gl.getUniformLocation(O, 'B'),
      uK = gl.getUniformLocation(O, 'K'), uR = gl.getUniformLocation(O, 'R');

  const lamp = u('Y');
  const plasma = compileProgram(gl, BV, BF);
  const pw = gl.getUniformLocation(plasma, 'W'), pv = gl.getUniformLocation(plasma, 'V'), pg = gl.getUniformLocation(plasma, 'G'),
      pr = gl.getUniformLocation(plasma, 'R');
  // room.vert again for the depth alone.
  const Z = compileProgram(gl, VS, SF), zV = gl.getUniformLocation(Z, 'V'), zH = gl.getUniformLocation(Z, 'H'), zK = gl.getUniformLocation(Z, 'K');
  const vapor = u('Z'), uO = u('O'), uG = u('G'), uX = u('X');

  stage('Shaders');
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
  const parts = new Float32Array(M, ptr(PTR_ENEMIES), ENEMY_PARTS * 16), model = gl.createVertexArray(), uM = u('K'), uLit = u('Q');
  const still = (at) => gl.uniformMatrix4x3fv(at, false, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  gl.useProgram(Z);
  still(zK);
  both((i) => still(uM[i]));
  gl.bindVertexArray(model);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(M, ptr(PTR_ENEMY_MESH), ENEMY_VERTICES * VERTEX_STRIDE), gl.STATIC_DRAW);
  attributes();
  gl.bindVertexArray(null);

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
  // Points a sampler of both programs at a texture unit.
  const sampler = (name, unit) => {
    const at = u(name);
    both((i) => gl.uniform1i(at[i], unit));
  };
  sampler('A', 0);
  sampler('B', 1);
  sampler('surface', 12);

  // Linear RGBA8 images from wasm: the repeating detail map for all
  // non-luminous surfaces, and the contact map (no mipmaps).
  const D = gl.TEXTURE_2D, image = (unit, name, i, w, h) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(D, gl.createTexture());
    gl.texImage2D(D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(M, ptr(i), w * h * 4));
    sampler(name, unit);
  };
  image(4, 'D', PTR_DETAIL, 256, 256);
  gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(D);
  if (DIAGNOSTICS) globalThis.capture.filter(gl, af, D);
  image(5, 'C', PTR_CONTACT, CONTACT_W, CONTACT_H);
  gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

  // Bounce light: a grid of probes (see lib.rs), blended by the hardware.
  const T3 = gl.TEXTURE_3D;
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(T3, gl.createTexture());
  gl.texImage3D(T3, 0, gl.RGBA16F, 3 * PROBE_X, PROBE_Y, PROBE_Z, 0, gl.RGBA, gl.FLOAT, new Float32Array(M, ptr(PTR_PROBES), 3 * PROBE_X * PROBE_Y * PROBE_Z * 4));
  gl.texParameteri(T3, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  sampler('I', 3);

  // The terminal's own bounce light, one layer per floor level (lighting.rs).
  const [FW, FH, FD] = FILL_SIZE;
  gl.activeTexture(gl.TEXTURE11);
  gl.bindTexture(T3, gl.createTexture());
  gl.texImage3D(T3, 0, gl.RGBA16F, FW, FH, FD, 0, gl.RGBA, gl.FLOAT, new Float32Array(M, ptr(PTR_FILL), FW * FH * FD * 4));
  gl.texParameteri(T3, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(T3, wrap, gl.CLAMP_TO_EDGE);
  sampler('probes', 11);
  const lamps = new Float32Array(M, ptr(PTR_LAMPS), LAMP_COUNT * 3);

  stage('Uploads');
  // Shadow maps: one depth layer per light slot, sampled with hardware comparison.
  // The light's projection mirrors the image, so back-face culling keeps the
  // faces turned away from the light: surfaces facing it never shadow themselves.
  const SM = 1024, T = gl.TEXTURE_2D_ARRAY, shadowTexture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(T, shadowTexture);
  gl.texStorage3D(T, 1, gl.DEPTH_COMPONENT24, SM, SM, LIGHT_COUNT);
  gl.texParameteri(T, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  sampler('S', 2);
  const FB = gl.FRAMEBUFFER, shadowBuffer = gl.createFramebuffer();
  // Refresh cached shadows during door motion (ADR-0007), and a slot's when Rust
  // gives it another light. #shadows in the address redraws them every frame, to
  // measure what that costs. drawn: the light each layer holds.
  const everyFrame = location.hash == '#shadows', drawn = Array(LIGHT_COUNT);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  // Bloom (ADR-0012). The scene is drawn with 4x multisampling into a linear
  // RGBA16F target, resolved into a texture (unit 6), reduced to a quarter
  // of the size keeping only bright light (unit 7), blurred across (unit 8)
  // and down (unit 7), and added back before tone mapping. Without float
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
    gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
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
    }
    const complete = (f) => gl.bindFramebuffer(FB, f) || gl.checkFramebufferStatus(FB) == gl.FRAMEBUFFER_COMPLETE;
    if (hdr && !(complete(sceneBuffer) && complete(targets[0]) && complete(targets[1]))) return hdr = 0, resize(w, h);
    both((i) => gl.uniform1f(uX[i], hdr ? 1 : 0));
  };
  // A post pass into target f (null: the canvas), reading units t and b.
  const pass = createPostPass(gl, {FB, uT, uB, uK});

  // The scene is drawn through view: the camera with Rust's scope zoom applied.
  const view = new Float32Array(16);
  const renderer = {
    materials,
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
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(M, ptr(PTR_VERTICES), (n + effects.removed) * VERTEX_STRIDE), gl.DYNAMIC_DRAW);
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
      if (changes & (LIFT_MOVED | WORLD_REBUILT) || everyFrame) drawn.fill();
    },
    // gun is the overlay with its posed weapon, lit whether the flashlight is
    // on, and projectiles Rust's rows of six floats, one per bolt in flight.
    draw(w, h, now, zoom, lit, projectiles, gun, reduced) {
      for (let i = 0; i < LIGHT_COUNT; i++) {
        const row = FRAME_CLIP_START + i * CLIP_STRIDE, light = F[row + 11];
        // Skip an empty slot (-1) and a light without shadows.
        if (light < 0 || !F[row + 9] || drawn[i] == light) continue;
        drawn[i] = light;
        gl.useProgram(Q);
        gl.uniform1f(qH, F[DOOR_HEIGHT]);
        gl.bindFramebuffer(FB, shadowBuffer);
        gl.viewport(0, 0, SM, SM);
        gl.framebufferTextureLayer(FB, gl.DEPTH_ATTACHMENT, shadowTexture, 0, i);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.uniform3fv(uQ, F, FRAME_LIGHTS_START + i * FRAME_ROW_STRIDE, 3);
        gl.drawArrays(gl.TRIANGLES, 0, n);
      }
      if (size != w + 'x' + h) size = w + 'x' + h, resize(w, h);
      gl.bindFramebuffer(FB, sceneBuffer);
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // The weapon takes the nearest hundredth of the depth range, so walls never
      // cut into it. Drawn first, it saves shading the room behind it.
      if (!DIAGNOSTICS || globalThis.capture.weapon) {
        gl.depthRange(0, .01);
        gun.render(F, hdr ? 1 : 0);
      }
      gl.depthRange(.01, 1);
      view.set(F.subarray(FRAME_VIEW_START, FRAME_VIEW_START + FRAME_VIEW_LEN));
      const [jx, jy] = effects.jolt(now, reduced);
      for (let k = 0; k < 16; k += 4) view[k] = view[k] * zoom + jx * view[k + 3], view[k + 1] = view[k + 1] * zoom + jy * view[k + 3];
      gl.useProgram(Z);
      gl.uniformMatrix4fv(zV, false, view);
      gl.uniform1f(zH, F[DOOR_HEIGHT]);
      const flash = effects.flash(now), {age, at, glass} = effects;
      both((i) => {
        gl.uniformMatrix4fv(uV[i], false, view);
        gl.uniform4fv(uE[i], F, FRAME_EYE_START, FRAME_EYE_LEN);
        gl.uniform4fv(uL[i], F, FRAME_LIGHTS_START, FRAME_LIGHTS_LEN);
        gl.uniform4fv(uO[i], F, FRAME_CLIP_START, FRAME_CLIP_LEN);
        gl.uniform3fv(uG[i], lamps);
        gl.uniform4f(impact[i], F[HIT_X], F[HIT_Y], F[HIT_Z], flash);
        gl.uniform3f(lamp[i], lit ? F[3] : 0, lit ? F[7] : 0, lit ? F[11] : 0);
        gl.uniform4fv(origins[i], F, DOOR_ORIGINS, 4);
        gl.uniform2f(damage[i], F[DOOR_DAMAGE], F[DOOR_DAMAGE + 1]);
        gl.uniform1f(uH[i], F[DOOR_HEIGHT]);
      });
      const level = () => gl.drawArrays(gl.TRIANGLES, 0, n);
      drawVisible(gl, Z, level, () => both(level));
      both((p) => {
        // Moving parts take the room's light and cast no shadow (ADR-0090).
        gl.bindVertexArray(model);
        for (let i = 0; i < parts.length; i += 16) {
          gl.uniformMatrix4x3fv(uM[p], false, parts, i, 12);
          gl.uniform2f(uLit[p], parts[i + 14], parts[i + 15]);
          gl.drawArrays(gl.TRIANGLES, parts[i + 12], parts[i + 13]);
        }
        gl.bindVertexArray(null);
        still(uM[p]);
        // Only the colour pass sees the removed objects at the end of the buffer.
        if (age < .65) {
          gl.uniform4f(vapor[p], ...at, .01 + age * 8);
          gl.drawArrays(gl.TRIANGLES, n, effects.removed);
          gl.uniform4f(vapor[p], 0, 0, 0, 0);
        }
      });
      if (projectiles.length || age < 1 || glass.length) {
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
        gl.uniform4f(uR, ...effects.ripple(now, reduced), F[DOWN]);
        pass(null, w, h, 6, 7, ...gun.contact, 2);
      }
    },
  };
  if (DIAGNOSTICS) renderer.hdr = () => !!hdr;
  return renderer;
}
