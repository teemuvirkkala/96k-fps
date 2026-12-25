import {checkPrograms, outdoorPrograms} from './render.js';
/* global EXIT_X, EXIT_Z, KINDS, FLOOR, PICTURES */

// Draws the island outside the exit from what src/island.rs and src/plant.rs grew.
// The ground is patches of a grid of heights, coarser with distance. A tree is its
// model close by and a picture of it further off (ADR-0103). Shapes and colours
// are in island.vert and island.frag. count(0) is the number of plants, count(1)
// that of their models' corners and count(2) of the indices.
//
// It loads while the player is shut in the airlock (ADR-0102), one short step per
// call of next(), so that no frame waits for it. It returns the daylight programs
// for the room and the gun, a function that brings the sun's shadows up to date, to
// call before the scene's own target is bound, and the one that draws the island.
const CELLS = 16, ACROSS = ISLAND_SIDE / ISLAND_BLOCK, BLOCKS = ACROSS * ACROSS, NEAR = 512, PAINT = 512, LAYERS = 10, PICTURE = 256, SHADE = 2048;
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
  const [metal, rest, gun, ...programs] = all, D = gl.TEXTURE_2D, AR = gl.TEXTURE_2D_ARRAY, FB = gl.FRAMEBUFFER, RB = gl.RENDERBUFFER;
  const at = programs.map((p) => {
    gl.useProgram(p);
    // The textures' units, from 13 on.
    [...'TGCABDFQ'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(p, name), 13 + i));
    return Object.fromEntries([...'VEXSYRU'].map((name) => [name, gl.getUniformLocation(p, name)]));
  });
  const texture = (unit, kind, wrap, small) => {
    const made = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(kind, made);
    gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, small);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(kind, side, wrap);
    return made;
  };
  // Heights to the bit for the mesh, which feet stand on, and blended for the rest.
  const ground = new Float32Array(M, ptr(PTR_ISLAND), ISLAND_SIDE * ISLAND_SIDE * 4), band = ISLAND_SIDE / 8;
  texture(13, D, gl.CLAMP_TO_EDGE, gl.NEAREST);
  gl.texStorage2D(D, 1, gl.RGBA32F, ISLAND_SIDE, ISLAND_SIDE);
  gl.texParameteri(D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  texture(14, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texStorage2D(D, 1, gl.RGBA16F, ISLAND_SIDE, ISLAND_SIDE);
  for (let y = 0; y < ISLAND_SIDE; y += band) for (const unit of [13, 14]) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.texSubImage2D(D, 0, 0, y, ISLAND_SIDE, band, gl.RGBA, gl.FLOAT, ground, y * ISLAND_SIDE * 4);
    yield;
  }
  texture(15, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texImage2D(D, 0, gl.RG8, ISLAND_SIDE, ISLAND_SIDE, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array(M, ptr(PTR_ISLAND_COVER), ISLAND_SIDE * ISLAND_SIDE * 2));
  yield;

  // Paint the plants' and the ground's textures, one layer per step.
  const frame = gl.createFramebuffer(), both = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1], levels = Math.log2(PAINT) + 1;
  const af = gl.getExtension('EXT_texture_filter_anisotropic');
  const target = () => {
    gl.bindFramebuffer(FB, frame);
    gl.drawBuffers(both);
  };
  const painted = [gl.SRGB8_ALPHA8, gl.RGBA8].map((format, i) => {
    const t = texture(16 + i, AR, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
    gl.texStorage3D(AR, levels, format, PAINT, PAINT, LAYERS);
    if (af) gl.texParameterf(AR, af.TEXTURE_MAX_ANISOTROPY_EXT, 2);
    return t;
  });
  for (let layer = 0; layer < LAYERS; layer++) {
    target();
    painted.forEach((t, i) => gl.framebufferTextureLayer(FB, both[i], t, 0, layer));
    gl.viewport(0, 0, PAINT, PAINT);
    gl.useProgram(programs[7]);
    gl.uniform1f(at[7].X, layer);
    gl.disable(gl.DEPTH_TEST);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
    yield;
  }
  for (const unit of [16, 17]) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.generateMipmap(AR);
    yield;
  }

  // One set of attributes per use: a buffer of rows, one per instance, and what
  // each instance repeats.
  const mesh = (indices, corners) => {
    const object = gl.createVertexArray();
    gl.bindVertexArray(object);
    if (corners) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(i + 1);
        gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 48, i * 16);
      }
    }
    if (indices) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    }
    gl.enableVertexAttribArray(0);
    gl.vertexAttribDivisor(0, 1);
    return object;
  };
  const rowsAt = (first, every = 1) => gl.vertexAttribPointer(0, 4, gl.FLOAT, false, every * 16, first * 16);
  // A patch of ground. The exit opens in one cell of two patches: the first cell of
  // the list for one of them and the last for the other, so both can leave it out.
  const across = CELLS + 3, first = [], patch = [], last = [];
  for (let y = 0; y < across - 1; y++) for (let x = 0; x < across - 1; x++) {
    const k = y * across + x, door = y == (ISLAND_ROW - 1) % CELLS + 1;
    (door && x == 1 ? first : door && x == CELLS ? last : patch).push(k, k + 1, k + across + 1, k, k + across + 1, k + across);
  }
  const cells = new Uint16Array([...first, ...patch, ...last]), land = mesh(cells), patches = new Float32Array(4 * 1024), patchBuffer = gl.createBuffer();
  const plants = count(0), rows = new Float32Array(M, ptr(PTR_ISLAND_PLANTS), plants * 4), blocks = new Uint16Array(M, ptr(PTR_ISLAND_BLOCKS), 2 * BLOCKS + 1);
  const models = mesh(new Uint16Array(M, ptr(PTR_MODEL_INDICES), count(2)), new Float32Array(M, ptr(PTR_MODELS), count(1) * 12));
  const table = new Float32Array(M, ptr(PTR_MODEL_TABLE), KINDS * 8), near = Array.from({length: KINDS}, () => new Float32Array(NEAR * 4)), found = Array(KINDS), nearBuffer = gl.createBuffer();
  const afar = mesh(), farBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, farBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, rows, gl.STATIC_DRAW);
  // The trees come first and the rock last. What lies between grows only close by.
  const pictured = (i) => i < FLOOR ? i : KINDS - 1;
  const sizes = Float32Array.from({length: PICTURES * 4}, (_, i) => table[pictured(i >> 2) * 8 + [2, 3, 5, 6][i & 3]]);
  gl.useProgram(programs[4]);
  gl.uniform4fv(at[4].R, sizes);

  const model = (part, kind, instances) => {
    gl.uniform4f(at[part].S, table[kind * 8 + 2], table[kind * 8 + 3], table[kind * 8 + 4], table[kind * 8 + 6]);
    gl.drawElementsInstanced(gl.TRIANGLES, table[kind * 8 + (part == 6 ? 7 : 1)], gl.UNSIGNED_SHORT, table[kind * 8] * 2, instances);
  };

  // Take a picture of each tree and rock from four heights, without its vines, and
  // trace what shows of it. An outline has six lines across the picture where they
  // leave the least of it empty.
  const SLICES = 32, outlines = new Float32Array(PICTURES * 4 * 18), seen = new Uint8Array(PICTURE * PICTURE * 4);
  const trace = (picture, up) => {
    gl.readPixels(picture * PICTURE, up * PICTURE, PICTURE, PICTURE, gl.RGBA, gl.UNSIGNED_BYTE, seen);
    const [, , height, ball, , , crown] = table.subarray(pictured(picture) * 8), ends = Array.from({length: SLICES}, () => [1, -1]), join = (a, b) => [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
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
  const depth = gl.createRenderbuffer(), pictures = [gl.SRGB8_ALPHA8, gl.RGBA8].map((format, i) => {
    const t = texture(18 + i, D, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_LINEAR);
    gl.texStorage2D(D, 5, format, PICTURES * PICTURE, 4 * PICTURE);
    return t;
  });
  target();
  pictures.forEach((t, i) => gl.framebufferTexture2D(FB, both[i], D, t, 0));
  gl.bindRenderbuffer(RB, depth);
  gl.renderbufferStorage(RB, gl.DEPTH_COMPONENT16, PICTURES * PICTURE, 4 * PICTURE);
  gl.framebufferRenderbuffer(FB, gl.DEPTH_ATTACHMENT, RB, depth);
  // Bare edges take the colour of leaves, not black.
  gl.clearColor(.03, .06, .015, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.clearColor(0, 0, 0, 0);
  for (let n = 0; n < PICTURES * 4; n++) {
    const i = n >> 2, up = n & 3, kind = pictured(i);
    target();
    gl.useProgram(programs[6]);
    gl.bindVertexArray(models);
    gl.disableVertexAttribArray(0);
    gl.vertexAttrib4f(0, 0, 0, 0, table[kind * 8 + 2]);
    gl.disable(gl.CULL_FACE);
    gl.viewport(i * PICTURE, up * PICTURE, PICTURE, PICTURE);
    gl.uniform4f(at[6].E, 0, 0, 0, up / 2 - .25);
    model(6, kind, 1);
    trace(i, up);
    gl.enableVertexAttribArray(0);
    gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(null);
    yield;
  }
  gl.useProgram(programs[4]);
  gl.uniform3fv(at[4].U, outlines);
  gl.deleteRenderbuffer(depth);
  for (const unit of [18, 19]) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.generateMipmap(D);
  }
  yield;

  const keep = (from, i) => {
    const kind = Math.floor(from[i + 3] / PLANT_KIND), n = found[kind] * 4;
    if (n == NEAR * 4) return;
    for (let k = 0; k < 4; k++) near[kind][n + k] = from[i + k];
    found[kind]++;
  };
  // Fill `near` with the plants for which ask(x, y, z, size) holds, from block b.
  const gather = (b, ask) => {
    for (const list of [b, b + BLOCKS]) for (let i = blocks[list] * 4; i < blocks[list + 1] * 4; i += 4)
      if (ask(rows[i], rows[i + 1], rows[i + 2], rows[i + 3] % PLANT_KIND)) keep(rows, i);
  };
  const drawNear = (part) => {
    gl.bindVertexArray(models);
    gl.bindBuffer(gl.ARRAY_BUFFER, nearBuffer);
    rowsAt(0);
    // What grows on the floor hides the feet of the trees, so it goes first.
    for (let kind = KINDS - 1; kind >= 0; kind--) if (found[kind]) {
      gl.bufferData(gl.ARRAY_BUFFER, near[kind].subarray(0, found[kind] * 4), gl.STREAM_DRAW);
      model(part, kind, found[kind]);
    }
  };
  // The middle of a block in render space.
  const middle = (b) => [EXIT_X + (b % ACROSS + .5 - ACROSS / 2) * ISLAND_BLOCK * ISLAND_STEP, EXIT_Z - ((Math.floor(b / ACROSS) + .5) * ISLAND_BLOCK - ISLAND_ROW) * ISLAND_STEP];
  const used = [];
  for (let b = 0; b < BLOCKS; b++) if (blocks[b] < blocks[b + 1] || blocks[b + BLOCKS] < blocks[b + BLOCKS + 1]) used.push([b, ...middle(b), ground[((Math.floor(b / ACROSS) + .5) * ISLAND_BLOCK * ISLAND_SIDE + (b % ACROSS + .5) * ISLAND_BLOCK) * 4]]);

  // Ferns and herbs grow around the player, on a lattice whose places come from a
  // hash: the same ones whenever they come back. Feet go through them.
  const SPREAD = 26, GAP = 1.5, low = new Float32Array(SPREAD * SPREAD * 2 * 4);
  let lows = 0, lowAt = '';
  const hash = (x, y, n) => {
    let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca6b) ^ Math.imul(n, 0x7feb352d);
    h = Math.imul(h ^ h >>> 15, 0x846ca68b);
    return ((h ^ h >>> 13) >>> 0) / 2 ** 32;
  };
  // Where x, z lies on the grid, as in island.vert: its cell and how far into it.
  const cellOf = (x, z) => {
    const u = (x - EXIT_X) / ISLAND_STEP + ISLAND_SIDE / 2, v = (EXIT_Z - z) / ISLAND_STEP + ISLAND_ROW - (z > EXIT_Z);
    return [(v | 0) * ISLAND_SIDE + (u | 0), u % 1, v % 1];
  };
  // Number i of the rows of `step` numbers around that place.
  const blend = ([k, a, b], of, step, i) => [[0, (1 - a) * (1 - b)], [1, a * (1 - b)], [ISLAND_SIDE, (1 - a) * b], [ISLAND_SIDE + 1, a * b]].reduce((sum, [n, part]) => sum + of[(k + n) * step + i] * part, 0);
  const sow = (ex, ez) => {
    const cx = Math.floor(ex / GAP), cz = Math.floor(ez / GAP);
    if (lowAt == (lowAt = cx + ' ' + cz)) return;
    lows = 0;
    for (let i = 0; i < SPREAD * SPREAD * 2; i++) {
      const x = cx + i % SPREAD - SPREAD / 2, y = cz + (i / SPREAD | 0) % SPREAD - SPREAD / 2, kind = FLOOR + (i >= SPREAD * SPREAD), roll = (n) => hash(x, y, n * 2 + kind);
      // Each kind has places it likes.
      if (roll(1) > .3 + .5 * hash(x >> 2, y >> 2, kind)) continue;
      const px = (x + roll(2)) * GAP, pz = (y + roll(3)) * GAP;
      if (Math.max(Math.abs(px - EXIT_X), Math.abs(pz - EXIT_Z) + 2) < 5) continue;
      const at = cellOf(px, pz), k = at[0] * 4, height = blend(at, ground, 4, 0);
      if (!(ground[k] > ISLAND_SEA + 4 && Math.hypot(ground[k + 1], ground[k + 2]) < .9)) continue;
      low.set([px, height - .06, pz, table[kind * 8 + 2] * (.45 + .6 * roll(4)) + kind * PLANT_KIND], lows++ * 4);
    }
  };

  // The sun's shadows of what stands within 48 m. Nothing there moves but in the
  // wind, so one map holds until the player has walked on. The next one is drawn
  // beside it, a few blocks per frame, and only then takes its place.
  const shadows = texture(20, AR, gl.CLAMP_TO_EDGE, gl.LINEAR), shadowFrame = gl.createFramebuffer(), shown = [0, 1e9, 0, 0];
  gl.texStorage3D(AR, 1, gl.DEPTH_COMPONENT16, SHADE, SHADE, 2);
  gl.texParameteri(AR, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  const eyeAt = (i) => F[FRAME_EYE_START + i], flat = Math.hypot(SUN_X, SUN_Z);
  const shade = function* () {
    for (;;) {
      if (Math.hypot(eyeAt(0) - shown[0], eyeAt(1) - shown[1], eyeAt(2) - shown[2]) < 7) {
        yield;
        continue;
      }
      const next = [eyeAt(0), eyeAt(1), eyeAt(2), 1 - shown[3]];
      let started;
      const close = used.filter(([, x, z]) => Math.hypot(x - next[0] - SUN_X * 25, z - next[2] - SUN_Z * 25) < 145);
      for (let i = 0; i < close.length || !started; i += 2) {
        gl.bindFramebuffer(FB, shadowFrame);
        gl.framebufferTextureLayer(FB, gl.DEPTH_ATTACHMENT, shadows, 0, next[3]);
        gl.viewport(0, 0, SHADE, SHADE);
        if (!started) gl.clear(gl.DEPTH_BUFFER_BIT);
        started = true;
        found.fill(0);
        for (const [b] of close.slice(i, i + 2)) gather(b, (x, y, z, size) => {
          // Its middle as the sun sees it (sun.glsl), from the side and from above.
          const dx = x - next[0], dy = y + size / 2 - next[1], dz = z - next[2], across = (dx * SUN_Z - dz * SUN_X) / flat, ahead = dy * flat - (dx * SUN_X + dz * SUN_Z) * SUN_Y / flat;
          return Math.abs(across) < 48 + size / 2 && Math.abs(ahead) < 48 + size / 2;
        });
        gl.useProgram(programs[5]);
        gl.uniform4f(at[5].Y, ...next);
        gl.disable(gl.CULL_FACE);
        drawNear(5);
        gl.enable(gl.CULL_FACE);
        gl.bindVertexArray(null);
        yield;
      }
      next.forEach((v, i) => shown[i] = v);
    }
  }();
  while (shown[1] > 1e8) {
    shade.next();
    yield;
  }

  // Nothing of it shows from inside before the exit starts to open. But draw it
  // behind the closed door once: a driver may finish a program at its first use.
  let drawn = false;
  const share = [gun, metal, rest].map((p) => [p, gl.getUniformLocation(p, 'open')]), cover = new Uint8Array(M, ptr(PTR_ISLAND_COVER), ISLAND_SIDE * ISLAND_SIDE * 2);
  const order = new Float64Array(used.length), ends = new Int32Array(ACROSS * 2);
  return [[metal, rest], gun, () => {
    shade.next();
    // The gun is in the shade its bearer stands in, the facility's wall in that at the door.
    share.forEach(([p, to], i) => {
      const at = i ? cellOf(EXIT_X, EXIT_Z - 5) : cellOf(eyeAt(0), Math.min(eyeAt(2), EXIT_Z));
      gl.useProgram(p);
      gl.uniform2f(to, blend(at, ground, 4, 3) * blend(at, cover, 2, 1) / 255, blend(at, cover, 2, 0) / 255);
    });
  }, (view, hdr) => {
    if (drawn && !(F[PLACE] == PLACE_OPEN && (F[DOOR_HEIGHT] || eyeAt(2) < EXIT_Z))) return;
    drawn = true;
    const [ex, ey, ez] = [0, 1, 2].map(eyeAt), wide = [0, 1].map((k) => 1 + Math.hypot(view[k], view[k + 4], view[k + 8]));
    // Whether a ball reaches into the view, whose sides are the rows of its matrix.
    const visible = (x, y, z, r) => {
      const at = (k) => view[k] * x + view[k + 4] * y + view[k + 8] * z + view[k + 12], w = at(3);
      return w > -r && Math.abs(at(0)) < w + r * wide[0] && Math.abs(at(1)) < w + r * wide[1];
    };
    // Cut the ground into patches of 16 x 16 cells, larger ones further off.
    let n = 2;
    patches.fill(0, 0, 8);
    const cut = (x, y, size) => {
      const half = size * ISLAND_STEP / 2, px = EXIT_X + (x - ISLAND_SIDE / 2) * ISLAND_STEP + half, pz = EXIT_Z - (y - ISLAND_ROW) * ISLAND_STEP - half;
      const far = Math.hypot(Math.max(Math.abs(px - ex) - half, 0), Math.max(Math.abs(pz - ez) - half, 0));
      if (size > CELLS && far < half * 2.4) {
        // The nearest first, to hide what lies behind.
        for (let i = 0; i < 4; i++) {
          const k = i ^ (ex > px) ^ (ez < pz) << 1;
          cut(x + (k & 1) * size / 2, y + (k >> 1) * size / 2, size / 2);
        }
        return;
      }
      // The heights along its diagonals say how high it reaches.
      let low = 1e9, high = -1e9;
      for (let k = 0; k <= 8; k++) for (const across of [k, 8 - k]) {
        const h = ground[(Math.min(y + k * size / 8, ISLAND_SIDE - 1) * ISLAND_SIDE + Math.min(x + across * size / 8, ISLAND_SIDE - 1)) * 4];
        low = Math.min(low, h), high = Math.max(high, h);
      }
      if (high < ISLAND_SEA - 12 || !visible(px, (low + high) / 2, pz, half * 1.6 + (high - low) / 2)) return;
      // The exit's own two go first, west and east of it.
      const side = size == CELLS && y == ISLAND_ROW - 1 - (ISLAND_ROW - 1) % CELLS ? (x - ISLAND_SIDE / 2) / CELLS : 9, to = side == -1 ? 0 : side ? n++ : 1;
      patches.set([x, y, size / CELLS], to * 4);
    };
    cut(0, 0, ISLAND_SIDE);
    const use = (part) => {
      gl.useProgram(programs[part]);
      gl.uniformMatrix4fv(at[part].V, false, view);
      gl.uniform4fv(at[part].E, F, FRAME_EYE_START, FRAME_EYE_LEN);
      gl.uniform1f(at[part].X, hdr ? 1 : 0);
      gl.uniform4fv(at[part].Y, shown);
    };
    gl.depthFunc(gl.LEQUAL);
    // Leave alpha alone: post.frag reads the weapon's depth there.
    gl.colorMask(true, true, true, false);
    // Blocks of plants from the nearest on, which hide those behind.
    let nearby = 0;
    // The first and last block of each row that shows, which are all in between.
    ends.fill(-1);
    for (let i = 0; i < used.length; i++) {
      const [b, x, z, y] = used[i], row = b / ACROSS | 0, far = Math.hypot(x - ex, z - ez);
      if (!visible(x, y + 12, z, 85)) continue;
      if (ends[row * 2] < 0) ends[row * 2] = b;
      ends[row * 2 + 1] = b;
      if (far < 190) order[nearby++] = Math.floor(far) * 4096 + b;
    }
    // Leaves have two sides, and soft edges from the samples they cover.
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    found.fill(0);
    for (const key of order.subarray(0, nearby).sort()) gather(key % 4096, (x, y, z, size) =>
      Math.hypot(x - ex, z - ez) < Math.max(22, size * 1.6) && visible(x, y + size / 2, z, size * .7 + 3));
    sow(ex, ez);
    for (let i = 0; i < lows * 4; i += 4) if (visible(low[i], low[i + 1], low[i + 2], 1)) keep(low, i);
    use(1);
    drawNear(1);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.enable(gl.CULL_FACE);
    use(0);
    gl.bindVertexArray(land);
    gl.bindBuffer(gl.ARRAY_BUFFER, patchBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, patches.subarray(0, n * 4), gl.STREAM_DRAW);
    for (let k = 0; k < 3; k++) {
      rowsAt(k);
      gl.drawElementsInstanced(gl.TRIANGLES, cells.length - (k < 2) * 6, gl.UNSIGNED_SHORT, k == 1 ? 12 : 0, k < 2 ? 1 : n - 2);
    }
    use(4);
    gl.bindVertexArray(afar);
    gl.bindBuffer(gl.ARRAY_BUFFER, farBuffer);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    // Rows of blocks from the nearest on. What grows under the trees does not show
    // from afar, and far off every second tree or every fourth, drawn larger, is as
    // dense as all of them.
    const own = Math.round((EXIT_Z - ez) / ISLAND_STEP + ISLAND_ROW) / ISLAND_BLOCK | 0;
    for (let i = 1; i < ACROSS * 2; i++) {
      const row = own + (i >> 1) * (i & 1 ? 1 : -1);
      for (const list of [0, BLOCKS]) {
        if (!(ends[row * 2] >= 0) || list && i > 7) continue;
        const first = blocks[ends[row * 2] + list], last = blocks[ends[row * 2 + 1] + list + 1];
        if (last <= first) continue;
        const every = i < 11 ? 1 : i < 21 ? 2 : 4;
        rowsAt(first, every);
        gl.uniform4f(at[4].S, every ** .35, 0, 0, 0);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 12, Math.floor((last - first) / every));
      }
    }
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.bindVertexArray(null);
    // The sky, then the sea, which covers the ground by its depth.
    use(3);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    use(2);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.depthFunc(gl.LESS);
  }];
}
