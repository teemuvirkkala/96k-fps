// Pictures of weapons, drawn by tools/picture.mjs with the finishes of the recipes.
import {PLASMA} from './glsl.mjs';
import {FONT, HEIGHT, LETTER, MARGIN, VOID, WIDTH, ZOOM, draw, flatten, meshPicture, png, write} from './picture.mjs';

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

// One picture of several: {weapon, view, name} each, or no weapon to leave a cell empty, as many in a row as gives the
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
      if (!weapon) return;
      const {mesh, look} = weaponLooks(weapon);
      return {flat: flatten(mesh, view), look};
    });
    const box = drawn.filter(Boolean).map(({flat}) => flat.box).reduce((a, b) => a.map((v, k) => k < 2 ? Math.min(v, b[k]) : Math.max(v, b[k])));
    const inner = [width - GAP, height - GAP], room = [inner[0] - 2 * MARGIN, inner[1] - top - MARGIN];
    const scale = Math.min(room[0] / (box[2] - box[0]), room[1] / (box[3] - box[1]));
    const corner = [MARGIN + (room[0] - (box[2] - box[0]) * scale) / 2, top + (room[1] - (box[3] - box[1]) * scale) / 2];
    drawn.forEach((one, i) => {
      const cell = one ? draw(one.flat, one.look, {box, scale, corner, width: inner[0], height: inner[1]}) : new Uint8Array(inner[0] * inner[1] * 3);
      write(cell, inner[0], 2 * ZOOM, 2 * ZOOM, cells[first + i].name, [255, 255, 255]);
      const x = (first + i) % columns * width, y = Math.floor((first + i) / columns) * height;
      for (let row = 0; row < inner[1]; row++) rgb.set(cell.subarray(row * inner[0] * 3, (row + 1) * inner[0] * 3), ((y + row) * W + x) * 3);
    });
  }
  return png(W, rgb.length / W / 3, rgb);
}
