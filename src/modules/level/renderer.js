import {createMaterials, workerProducer} from './refine.js';
import {createPostPass, drawVisible, resolveScene, still} from './scene.js';
import {uploadMesh} from '../../core/render.js';
/* global DIAGNOSTICS */

// The level's textures, targets and passes. It reads Wasm memory M at the
// addresses ptr gives, and the frame F that Rust wrote there. The page makes
// every call into Wasm. programs come from startPrograms, already checked.
// n is the mesh's vertex count and side the maps' size. A page that fills slots
// of the room's shaders gives the names of their uniforms, a letter each, and of
// their samplers, by unit. draw() takes what it adds to the frame.
export function createRenderer(gl, programs, module, M, ptr, F, n, side, stage, names = '', samplers) {
  const {shadow: Q, post: O, depth: Z} = programs, uQ = gl.getUniformLocation(Q, 'Q'), qH = gl.getUniformLocation(Q, 'H');
  // The two programs that draw rooms, for the metal finish and the rest, each as
  // p with the locations of its uniforms under their names in room.vert and
  // room.frag, and its samplers pointed at their units. The build gives letters that
  // are no such name to the exports of Wasm.
  const fit = (rooms) => rooms.map((p, i) => {
    gl.useProgram(p);
    const u = (s) => gl.getUniformLocation(p, s);
    // By unit: A in 0, B in 1 and so on.
    for (const [unit, name] of Object.entries({...'ABSIDC', 11: 'probes', 12: 'surface', ...samplers})) gl.uniform1i(u(name), unit);
    gl.uniform1f(u('F'), i ? -1 : 1);
    still(gl, u('K'));
    return {p, ...Object.fromEntries([...'VEHYGXKQ' + names].map((name) => [name, u(name)]))};
  });
  // The pair in use. both(fn) calls fn with the uniforms of each program while
  // that is in use.
  const own = fit(programs.rooms);
  let rooms;
  const both = (fn) => rooms.forEach((u) => {
    gl.useProgram(u.p);
    fn(u);
  });
  const [zV, zH, zK] = [...'VHK'].map((name) => gl.getUniformLocation(Z, name));
  gl.useProgram(Z);
  still(gl, zK);
  const meshBuffer = uploadMesh(gl, new Float32Array(M, ptr(PTR_VERTICES), n * VERTEX_STRIDE));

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
      (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')) ? 1 : 0;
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
  const pass = createPostPass(gl, O);

  // The scene is drawn through view: the camera with Rust's zoom applied.
  const view = new Float32Array(16);
  const renderer = {
    materials,
    fit,
    // Follow the changes Rust flagged in the frame, whatever action caused
    // them. count is the mesh's vertex count now, and more how many vertices
    // lie behind it that the level does not draw.
    upload(count, more = 0) {
      const changes = F[WORLD_CHANGES];
      n = count;
      // Rust currently has a fixed backing array of MAX_VERTICES. Reallocate only
      // when the mesh changes so the GPU store follows its current vertex count.
      if (changes & WORLD_REBUILT) {
        if (n > MAX_VERTICES) throw new RangeError('mesh exceeds Wasm vertex capacity');
        gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(M, ptr(PTR_VERTICES), (n + more) * VERTEX_STRIDE), gl.DYNAMIC_DRAW);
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
    // lit: whether the flashlight is on. The rest is what a page adds to the frame.
    // shift moves the picture, in half screens. The others are functions, called in
    // this order:
    //   before(rooms, hdr, shoot), with the lamps' shadows drawn: for targets of its
    //     own. shoot(view, eye) draws the level into the bound one, without the
    //     flashlight and the lamps' glow. Returns the pair of programs, from fit, to
    //     draw the rooms with, or nothing for the level's own;
    //   nearest(hdr) draws into the nearest hundredth of the depth range;
    //   after(view, hdr, both), with the level drawn: both(fn) is as above;
    //   post(), with post.frag in use for the composite: returns its K.xy.
    draw(w, h, zoom, lit, reduced, {shift: [sx, sy] = [0, 0], before, nearest, after, post} = {}) {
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
      if (size != w + 'x' + h) size = w + 'x' + h, resize(w, h);
      // What the level is lit by, for a camera at eye.
      const light = (view, eye, glow, lit) => both((u) => {
        gl.uniformMatrix4fv(u.V, false, view);
        gl.uniform4f(u.E, ...eye, F[FRAME_EYE_START + 3]);
        gl.uniform1f(u.G, glow);
        gl.uniform3f(u.Y, lit ? F[3] : 0, lit ? F[7] : 0, lit ? F[11] : 0);
        gl.uniform1f(u.H, F[DOOR_HEIGHT]);
        gl.uniform1f(u.X, hdr);
      });
      const level = () => gl.drawArrays(gl.TRIANGLES, 0, n);
      rooms = own;
      rooms = before?.(own, hdr, (view, eye) => {
        light(view, eye, 0);
        both(level);
      }) ?? own;
      gl.bindFramebuffer(FB, sceneBuffer);
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // What takes the nearest hundredth of the depth range is never cut into by a
      // wall. Drawn first, it saves shading the room behind it.
      gl.depthRange(0, .01);
      nearest?.(hdr);
      gl.depthRange(.01, 1);
      view.set(F.subarray(FRAME_VIEW_START, FRAME_VIEW_START + FRAME_VIEW_LEN));
      for (let k = 0; k < 16; k += 4) view[k] = view[k] * zoom + sx * view[k + 3], view[k + 1] = view[k + 1] * zoom + sy * view[k + 3];
      gl.useProgram(Z);
      gl.uniformMatrix4fv(zV, false, view);
      gl.uniform1f(zH, F[DOOR_HEIGHT]);
      light(view, F.subarray(FRAME_EYE_START, FRAME_EYE_START + 3), 1, lit);
      drawVisible(gl, Z, level, () => both(level));
      after?.(view, hdr, both);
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
        pass(null, w, h, 6, 8, ...post?.() ?? [0, 0], DIAGNOSTICS || reduced ? 2 : 2 + Math.random() * .4);
      }
    },
  };
  if (DIAGNOSTICS) renderer.hdr = () => !!hdr;
  return renderer;
}
