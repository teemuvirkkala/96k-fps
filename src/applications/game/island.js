import {outdoorPrograms} from './programs.js';
import {checkPrograms} from '../../core/render.js';
/* global PICTURES */

// Draws the island outside the exit from what src/applications/game/island.rs and src/applications/game/plant.rs grew.
// Rust decides what to draw and what to load next (src/applications/game/island_view.rs) and lists it
// in Wasm memory: V, with the slots VIEW_*. This compiles, uploads and draws what the
// list says, and knows nothing of places, distances or the view.
//
// The ground is patches of a grid of heights. A tree is its model close by and a
// picture of it further off (ADR-0103). Shapes and colours are in island.vert and
// island.frag, whose PARTs are the programs of the list.
const PAINT = 512, PICTURE = 256, SHADE = 2048;
export function createIsland(gl, M, ptr, F) {
  const V = new Float32Array(M, ptr(PTR_ISLAND_VIEW)), D = gl.TEXTURE_2D, AR = gl.TEXTURE_2D_ARRAY, FB = gl.FRAMEBUFFER, RB = gl.RENDERBUFFER, AB = gl.ARRAY_BUFFER, EB = gl.ELEMENT_ARRAY_BUFFER;
  // The programs that draw rooms and the gun in daylight, then the PARTs, once started.
  const all = [];
  let at, open, painted, pictures, depth, tilt, shadows, meshes, plants, stream;
  const set = (what, on) => on ? gl.enable(what) : gl.disable(what);
  const texture = (unit, kind, wrap, small) => {
    const made = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(kind, made);
    gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, small);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(kind, side, wrap);
    return made;
  };
  const mips = (unit, kind) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.generateMipmap(kind);
  };
  const frame = gl.createFramebuffer(), shadowFrame = gl.createFramebuffer(), both = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1];
  const target = () => {
    gl.bindFramebuffer(FB, frame);
    gl.drawBuffers(both);
  };
  const buffer = (kind, data) => {
    const made = gl.createBuffer();
    gl.bindBuffer(kind, made);
    if (data) gl.bufferData(kind, data, gl.STATIC_DRAW);
    return made;
  };
  // One set of attributes per mesh: a row per instance, and what each instance repeats.
  const mesh = (indices, corners) => {
    const object = gl.createVertexArray();
    gl.bindVertexArray(object);
    if (corners) {
      buffer(AB, corners);
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(i + 1);
        gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 48, i * 16);
      }
    }
    if (indices) buffer(EB, indices);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribDivisor(0, 1);
    return object;
  };

  // Carry out the draws of one kind: 5 the sun's shadows, 6 a picture to take, or 0,
  // all that the camera sees.
  const paint = (kind, view, hdr) => {
    let last;
    for (let i = VIEW_DRAWS; i < VIEW_DRAWS + V[VIEW_DRAWN] * VIEW_DRAW; i += VIEW_DRAW) {
      const part = V[i], mesh = V[i + 1], count = V[i + 3], instances = V[i + 5];
      if ((part < 5 ? 0 : part) != kind) continue;
      if (last == null) {
        gl.bindBuffer(AB, stream);
        // A length of 0 would mean all of V.
        gl.bufferData(AB, V, gl.STREAM_DRAW, VIEW_FIRST_ROW, V[VIEW_ROWS] * 4 || 4);
      }
      const u = at[part];
      if (part != last) {
        last = part;
        gl.useProgram(all[part + 3]);
        if (view) gl.uniformMatrix4fv(u.V, false, view);
        if (part == 6) gl.uniform4f(u.E, 0, 0, 0, tilt);
        else gl.uniform4fv(u.E, F, FRAME_EYE_START, FRAME_EYE_LEN);
        gl.uniform1f(u.X, hdr ? 1 : 0);
        gl.uniform4fv(u.Y, V, part == 5 ? VIEW_NEXT : VIEW_SUN, 4);
        // Leaves have two sides, and soft edges from the samples they cover.
        set(gl.CULL_FACE, part == 0 || part == 3 || part == 4);
        set(gl.SAMPLE_ALPHA_TO_COVERAGE, part == 1 || part == 4);
        set(gl.BLEND, part == 2);
        if (part == 5) {
          gl.bindFramebuffer(FB, shadowFrame);
          gl.framebufferTextureLayer(FB, gl.DEPTH_ATTACHMENT, shadows, 0, V[VIEW_NEXT + 3]);
          gl.viewport(0, 0, SHADE, SHADE);
          if (V[i + 7]) gl.clear(gl.DEPTH_BUFFER_BIT);
        }
      }
      gl.bindVertexArray(meshes[mesh]);
      gl.uniform4fv(u.S, V, i + 8, 4);
      if (mesh < MESH_NONE) {
        gl.bindBuffer(AB, mesh == MESH_PICTURE ? plants : stream);
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, V[i + 6] * 16, V[i + 4] * 16);
      }
      if (mesh < MESH_PICTURE) gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, V[i + 2] * 2, instances);
      else gl.drawArraysInstanced(gl.TRIANGLE_STRIP, V[i + 2], count, instances);
    }
    if (last == null) return;
    gl.bindVertexArray(null);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.disable(gl.BLEND);
  };

  // Trace what shows of a picture, whose model has these sizes. An outline has six
  // lines across the picture where they leave the least of it empty.
  const SLICES = 32, outlines = new Float32Array(PICTURES * 4 * 18), sizes = new Float32Array(PICTURES * 4), seen = new Uint8Array(PICTURE * PICTURE * 4);
  const trace = (picture, up, [height, ball, , crown]) => {
    gl.readPixels(picture * PICTURE, up * PICTURE, PICTURE, PICTURE, gl.RGBA, gl.UNSIGNED_BYTE, seen);
    const ends = Array.from({length: SLICES}, () => [1, -1]), join = (a, b) => [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
    for (let i = 0; i < PICTURE * PICTURE; i++) if (seen[i * 4 + 3]) {
      const x = i % PICTURE / PICTURE * 2 - 1, slice = i * SLICES / PICTURE / PICTURE | 0;
      // A little more all around, for the blur of small pictures.
      ends[slice] = join(ends[slice], [x - .02, x + .03]);
    }
    const low = ends.findIndex(([a, b]) => a < b), high = ends.findLastIndex(([a, b]) => a < b) + 1;
    // Between slices a and b. One line has to part a crown that keeps its size.
    const spans = ends.map((_, a) => ends.reduce((all, end, b) => [...all, b < a ? [1, -1] : join(all.at(-1) ?? end, end)], []));
    const rim = height / 2 * Math.cos(up / 2 - .25) / ball, parts = (s) => crown < 1 && Math.abs(s * 2 / SLICES - 1 - rim) <= 1 / SLICES;
    let least = 9;
    const choose = (lines) => {
      if (lines.length < 5) {
        for (let next = lines.at(-1) + 1; next <= high - 5 + lines.length; next++) choose([...lines, next]);
        return;
      }
      lines = [...lines, high];
      if (crown < 1 && !lines.some(parts)) return;
      const band = (k) => spans[lines[k]][lines[k + 1] - 1], wide = lines.map((_, k) => k ? k < 5 ? join(band(k - 1), band(k)) : band(4) : band(0));
      const area = wide.reduce((sum, [a, b], k) => sum + (b - a) * ((lines[k + 1] ?? high) - (lines[k - 1] ?? low)), 0) / SLICES;
      if (area >= least) return;
      least = area;
      lines.forEach((s, k) => outlines.set([...wide[k], parts(s) ? rim : s * 2 / SLICES - 1 + (k ? k < 5 ? 0 : .02 : -.02)], ((picture * 4 + up) * 6 + k) * 3));
    };
    choose([low]);
  };

  // What the page does for each piece that Rust names, a slice per call. Returns
  // whether it still has to wait.
  const load = {
    // Asking about a program that still compiles would wait for it.
    [LOAD_CHECK]: (i) => !all[i] || gl.getExtension('KHR_parallel_shader_compile') && !gl.getProgramParameter(all[i], 0x91B1) || checkPrograms(gl, [all[i]]),
    // Heights to the bit for the mesh, which feet stand on, and blended for the rest.
    [LOAD_GROUND]: (i) => {
      if (!i) {
        at = all.slice(3).map((p) => {
          gl.useProgram(p);
          // The textures' units, from 13 on.
          [...'TGCABDFQ'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(p, name), 13 + i));
          return Object.fromEntries([...'VEXSYRU'].map((name) => [name, gl.getUniformLocation(p, name)]));
        });
        texture(13, D, gl.CLAMP_TO_EDGE, gl.NEAREST);
        gl.texStorage2D(D, 1, gl.RGBA32F, ISLAND_SIDE, ISLAND_SIDE);
        gl.texParameteri(D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        texture(14, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
        gl.texStorage2D(D, 1, gl.RGBA16F, ISLAND_SIDE, ISLAND_SIDE);
      }
      const band = ISLAND_SIDE / GROUND_BANDS;
      for (const unit of [13, 14]) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.texSubImage2D(D, 0, 0, i * band, ISLAND_SIDE, band, gl.RGBA, gl.FLOAT, new Float32Array(M, ptr(PTR_ISLAND)), i * band * ISLAND_SIDE * 4);
      }
    },
    [LOAD_COVER]: () => {
      texture(15, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
      gl.texImage2D(D, 0, gl.RG8, ISLAND_SIDE, ISLAND_SIDE, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array(M, ptr(PTR_ISLAND_COVER), ISLAND_SIDE * ISLAND_SIDE * 2));
    },
    // Paint the plants' and the ground's textures.
    [LOAD_PAINT]: (i) => {
      const af = gl.getExtension('EXT_texture_filter_anisotropic');
      painted ??= [gl.SRGB8_ALPHA8, gl.RGBA8].map((format, k) => {
        const t = texture(16 + k, AR, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
        gl.texStorage3D(AR, Math.log2(PAINT) + 1, format, PAINT, PAINT, PAINT_LAYERS);
        if (af) gl.texParameterf(AR, af.TEXTURE_MAX_ANISOTROPY_EXT, 2);
        return t;
      });
      target();
      painted.forEach((t, k) => gl.framebufferTextureLayer(FB, both[k], t, 0, i));
      gl.viewport(0, 0, PAINT, PAINT);
      gl.useProgram(all[10]);
      gl.uniform1f(at[7].X, i);
      gl.disable(gl.DEPTH_TEST);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST);
    },
    [LOAD_MIPS]: (i) => mips(16 + i, AR),
    // Take a picture of a tree or rock from one of four heights.
    [LOAD_PICTURE]: (i) => {
      const picture = i >> 2, up = i & 3, own = V.subarray(VIEW_DRAWS + 8, VIEW_DRAWS + 12);
      if (!i) prepare();
      target();
      gl.viewport(picture * PICTURE, up * PICTURE, PICTURE, PICTURE);
      tilt = up / 2 - .25;
      paint(6);
      trace(picture, up, own);
      sizes.set(own, picture * 4);
    },
    [LOAD_OUTLINES]: () => {
      gl.useProgram(all[7]);
      gl.uniform4fv(at[4].R, sizes);
      gl.uniform3fv(at[4].U, outlines);
      gl.deleteRenderbuffer(depth);
      mips(18, D);
      mips(19, D);
    },
    [LOAD_SHADOW]: () => {
      if (shadows) return;
      shadows = texture(20, AR, gl.CLAMP_TO_EDGE, gl.LINEAR);
      gl.texStorage3D(AR, 1, gl.DEPTH_COMPONENT16, SHADE, SHADE, 2);
      gl.texParameteri(AR, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    },
    [LOAD_SHOW]: () => {
      open = all.slice(0, 3).map((p) => gl.getUniformLocation(p, 'open'));
    },
  };
  // The meshes, and the target of the pictures.
  const prepare = () => {
    // A patch of ground. The exit opens in one cell of two patches. That cell starts the
    // list for one of them and ends it for the other, so both can leave it out, and with
    // it their skirts between the two. The cell behind it is over the airlock's ceiling,
    // but its skirt is not.
    const across = PATCH_CELLS + 3, first = [], patch = [], last = [], gone = (behind, x) => behind ? behind == 1 && !x : x < 2;
    for (let y = 0; y < across - 1; y++) for (let x = 0; x < across - 1; x++) {
      const k = y * across + x, behind = (ISLAND_ROW - 1) % PATCH_CELLS + 1 - y;
      (gone(behind, x) ? first : gone(behind, PATCH_CELLS + 1 - x) ? last : patch).push(k, k + 1, k + across + 1, k, k + across + 1, k + across);
    }
    const [plantCount, corners, indices] = V.subarray(VIEW_COUNTS);
    stream = buffer(AB);
    plants = buffer(AB, new Float32Array(M, ptr(PTR_ISLAND_PLANTS), plantCount * 4));
    // In the order of MESH_*.
    meshes = [mesh(new Uint16Array([...first, ...patch, ...last])),
      mesh(new Uint16Array(M, ptr(PTR_MODEL_INDICES), indices), new Float32Array(M, ptr(PTR_MODELS), corners * 12)), mesh()];
    gl.bindVertexArray(null);
    target();
    [gl.SRGB8_ALPHA8, gl.RGBA8].forEach((format, k) => {
      const t = texture(18 + k, D, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_LINEAR);
      gl.texStorage2D(D, 5, format, PICTURES * PICTURE, 4 * PICTURE);
      gl.framebufferTexture2D(FB, both[k], D, t, 0);
    });
    depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(RB, depth);
    gl.renderbufferStorage(RB, gl.DEPTH_COMPONENT16, PICTURES * PICTURE, 4 * PICTURE);
    gl.framebufferRenderbuffer(FB, gl.DEPTH_ATTACHMENT, RB, depth);
    // Bare edges take the colour of leaves, not black.
    gl.clearColor(.03, .06, .015, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.clearColor(0, 0, 0, 0);
  };

  return {
    all,
    start() {
      all.push(...outdoorPrograms(gl).map((start) => start()));
      gl.flush();
    },
    // Do the slice that Rust names, and return its piece, or nothing if there is none
    // or it still has to wait.
    load() {
      const piece = V[VIEW_LOAD];
      if (piece && !load[piece](V[VIEW_LOAD + 1])) return piece;
    },
    // Bring the sun's shadows up to date, before the scene's own target is bound.
    shade: () => paint(5),
    // The daylight on the gun and on the wall around the exit.
    light: () => open.forEach((to, i) => {
      gl.useProgram(all[i]);
      gl.uniform2fv(to, V, VIEW_LIGHT + (i < 2 ? 2 : 0), 2);
    }),
    draw(view, hdr) {
      gl.depthFunc(gl.LEQUAL);
      // Leave alpha alone: post.frag reads the weapon's depth there.
      gl.colorMask(true, true, true, false);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      paint(0, view, hdr);
      gl.colorMask(true, true, true, true);
      gl.depthFunc(gl.LESS);
    },
  };
}
