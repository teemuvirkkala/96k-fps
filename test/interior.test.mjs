import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {inflateRawSync} from 'node:zlib';
import {readLayout} from '../tools/layout.mjs';

// The interior page, dist/interior/index.html (`npm run build:interior`): one furnished room whose
// light its module traces. `npm run test:page` builds it first, and test/boundary.test.mjs
// builds it from its own files alone. Here the room is measured, walked and lit.
const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
const json = (path) => JSON.parse(read(path));
const html = read('dist/interior/index.html'), names = json('target/interior/exports.json');
const mark = '<plaintext style=display:none>', payload = html.subarray(html.indexOf(mark) + mark.length);
const raw = inflateRawSync(payload), length = raw.readUIntLE(0, 3);
const js = raw.toString('utf8', 3, 3 + length), wasm = raw.subarray(3 + length);
const L = readLayout(read('src/layout.rs').toString());
const PANES = 30, FORWARD = 4, BACK = 8, RADIUS = .35, EYE = 1.65, STEP = L.LIGHT_FOUND;
const near = (a, b, what, by = .002) => assert.ok(Math.abs(a - b) <= by, `${what ?? 'at'} ${a}, not ${b}`);

const module = new WebAssembly.Module(wasm);
function start() {
  const page = new WebAssembly.Instance(module).exports;
  const e = Object.fromEntries(Object.entries(names).map(([name, short]) => [name, page[short]])), count = e.init();
  const floats = (at, n) => new Float32Array(e.memory.buffer, e.ptr(at), n);
  return {e, count, floats, bytes: (at, n) => new Uint8Array(e.memory.buffer, e.ptr(at), n)};
}

// Every corner of a triangle, in metres with Z up: where, which way it looks, where in the atlas, and its material.
function corners({count, floats}) {
  const v = floats(L.PTR_VERTICES, count * L.VERTEX_STRIDE);
  return Array.from({length: count}, (_, i) => {
    const [x, y, z, nx, ny, nz, s, t, mat] = v.subarray(i * L.VERTEX_STRIDE);
    return {p: [x, -z, y], n: [nx, -nz, ny], at: [s, t], mat};
  });
}
const span = (all) => [0, 1, 2].map((i) => all.reduce(([lo, hi], {p}) => [Math.min(lo, p[i]), Math.max(hi, p[i])], [Infinity, -Infinity]));
const spans = (all, expected, what, by) => span(all).forEach((ends, i) => ends.forEach((end, k) => near(end, expected[i][k], what, by)));

test('the room is 4 by 5 metres and 2.6 tall, with a window of 2 by 1.8 half a metre up', () => {
  const all = corners(start()), of = (...mats) => all.filter(({mat}) => mats.includes(mat));
  spans(of(L.MAT_FLOOR), [[-2, 2], [-2.5, 2.5], [0, 0]], 'the floor');
  spans(of(L.MAT_CEILING), [[-2, 2], [-2.5, 2.5], [2.6, 2.6]], 'the ceiling');
  spans(of(L.MAT_OUTSIDE), [[-1, 1], [2.745, 2.745], [.5, 2.3]], 'the window');
  // The opening goes through the wall, and the wall is whole around it.
  spans(of(L.MAT_WALL).filter(({p}) => p[1] > 2.51), [[-1, 1], [2.8, 2.8], [.5, 2.3]], 'the opening');
  const table = of(L.MAT_TABLE, L.MAT_TABLE_UP, L.MAT_TABLE_ACROSS);
  spans(table, [[-.45, .45], [-.9, .9], [0, .75]], 'the table');
  // The one lamp hangs from the ceiling over the middle of the table.
  const bulb = span(of(L.MAT_BULB)), cable = span(of(L.MAT_CABLE));
  near((bulb[0][0] + bulb[0][1]) / 2, 0);
  near((bulb[1][0] + bulb[1][1]) / 2, 0);
  assert.ok(bulb[2][0] > 1.4 && cable[2][1] > 2.55 && cable[2][0] > bulb[2][1]);
});

test('the window has a single pane outside and an insulated glass of two inside, in sashes of their own', () => {
  const all = corners(start()), of = (mat) => all.filter((c) => c.mat == mat), panes = of(L.MAT_PANE);
  // The last of the mesh, the farthest first, as page.js blends them.
  const last = all.slice(-30).map(({p}) => p[1]);
  assert.deepEqual(last, [...last].sort((a, b) => b - a));
  const depths = [...new Set(last)];
  assert.equal(depths.length, 3);
  const [outer, middle, inner] = depths;
  assert.ok(middle - inner > .015 && middle - inner < .025 && outer - middle > .08, `${depths}`);
  assert.ok(all.slice(-30, -24).every(({mat}) => mat == L.MAT_OUTSIDE) && panes.length == 24);
  // The bars keep the two apart, and show at the edges of the glass alone.
  const bars = of(L.MAT_SPACER);
  assert.ok(bars.every(({p}) => p[1] > inner && p[1] < middle));
  for (const side of [-1, 1]) {
    const [x, , z] = span(bars.filter(({p}) => p[0] * side > 0)), [wide, , tall] = span(panes.filter(({p}) => p[0] * side > 0));
    assert.ok(x[0] >= wide[0] - .015 && x[1] <= wide[1] + .015 && z[0] >= tall[0] && z[1] <= tall[1]);
  }
});

test('a glass star lies on the table, clear of its edge', () => {
  const star = corners(start()).filter(({mat}) => mat == L.MAT_STAR), top = .75;
  spans(star, [[L.STAR_X - L.STAR_LONG, L.STAR_X + L.STAR_LONG], [L.STAR_Y - L.STAR_LONG, L.STAR_Y + L.STAR_LONG], [top, top + L.STAR_RIM + L.STAR_HIGH]], 'the star');
  assert.ok(L.STAR_X - L.STAR_LONG > -.444 && L.STAR_Y + L.STAR_LONG < .894);
  // Its sides look outwards, or a ray would miss them.
  for (const {p, n} of star) assert.ok((p[0] - L.STAR_X) * n[0] + (p[1] - L.STAR_Y) * n[1] + (p[2] - top) * n[2] > 0);
});

test('the star bends the sun onto the table and colours it, green towards the window', () => {
  const {e, floats} = start(), side = L.CAST_SIDE;
  e.cast();
  const texels = floats(L.PTR_CAST, 4 * side * side);
  assert.ok(texels.every((x) => Number.isFinite(x) && x >= 0));
  // The light at a place that is x to the right of the star's middle and y towards the window.
  const at = (x, y) => {
    const [i, j] = [x / L.CAST_WIDE + .5, (y + L.STAR_Y - L.CAST_Y) / L.CAST_WIDE + .5].map((u) => Math.floor(u * side));
    return [...texels.subarray(4 * (j * side + i), 4 * (j * side + i) + 4)];
  };
  const mean = (x, y, r = 3) => [0, 1, 2, 3].map((k) => {
    let sum = 0;
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) sum += at(x + .002 * i, y + .002 * j)[k];
    return sum / (2 * r + 1) ** 2;
  });
  // Beside it the sun is bare.
  assert.deepEqual(at(-.1, .13), [1, 1, 1, 1]);
  const [r, g, b] = mean(0, .09), [r2, g2, b2] = mean(-.1, 0);
  assert.ok(g > 1.5 * r && g > 1.3 * b, `green under the point at the window: ${[r, g, b]}`);
  assert.ok(r2 > 1.5 * b2 && g2 > 1.5 * b2, `yellow under the left one: ${[r2, g2, b2]}`);
  // Glass takes light away. It makes a place brighter only where it brings light together.
  const sum = (k) => texels.reduce((s, x, i) => s + (i % 4 == k ? x : 0), 0);
  for (const k of [0, 1, 2]) assert.ok(sum(k) < sum(3) * 1.05, `${sum(k)} of ${sum(3)}`);
});

test('the curtains hang in front of the window, cover a part of it and touch nothing', () => {
  const cloth = corners(start()).filter(({mat}) => mat == L.MAT_CURTAIN), [x, y, z] = span(cloth);
  assert.ok(x[0] < -1 && x[1] > 1 && y[0] > 2.2 && y[1] < 2.45 && z[0] > 0 && z[0] < .5 && z[1] > 2.3 && z[1] < 2.6, JSON.stringify([x, y, z]));
  const inner = [Math.max(...cloth.map(({p}) => p[0]).filter((x) => x < 0)), Math.min(...cloth.map(({p}) => p[0]).filter((x) => x > 0))];
  const open = (inner[1] - inner[0]) / 2;
  assert.ok(open > .25 && open < .6, `${open} of the window is bare`);
});

// Everything outside is on the page's far side of the pane, in metres with Z up from the room's floor.
test('a pier on piles leads from the shore out to sea, over the highest wave', () => {
  const room = start(), n = room.count, more = room.e.pier(), all = corners({...room, count: n + more}).slice(n);
  assert.ok(more > 1e4 && more % 3 == 0);
  // Its own axes: across it, and out along it.
  const at = all.map(({p, mat}) => {
    const x = p[0] - L.PIER_X, y = p[1] + L.PIER_Z;
    return {mat, z: p[2], across: x * L.PIER_COS - y * L.PIER_SIN, out: x * L.PIER_SIN + y * L.PIER_COS};
  });
  near(L.PIER_SIN ** 2 + L.PIER_COS ** 2, 1, 'the turn', 1e-4);
  const ends = (list, key) => [Math.min(...list.map((c) => c[key])), Math.max(...list.map((c) => c[key]))], of = (...mats) => at.filter(({mat}) => mats.includes(mat));
  const deck = of(L.MAT_DECK), way = deck.filter(({out}) => out < L.PIER_LONG - 1);
  near(ends(deck, 'z')[1], L.PIER_DECK, 'the deck');
  near(ends(deck, 'out')[1], L.PIER_LONG + 2 * L.PIER_HEAD, 'its end');
  ends(way, 'across').forEach((x, i) => near(x, [-L.PIER_HALF, L.PIER_HALF][i], 'its side'));
  // Nothing of it but piles and their braces reaches down to where a wave can.
  assert.ok(ends(at.filter(({mat}) => mat != L.MAT_PILE && mat != L.MAT_TIMBER), 'z')[0] > L.SEA_LEVEL + 2.5);
  assert.ok(ends(of(L.MAT_PILE), 'z')[0] < L.SEA_LEVEL - 4);
  // Its end is a bare platform: nothing on it is taller than the railing and the ropes' posts.
  assert.ok(ends(at.filter(({out}) => out > L.PIER_LONG), 'z')[1] < L.PIER_DECK + 1.2);
  assert.ok(all.every(({p, n}) => p[1] > 2.8 && Math.abs(Math.hypot(...n) - 1) < .01), 'nothing of it is in the house');
});

test('rocks lie on the shore, clear of the house and the pier, and grass grows between them', () => {
  const {e, floats} = start();
  e.shore();
  const LISTS = L.STONE_SHAPES * L.STONE_DETAILS, lists = floats(L.PTR_LISTS, LISTS + 2), sum = (list) => list.reduce((a, b) => a + b, 0);
  const count = sum(lists.subarray(0, LISTS)), blades = sum(lists.subarray(LISTS)), rows = (at, n) => Array.from({length: n}, (_, i) => floats(at, 8 * n).subarray(8 * i, 8 * i + 8));
  const stones = rows(L.PTR_STONES, count), tufts = rows(L.PTR_TUFTS, blades);
  assert.ok(count > 1500 && count < 4000 && blades > 8000 && blades < 24000, `${count} rocks and ${blades} tufts`);
  // How a shape goes: a closed ball without spikes, whose directions look outwards.
  const points = 6 * (L.STONE_CELLS + 1) ** 2, shapes = floats(L.PTR_SHAPES, 7 * points * L.STONE_SHAPES);
  for (let i = 0; i < shapes.length; i += 7) {
    const [x, y, z, a, b, c, open] = shapes.subarray(i), far = Math.hypot(x, y, z);
    assert.ok(far > .4 && far < 1.2 && Math.abs(Math.hypot(a, b, c) - 1) < .01 && (x * a + y * b + z * c) / far > .2 && open > .2 && open <= 1, `point ${i / 7}`);
  }
  const pier = (x, z) => [(x - L.PIER_X) * L.PIER_COS + (z - L.PIER_Z) * L.PIER_SIN, (x - L.PIER_X) * L.PIER_SIN - (z - L.PIER_Z) * L.PIER_COS];
  for (const [x, y, z, size, ...turn] of stones) {
    near(Math.hypot(...turn), 1, 'a turn', .001);
    assert.ok(-z - 1.2 * size > 2.8, 'none is in the house');
    const [across, out] = pier(x, z);
    if (Math.abs(across) < L.PIER_HALF && out > 0) assert.ok(y + .8 * size < L.PIER_DECK, 'none comes through the deck');
  }
  // Small stones and boulders.
  const sizes = stones.map((s) => s[3]);
  assert.ok(Math.min(...sizes) < .3 && Math.max(...sizes) > 1.2);
  for (const [x, y, z, , , , tall, dry] of tufts) {
    const [across, out] = pier(x, z);
    assert.ok(-z > 2.8 && y > L.SEA_LEVEL + 2.5 && tall > .05 && tall < .6 && dry >= 0 && dry <= 1 && (Math.abs(across) > L.PIER_HALF || out < 0));
  }
  // The same shore every time.
  const again = start();
  again.e.shore();
  assert.deepEqual(again.floats(L.PTR_STONES, 8 * count), floats(L.PTR_STONES, 8 * count));
  assert.deepEqual(again.floats(L.PTR_TUFTS, 8 * blades), floats(L.PTR_TUFTS, 8 * blades));
});

test('the waves are 1 to 5 metres high, of every size between, and stand still while the page is paused', () => {
  const {e, floats} = start(), B = floats(L.PTR_SEA, 4 * L.SWELLS);
  // How high the sea stands over a place, as outside.vert adds it up.
  const high = ([x, z]) => { let y = 0; for (let i = 0; i < B.length; i += 4) y += B[i + 2] * Math.sin(B[i] * x + B[i + 1] * z + B[i + 3]); return y; };
  const places = Array.from({length: 24}, (_, i) => ({at: [i % 6 * 37 - 90, -30 - 40 * (i / 6 | 0)], from: NaN, top: 0, low: 0, waves: []}));
  let now = 0;
  // Ten minutes. A wave is from one rise through the calm sea's height to the next.
  while (now < 6e5) {
    e.frame(now += 200, 1);
    for (const place of places) {
      const y = high(place.at);
      if (place.from < 0 && y >= 0) {
        place.waves.push(place.top - place.low);
        place.top = place.low = 0;
      }
      place.top = Math.max(place.top, y);
      place.low = Math.min(place.low, y);
      place.from = y;
    }
  }
  // The first of each place began before the clock did.
  const waves = places.flatMap(({waves}) => waves.slice(1)), share = (from, to) => waves.filter((h) => h >= from && h < to).length / waves.length;
  assert.ok(waves.length > 1500 && Math.max(...waves) <= 5, `${waves.length} waves up to ${Math.max(...waves)}`);
  assert.ok(share(1, 5) > .99, `${share(1, 5)} of them are 1 to 5 m`);
  for (const [from, to, least] of [[1, 2, .1], [2, 3, .25], [3, 4, .25], [4, 5, .02]]) assert.ok(share(from, to) > least, `${share(from, to)} of them are ${from} to ${to} m`);
  // Whatever the phases, all of them together never make a higher one.
  const half = B.filter((_, i) => i % 4 == 2);
  assert.ok(2 * half.reduce((a, b) => a + b) <= 5.001);
  const seconds = floats(L.PTR_FRAME, L.FRAME_EYE_START + 4).subarray(L.FRAME_EYE_START + 3), before = [...B, ...seconds];
  near(seconds[0], 600, 'the seconds', .3);
  e.pause(now);
  e.frame(now += 5000, 1);
  assert.deepEqual([...B, ...seconds], before);
  e.resume(now);
  e.frame(now += 100, 1);
  assert.notDeepEqual([...B, ...seconds], before);
});

test('the player walks at an indoor pace and stops at the walls and at the table', () => {
  const {e, floats} = start(), feet = () => { const [x, y, z] = floats(L.PTR_FRAME, L.FRAME_EYE_START + 3).subarray(L.FRAME_EYE_START); return [x, -z, y - EYE]; };
  let now = 0;
  const walk = (keys, seconds) => {
    e.walk(keys, 0, 0, now);
    for (const end = now + 1000 * seconds; now < end;) e.frame(now += 50, 1);
    e.walk(0, 0, 0, now);
    e.frame(now += 50, 1);
    return feet();
  };
  e.frame(0, 1);
  const from = walk(0, .5);
  near(from[2], 0, 'the floor', 1e-5);
  assert.ok(Math.abs(from[0]) < 2 - RADIUS && Math.abs(from[1]) < 2.5 - RADIUS && Math.abs(from[0]) > .45 + RADIUS);
  // Turn to look along +Y, past the table to the curtains.
  e.look(-.34, 0, now);
  const beside = walk(FORWARD, 1);
  near(Math.hypot(beside[0] - from[0], beside[1] - from[1]), 2.2, 'a second', .02);
  near(walk(FORWARD, 3)[1], 2.44 - RADIUS, 'the curtains');
  near(walk(BACK, 4)[1], -2.5 + RADIUS, 'the wall behind');
  // From beside the table straight at it.
  walk(FORWARD, 1);
  e.look(Math.PI / 2, 0, now);
  near(walk(FORWARD, 2)[0], -.45 - RADIUS, 'the table');
  near(walk(BACK, 2)[0], -2 + RADIUS, 'the wall');
});

// The sun and two passes, as rays.js does them, with the points shared out as `share` says.
function lit(share) {
  const room = start(), {e, floats, bytes} = room, n = e.points(), cuts = share.map((part) => e.row(part * n | 0));
  assert.deepEqual([cuts[0], cuts.at(-1)], [0, n]);
  const parts = cuts.slice(1).map((to, i) => [cuts[i], to]).reverse();
  for (const [from, to] of parts) e.sun(from, to);
  e.dawn();
  for (let pass = 1; pass <= 2; pass++) {
    for (const [from, to] of parts) e.trace(pass, from, to);
    e.settle(pass);
  }
  const rows = e.rows(), fine = L.LIGHT_SIDE * L.LIGHT_FINE;
  const light = floats(L.PTR_LIT, 4 * L.LIGHT_SIDE * rows), sun = bytes(L.PTR_SUNLIT, 2 * fine * rows * L.LIGHT_FINE);
  // What an atlas has where the shader looks it up, for a corner of the mesh.
  const at = (list, wide, stride) => ([s, t]) => {
    const k = wide / L.LIGHT_SIDE, i = Math.floor(s * wide) + wide * Math.floor(t * rows * k);
    return [...list.subarray(i * stride, (i + 1) * stride)];
  };
  return {...room, n, light, sun, rows, lightAt: at(light, L.LIGHT_SIDE, 4), sunAt: at(sun, fine, 2)};
}

let whole;
test('the light does not depend on how the workers share it', () => {
  whole = lit([0, 1]);
  const shared = lit([0, .13, .4, .77, 1]), {n} = whole;
  assert.ok(n > 1e5 && n <= L.LIGHT_SIDE * whole.rows && whole.rows <= L.LIGHT_SIDE);
  for (const [at, size] of [[L.PTR_FOUND, 4 * STEP * n], [L.PTR_LIGHT, 12 * n], [L.PTR_SUNLIT, whole.sun.length]])
    assert.ok(Buffer.compare(whole.bytes(at, size), shared.bytes(at, size)) == 0, `list ${at}`);
});

test('the sun comes through the window and, red, through the curtains', () => {
  const {light, sun, lightAt, sunAt} = whole;
  assert.ok(light.every(Number.isFinite) && light.every((x, i) => i % 4 == 3 || x >= 0));
  // Sunlit points of the floor: bare ones between the curtains, and ones behind the cloth.
  const all = corners(whole), floor = all.filter(({mat}) => mat == L.MAT_FLOOR);
  const corner = (x, y) => floor.find(({p}) => p[0] == x && p[1] == y).at, a = corner(-2, -2.5), b = corner(2, -2.5), c = corner(-2, 2.5);
  const seen = {bare: 0, cloth: 0, dark: 0, far: 0}, N = 160;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const at = [0, 1].map((k) => a[k] + (b[k] - a[k]) * i / N + (c[k] - a[k]) * j / N), [bare, cloth] = sunAt(at);
    if (bare > 200) seen.bare++;
    else if (cloth > 200) seen.cloth++;
    else if (!bare && !cloth) seen.dark++;
    // The sun is high: it never gets to the back of the room.
    if (bare && 5 * j / N < 1) seen.far++;
  }
  const share = Object.fromEntries(Object.entries(seen).map(([name, n]) => [name, n / (N + 1) ** 2]));
  assert.ok(share.bare > .02 && share.bare < .3 && share.cloth > .02 && share.dark > .4 && !share.far, JSON.stringify(share));
  assert.ok(sun.some((x) => x > 0 && x < 255), 'soft edges');
  // Both curtains glow red.
  const glow = [0, 0, 0], cloth = all.filter(({mat, n}) => mat == L.MAT_CURTAIN && n[1] < 0);
  for (const {at} of cloth) lightAt(at).slice(0, 3).forEach((x, i) => { glow[i] += x / cloth.length; });
  assert.ok(glow[0] > .02 && glow[0] > 8 * glow[1] && glow[0] > 8 * glow[2], `${glow}`);
  // All of the room gets some light, also away from the window and the lamp.
  for (const x of [-1.5, 1.5]) assert.ok(lightAt([0, 1].map((k) => a[k] + (b[k] - a[k]) * (x + 2) / 4 + (c[k] - a[k]) * .1)).slice(0, 3).every((v) => v > .01));
});

test('the boards and the tile are the same in strips and do not repeat a row', () => {
  const {e, bytes} = start(), size = 4 * L.WOOD_LONG * 8, strip = (...job) => (e.paint(...job), Buffer.from(bytes(L.PTR_TEXTURE, size)));
  const boards = strip(0, L.WOOD_LONG, 640, 648);
  assert.deepEqual(strip(0, L.WOOD_LONG, 644, 648).subarray(0, size / 2), boards.subarray(size / 2));
  assert.notDeepEqual(boards.subarray(0, 4 * L.WOOD_LONG), boards.subarray(4 * L.WOOD_LONG, 8 * L.WOOD_LONG));
  // Wood is brown.
  const mean = [0, 1, 2].map((k) => boards.reduce((sum, x, i) => sum + (i % 4 == k ? x : 0), 0));
  assert.ok(mean[0] > mean[1] && mean[1] > mean[2]);
  assert.ok(new Set(strip(1, L.WOOD_LONG / 2, 0, 8).subarray(0, 2 * L.WOOD_LONG)).size > 8);
  // The smaller boards are means of these, and the larger ones show the same wood.
  const small = strip(0, L.WOOD_LONG / 2, 320, 324), large = strip(0, L.WOOD_MOST, 1280, 1296);
  for (const x of [0, 77, L.WOOD_LONG / 2 - 1]) for (let k = 0; k < 4; k++) {
    const at = 4 * 2 * x + k, down = 4 * L.WOOD_LONG;
    near(small[4 * x + k], (boards[at] + boards[at + 4] + boards[at + down] + boards[at + down + 4]) / 4, 'a mean', 1);
  }
  const red = (row, n) => row.subarray(0, 4 * n).reduce((sum, x, i) => sum + (i % 4 ? 0 : x), 0) / n;
  near(red(large, 2 * L.WOOD_LONG), red(boards, L.WOOD_LONG), 'the red', 6);
});

// As much of an element as the options need.
class Element {
  children = [];
  open = false;
  constructor(tag) { this.tag = tag; }
  appendChild(node) { return this.children.push(node), node.parentNode = this, node; }
  setAttribute(name, value) { this[name] = value; }
  get options() { return this.children; }
  get value() { return this.chosen ?? this.textContent; }
  set value(value) { this.chosen = '' + value; }
  showModal() { this.open = true; }
  close() { this.open = false, this.onclose(); }
}

// Runs the page's own script in a browser of stand-ins: a canvas, a WebGL that notes every call,
// and workers that run where they are made and answer a moment later. localStorage.interior holds `saved`.
async function open({saved, passed = 4} = {}) {
  const calls = [], frames = [], elements = {h: {textContent: 'loading'}, d: {}}, workers = [];
  let now = 0;
  const gl = new Proxy({getProgramParameter: () => true, getShaderParameter: () => true, getUniformLocation: (_, name) => name, checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
    getInternalformatParameter: () => [4], getError: () => 0, getParameter: (name) => name == 'MAX_TEXTURE_SIZE' ? 4096 : 8, getExtension: (name) => /timer/.test(name) ? null : {}},
  {get: (o, k) => /^[A-Z]/.test(k) ? /^TEXTURE\d/.test(k) ? +k.slice(7) : k : (...args) => (calls.push([k, ...args]), o[k] ? o[k](...args) : {})});
  const canvas = {clientWidth: 800, clientHeight: 400, setPointerCapture() {}, getContext: () => gl};
  const body = new Element('body'), localStorage = saved ? {interior: saved} : {};
  const document = {querySelector: () => canvas, getElementById: (id) => elements[id], createElement: (tag) => new Element(tag), body, hidden: false};
  const sources = new Map();
  class Worker {
    constructor(url) {
      const self = {postMessage: (data) => setTimeout(() => this.onmessage({data}))};
      runInNewContext(sources.get(url), {self, WebAssembly, Uint8Array});
      this.postMessage = (data) => setTimeout(() => this.stopped || self.onmessage({data}));
      workers.push(this);
    }
    terminate() { this.stopped = true; }
  }
  const page = {document, W: wasm, WebAssembly, Float32Array, Uint8Array, Worker, setTimeout, localStorage, innerWidth: 800, devicePixelRatio: 3,
    Blob: class { constructor(parts) { this.text = parts.join(''); } }, matchMedia: () => ({matches: false}), location: {hash: ''},
    URL: {createObjectURL: (blob) => (sources.set('blob:' + sources.size, blob.text), 'blob:' + (sources.size - 1)), revokeObjectURL() {}},
    navigator: {maxTouchPoints: 0, hardwareConcurrency: 2}, performance: {now: () => now}, requestAnimationFrame: (loop) => frames.push(loop)};
  page.window = page;
  runInNewContext(js, page);
  const play = (ms) => { for (const end = now + ms; now < end;) now += 50, frames.splice(0).forEach((loop) => loop(now)); };
  const passes = () => calls.filter(([name, , , , , w, , , type]) => name == 'texSubImage2D' && type == 'FLOAT' && w == L.LIGHT_SIDE).length / 2;
  // Until the first picture, which comes after the fourth pass, or for as long as a test needs.
  for (const end = Date.now() + 60000; (passes() < passed || !body.children.length) && Date.now() < end;) await new Promise((done) => setTimeout(done, 20));
  assert.ok(passes() >= passed, elements.h.textContent);
  const [corner, dialog] = body.children.slice(-2), [long, full, mirror] = dialog.children.map(({children}) => children[0]);
  return {calls, elements, play, page, canvas, localStorage, corner, dialog, long, full, mirror, close: dialog.children.at(-1), stop: () => workers.forEach((worker) => worker.terminate())};
}

test('the page traces in workers, mirrors the room and shows the frame rate and times', async () => {
  const {calls, elements, play, page, stop} = await open();
  try {
    assert.match(elements.d.textContent, /^WASD to walk.*corner for options$/);
    assert.equal(elements.h.textContent, 'loading');
    play(100);
    calls.length = 0;
    play(50);
    // The mirror of the floor, that of the table, the ripples in two sizes, the room but for its panes, the pier,
    // rocks and grass list by list, the ground, the sea and the sky, the panes, then the lens in five passes.
    const all = calls.filter(([name]) => /^draw(Arrays|Elements)/.test(name)), draws = all.filter(([name]) => !/Instanced/.test(name)), sizes = draws.map(([name, , a, b]) => name == 'drawArrays' ? b : a);
    const room = sizes[0], grid = 6 * (L.GRID_ACROSS - 1) * (L.GRID_OUT - 1), pier = sizes[5];
    assert.ok(room > 1e4 && pier > 1e4);
    assert.deepEqual(sizes, [room, room, 3, 3, room - PANES, pier, grid, grid, 3, PANES, 3, 3, 3, 3, 3]);
    assert.deepEqual([draws[5], draws[9]].map(([, , first]) => first), [room, room - PANES]);
    const lists = all.slice(6, -9), tufts = lists.slice(-2).map((list) => list.at(-1));
    assert.ok(lists.length > 4 && lists.length <= L.STONE_SHAPES * L.STONE_DETAILS + 2 && lists.every(([name, , size, , , n]) => /Instanced/.test(name) && size > 0 && n > 0));
    assert.ok(tufts[0] > 2000 && tufts[1] > 5000);
    // The room comes first in depth, wherever the outside is.
    assert.deepEqual(calls.filter(([name]) => name == 'depthRange').map(([, ...range]) => range), [[0, .5], [.5, 1], [0, .5], [0, 1]]);
    assert.ok(!calls.some(([name]) => /^create/.test(name)), 'a frame makes nothing');
    // Turned away from the window there is nothing to draw outside.
    page.document.pointerLockElement = page.document;
    page.onmousemove({movementX: Math.PI / .0025, movementY: 0});
    calls.length = 0;
    play(50);
    assert.deepEqual(calls.filter(([name]) => /^draw(Arrays|Elements)/.test(name)).map(([, , , n]) => n), [room, room, room - PANES, 3, 3, 3, 3, 3]);
    play(1100);
    // A frame every 50 ms.
    assert.equal(elements.h.textContent, '20 fps, 50.0 ms, worst 50.0 ms');
  } finally {
    stop();
  }
});

test('the top-left corner opens the options, which show at once what they do and are kept', async () => {
  const {calls, play, page, canvas, localStorage, corner, dialog, long, full, mirror, close, stop} = await open();
  // How often the room is drawn: what is outside comes after it in the list.
  const drawn = (ms = 50) => {
    calls.length = 0;
    play(ms);
    return calls.filter(([name, , first, n]) => name == 'drawArrays' && !first && n > 3).length;
  };
  const pick = (input, value) => {
    input[typeof value == 'boolean' ? 'checked' : 'value'] = value;
    input.onchange();
  };
  try {
    assert.deepEqual([corner.tag, corner['aria-label'], corner.textContent], ['button', 'Options', undefined], 'no icon');
    assert.deepEqual([long.options.map(({value}) => +value), long.value, full.checked, mirror.checked], [[512, 1024, 2048], '1024', false, true]);
    assert.ok(!full.parentNode.hidden, 'the screen has 3 pixels for each of CSS');
    play(100);
    assert.deepEqual([drawn(), canvas.width], [3, 1600]);
    corner.onclick();
    assert.ok(dialog.open);
    drawn();
    assert.equal(drawn(500), 0, 'the room stands still');
    // Without mirrors only the room itself is drawn, once.
    pick(mirror, false);
    assert.equal(drawn(500), 1);
    pick(full, true);
    assert.deepEqual([drawn(500), canvas.width], [1, 2400]);
    // Other textures are painted beside those on show, one choice at a time.
    calls.length = 0;
    pick(long, 512);
    assert.ok(long.disabled);
    for (const end = Date.now() + 30000; long.disabled && Date.now() < end;) await new Promise((done) => setTimeout(done, 20));
    assert.ok(!long.disabled);
    const made = calls.filter(([name]) => name == 'texStorage2D').map(([, , , , w, h]) => [w, h]);
    assert.deepEqual(made, [[512, 1024], [256, 256]]);
    assert.equal(calls.filter(([name]) => name == 'deleteTexture').length, 2);
    assert.equal(drawn(500), 1);
    assert.equal(localStorage.interior, '[512,true,false]');
    close.onclick();
    assert.ok(!dialog.open && drawn(200) == 4, 'the room goes on');
    // Esc opens them too, and so does losing the mouse to it.
    page.onkeydown({code: 'Escape', preventDefault() {}});
    assert.ok(dialog.open);
    close.onclick();
    page.document.onpointerlockchange();
    assert.ok(dialog.open);
  } finally {
    stop();
  }
});

test('the page starts with the options that it kept, and without broken ones', async () => {
  const sizes = async (saved) => {
    const {calls, long, full, mirror, stop} = await open({saved, passed: 0});
    stop();
    return [long.value, full.checked, mirror.checked, calls.some(([name, , , , w, h]) => name == 'texStorage2D' && w == long.value && h == 2 * w)];
  };
  assert.deepEqual(await sizes('[2048,true,false]'), ['2048', true, false, true]);
  for (const broken of ['{', '[7]']) assert.deepEqual(await sizes(broken), ['1024', false, true, true]);
});

test('the module has no imports, and nothing of the game or a level is in the page', () => {
  assert.deepEqual(Object.keys(names).sort(), ['cast', 'dawn', 'frame', 'init', 'look', 'memory', 'paint', 'pause', 'pier', 'points', 'ptr', 'resume', 'row', 'rows', 'settle', 'shore', 'sun', 'trace', 'walk']);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  assert.deepEqual(Object.keys(json('target/interior/shaders.json').small).sort(), ['interior.frag', 'interior.vert', 'lens.frag', 'outside.frag', 'outside.vert', 'post.vert']);
  assert.doesNotMatch(js, /AudioContext|https?:|fetch\(/);
});

test('the page has a version of its own, the newest in its changelog', () => {
  const newest = /^## (.+)$/m.exec(read('src/applications/interior/CHANGELOG.md'))[1];
  assert.match(newest, /^\d+\.\d+\.\d+(-[a-z]+)?$/);
  assert.equal(/<title>(.*?)<\/title>/.exec(html.toString('latin1'))[1], `96k-fps interior ${newest}`);
});

test('the interior page has no size limit of its own, and is built apart from the others', () => {
  const build = (env) => spawnSync(process.execPath, ['tools/build.mjs'], {cwd: new URL('..', import.meta.url), env: {...process.env, INTERIOR: '1', ...env}, encoding: 'utf8'});
  const again = build({});
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /no limit on the size/);
  assert.match(build({WALKABLE: '1'}).stderr, /WALKABLE=1 and INTERIOR=1 are different pages: choose one/);
  assert.deepEqual(read('dist/interior/index.html'), html);
});
