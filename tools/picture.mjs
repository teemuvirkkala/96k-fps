// Pictures of generated texels and vertices as PNG files, drawn in Node without a
// browser. They show shape, colour and relief under one fixed light, not the
// game's shading. Only exact arithmetic and square roots, so the same input
// always gives the same bytes.
import {deflateSync} from 'node:zlib';

const crcTable = Uint32Array.from({length: 256}, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1;
  return n;
});

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length);
  body.copy(out, 4);
  let crc = ~0;
  for (const byte of body) crc = crcTable[(crc ^ byte) & 255] ^ crc >>> 8;
  out.writeUInt32BE(~crc >>> 0, body.length + 4);
  return out;
}

// rgb: 3 bytes per pixel, the top row first.
export function png(width, height, rgb) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8); // 8 bits, RGB
  // Each byte as the difference from the pixel to its left (filter 1).
  const stride = width * 3, rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const from = y * stride, to = y * (stride + 1) + 1;
    rows[to - 1] = 1;
    for (let x = 0; x < stride; x++) rows[to + x] = rgb[from + x] - (x < 3 ? 0 : rgb[from + x - 3]);
  }
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, {level: 9})), chunk('IEND', Buffer.alloc(0))]);
}

const unit = v => { const l = Math.sqrt(v[0] ** 2 + v[1] ** 2 + v[2] ** 2) || 1; return v.map(x => x / l); };
// Picture axes: right, up and towards the eye, which looks straight at the picture.
const LIGHT = unit([-.5, .6, .65]), HALF = unit([LIGHT[0], LIGHT[1], LIGHT[2] + 1]);

// One point under a lamp up on the left and a room that is brighter above. The
// base colour and the emission are linear. Writes display bytes to out[at].
function shade(out, at, base, metal, rough, nx, ny, nz, emission = 0) {
  const lit = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
  const h = Math.max(0, nx * HALF[0] + ny * HALF[1] + nz * HALF[2]);
  const a = Math.max(.02, rough * rough), d = h * h * (a * a - 1) + 1;
  const gloss = Math.min(8, lit * a * a / (4 * d * d));
  const room = .45 + .5 * ny * nz * 2 * (1 - .7 * rough), soft = .35 + .15 * ny;
  for (let k = 0; k < 3; k++) {
    const f0 = .04 * (1 - metal) + base[k] * metal;
    const light = base[k] * ((1 - metal) * (soft + 1.05 * lit) + emission) + f0 * (room + .6 * lit + gloss);
    out[at + k] = 255 * Math.sqrt(Math.min(1, light));
  }
}

const slope = byte => byte / 127.5 - 1;
// Each channel's display bytes from the albedo (RGB, gloss) and the normal map
// (slopes, metalness, emission) of a texel.
export const CHANNELS = {
  albedo: a => [a[0], a[1], a[2]],
  roughness: a => Array(3).fill(255 - .92 * a[3]),
  normal: (a, n) => [n[0], n[1], 127.5 + 127.5 * Math.sqrt(Math.max(0, 1 - slope(n[0]) ** 2 - slope(n[1]) ** 2))],
  metalness: (a, n) => Array(3).fill(n[2]),
  emission: (a, n) => Array(3).fill(n[3]),
};

// One tile from createPreviewWasm().previewMaterial(), lit or a single channel.
// The game's v runs up a wall, so the first row of texels is at the bottom.
export function materialPicture({width, height, albedo, normalMetalEmission}, channel) {
  const rgb = new Uint8Array(width * height * 3), base = [0, 0, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = ((height - 1 - y) * width + x) * 4, at = (y * width + x) * 3;
    const a = albedo.subarray(from, from + 4), n = normalMetalEmission.subarray(from, from + 4);
    if (channel) {
      rgb.set(CHANNELS[channel](a, n), at);
      continue;
    }
    for (let k = 0; k < 3; k++) base[k] = (a[k] / 255) ** 2;
    const nx = slope(n[0]), ny = slope(n[1]);
    shade(rgb, at, base, n[2] / 255, 1 - .92 * a[3] / 255, nx, ny, Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)), n[3] / 255 * 4);
  }
  return png(width, height, rgb);
}

// Weapon space is forward, up and left. Each view has the direction to the eye
// and the picture's up.
export const VIEWS = {
  angle: [unit([-.55, .5, .8]), [0, 1, 0]], // from behind on the left, as the player holds it
  left: [[0, 0, 1], [0, 1, 0]],
  right: [[0, 0, -1], [0, 1, 0]],
  top: [[0, 1, 0], [0, 0, 1]],
  back: [[-1, 0, 0], [0, 1, 0]],
  front: [[1, 0, 0], [0, 1, 0]],
};
const WIDTH = 1024, HEIGHT = 768, MARGIN = 16, SAMPLES = 2, BACKGROUND = .09;
// The parts that glow, as gun.frag's idle and hot plasma.
const GLOW = {6: [1, .776, .42], 7: [1, .329, .2]};

// A mesh from previewWeapon(). finishes: as in assets/weapons/finishes.json.
export function weaponPicture(mesh, finishes, view) {
  // The finishes are dark: the game's exposure lifts them about as much.
  const looks = Object.fromEntries(Object.entries(finishes).map(([id, {color, metalness, roughness}]) =>
    [id, {base: color.map(v => 2.5 * v * v), metalness, roughness}]));
  for (const [id, glow] of Object.entries(GLOW)) looks[id] = {glow};
  // The tens digit of a vertex's material says how the part moves.
  return meshPicture(mesh, material => looks[material % 10], view);
}

// A flat colour for each material of an enemy, about the mean of its texture.
const FLAT = Object.fromEntries(Object.entries({
  2: [[72, 86, 92], .3, .6], 3: [[129, 110, 97], .3, .55], 5: [[132, 85, 54], 0, .6],
}).map(([layer, [color, metalness, roughness]]) => [layer, {base: color.map(v => 2 * (v / 255) ** 2), metalness, roughness}]));
const LENS = 14, AMBER = [1.5, 1.1, .6], RED = [2, .05, .01]; // as room.vert
const BODY = [235, 235, 235], SENSOR = [255, 214, 64];

// An enemy's states as recipes name them, in the order of STATES in src/entity.rs.
export const STATES = ['repair', 'search', 'warning', 'charge', 'recover', 'dead'];

// An enemy from previewEnemy() with the boxes that shots meet: white for the body
// and yellow for the sensor, fainter where the model hides them. size and sensor:
// as in its recipe.
export function enemyPicture({vertices, stride, rows}, {size, sensor}, view) {
  const parts = Array.from({length: rows.length / 16}, (_, i) => rows.subarray(16 * i, 16 * i + 16));
  const count = parts.reduce((sum, row) => sum + row[13], 0), placed = new Float32Array(count * 7);
  let at = 0;
  parts.forEach((m, part) => {
    for (let i = m[12]; i < m[12] + m[13]; i++, at += 7) {
      const v = vertices.subarray(i * stride, i * stride + stride);
      const turned = (p, o) => [0, 1, 2].map(k => p[0] * m[k] + p[1] * m[3 + k] + p[2] * m[6 + k] + o * m[9 + k]);
      // From right, up and back to a weapon's forward, up and left.
      for (const [to, [x, y, z]] of [[0, turned(v, 1)], [3, turned(v.subarray(3), 0)]]) placed.set([-z, y, -x], at + to);
      placed[at + 6] = 100 * part + v[8];
    }
  });
  const look = material => {
    if (material % 100 !== LENS) return FLAT[material % 100];
    const [glow, red] = parts[Math.floor(material / 100)].subarray(14);
    return {glow: AMBER.map((v, k) => Math.sqrt(Math.min(1, .01 + glow * glow * (v + (RED[k] - v) * red))))};
  };
  const box = ([x, y, z], [w, l, h], colour) => {
    const corner = i => [y + (i & 1 ? l : -l) / 2, z + (i & 2 ? h : 0), -x + (i & 4 ? w : -w) / 2].map(cm => cm / 100);
    return [0, 1, 2, 3, 4, 5, 6, 7].flatMap(i => [1, 2, 4].filter(bit => !(i & bit)).map(bit => ({from: corner(i), to: corner(i | bit), colour})));
  };
  return meshPicture({vertices: placed, count, stride: 7}, look, view, [...box([0, 0, 0], size, BODY), ...box(sensor.at, sensor.size, SENSOR)]);
}

// A mesh without perspective, fitted to the picture. look(material) gives its base
// colour, metalness and roughness, or how it glows. lines: {from, to, colour}.
function meshPicture({vertices, count, stride}, look, view = 'angle', lines = []) {
  const [eye, top] = VIEWS[view];
  // Weapon space is left-handed, so right is eye x up.
  const right = unit([eye[1] * top[2] - eye[2] * top[1], eye[2] * top[0] - eye[0] * top[2], eye[0] * top[1] - eye[1] * top[0]]);
  const lean = top[0] * eye[0] + top[1] * eye[1] + top[2] * eye[2], up = unit(top.map((v, k) => v - lean * eye[k]));
  // Each corner's position (right, up, towards the eye) and normal in the picture.
  const corner = new Float64Array(count * 6), box = [Infinity, Infinity, -Infinity, -Infinity], drawn = [];
  for (let i = 0; i < count; i++) for (let part = 0; part < 6; part += 3) {
    const x = vertices[i * stride + part], y = vertices[i * stride + part + 1], z = vertices[i * stride + part + 2];
    [right, up, eye].forEach((axis, k) => { corner[i * 6 + part + k] = x * axis[0] + y * axis[1] + z * axis[2]; });
  }
  for (let t = 0; t < count * 6; t += 18) {
    const area = (corner[t + 6] - corner[t]) * (corner[t + 13] - corner[t + 1]) - (corner[t + 7] - corner[t + 1]) * (corner[t + 12] - corner[t]);
    // Parts of the other weapons are collapsed to points and drop out here.
    if (Math.abs(area) < 1e-9) continue;
    drawn.push(t);
    for (let c = t; c < t + 18; c += 6) {
      box[0] = Math.min(box[0], corner[c]); box[1] = Math.min(box[1], corner[c + 1]);
      box[2] = Math.max(box[2], corner[c]); box[3] = Math.max(box[3], corner[c + 1]);
    }
  }
  const ends = lines.map(({from, to, colour}) => ({colour,
    ends: [from, to].map(p => [right, up, eye].map(axis => p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2]))}));
  for (const [x, y] of ends.flatMap(line => line.ends)) {
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
  }
  const scale = Math.min((WIDTH - 2 * MARGIN) / (box[2] - box[0]), (HEIGHT - 2 * MARGIN) / (box[3] - box[1]));
  const [width, height] = [2, 3].map(k => Math.ceil((box[k] - box[k - 2]) * scale) + 2 * MARGIN);
  const W = width * SAMPLES, H = height * SAMPLES, s = scale * SAMPLES;
  // First the nearest triangle at each sample and where in it, then the shading.
  const depth = new Float64Array(W * H).fill(-Infinity), nearest = new Int32Array(W * H).fill(-1);
  const second = new Float32Array(W * H), third = new Float32Array(W * H);
  const screenX = c => (corner[c] - box[0]) * s + MARGIN * SAMPLES, screenY = c => (box[3] - corner[c + 1]) * s + MARGIN * SAMPLES;
  for (const t of drawn) {
    const ax = screenX(t), ay = screenY(t), bx = screenX(t + 6), by = screenY(t + 6), cx = screenX(t + 12), cy = screenY(t + 12);
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), az = corner[t + 2], bz = corner[t + 8], cz = corner[t + 14];
    const x0 = Math.floor(Math.min(ax, bx, cx)), x1 = Math.max(ax, bx, cx), y1 = Math.max(ay, by, cy);
    for (let y = Math.floor(Math.min(ay, by, cy)); y < y1; y++) for (let x = x0; x < x1; x++) {
      const px = x + .5 - ax, py = y + .5 - ay;
      const v = (px * (cy - ay) - py * (cx - ax)) / area, w = ((bx - ax) * py - (by - ay) * px) / area;
      if (v < 0 || w < 0 || v + w > 1) continue;
      const z = az + v * (bz - az) + w * (cz - az), at = y * W + x;
      if (z <= depth[at]) continue;
      depth[at] = z; nearest[at] = t; second[at] = v; third[at] = w;
    }
  }
  const big = new Uint8Array(W * H * 3).fill(255 * Math.sqrt(BACKGROUND));
  const looks = new Map();
  for (let at = 0; at < W * H; at++) {
    const t = nearest[at];
    if (t < 0) continue;
    const material = vertices[t / 6 * stride + 6], v = second[at], w = third[at], u = 1 - v - w;
    if (!looks.has(material)) looks.set(material, look(material));
    const {glow, base, metalness, roughness} = looks.get(material);
    if (glow) {
      for (let k = 0; k < 3; k++) big[at * 3 + k] = 255 * glow[k];
      continue;
    }
    const nx = u * corner[t + 3] + v * corner[t + 9] + w * corner[t + 15];
    const ny = u * corner[t + 4] + v * corner[t + 10] + w * corner[t + 16];
    const nz = u * corner[t + 5] + v * corner[t + 11] + w * corner[t + 17];
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) * (nz < 0 ? -1 : 1) || 1;
    shade(big, at * 3, base, metalness, roughness, nx / l, ny / l, nz / l);
  }
  for (const {colour, ends: [a, b]} of ends) {
    const [ax, bx] = [a, b].map(p => (p[0] - box[0]) * s + MARGIN * SAMPLES), [ay, by] = [a, b].map(p => (box[3] - p[1]) * s + MARGIN * SAMPLES);
    const steps = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1));
    for (let i = 0; i <= steps; i++) {
      const f = i / steps, x = Math.floor(ax + f * (bx - ax)), y = Math.floor(ay + f * (by - ay)), z = a[2] + f * (b[2] - a[2]);
      for (let j = 0; j < SAMPLES ** 2; j++) {
        const at = (y + (j >> 1)) * W + x + (j & 1), share = z >= depth[at] - 1e-6 ? 1 : .3;
        for (let k = 0; k < 3; k++) big[at * 3 + k] += share * (colour[k] - big[at * 3 + k]);
      }
    }
  }
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let k = 0; k < 3; k++) {
    let sum = 0;
    for (let j = 0; j < SAMPLES; j++) for (let i = 0; i < SAMPLES; i++) sum += big[((y * SAMPLES + j) * W + x * SAMPLES + i) * 3 + k];
    rgb[(y * width + x) * 3 + k] = sum / SAMPLES ** 2;
  }
  return png(width, height, rgb);
}
