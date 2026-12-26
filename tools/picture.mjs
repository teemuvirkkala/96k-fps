// Pictures of generated texels and vertices as PNG files, drawn in Node without a
// browser. They show shape, colour and relief under one fixed light, not the
// game's shading. Only exact arithmetic and square roots, so the same input
// always gives the same bytes.
import {deflateSync} from 'node:zlib';
import {layout} from './capture.mjs';
import {PLASMA} from './glsl.mjs';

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

// Calls hit(sample, v, w) for every sample of a W by H picture inside a triangle.
// v and w are the weights of its second and third corner.
function cover(W, H, ax, ay, bx, by, cx, cy, hit) {
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W, Math.max(ax, bx, cx)), y1 = Math.min(H, Math.max(ay, by, cy));
  for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y < y1; y++) for (let x = x0; x < x1; x++) {
    const px = x + .5 - ax, py = y + .5 - ay;
    const v = (px * (cy - ay) - py * (cx - ax)) / area, w = ((bx - ax) * py - (by - ay) * px) / area;
    if (v >= 0 && w >= 0 && v + w <= 1) hit(y * W + x, v, w);
  }
}

// The picture of width by height pixels whose SAMPLES² samples each `big` has.
function shrink(big, width, height) {
  const rgb = new Uint8Array(width * height * 3), W = width * SAMPLES;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let k = 0; k < 3; k++) {
    let sum = 0;
    for (let j = 0; j < SAMPLES; j++) for (let i = 0; i < SAMPLES; i++) sum += big[((y * SAMPLES + j) * W + x * SAMPLES + i) * 3 + k];
    rgb[(y * width + x) * 3 + k] = sum / SAMPLES ** 2;
  }
  return rgb;
}

// Weapon space is forward, up and left. Each view has the direction to the eye
// and the picture's up.
export const VIEWS = {
  angle: [unit([-.55, .5, .8]), [0, 1, 0]], // from behind on the left, as the player holds it
  'angle-right': [unit([-.55, .5, -.8]), [0, 1, 0]], // the same from the right
  left: [[0, 0, 1], [0, 1, 0]],
  right: [[0, 0, -1], [0, 1, 0]],
  top: [[0, 1, 0], [0, 0, 1]],
  back: [[-1, 0, 0], [0, 1, 0]],
  front: [[1, 0, 0], [0, 1, 0]],
};
const WIDTH = 1024, HEIGHT = 768, MARGIN = 16, SAMPLES = 2, BACKGROUND = .09;
// The parts that glow, as gun.frag's idle and hot plasma.
const GLOW = {6: PLASMA.idle, 7: PLASMA.hot};

// The screen's image is a canvas of the page, so a fixed one stands in for it: the
// size in gun.frag, up from the back, with a 30 as big as the page's.
const SCREEN = 9, IMAGE = [.7, .3], DIGIT = .03, LIT = [1, .776, .42], UNLIT = [.03, .09, .13];
function placeholder(height) {
  const text = '30', [w, h] = [text.length * LETTER[0] - 1, LETTER[1]];
  return ([, y, z], back) => {
    // From behind, the weapon's left is on the left.
    const right = -z, up = y - height;
    if (!back || Math.abs(right) > IMAGE[0] / 2 || Math.abs(up) > IMAGE[1] / 2) return;
    const x = Math.floor(right / DIGIT + w / 2), row = Math.floor(h / 2 - up / DIGIT);
    const lit = x >= 0 && x < w && row >= 0 && row < h && x % LETTER[0] < 5 && parseInt(FONT[text[Math.floor(x / LETTER[0])]][row], 32) >> 4 - x % LETTER[0] & 1;
    return lit ? LIT : UNLIT;
  };
}

const MARKED = 100, DIMMED = 200, MARK = {base: [1, .02, .42], metalness: 0, roughness: .6}, DIM = .25;
// A weapon's vertices with MARKED added to the material of those in the ranges and
// DIMMED to that of the others. ranges: [first, past the last].
export function markVertices({vertices, count, stride}, ranges) {
  const marked = vertices.slice(), add = (from, to, more) => { for (let i = from; i < to; i++) marked[i * stride + 6] = vertices[i * stride + 6] % 10 + more; };
  add(0, count, DIMMED);
  for (const [from, to] of ranges) add(from, to, MARKED);
  return marked;
}

// mesh: from previewWeapon(). finishes: as in assets/weapons/finishes.json. screen:
// the height of the screen's centre, for a placeholder on it. highlight: ranges of
// vertices to draw in one bright colour, with the rest dimmed.
function weaponLooks({mesh, finishes, screen, highlight}) {
  // The finishes are dark: the game's exposure lifts them about as much.
  const looks = Object.fromEntries(Object.entries(finishes).map(([id, {color, metalness, roughness}]) =>
    [id, {base: color.map(v => 2.5 * v * v), metalness, roughness}]));
  for (const [id, glow] of Object.entries(GLOW)) looks[id] = {glow};
  if (screen !== undefined) looks[SCREEN].image = placeholder(screen);
  // The tens digit of a vertex's material says how the part moves.
  if (!highlight) return {mesh, look: material => looks[material % 10]};
  const dim = colour => colour?.map(v => v * DIM);
  return {mesh: {...mesh, vertices: markVertices(mesh, highlight)}, look: material => {
    if (material < DIMMED) return MARK;
    const {base, glow, image} = looks[material - DIMMED];
    return {base: dim(base), metalness: 0, roughness: 1, glow: dim(glow), image: image && ((...at) => dim(image(...at)))};
  }};
}

export function weaponPicture(weapon, view) {
  const {mesh, look} = weaponLooks(weapon);
  return meshPicture(mesh, look, view);
}

const SHEET = 1536, GAP = 4; // the longest side of a sheet and the line between cells

// One picture of several: {weapon, view, name} each, as many in a row as gives the
// largest cells. group: how many belong together, and share the rows they need.
// pair: how many next to each other have one scale and one place.
export function weaponSheet(cells, group, pair = 1) {
  const size = columns => Math.floor(Math.min(SHEET / columns, SHEET / Math.ceil(cells.length / columns) * WIDTH / HEIGHT));
  const columns = cells.map((_, i) => i + 1).filter(n => n % pair === 0 && (n % group === 0 || group % n === 0))
    .reduce((best, n) => size(n) > size(best) ? n : best);
  const width = size(columns), height = Math.floor(width * HEIGHT / WIDTH), top = (LETTER[1] + 4) * ZOOM;
  const W = columns * width, rgb = new Uint8Array(W * Math.ceil(cells.length / columns) * height * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = VOID[i % 3];
  for (let first = 0; first < cells.length; first += pair) {
    const drawn = cells.slice(first, first + pair).map(({weapon, view}) => {
      const {mesh, look} = weaponLooks(weapon);
      return {flat: flatten(mesh, view), look};
    });
    const box = drawn.map(({flat}) => flat.box).reduce((a, b) => a.map((v, k) => k < 2 ? Math.min(v, b[k]) : Math.max(v, b[k])));
    const inner = [width - GAP, height - GAP], room = [inner[0] - 2 * MARGIN, inner[1] - top - MARGIN];
    const scale = Math.min(room[0] / (box[2] - box[0]), room[1] / (box[3] - box[1]));
    const corner = [MARGIN + (room[0] - (box[2] - box[0]) * scale) / 2, top + (room[1] - (box[3] - box[1]) * scale) / 2];
    drawn.forEach(({flat, look}, i) => {
      const cell = draw(flat, look, {box, scale, corner, width: inner[0], height: inner[1]});
      write(cell, inner[0], 2 * ZOOM, 2 * ZOOM, cells[first + i].name, [255, 255, 255]);
      const x = (first + i) % columns * width, y = Math.floor((first + i) / columns) * height;
      for (let row = 0; row < inner[1]; row++) rgb.set(cell.subarray(row * inner[0] * 3, (row + 1) * inner[0] * 3), ((y + row) * W + x) * 3);
    });
  }
  return png(W, rgb.length / W / 3, rgb);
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
export function enemyPicture(mesh, {size, sensor}, view) {
  const box = ([x, y, z], [w, l, h], colour) => {
    const corner = i => [y + (i & 1 ? l : -l) / 2, z + (i & 2 ? h : 0), -x + (i & 4 ? w : -w) / 2].map(cm => cm / 100);
    return [0, 1, 2, 3, 4, 5, 6, 7].flatMap(i => [1, 2, 4].filter(bit => !(i & bit)).map(bit => ({from: corner(i), to: corner(i | bit), colour})));
  };
  return partsPicture(mesh, view, [...box([0, 0, 0], size, BODY), ...box(sensor.at, sensor.size, SENSOR)]);
}

// A mesh from previewMesh(), with a lens half lit.
export const meshRecipePicture = ({vertices, count, stride}, view) =>
  partsPicture({vertices, stride, rows: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, count, .5, 0)}, view, []);

// Moving parts in place: 16 numbers in `rows` for each, as previewEnemy() has them.
function partsPicture({vertices, stride, rows}, view, lines) {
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
  return meshPicture({vertices: placed, count, stride: 7}, look, view, lines);
}

// A mesh without perspective, fitted to the picture. look(material) gives its base
// colour, metalness and roughness, or how it glows, or an image(place, back) that
// glows where it has a colour. lines: {from, to, colour}.
function meshPicture(mesh, look, view, lines) {
  const flat = flatten(mesh, view, lines), {box} = flat;
  const scale = Math.min((WIDTH - 2 * MARGIN) / (box[2] - box[0]), (HEIGHT - 2 * MARGIN) / (box[3] - box[1]));
  const [width, height] = [2, 3].map(k => Math.ceil((box[k] - box[k - 2]) * scale) + 2 * MARGIN);
  return png(width, height, draw(flat, look, {box, scale, corner: [MARGIN, MARGIN], width, height}));
}

// The mesh and the lines as they lie in the picture, and the box they fill there.
function flatten(mesh, view = 'angle', lines = []) {
  const {vertices, count, stride} = mesh;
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
  return {mesh, corner, drawn, ends, box};
}

// The pixels of a picture whose `corner` is where the top left of `box` goes.
function draw({mesh: {vertices, stride}, corner, drawn, ends}, look, {box, scale, corner: [left, top], width, height}) {
  const W = width * SAMPLES, H = height * SAMPLES, s = scale * SAMPLES;
  // First the nearest triangle at each sample and where in it, then the shading.
  const depth = new Float64Array(W * H).fill(-Infinity), nearest = new Int32Array(W * H).fill(-1);
  const second = new Float32Array(W * H), third = new Float32Array(W * H);
  const placeX = x => (x - box[0]) * s + left * SAMPLES, placeY = y => (box[3] - y) * s + top * SAMPLES;
  const screenX = c => placeX(corner[c]), screenY = c => placeY(corner[c + 1]);
  for (const t of drawn) {
    const ax = screenX(t), ay = screenY(t), bx = screenX(t + 6), by = screenY(t + 6), cx = screenX(t + 12), cy = screenY(t + 12);
    const az = corner[t + 2], bz = corner[t + 8], cz = corner[t + 14];
    cover(W, H, ax, ay, bx, by, cx, cy, (at, v, w) => {
      const z = az + v * (bz - az) + w * (cz - az);
      if (z <= depth[at]) return;
      depth[at] = z; nearest[at] = t; second[at] = v; third[at] = w;
    });
  }
  const big = new Uint8Array(W * H * 3).fill(255 * Math.sqrt(BACKGROUND));
  const looks = new Map();
  for (let at = 0; at < W * H; at++) {
    const t = nearest[at];
    if (t < 0) continue;
    const material = vertices[t / 6 * stride + 6], v = second[at], w = third[at], u = 1 - v - w;
    if (!looks.has(material)) looks.set(material, look(material));
    const {base, metalness, roughness, image} = looks.get(material);
    let {glow} = looks.get(material);
    if (image) {
      const mix = k => [0, 1, 2].reduce((sum, c) => sum + [u, v, w][c] * vertices[(t / 6 + c) * stride + k], 0);
      glow = image([0, 1, 2].map(mix), mix(3) < -.95);
    }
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
    const [ax, bx] = [a, b].map(p => placeX(p[0])), [ay, by] = [a, b].map(p => placeY(p[1]));
    const steps = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1));
    for (let i = 0; i <= steps; i++) {
      const f = i / steps, x = Math.floor(ax + f * (bx - ax)), y = Math.floor(ay + f * (by - ay)), z = a[2] + f * (b[2] - a[2]);
      for (let j = 0; j < SAMPLES ** 2; j++) {
        const at = (y + (j >> 1)) * W + x + (j & 1), share = z >= depth[at] - 1e-6 ? 1 : .3;
        for (let k = 0; k < 3; k++) big[at * 3 + k] += share * (colour[k] - big[at * 3 + k]);
      }
    }
  }
  return shrink(big, width, height);
}

// A flat colour for each material layer of src/core/structure.rs's records, and for
// the walls that the view from above cuts through.
const CUT = 'cut';
const PAINT = {
  0: [92, 104, 118], 1: [128, 146, 162], 2: [70, 74, 82], 3: [164, 106, 66], 4: [255, 240, 200], 5: [196, 142, 58], 7: [150, 226, 240],
  15: [130, 180, 190], 80: [144, 139, 128], 81: [96, 80, 66], 82: [230, 160, 30], 83: [206, 200, 176], 84: [206, 200, 176],
  9: [96, 214, 120], 11: [226, 60, 48], [CUT]: [222, 228, 234],
}, OTHER = [170, 120, 190];
const VOID = [16, 20, 26];
export const MARKS = {start: [110, 240, 120], door: [255, 170, 60], lift: [90, 200, 255]};
const ABOVE = 1400, ABOVE_SCALE = 100; // the longest side in pixels, and the most per metre
const STEP = .1; // metres
const INSIDE = [1200, 600], FOCAL = 1.43, NEAR = .05; // the game's focal length, over half the height
const SUN = unit([.35, -.5, .8]);

// Letters of 5 by 7 pixels: a digit in base 32 for each row, the top one first.
const FONT = {
  a: '00e1fhf', b: 'ggmphhu', c: '00egghe', d: '11djhhf', e: '00ehvge', f: '698s888', g: '00fhf1e',
  h: 'ggmphhh', i: '40c444e', j: '20622ic', k: 'ggikoki', l: 'c44444e', m: '00qllhh', n: '00mphhh',
  o: '00ehhhe', p: '00uhugg', q: '00djf11', r: '00mpggg', s: '00ege1u', t: '88s8896', u: '00hhhjd',
  v: '00hhha4', w: '00hhlla', x: '00ha4ah', y: '00hhf1e', z: '00v248v', 0: 'ehjlphe', 1: '4c4444e',
  2: 'eh1248v', 3: 'v2421he', 4: '26aiv22', 5: 'vgu11he', 6: '68guhhe', 7: 'v124888', 8: 'ehhehhe',
  9: 'ehhf12c', ' ': '0000000', '-': '000v000', '_': '000000v', '/': '01248g0',
};
const LETTER = [6, 7], ZOOM = 2;

function write(rgb, width, x, y, text, color) {
  const height = rgb.length / width / 3;
  const fill = (x0, y0, w, h, c) => {
    for (let j = Math.max(0, y0); j < Math.min(height, y0 + h); j++) for (let i = Math.max(0, x0); i < Math.min(width, x0 + w); i++) rgb.set(c, (j * width + i) * 3);
  };
  fill(x - ZOOM, y - ZOOM, (text.length * LETTER[0] + 1) * ZOOM, (LETTER[1] + 2) * ZOOM, VOID);
  [...text].forEach((letter, n) => [...FONT[letter]].forEach((row, j) => {
    for (let i = 0; i < 5; i++) if (parseInt(row, 32) >> 4 - i & 1) fill(x + (n * LETTER[0] + i) * ZOOM, y + j * ZOOM, ZOOM, ZOOM, color);
  }));
}

// Each name where it asks to be, or the next free place above or below it. taken:
// [left, top, right] of the lines of text and marks that are there already.
function writeNames(rgb, width, height, names, taken) {
  const line = (LETTER[1] + 3) * ZOOM;
  for (const {x, y, text, color} of names) {
    const w = text.length * LETTER[0] * ZOOM, left = Math.round(Math.max(ZOOM, Math.min(width - w - ZOOM, x)));
    const free = top => top >= ZOOM && top + line <= height && taken.every(([l, t, r]) => left >= r || left + w <= l || Math.abs(top - t) >= line);
    const wanted = Math.round(y - line / 2), tops = Array.from({length: 40}, (_, i) => wanted + (i & 1 ? 1 : -1) * Math.ceil(i / 2) * line);
    const top = tops.find(free) ?? wanted;
    taken.push([left, top, left + w + 2 * ZOOM]);
    write(rgb, width, left, top, text, color);
  }
}

// The part of a flat polygon where every plane's `normal · p >= offset`.
function clip(polygon, planes) {
  for (const [normal, offset] of planes) {
    const side = polygon.map(p => p[0] * normal[0] + p[1] * normal[1] + p[2] * normal[2] - offset);
    if (side.every(d => d >= 0)) continue;
    polygon = polygon.flatMap((p, i) => {
      const j = (i + 1) % polygon.length, q = polygon[j], cut = side[i] / (side[i] - side[j]);
      return [...side[i] >= 0 ? [p] : [], ...side[i] < 0 !== side[j] < 0 ? [p.map((v, k) => v + cut * (q[k] - v))] : []];
    });
    if (polygon.length < 3) return [];
  }
  return polygon;
}

// A mesh from previewMap() in flat colours, from straight above or from a point
// inside. Places are in metres, X east, Y north and Z up. Faces show only their
// front, as in the game, so a ceiling does not hide its room from above.
//   box: [x0, y0, z0, x1, y1, z1], to draw only what is in it
//   eye, turn: the point to look from and the quarter turns counterclockwise from
//     north. Without eye, from above, with
//   cuts: [x0, y0, x1, y1, z] of the walls' tops, which the mesh leaves out, and
//   rooms, marks: names with their places, a mark's `kind` one of MARKS
// Returns the picture and the vertices of the triangles in the box.
export function mapPicture({vertices, count, stride}, {box, eye, turn = 0, cuts = [], rooms = [], marks = []} = {}) {
  const [c, s] = [[1, 0], [0, 1], [-1, 0], [0, -1]][turn], ahead = [-s, c, 0];
  const planes = box ? [0, 1, 2].flatMap(k => [1, -1].map(sign => [[0, 1, 2].map(i => i === k ? sign : 0), sign * box[sign > 0 ? k : k + 3]])) : [];
  const faces = [];
  let drawn = 0;
  const add = (corners, layer) => {
    const [a, b, d] = corners, u = b.map((v, k) => v - a[k]), v = d.map((v, k) => v - a[k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const shape = clip(corners, planes);
    if (shape.length) drawn += 3;
    if (!(eye ? n[0] * (eye[0] - a[0]) + n[1] * (eye[1] - a[1]) + n[2] * (eye[2] - a[2]) > 0 : n[2] > 1e-9)) return;
    const seen = eye ? clip(shape, [[ahead, ahead[0] * eye[0] + ahead[1] * eye[1] + NEAR]]) : shape;
    const m = unit(n), light = .62 + .38 * (m[0] * SUN[0] + m[1] * SUN[1] + m[2] * SUN[2]);
    if (seen.length) faces.push({seen, color: (PAINT[layer] ?? OTHER).map(v => v * light)});
  };
  for (let t = 0; t < count; t += 3) {
    const corners = [t, t + 1, t + 2].map(i => [vertices[i * stride], -vertices[i * stride + 2], vertices[i * stride + 1]]);
    // The page numbers each lamp's diffuser from 16.
    const layer = vertices[t * stride + 8] % layout.LAYER_SPAN;
    add(corners, layer > 15 && layer < 80 ? 4 : layer);
  }
  const inMesh = drawn;
  for (const [x0, y0, x1, y1, top] of cuts) {
    const z = box ? Math.min(top, box[5]) : top;
    add([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], CUT);
  }

  // Where a point is in the picture, in pixels, and how near: more is nearer.
  let width, height, project;
  if (eye) {
    [width, height] = INSIDE;
    project = ([x, y, z]) => {
      const near = 1 / ((x - eye[0]) * ahead[0] + (y - eye[1]) * ahead[1]), scale = height / 2 * FOCAL * near;
      return [width / 2 + ((x - eye[0]) * c + (y - eye[1]) * s) * scale, height / 2 - (z - eye[2]) * scale, near];
    };
  } else {
    const all = box ? [box.slice(0, 2), box.slice(3, 5)] : faces.flatMap(({seen}) => seen);
    const [x0, y0, x1, y1] = [[Math.min, 0], [Math.min, 1], [Math.max, 0], [Math.max, 1]].map(([least, k]) => all.reduce((v, p) => least(v, p[k]), all[0][k]));
    const scale = Math.min(ABOVE_SCALE, (ABOVE - 2 * MARGIN) / Math.max(x1 - x0, y1 - y0));
    [width, height] = [x1 - x0, y1 - y0].map(v => Math.ceil(v * scale) + 2 * MARGIN);
    project = ([x, y, z]) => [(x - x0) * scale + MARGIN, (y1 - y) * scale + MARGIN, z];
  }
  const W = width * SAMPLES, H = height * SAMPLES, depth = new Float64Array(W * H).fill(-Infinity), big = new Uint8Array(W * H * 3);
  for (let at = 0; at < big.length; at++) big[at] = VOID[at % 3];
  for (const {seen, color} of faces) {
    const [a, ...rest] = seen.map(project).map(([x, y, near]) => [x * SAMPLES, y * SAMPLES, near]);
    for (let i = 1; i < rest.length; i++) {
      const b = rest[i - 1], d = rest[i];
      cover(W, H, a[0], a[1], b[0], b[1], d[0], d[1], (at, v, w) => {
        const near = a[2] + v * (b[2] - a[2]) + w * (d[2] - a[2]);
        if (near <= depth[at]) return;
        depth[at] = near;
        for (let k = 0; k < 3; k++) big[at * 3 + k] = color[k];
      });
    }
  }
  // From above every top has the same colour: a dark line at its foot shows a step.
  if (!eye) for (let at = 0; at < W * H; at++) {
    const x = at % W, higher = (there, inside) => inside && depth[there] > depth[at] + STEP;
    if (higher(at - 1, x > 0) || higher(at + 1, x < W - 1) || higher(at - W, at >= W) || higher(at + W, at < W * (H - 1)))
      for (let k = 0; k < 3; k++) big[at * 3 + k] *= .4;
  }
  const rgb = shrink(big, width, height);
  if (!eye) {
    const taken = [];
    const names = marks.map(({kind, text, at}) => {
      const [x, y] = project([...at, 0]), color = MARKS[kind];
      for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) {
        const px = Math.round(x) + i, py = Math.round(y) + j;
        if (px >= 0 && px < width && py >= 0 && py < height) rgb.set(Math.max(Math.abs(i), Math.abs(j)) > 4 ? VOID : color, (py * width + px) * 3);
      }
      taken.push([x - 6, Math.round(y) - 10, x + 7]);
      return {x: x + 12, y, text, color};
    });
    names.push(...rooms.map(({text, at}) => {
      const [x, y] = project([...at, 0]);
      return {x: x - text.length * LETTER[0] * ZOOM / 2, y, text, color: [255, 255, 255]};
    }));
    writeNames(rgb, width, height, names, taken);
  }
  return {picture: png(width, height, rgb), drawn: inMesh};
}
