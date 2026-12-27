// Pictures of maps, drawn by tools/picture.mjs from above or from inside a room.
import {layout} from './capture.mjs';
import {LETTER, MARGIN, SAMPLES, VOID, ZOOM, cover, png, shrink, unit, write} from './picture.mjs';

// A flat colour for each material layer of src/modules/environment/structure.rs's records, and for
// the walls that the view from above cuts through.
const CUT = 'cut';
const PAINT = {
  0: [92, 104, 118], 1: [128, 146, 162], 2: [70, 74, 82], 3: [164, 106, 66], 4: [255, 240, 200], 5: [196, 142, 58], 7: [150, 226, 240],
  80: [144, 139, 128], 81: [96, 80, 66], 82: [230, 160, 30], 83: [206, 200, 176], 84: [206, 200, 176],
  9: [96, 214, 120], 11: [226, 60, 48], [CUT]: [222, 228, 234],
}, OTHER = [170, 120, 190], GLASS = 15; // a window's glass, left out to show the room behind it
export const MARKS = {start: [110, 240, 120], door: [255, 170, 60], lift: [90, 200, 255]};
const ABOVE = 1400, ABOVE_SCALE = 100; // the longest side in pixels, and the most per metre
const STEP = .1; // metres
const INSIDE = [1200, 600], FOCAL = 1.43, NEAR = .05; // the game's focal length, over half the height
const SUN = unit([.35, -.5, .8]);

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
//   frame: [x0, y0, x1, y1] to show from above, where it would else be all of it
// Returns the picture, its frame and the vertices of the triangles in the box.
export function mapPicture({vertices, count, stride}, {box, eye, turn = 0, cuts = [], rooms = [], marks = [], frame} = {}) {
  const [c, s] = [[1, 0], [0, 1], [-1, 0], [0, -1]][turn], ahead = [-s, c, 0];
  const planes = box ? [0, 1, 2].flatMap(k => [1, -1].map(sign => [[0, 1, 2].map(i => i === k ? sign : 0), sign * box[sign > 0 ? k : k + 3]])) : [];
  const faces = [];
  let drawn = 0;
  const add = (corners, layer) => {
    if (layer === GLASS) return;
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
    frame ??= [[Math.min, 0], [Math.min, 1], [Math.max, 0], [Math.max, 1]].map(([least, k]) => all.reduce((v, p) => least(v, p[k]), all[0][k]));
    const [x0, y0, x1, y1] = frame;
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
  return {picture: png(width, height, rgb), frame, drawn: inMesh};
}
