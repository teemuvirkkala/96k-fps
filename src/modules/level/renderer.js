import {createMaterials, workerProducer} from '../materials/refine.js';
import {drawVisible, still} from './scene.js';
import {drawGroups, uploadMesh} from '../../core/render.js';
/* global DIAGNOSTICS */

// The level's textures, targets and passes. It reads Wasm memory M at the
// addresses ptr gives, and the frame F that Rust wrote there. The page makes
// every call into Wasm. programs come from startPrograms, already checked.
// n is the mesh's vertex count and side the maps' size. shadows and post are createShadows
// and createPost of those modules, or left out of a page without them: then the frame goes
// straight to the canvas, which needs a depth buffer. A page that fills slots of the room's
// shaders gives the names of their uniforms, a letter each, and of their samplers, by unit.
// draw() takes what it adds to the frame.
export function createRenderer(gl, programs, module, M, ptr, F, n, side, stage, shadows, post, names = '', samplers) {
  const {depth: Z} = programs;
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
  // Shadow maps stay as drawn until something moves (ADR-0007). all: draw every one, in
  // the first frame, or in each with #shadows in the address, to measure the cost.
  // hdr is 1 while the scene is drawn in linear colour, for post.
  let all = true, from = 0, hdr;
  shadows = shadows?.(gl, programs.shadow, new Float32Array(M, ptr(PTR_BOUNDS), MAX_VERTICES / GROUP_VERTICES * 6), GROUP_VERTICES);
  post = post?.(gl, programs.post);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  // The scene is drawn through view: the camera with Rust's zoom applied.
  const view = new Float32Array(16);
  const renderer = {
    materials,
    fit,
    // Follow the changes Rust flagged in the frame, whatever action caused
    // them. count is the mesh's vertex count now. The level draws neither the first
    // skip of them nor the more vertices that lie behind them.
    upload(count, more = 0, skip = 0) {
      const changes = F[WORLD_CHANGES];
      [n, from] = [count, skip];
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
    // seen has a byte for each group of the level's vertices: whether the camera can see
    // something of it. Without that, and with #whole in the address to measure what it saves,
    // the whole level is drawn, as shoot always does.
    draw(w, h, zoom, lit, reduced, {shift: [sx, sy] = [0, 0], seen, before, nearest, after, post: place} = {}) {
      shadows?.(lamps, all, stale, F[DOOR_HEIGHT], from, n);
      all = location.hash == '#shadows';
      hdr = post?.fit(w, h) ?? 0;
      // What the level is lit by, for a camera at eye.
      const light = (view, eye, glow, lit) => both((u) => {
        gl.uniformMatrix4fv(u.V, false, view);
        gl.uniform4f(u.E, ...eye, F[FRAME_EYE_START + 3]);
        gl.uniform1f(u.G, glow);
        gl.uniform3f(u.Y, lit ? F[3] : 0, lit ? F[7] : 0, lit ? F[11] : 0);
        gl.uniform1f(u.H, F[DOOR_HEIGHT]);
        gl.uniform1f(u.X, hdr);
      });
      const level = () => gl.drawArrays(gl.TRIANGLES, from, n - from);
      const visible = seen && location.hash != '#whole' ? () => drawGroups(gl, from, n, GROUP_VERTICES, (i) => seen[i]) : level;
      rooms = own;
      rooms = before?.(own, hdr, (view, eye) => {
        light(view, eye, 0);
        both(level);
      }) ?? own;
      gl.bindFramebuffer(gl.FRAMEBUFFER, post?.scene);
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
      drawVisible(gl, Z, visible, () => both(visible));
      after?.(view, hdr, both);
      gl.depthRange(0, 1);
      post?.draw(w, h, reduced, place);
    },
  };
  if (DIAGNOSTICS) renderer.hdr = () => !!hdr;
  return renderer;
}
