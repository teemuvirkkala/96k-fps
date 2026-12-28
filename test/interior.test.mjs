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
  e.hang();
  const floats = (at, n) => new Float32Array(e.memory.buffer, e.ptr(at), n);
  return {e, count, floats, bytes: (at, n) => new Uint8Array(e.memory.buffer, e.ptr(at), n)};
}

// How the curtains hang: a point of the left (0) or right (1) one, from hem to head and along X, with the way its
// front looks, and the edges in each row.
function drape({floats}) {
  const all = floats(L.PTR_DRAPE, L.DRAPE_FLOATS);
  return {
    all,
    point(which, row, i) {
      const k = 8 * ((which * L.DRAPE_HIGH + row) * L.DRAPE_WIDE + i);
      return {p: [...all.subarray(k, k + 3)], n: [...all.subarray(k + 4, k + 7)]};
    },
    edges: (row) => [...all.subarray(L.DRAPE_EDGES + 4 * row, L.DRAPE_EDGES + 4 * row + 4)],
  };
}

// Which of the niche's four switches is at Y, counted from the left as one looks at them.
const secretAt = (y) => Math.floor((L.NICHE_Y + L.NICHE_WIDE - y) / L.NICHE_WIDE * 4);
// Every corner of a triangle, in metres with Z up: where, which way it looks, where in the atlas, and its material. Those of
// the curtains and their rings are where interior.vert puts them.
function corners({count, floats}) {
  const v = floats(L.PTR_VERTICES, count * L.VERTEX_STRIDE), {point} = drape({floats});
  return Array.from({length: count}, (_, i) => {
    const [x, y, z, nx, ny, nz, s, t, mat] = v.subarray(i * L.VERTEX_STRIDE);
    if (mat == L.MAT_CURTAIN) return {...point(z, Math.round(y * (L.DRAPE_HIGH - 1)), Math.round(x * (L.DRAPE_WIDE - 1))), at: [s, t], mat};
    if (mat == L.MAT_ROCKER && x > 2) {
      // The four in the niche look the other way: out of the wall is to the left.
      const lean = floats(L.PTR_CONSTANTS, 4 * L.LIGHT_CONSTANTS)[48 + secretAt(-z)], cos = Math.sqrt(1 - lean ** 2), [up, out] = [L.NICHE_Z + L.NICHE_TALL / 2, L.NICHE_X + L.NICHE_DEEP - L.PLATE_DEEP], [b, c] = [y - up, out - x];
      return {p: [out - c * cos + b * lean, -z, up + b * cos + c * lean], n: [nx * cos + ny * lean, -nz, ny * cos - nx * lean], at: [s, t], mat};
    }
    if (mat == L.MAT_ROCKER) {
      // Tilted up by an angle around the place where it comes out of the wall.
      const [sin, cos, up, out] = floats(L.PTR_CONSTANTS, 4 * L.LIGHT_CONSTANTS).subarray(40), [b, c] = [y - up, z - out];
      return {p: [x, -(out + c * cos + b * sin), up + b * cos - c * sin], n: [nx, -(nz * cos + ny * sin), ny * cos - nz * sin], at: [s, t], mat};
    }
    if (mat == L.MAT_RING) return {p: [x + point(t, L.DRAPE_HIGH - 1, s * L.DRAPE_FOLD).p[0], -z, y], n: [nx, -nz, ny], at: [s, t], mat};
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
  const bulb = span(of(L.MAT_BULB)), cable = span(of(L.MAT_CABLE).filter(({p}) => p[1] > -1 && p[0] < 2)); // the switches have some of its black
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
  e.cast(5, 1);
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
  // Turned by a quarter, the blue point is there. The sun without the star stays as it was, also with fewer rays.
  const bare = texels.filter((_, i) => i % 4 == 3);
  floats(L.PTR_DIAL, 2).set([0, 1]);
  e.cast(2, 0);
  const [r3, g3, b3] = mean(0, .09);
  assert.ok(b3 > 1.5 * r3 && b3 > g3, `blue under the point at the window: ${[r3, g3, b3]}`);
  assert.deepEqual(texels.filter((_, i) => i % 4 == 3), bare);
  assert.deepEqual(at(-.1, .13), [1, 1, 1, 1]);
});

test('the star colours and dims the other light below it, by day, by night and in rain, and turns that along', () => {
  const {e, floats} = start(), n = L.SOFT_SIDE, all = floats(L.PTR_CAST, 4 * L.CAST_SIDE * (L.CAST_SIDE + n));
  // What is left of the light x to the right of the star's middle and y towards the window.
  const left = (night, x, y) => {
    const [i, j] = [x, y].map((u) => Math.floor((u / L.SOFT_WIDE + .5) * n)), at = 4 * ((L.CAST_SIDE + j) * L.CAST_SIDE + night * n + i);
    return [...all.subarray(at, at + 3)];
  };
  const points = [[0, .06], [.06, 0], [0, -.06], [-.06, 0]], strongest = ([r, g, b]) => g > r && g > b ? 'green' : b > r ? 'blue' : r > 4 * g ? 'red' : 'yellow';
  e.cast(2, 1);
  // By day, by night and under an overcast sky.
  for (const night of [0, 1, 2]) {
    assert.deepEqual(points.slice(1).map((p) => strongest(left(night, ...p))), ['blue', 'red', 'yellow']);
    for (const p of points) assert.ok(Math.min(...left(night, ...p)) < .7, `${p} is ${left(night, ...p)}`);
    // Nothing is left over at the edges, where the picture ends.
    for (const [x, y] of [[-.23, 0], [.23, 0], [0, .23], [0, -.23]]) for (const share of left(night, x, y)) near(share, 1, `the light at ${[x, y]}`, .06);
  }
  // By day it comes from the window, so the shadow is on the other side.
  for (const day of [0, 2]) assert.ok(left(day, .06, -.06)[1] < left(day, .06, .06)[1]);
  floats(L.PTR_DIAL, 2).set([0, 1]);
  e.cast(2, 0);
  for (const night of [0, 1, 2]) assert.deepEqual([points[0], points[1], points[2]].map((p) => strongest(left(night, ...p))), ['blue', 'red', 'yellow']);
});

test('a niche of 60 by 40 cm is in the right wall, behind a panel that closes it', () => {
  const all = corners(start()), of = (mat) => all.filter((c) => c.mat == mat), hole = [[L.NICHE_Y, L.NICHE_Y + .6], [L.NICHE_Z, L.NICHE_Z + .4]];
  assert.deepEqual([L.NICHE_WIDE, L.NICHE_TALL], [.6, .4]);
  spans(of(L.MAT_NICHE), [[2, 2.25], ...hole], 'the niche');
  near(L.NICHE_Z + L.NICHE_TALL / 2, EYE, 'its middle is at eye level');
  // The panel is level with the wall, looks its way and has its corners, so nothing shows where it is.
  const panel = of(L.MAT_PANEL), front = panel.filter(({n}) => n[0] == -1);
  spans(front, [[2, 2], ...hole], 'the panel', 0.0001);
  const wall = of(L.MAT_WALL).filter(({p, n}) => n[0] == -1 && p[0] == 2), key = ({p, at}) => `${p} ${at}`, known = new Set(wall.map(key));
  assert.ok(front.length == 6 && front.every((corner) => known.has(key(corner))));
  // The wall leaves the hole to it.
  const area = (list) => { let sum = 0; for (let i = 0; i < list.length; i += 3) { const [a, b, c] = list.slice(i, i + 3).map(({p}) => p); sum += Math.abs((b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1])) / 2; } return sum; };
  near(area(wall), 5 * 2.6 - .6 * .4, 'the wall');
});

test('the curtains hang in front of the window, cover a part of it and touch nothing', () => {
  const cloth = corners(start()).filter(({mat}) => mat == L.MAT_CURTAIN), [x, y, z] = span(cloth);
  assert.ok(x[0] < -1 && x[1] > 1 && y[0] > 2.2 && y[1] < 2.45 && z[0] > 0 && z[0] < .5 && z[1] > 2.3 && z[1] < 2.6, JSON.stringify([x, y, z]));
  const inner = [Math.max(...cloth.map(({p}) => p[0]).filter((x) => x < 0)), Math.min(...cloth.map(({p}) => p[0]).filter((x) => x > 0))];
  const open = (inner[1] - inner[0]) / 2;
  assert.ok(open > .25 && open < .6, `${open} of the window is bare`);
});

// Someone in front of the window who takes hold of curtains.
function visitor(room = start()) {
  const {e, floats} = room, eye = () => floats(L.PTR_FRAME, L.FRAME_EYE_START + 3).subarray(L.FRAME_EYE_START), {point, edges, all} = drape(room);
  let now = 0;
  const wait = (seconds) => { let news = 0; for (const end = now + 1000 * seconds; now < end - 1;) news |= e.frame(now += 1000 / 60, 16 / 9); return news; };
  const step = (keys, seconds) => (e.walk(keys, 0, 0, now), wait(seconds), e.walk(0, 0, 0, now), wait(.1));
  // Where a place in the curtains' plane is on the screen, from -1 to 1.
  const at = (x, z = 1.4) => {
    const m = floats(L.PTR_FRAME, 16), [X, Y, , W] = [0, 1, 2, 3].map((i) => m[i] * x + m[4 + i] * z - m[8 + i] * 2.38 + m[12 + i]);
    return [X / W, Y / W];
  };
  const visit = {
    ...room, wait, step, at, eye, point, edges, all, edge: (which) => edges(12)[which ? 2 : 1],
    // Walk to a place, for someone who looks at the window: towards that or away from it first, then along it.
    stand(x, y) {
      for (let i = 0; i < 2; i++) for (const [axis, less, more] of [[2, FORWARD, BACK], [0, 2, 1]]) {
        const far = (axis ? -y : x) - eye()[axis];
        if (Math.abs(far) > .02) step(far > 0 ? more : less, Math.abs(far) / 2.2);
      }
    },
    look: (yaw) => (e.look(yaw, 0, now), wait(.02)),
    near: (x) => e.near(...at(x), 0),
    grab: (x) => e.grab(...at(x), 0, now),
    drag(from, to, seconds) {
      for (let i = 1, n = Math.ceil(60 * seconds); i <= n; i++) e.drag(...at(from + (to - from) * i / n), now), wait(1 / 60);
    },
    letGo: () => e.letGo(now),
  };
  wait(.05);
  visit.look(-.34);
  return visit;
}
// Between the curtains, less than a metre from both.
const atWindow = (room) => { const visit = visitor(room); visit.stand(0, 1.75); return visit; };

// Someone at the table who looks down at the star, and turns it by quarters to the left: at once, or as slowly as `seconds` says.
function atTable(room = start()) {
  const visit = visitor(room), {e, wait, floats} = visit, dial = () => [...floats(L.PTR_DIAL, L.DIAL_FLOATS)];
  visit.stand(-.8, .6);
  visit.look(.95);
  let now = 60000;
  const pass = (seconds) => { let news = 0; for (const end = now + 1000 * seconds; now < end - 1;) news |= e.frame(now += 1000 / 60, 16 / 9); return news; };
  pass(.1);
  e.look(0, .65, now);
  pass(.1);
  const star = () => { const m = floats(L.PTR_FRAME, 16), [X, Y, , W] = [0, 1, 2, 3].map((i) => m[i] * L.STAR_X + m[4 + i] * .78 - m[8 + i] * L.STAR_Y + m[12 + i]); return [X / W, Y / W]; };
  const move = (quarters, seconds = .2) => {
    const [x, y] = star(), far = quarters * Math.PI / 2 / 4.5 / (16 / 9);
    assert.equal(e.grab(x, y, 0, now), 1);
    for (let i = 1, n = Math.ceil(60 * seconds); i <= n; i++) e.drag(x + far * i / n, y, now), pass(1 / 60);
  };
  const turn = (quarters, seconds) => { move(quarters, seconds); e.letGo(now); pass(.7); };
  return {...visit, dial, star, pass, move, turn, clock: () => now, facing: () => (Math.round(Math.atan2(dial()[1], dial()[0]) / Math.PI * 2) + 4) % 4};
}

test('the star turns with the hand, from nearby alone, and falls into place with a point at the window', () => {
  const far = visitor(), {e: away} = far;
  away.look(.4, .5, 1000);
  far.wait(.1);
  const find = (e) => { for (let x = -1; x < 1; x += .02) for (let y = -1; y < 1; y += .02) if (e.near(x, y, 0) == 2) return true; };
  assert.ok(!find(away), 'from the back of the room');
  const {e, dial, star, pass, move, turn, clock, floats} = atTable(), [x, y] = star();
  assert.equal(e.near(x, y, 0), 2);
  assert.notEqual(e.near(x + .5, y, 0), 2);
  assert.deepEqual(dial(), [1, 0, 0, 0]);
  assert.equal(pass(.2) & 15, 0, 'nothing moves');
  // The side near the player goes where the hand goes: to the right, so blue turns towards the window.
  const view = [...floats(L.PTR_FRAME, 16)];
  move(.7);
  assert.equal(pass(.3) & 20, 20, 'held and turned');
  near(Math.atan2(dial()[1], dial()[0]), .7 * Math.PI / 2, 'the turn', .01);
  e.letGo(clock());
  assert.equal(pass(1) & 16, 16);
  near(dial()[1], 1, 'a quarter');
  assert.equal(pass(.5) & 15, 0, 'at rest');
  turn(-1.2);
  near(dial()[0], 1, 'and back');
  // A locked mouse looks around, which turns the held star and not the player.
  const {e: other, floats: seen, dial: turned, star: there, pass: go, clock: time} = atTable();
  assert.equal(other.grab(...there(), 0, time()), 1);
  other.look(.2, .3, time());
  go(.3);
  near(Math.atan2(turned()[1], turned()[0]), .9, 'the turn', .01);
  view.forEach((v, i) => near(seen(L.PTR_FRAME, 16)[i], v, 'the view', 1e-5));
  other.letGo(time());
  other.look(.2, 0, time());
  go(.1);
  assert.notDeepEqual([...seen(L.PTR_FRAME, 16)], view);
});

test('a finger takes the star from beside it, and turns it by its sides too', () => {
  const {e, dial, star, pass, clock} = atTable(), [x, y] = star(), high = 9 / 16;
  // In halves of the screen's height, which is its shorter side. A mouse has to be on the star, and a finger may miss it.
  assert.deepEqual([0, .3].map((finger) => e.near(x, y - .75, finger)), [0, 0]);
  const reach = (finger) => { let far = 0; while (e.near(x + far * high, y, finger) == 2) far += .01; return far; }, wide = reach(0);
  near(reach(wide + .1), wide + .1, 'as far as the finger', .02);
  near(reach(.01), wide, 'no less than for a mouse', .02);
  // Its right side goes up, away from the player, and its left side down: both turn it to the left. In the middle that does nothing.
  const turned = (side, up) => {
    const at = x + side * wide * high, from = Math.atan2(dial()[1], dial()[0]);
    assert.equal(e.grab(at, y, wide, clock()), 1);
    e.drag(at, y + up, clock());
    pass(.4);
    const by = Math.atan2(dial()[1], dial()[0]) - from;
    e.drag(at, y, clock());
    e.letGo(clock());
    pass(1);
    return by;
  };
  const right = turned(.9, .1);
  assert.ok(right > .3, `${right}`);
  near(turned(-.9, -.1), right, 'the left side', .03);
  near(turned(.9, -.1), -right, 'the other way', .03);
  near(turned(0, .1), 0, 'the middle', .02);
});

test('one order of colours alone opens the niche, however the star is turned', () => {
  // The combination is a secret, so this tries all there are, and must not say which one it is. An order is where the star is turned
  // first, by quarters, and by how many it goes on from there.
  const orders = Array.from({length: 4 * 27}, (_, i) => [i % 4, ...[4, 12, 36].map((n) => 1 + (i / n | 0) % 3)]), shown = (visit) => visit.dial().slice(2);
  const go = (visit, quarters, how) => {
    if (how.held) visit.move(quarters), visit.pass(.8), visit.e.letGo(visit.clock()), visit.pass(.5);
    else visit.turn(quarters, how.seconds);
  };
  const play = (order, how = {}, visit = atTable()) => {
    order.forEach((by, i) => go(visit, i ? by > 2 || by == 2 && how.left ? by - 4 : by : (by - visit.facing() + 4) % 4, how));
    return visit;
  };
  const opens = (visit) => (visit.pass(.7), shown(visit)[0] > 0);
  // First all in one room, then in a new one each those that opened it, maybe with the end of the order before.
  let visit = atTable();
  const right = orders.filter((order) => {
    const open = opens(play(order, {seconds: .02}, visit));
    if (open) visit = atTable();
    return open;
  }).filter((order) => opens(play(order)));
  assert.equal(right.length, 1, 'orders that open it');
  const [order] = right;
  for (const how of [{}, {left: true}, {seconds: 1.5}, {held: true}]) {
    const visit = play(order.slice(0, 3), how);
    visit.pass(1);
    assert.ok(!shown(visit)[0], 'three are not enough');
    go(visit, order[3], {});
    let news = 0, before = [0, 0];
    // It sinks into the wall first, then slides aside, and never goes back.
    for (let i = 0; i < 60; i++) {
      news |= visit.pass(.05);
      const [deep, aside] = shown(visit);
      assert.ok(deep >= before[0] && aside >= before[1] && (!aside || deep > .0239), `${[deep, aside]}`);
      before = [deep, aside];
    }
    assert.equal(news & 2, 2, 'the light hears of it');
    near(before[0], .024);
    near(before[1], .596);
    // It stays open, whatever the star does.
    visit.turn(1);
    assert.deepEqual([shown(visit), visit.pass(1) & 3], [before, 0]);
  }
  // Held all the way it counts where it rests, and what it only passes does not.
  const once = atTable(), {e, star, clock, pass} = once, [x, y] = star();
  e.grab(x, y, 0, clock());
  let from = 0;
  for (const by of order) {
    for (let i = 1; i <= 30; i++) e.drag(x + (from + by * i / 30) * Math.PI / 2 / 4.5 / (16 / 9), y, clock()), pass(1 / 60);
    pass(.7);
    from += by;
  }
  pass(3);
  assert.ok(shown(once)[1] > .59, 'opened in one go');
});

test('a finger on a piece beside the star takes the piece, and beside both it takes the star', () => {
  const {e, at, face, go, move, loose, pose, close, clock, held, pass} = atPuzzle(start(), null);
  // The star is on the left side of the table. A piece as near to it as one can lie.
  go([-1.2, -1.4], [-.85, .2]);
  const i = loose().find((i) => close(i) && Math.hypot(pose(i)[0] - L.STAR_X, pose(i)[1] - L.STAR_Y) > .3);
  face(...pose(i));
  assert.equal(move(pose(i), [L.STAR_X + .1, L.STAR_Y - .1]), 1);
  const [x, y] = pose(i);
  assert.ok(Math.hypot(x - L.STAR_X, y - L.STAR_Y) < .3, `${[x, y]}`);
  face(L.STAR_X, L.STAR_Y);
  // The finger covers both.
  assert.deepEqual([[x, y], [L.STAR_X, L.STAR_Y]].map((p) => e.near(...at(...p), 2)), [1, 2]);
  assert.equal(e.grab(...at(x, y), 2, clock()), 1);
  pass(.1);
  assert.equal(held()[1], i);
  e.letGo(clock());
});

test('whoever walks off lets go of the star', () => {
  const {e, move, pass, clock} = atTable();
  move(.3);
  assert.equal(pass(.1) & 4, 4);
  e.walk(BACK, 0, 0, clock());
  pass(2.5);
  assert.equal(pass(.1) & 4, 0);
});

// Someone at the puzzle, on the right of the table with the picture upright before them, who walks to a place of the room, faces another and moves pieces. Like in page.rs a pose is where a piece's middle is,
// how high over the table, and how far it is turned.
function atPuzzle(room = start(), from = [.85, -.4], fps = 60, now = 0) {
  const {e, floats} = room, all = floats(L.PTR_PIECES, 4 * L.PIECES + 4), frame = floats(L.PTR_FRAME, 20);
  let yaw = 0, pitch = 0;
  const pass = (seconds) => { let news = 0; for (const end = now + 1000 * seconds; now < end - 1;) news |= e.frame(now += 1000 / fps, 16 / 9); return news; };
  const turn = (to, up = 0) => { e.look(to - yaw, pitch - up, now); [yaw, pitch] = [to, up]; pass(.05); };
  const face = (x, y, z = .75) => { const [ex, ey, ez] = frame.subarray(16); turn(Math.atan2(x - ex, y + ez), Math.atan2(z - ey, Math.hypot(x - ex, y + ez))); };
  const at = (x, y) => { const [X, Y, , W] = [0, 1, 2, 3].map((i) => frame[i] * x + frame[4 + i] * .75 - frame[8 + i] * y + frame[12 + i]); return [X / W, Y / W]; };
  const go = (...stops) => stops.forEach(([x, y]) => {
    for (let i = 0; i < 400; i++) {
      const [dx, dy] = [x - frame[16], y + frame[18]], far = Math.hypot(dx, dy), k = Math.min(1, far * 8) / far;
      if (far < .02) break;
      e.walk(0, (dx * Math.cos(yaw) - dy * Math.sin(yaw)) * k, (dx * Math.sin(yaw) + dy * Math.cos(yaw)) * k, now);
      pass(1 / 60);
    }
    e.walk(0, 0, 0, now);
    pass(.2);
  });
  const pose = (i) => [...all.subarray(4 * i, 4 * i + 4)], poses = () => Array.from({length: L.PIECES}, (_, i) => pose(i));
  const home = (i) => [L.PUZZLE_X - ((i / L.PUZZLE_ACROSS | 0) + .5) * L.PIECE_TALL, L.PUZZLE_Y + (i % L.PUZZLE_ACROSS + .5) * L.PIECE_WIDE];
  const off = (i) => { const [x, y] = pose(i), [a, b] = home(i); return Math.hypot(x - a, y - b); };
  const loose = () => poses().map((_, i) => i).filter((i) => off(i) > 1e-4);
  // Takes the piece at a place on the table to another, and lets it go there. The hand is quicker than a frame.
  const move = (from, to) => { const took = e.grab(...at(...from), 0, now); e.drag(...at(...to), now); e.letGo(now); pass(1); return took; };
  const lay = (i) => { face(0, -.1); assert.equal(move(pose(i), home(i)), 1, `piece ${i}`); };
  // Whether the player is within a metre of it, along the floor.
  const close = (i) => { const [x, y] = pose(i); return Math.hypot(x - frame[16], y + frame[18]) < 1; };
  // Around the table's near end.
  pass(.1);
  [yaw, pitch] = [Math.atan2(frame[3], -frame[11]), Math.asin(frame[7])];
  turn(0);
  if (from) go([-1.2, -1.4], [.95, -1.4], from), face(0, -.1);
  return {...room, pass, turn, face, at, go, pose, poses, home, off, loose, close, move, lay, held: () => [...all.subarray(4 * L.PIECES)], eye: () => [...frame.subarray(16)], clock: () => now, boat: () => [...floats(L.PTR_BOAT, L.BOAT_FLOATS)]};
}
const CORNER = [0, 1, 8], UPRIGHT = Math.PI / 2;

test('a puzzle of 32 pieces lies on the table, and only its lower left corner is laid', () => {
  const room = start(), all = corners(room).filter(({mat}) => mat == L.MAT_PIECE), {poses, home, loose, pose, pass} = atPuzzle(room, null);
  assert.equal(L.PIECES, 32);
  assert.deepEqual(poses().map((_, i) => i).filter((i) => !loose().includes(i)), CORNER);
  for (const i of CORNER) assert.equal(pose(i)[2], 0), near(pose(i)[3], UPRIGHT, 'its turn', 1e-5);
  // The others lie apart from it, all on the table and clear of the star, and turned any way.
  const turns = new Set();
  for (const i of loose()) {
    const [x, y, high, turn] = pose(i);
    assert.ok(Math.abs(x) < .4 && Math.abs(y) < .85 && high < 3 * L.PIECE_THICK, `${[x, y, high]}`);
    assert.ok(Math.hypot(x - L.STAR_X, y - L.STAR_Y) > L.STAR_LONG + .06, 'the star');
    assert.ok(x < home(31)[0] - .5 * L.PIECE_TALL || y > home(31)[1] + .5 * L.PIECE_WIDE, 'where the puzzle goes');
    turns.add(Math.round(turn / Math.PI * 2 + 8) % 4);
  }
  assert.equal(turns.size, 4);
  assert.equal(pass(.5) & 36, 0, 'nothing moves');
  // The picture's lower left corner is the one nearest to the start and the right wall: its right is towards the window, and its top to the left wall.
  assert.ok(home(7)[1] > home(0)[1] + .6 && home(24)[0] < home(0)[0] - .25);
  // Together they cover the picture once and without a gap.
  spans(all, [[0, 8 * L.PIECE_WIDE], [0, 4 * L.PIECE_TALL], [.75, .75 + L.PIECE_THICK]], 'the puzzle', 1e-4);
  const area = Array(L.PIECES).fill(0);
  for (let i = 0; i < all.length; i += 3) {
    const [a, b, c] = all.slice(i, i + 3).map(({p}) => p), size = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    assert.ok(size > -1e-8, `every top looks up: ${size} of ${all[i].at}, ${all[i].n}`);
    area[all[i].at[0]] += size;
  }
  near(area.reduce((a, b) => a + b), 32 * L.PIECE_WIDE * L.PIECE_TALL, 'the area', 1e-5);
  // Tabs and blanks: no two are alike.
  assert.equal(new Set(area.map((a) => a.toFixed(6))).size, 32);
});

test('a piece follows the hand, lies where it is let go, and falls into its place from close by', () => {
  const far = atPuzzle(start(), null);
  far.face(0, 0);
  // From the start of the room some are within a metre, and the others not.
  const reach = far.loose().filter(far.close);
  assert.deepEqual(far.loose().filter((i) => far.e.near(...far.at(...far.pose(i)), 0)), reach);
  assert.ok(reach.length && reach.length < 24, `${reach.length} in reach`);
  const {e, at, pose, home, off, loose, close, move, pass, held, clock, turn, go, face} = atPuzzle();
  // What is laid stays.
  for (const i of CORNER) assert.deepEqual([e.near(...at(...home(i)), 0), e.grab(...at(...home(i)), 0, clock())], [0, 0]);
  const i = loose().find((i) => close(i) && pose(i)[1] < .1), [x, y] = pose(i);
  assert.equal(e.near(...at(x, y), 0), 1);
  assert.equal(e.grab(...at(x, y), 0, clock()), 1);
  assert.equal(pass(1) & 36, 36, 'held, and on its way up');
  const [high, which] = held();
  assert.equal(which, i);
  assert.ok(high > .02 && Math.abs(pose(i)[3] - UPRIGHT) < .001, 'lifted and upright');
  e.drag(...at(x + .1, y - .15), clock());
  pass(1);
  // It hangs on the line from the eye to where it would lie.
  assert.ok(Math.hypot(pose(i)[0] - x - .1, pose(i)[1] - y + .15) < .05, `${pose(i)}`);
  e.letGo(clock());
  pass(1);
  assert.deepEqual([pass(.5) & 36, held()[1]], [0, -1], 'at rest');
  near(pose(i)[0], x + .1, 'x', .003);
  near(pose(i)[1], y - .15, 'y', .003);
  // On top of another one it lies higher, and is the one to take.
  const other = loose().find((k) => k != i && close(k) && pose(k)[1] < .3 && Math.hypot(pose(k)[0] - pose(i)[0], pose(k)[1] - pose(i)[1]) > .2);
  assert.equal(move(pose(i), pose(other)), 1);
  assert.ok(pose(i)[2] > pose(other)[2] + .9 * L.PIECE_THICK);
  // 4 cm beside its place it only lies there. 2 cm beside it falls into it, and cannot be taken again.
  const [a, b] = home(i);
  assert.equal(move(pose(i), [a + .04, b]), 1);
  near(off(i), .04, 'beside its place', .003);
  assert.equal(move(pose(i), [a - .02, b]), 1);
  assert.deepEqual(pose(i).map((v) => +v.toFixed(5)), [...home(i), 0, UPRIGHT].map((v) => +v.toFixed(5)));
  assert.equal(e.near(...at(a, b), 0), 0);
  // Nothing goes over the edge or into the star.
  move(pose(other), [.6, pose(other)[1]]);
  assert.ok(pose(other)[0] < .4);
  // A locked mouse looks, and the piece in the middle comes along.
  const next = loose().find((k) => k != other && close(k) && pose(k)[1] < .1), [p, q] = pose(next);
  face(p, q);
  assert.equal(e.grab(0, 0, 0, clock()), 1);
  face(p + .06, q - .1);
  e.letGo(clock());
  pass(1);
  near(pose(next)[0], p + .06, 'x', .003);
  near(pose(next)[1], q - .1, 'y', .003);
  // Whoever walks off lets go.
  assert.equal(e.grab(0, 0, 0, clock()), 1);
  assert.equal(pass(.1) & 4, 4);
  turn(0);
  go([1.3, -1.3], [.2, -2.1]);
  assert.equal(pass(.1) & 4, 0);
  pass(1);
  assert.ok(pose(next)[2] < .01, 'back on the table');
});

test('a piece moves alike on any frame rate', () => {
  const [a, b] = [30, 120].map((fps) => {
    const {loose, close, pose, poses, home, move, face} = atPuzzle(start(), [.85, -.4], fps), three = loose().filter((i) => close(i) && pose(i)[1] < .1).slice(0, 3);
    assert.equal(three.length, 3);
    for (const i of three) face(0, -.1), move(pose(i), [home(i)[0] - .3, home(i)[1] + .2]);
    return poses().flat();
  });
  a.forEach((v, i) => near(v, b[i], 'a pose', .004));
});

test('the boat comes when the puzzle is whole, and only while the window is out of the picture', () => {
  const {lay, loose, close, pose, home, move, turn, pass, boat, go} = atPuzzle(start(), null), there = () => boat()[3];
  assert.equal(loose().length, 29);
  // Those that are in reach from the left of the table, and then the others from its right.
  go([-.95, -1.4]);
  for (const y of [-.5, .1]) turn(0), go([-.85, y]), loose().filter(close).forEach(lay);
  turn(0);
  go([-.95, -1.4], [.95, -1.4], [.85, .3]);
  const rest = loose();
  assert.ok(rest.length > 5 && rest.every(close), `${rest.length} are left`);
  rest.slice(0, -1).forEach(lay);
  // One piece is missing, so nothing comes, wherever the player looks.
  turn(Math.PI);
  pass(1);
  assert.deepEqual([loose(), there()], [rest.slice(-1), 0]);
  // The last one, taken with the window in sight.
  turn(-1, -.75);
  assert.equal(move(pose(rest.at(-1)), home(rest.at(-1))), 1);
  assert.deepEqual(loose(), []);
  for (const [yaw, pitch] of [[-1, -.75], [0, 0], [-.5, .3], [.6, 0]]) {
    turn(yaw, pitch);
    pass(1);
    assert.equal(there(), 0, `in sight at ${yaw}`);
  }
  turn(Math.PI);
  assert.equal(there(), 1);
  turn(0);
  pass(1);
  assert.equal(there(), 1, 'and it stays');
});

test('the boat is 5 metres long and floats beside the pier on every wave, clear of its piles', () => {
  const room = start(), {e, count, floats} = room, pier = e.pier(), more = e.boat(pier), all = corners({...room, count: count + pier + more}).slice(count + pier);
  const lid = all.slice(-6 * L.BOAT_LIDS), body = all.slice(0, -6 * L.BOAT_LIDS).filter(({mat}) => mat != L.MAT_ROPE), hull = body.filter(({mat}) => mat == L.MAT_HULL), [wide, long, tall] = span(hull);
  near(long[1] - long[0], 5, 'its length', .15);
  near(wide[1] - wide[0], 2 * L.BOAT_HALF, 'its width', .02);
  assert.ok(tall[0] < -.15 && tall[1] > .35 && tall[1] < .9);
  assert.ok(span(lid)[2][0] > .3 && lid.every(({n}) => n[2] == 1), 'the lid is above the water');
  const B = floats(L.PTR_SEA, 4 * L.SWELLS), boat = floats(L.PTR_BOAT, L.BOAT_FLOATS), highs = [];
  for (let now = 0; now < 1.2e5;) {
    e.frame(now += 400, 1);
    const [x, y, z, , ...way] = boat, ahead = way.slice(0, 3), up = way.slice(4, 7);
    near(Math.hypot(...ahead), 1, 'ahead', 1e-4);
    near(Math.hypot(...up), 1, 'up', 1e-4);
    near(ahead.reduce((sum, v, i) => sum + v * up[i], 0), 0, 'square', 1e-4);
    assert.ok(up[1] > .75, `it leans to ${up}`);
    highs.push(y);
    // From the pier's axis, for its bow and its stern.
    for (const end of [-2.5, 0, 2.5]) {
      const [dx, dz] = [x + end * ahead[0] - L.PIER_X, z + end * ahead[2] - L.PIER_Z], across = dx * L.PIER_COS + dz * L.PIER_SIN, out = dx * L.PIER_SIN - dz * L.PIER_COS;
      assert.ok(across < -L.PIER_HALF - L.BOAT_HALF - .4 && across > -9 && out > 15 && out < 30, `${[across, out]}`);
    }
  }
  const [low, high] = [Math.min(...highs), Math.max(...highs)], steepest = B.filter((_, i) => i % 4 == 2).reduce((a, b) => a + b);
  assert.ok(high - low > 1.5 && Math.abs(high - L.SEA_LEVEL) <= steepest && Math.abs(low - L.SEA_LEVEL) <= steepest, `from ${low} to ${high}`);
});

test('the cloth hangs still in folds, from rings on the rod', () => {
  const {e, wait, point, all} = visitor(), before = all.slice();
  wait(1);
  assert.equal(e.frame(5000, 1) & 7, 0, 'nothing moves');
  assert.ok(all.every((x, i) => Math.abs(x - before[i]) < .003));
  for (const which of [0, 1]) for (const row of [0, 12, L.DRAPE_HIGH - 1]) {
    const line = Array.from({length: L.DRAPE_WIDE}, (_, i) => point(which, row, i));
    let turns = 0;
    line.forEach(({p, n}, i) => {
      near(Math.hypot(...n), 1, 'a normal', 1e-4);
      assert.ok(n[1] < 0, 'the front looks into the room');
      if (i) assert.ok(p[0] > line[i - 1].p[0], 'in order');
      if (i && (p[1] > 2.38) != (line[i - 1].p[1] > 2.38)) turns++;
    });
    assert.ok(turns >= 13 && turns <= 18, `${turns} sides of folds`);
  }
});

test('a curtain can be taken from nearby alone, and only where it is', () => {
  const visit = visitor();
  assert.ok(!visit.near(-.8) && !visit.grab(-.8), 'from the back of the room');
  // They hang 2.38 m from the middle of the room. A metre counts along the floor.
  visit.stand(-.7, 1.33);
  assert.equal(visit.near(-.7), 0, `from ${2.38 + visit.eye()[2]} m`);
  visit.stand(-.7, 1.45);
  assert.equal(visit.near(-.7), 1, `from ${2.38 + visit.eye()[2]} m`);
  assert.equal(visit.near(.5), 0, 'the other one is too far aside');
  visit.stand(0, 1.75);
  assert.deepEqual([-1.6, -.7, -.05, .7].map((x) => visit.near(x)), [0, 1, 0, 1]);
  assert.equal(visit.grab(-.05), 0, 'the bare window');
  assert.equal(visit.wait(.1) & 4, 0);
  assert.equal(visit.grab(.7), 1);
  assert.equal(visit.wait(.1) & 4, 4);
  // Walking off, past the table, takes it out of the hand.
  visit.step(2, .6);
  visit.step(BACK, 1.5);
  assert.equal(visit.wait(.1) & 4, 0);
});

test('dragging an edge closes and opens a curtain, and it stays there', () => {
  const visit = atWindow(), {edge, drag, grab, letGo, wait, point} = visit, right = edge(1);
  const pull = (from, to, seconds = 1, creep = .06) => {
    assert.equal(grab(from), 1, `the cloth at ${from}`);
    drag(from, to, seconds);
    const news = wait(.2);
    letGo();
    const left = edge(0);
    wait(7);
    near(edge(0), left, 'where it was left', creep);
    assert.equal(wait(1) & 3, 0, 'at rest');
    return news;
  };
  near(edge(0), -.46, 'the edge', .02);
  assert.equal(pull(-.5, -.03), 7, 'new, for the light too, and held');
  assert.ok(edge(0) > -.07 && edge(0) < 0, `closed to ${edge(0)}`);
  assert.equal(edge(1), right, 'the other one hangs still');
  // The outer edge stays at the wall, and the hem over the floor.
  near(point(0, L.DRAPE_HIGH - 1, 0).p[0], -1.3);
  near(point(0, 0, 60).p[2], .015, 'the hem', .01);
  pull(edge(0) - .04, -1.05);
  assert.ok(edge(0) < -.9, `open to ${edge(0)}`);
  // Taken near the wall it slips through the hand, and closes all the same.
  visit.stand(-.6, 1.75);
  pull(-1.1, -.03, 1.5);
  assert.ok(edge(0) > -.12, `closed to ${edge(0)}`);
  // A slow pull has every ring taut. Letting go does not throw them back.
  visit.stand(-.4, 1.75);
  pull(edge(0) - .04, -1.05);
  pull(edge(0) - .05, .03, 4, .03);
  assert.ok(edge(0) > -.05, `closed to ${edge(0)}`);
});

test('no pull tears the cloth, turns it over or takes it through the wall', () => {
  const visit = atWindow(), {e, grab, wait, point} = visit;
  let now = 3000;
  for (const [x, ...places] of [[-.5, [3, 0], [-3, 2], [0, -5], [9, 9]], [.5, [-3, 1], [1, 3], [0, -9]]]) {
    assert.equal(grab(x), 1);
    for (const place of places) {
      e.drag(...place, now += 1);
      for (let i = 0; i < 20; i++) {
        wait(1 / 60);
        for (const which of [0, 1]) for (let row = 0; row < L.DRAPE_HIGH; row += 4) for (let i = 1; i < L.DRAPE_WIDE; i += 1) {
          const {p: [x, y, z]} = point(which, row, i), [before] = point(which, row, i - 1).p;
          assert.ok(x > before && y > 1.6 && y < 2.45 && z > -.01 && z < 2.42 && (which ? x > -.001 : x < .001), `${which} ${row} ${i}: ${[x, y, z]}`);
        }
      }
    }
    visit.letGo();
  }
});

test('the player brushes the cloth in passing, and the curtains move alike on any frame rate', () => {
  const visit = atWindow();
  const calm = visit.all.slice();
  visit.step(FORWARD, 1);
  visit.step(1, .4);
  assert.ok(visit.all.some((x, i) => i < L.DRAPE_EDGES && Math.abs(x - calm[i]) > .02), 'it gives way');
  const run = (rate) => {
    const room = start(), {e} = room;
    e.frame(0, 1.5);
    e.look(-.34, 0, 0);
    e.walk(FORWARD, 0, 0, 0);
    for (let t = 0; t < 1250; t += 1000 / rate) e.frame(t, 1.5);
    e.walk(0, 0, 0, 1250);
    for (let t = 1250; t < 1500; t += 1000 / rate) e.frame(t, 1.5);
    assert.equal(e.grab(.2, 0, 0, 1500), 1);
    e.drag(.6, .1, 1600);
    for (let t = 1600; t < 2200; t += 1000 / rate) e.frame(t, 1.5);
    e.letGo(2200);
    e.frame(2250, 1.5);
    return Buffer.from(room.bytes(L.PTR_DRAPE, 4 * L.DRAPE_FLOATS));
  };
  assert.ok(run(50).equals(run(125)));
});

// Someone who turns around at the start, to the light switch on the wall opposite the window.
const SWITCH = [-1.2, 1.15];
function atSwitch(room = start()) {
  const {e, floats} = room, constants = floats(L.PTR_CONSTANTS, 4 * L.LIGHT_CONSTANTS);
  let now = 0;
  const wait = (seconds) => { let news = 0; for (const end = now + 1000 * seconds; now < end - 1;) news |= e.frame(now += 1000 / 60, 16 / 9); return news; };
  // Where a place on that wall is on the screen, from -1 to 1.
  const at = (z, x = SWITCH[0]) => {
    const m = floats(L.PTR_FRAME, 16), [X, Y, , W] = [0, 1, 2, 3].map((i) => m[i] * x + m[4 + i] * z + m[8 + i] * 2.492 + m[12 + i]);
    return [X / W, Y / W];
  };
  wait(.05);
  e.look(Math.PI - .34, .1, now);
  // The switch is 1.55 m away at first.
  const start = [wait(.05), e.near(...at(1.15), 0)][1];
  e.walk(FORWARD, 0, 0, now);
  wait(.35);
  e.walk(0, 0, 0, now);
  wait(.2);
  const swipe = (from, to, steps = 10) => {
    const taken = e.grab(...at(from), 0, now);
    for (let i = 1; i <= steps; i++) e.drag(...at(from + (to - from) * i / steps), now), steps > 1 && wait(1 / 60);
    return taken;
  };
  return {...room, wait, at, swipe, start, night: () => constants[4 * 9 + 3], lean: () => constants[4 * 10], sun: () => constants[4], letGo: () => e.letGo(now), look: (x, y) => e.look(x, y, now), now: () => now};
}

test('the light switch is opposite the window, and in reach from a metre away', () => {
  const all = corners(start()), rocker = all.filter(({mat, p}) => mat == L.MAT_ROCKER && p[0] < 2), [x, y, z] = span(rocker);
  near((x[0] + x[1]) / 2, SWITCH[0], 'the rocker');
  assert.ok(y[0] > -2.52 && y[1] < -2.47 && z[0] > 1.09 && z[1] < 1.21, JSON.stringify([y, z]));
  assert.ok(rocker.every(({n}) => Math.abs(Math.hypot(...n) - 1) < .01));
  // Its triangles face the way that their corners look, or the page would cull them.
  for (let i = 0; i < rocker.length; i += 3) {
    const [a, b, c] = rocker.slice(i, i + 3).map(({p}) => p), [u, v] = [b, c].map((q) => q.map((x, k) => x - a[k])), n = rocker[i].n;
    assert.ok((u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2] > -1e-12, `triangle ${i / 3}`);
  }
  const {e, at, look, wait, start: before, now, floats} = atSwitch(), eye = floats(L.PTR_FRAME, L.FRAME_EYE_START + 3).subarray(L.FRAME_EYE_START);
  assert.equal(before, 0, 'from the start');
  // The wall is at 2.5 m, and the plate 8 mm thick.
  for (let i = 0, found = [1, 1]; i < 40 && found[1]; i++) {
    const away = 2.492 - eye[2];
    found = [away, e.near(...at(1.15), 0)];
    assert.equal(found[1], +(away < 1), `from ${away} m`);
    e.walk(BACK, 0, 0, now());
    wait(1 / 60);
  }
  e.walk(FORWARD, 0, 0, now());
  wait(.6);
  e.walk(0, 0, 0, now());
  wait(.1);
  assert.deepEqual([1.15, 1.25, 1.05, 1.45, .85].map((z) => e.near(...at(z), 0)), [1, 1, 1, 0, 0]);
  assert.deepEqual([-1.12, -1.28, -.9, -1.5].map((x) => e.near(...at(1.15, x), 0)), [1, 1, 0, 0]);
  // The same place on the screen has nothing to take once the player looks at the window, or stands far away.
  const place = at(1.15);
  look(Math.PI, 0);
  wait(.05);
  assert.equal(e.near(...place, 0), 0);
  const far = atSwitch();
  far.e.walk(BACK, 0, 0, far.now());
  far.wait(1);
  assert.equal(far.e.near(...far.at(1.15), 0), 0, 'from the window');
});

test('swiping the switch up turns the lamp on and the day into night, and down brings the day back', () => {
  const {e, at, now, swipe, wait, night, lean, sun, letGo} = atSwitch(), day = [night(), lean(), sun()];
  assert.ok(day[0] == 0 && day[1] < 0 && day[2] == 25, `down, by day: ${day}`);
  assert.equal(wait(.5) & 15, 0, 'at rest');
  assert.equal(swipe(1.12, 1.22), 1);
  assert.equal(wait(1 / 60) & 12, 12, 'held, and it moves');
  letGo();
  assert.equal(wait(1) & 7, 0, 'let go, and nothing for the workers to trace');
  assert.deepEqual([night(), sun()], [1, 0]);
  near(lean(), -day[1], 'up');
  assert.equal(wait(.5) & 15, 0, 'at rest again');
  // Up again changes nothing.
  swipe(1.12, 1.25);
  letGo();
  wait(1);
  assert.equal(night(), 1);
  // In one hold down and up and down.
  assert.equal(swipe(1.2, 1.1), 1);
  wait(1);
  assert.equal(night(), 0);
  for (const [z, is] of [[1.18, 1], [1.24, 1], [1.17, 0]]) {
    e.drag(...at(z), now());
    wait(1);
    assert.equal(night(), is, `at ${z}`);
  }
});

test('a tap or a small slip leaves the switch, and a swipe within one tick flips it', () => {
  const {swipe, wait, night, lean, letGo, look, e, at, now} = atSwitch(), down = lean();
  swipe(1.15, 1.15);
  letGo();
  swipe(1.15, 1.18);
  assert.ok(lean() > down, 'it gives way a little');
  letGo();
  wait(1);
  near(lean(), down, 'back');
  assert.equal(night(), 0);
  swipe(1.1, 1.2, 1);
  letGo();
  wait(1);
  assert.equal(night(), 1);
  // A locked mouse holds it in the middle of the picture, and looking drags.
  const [, y] = at(1.18);
  look(0, -Math.atan(y / L.FOCAL));
  wait(.05);
  assert.equal(e.grab(0, 0, 0, now()), 1);
  look(0, .06);
  letGo();
  wait(1);
  assert.equal(night(), 0);
});

test('walking off lets go of the switch, and it moves alike on any frame rate', () => {
  const {e, swipe, wait, night, now} = atSwitch();
  swipe(1.15, 1.16);
  e.walk(BACK, 0, 0, now());
  assert.equal(wait(.1) & 4, 4);
  wait(1.5);
  assert.equal(wait(.1) & 4, 0);
  assert.equal(night(), 0);
  const run = (rate) => {
    const {e, floats} = start();
    e.frame(0, 1.5);
    e.look(Math.PI - .34, .1, 0);
    e.walk(FORWARD, 0, 0, 0);
    e.frame(400, 1.5);
    e.walk(0, 0, 0, 400);
    e.frame(500, 1.5);
    assert.equal(e.grab(0, -.5, 0, 500), 1);
    e.drag(0, -.2, 600);
    for (let t = 600; t < 800; t += 1000 / rate) e.frame(t, 1.5);
    e.frame(800, 1.5);
    return [...floats(L.PTR_CONSTANTS, 4 * L.LIGHT_CONSTANTS)];
  };
  assert.deepEqual(run(50), run(125));
  assert.ok(run(50)[39] > 0 && run(50)[39] < 1, 'dusk');
});

// Someone at the open niche. `take` flips the switch that is so many from the left, by a swipe up or down.
function atNiche(room = start()) {
  const visit = atTable(room), {e, floats, pass, clock, look, eye, turn, facing} = visit, constants = floats(L.PTR_CONSTANTS, 4 * L.LIGHT_CONSTANTS);
  const place = (which, up = 0) => {
    const m = floats(L.PTR_FRAME, 16), y = L.NICHE_Y + L.NICHE_WIDE * (1 - (which + .5) / 4), x = L.NICHE_X + L.NICHE_DEEP - L.PLATE_DEEP;
    const [X, Y, , W] = [0, 1, 2, 3].map((i) => m[i] * x + m[4 + i] * (EYE + up) - m[8 + i] * y + m[12 + i]);
    return [X / W, Y / W];
  };
  const go = (keys, seconds) => (e.walk(keys, 0, 0, clock()), pass(seconds), e.walk(0, 0, 0, clock()), pass(.1));
  // Every order of colours, as the right one is a secret.
  const open = () => {
    for (let i = 0; i < 4 * 27; i++) [(i % 4 - facing() + 4) % 4, ...[4, 12, 36].map((n) => 1 + (i / n | 0) % 3)].forEach((quarters) => turn(quarters, .02));
    pass(3);
  };
  // Around the table's far end to the right wall, and face it.
  const cross = () => {
    e.look(-.95, -.65, clock());
    go(FORWARD, .6);
    go(1, 1.4);
    e.look(Math.PI / 2, 0, clock());
    for (let i = 0; i < 3; i++) { const far = -eye()[2] - 1.2; go(far > 0 ? 1 : 2, Math.abs(far) / 2.2); }
  };
  const take = (which, up) => {
    const taken = e.grab(...place(which, up ? -.03 : .03), 0, clock());
    e.drag(...place(which, up ? .03 : -.03), clock());
    e.letGo(clock());
    return pass(.5), taken;
  };
  return {...visit, constants, place, go, open, cross, take, ups: () => [...constants.subarray(48, 52)].map((lean) => +(lean > 0)), weather: () => [...constants.subarray(44, 47)], bolt: () => [...constants.subarray(52, 56)], ball: () => [...constants.subarray(56, 59)]};
}

test('four switches as the one on the wall are in the niche, all off, and work only while it is open', () => {
  const room = start(), all = corners(room), rockers = [0, 1, 2, 3].map((which) => all.filter(({mat, p}) => mat == L.MAT_ROCKER && p[0] > 2 && secretAt(p[1]) == which));
  const other = all.filter(({mat, p}) => mat == L.MAT_ROCKER && p[0] < 2);
  for (const [which, list] of rockers.entries()) {
    assert.equal(list.length, other.length);
    const [x, y, z] = span(list), [wide, , tall] = span(other);
    near(y[1] - y[0], wide[1] - wide[0], 'as wide');
    near(z[1] - z[0], tall[1] - tall[0], 'as tall');
    near((y[0] + y[1]) / 2, L.NICHE_Y + .525 - .15 * which, 'in a row');
    near((z[0] + z[1]) / 2, EYE, 'at eye level', .003);
    assert.ok(x[0] > 2.2 && x[1] < 2.27, `${x}`);
    for (let i = 0; i < list.length; i += 3) {
      const [a, b, c] = list.slice(i, i + 3).map(({p}) => p), [u, v] = [b, c].map((q) => q.map((x, k) => x - a[k])), n = list[i].n;
      assert.ok((u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2] > -1e-12, `triangle ${i / 3} of ${which}`);
    }
  }
  // Behind the shut panel there is nothing to take.
  const shut = atNiche();
  shut.cross();
  assert.deepEqual([[0, 1, 2, 3].map((i) => shut.e.near(...shut.place(i), 0)), shut.take(0, true), shut.ups()], [[0, 0, 0, 0], 0, [0, 0, 0, 0]]);
  const {e, open, cross, place, take, ups, weather, go, eye, clock, pass, floats} = atNiche();
  open();
  cross();
  // The camera has them sharp, and not the wall around them.
  near(1 / floats(L.PTR_LENS, 3)[2], L.NICHE_X + L.NICHE_DEEP - eye()[0], 'the focus', .01);
  assert.deepEqual([ups(), weather()], [[0, 0, 0, 0], [0, 0, 0]], 'off');
  assert.deepEqual([[0, 1, 2, 3].map((i) => e.near(...place(i), 0)), e.near(...place(1.5), 0), e.near(...place(0, .3), 0)], [[1, 1, 1, 1], 0, 0]);
  // Each flips alone, and only the first one from the left brings rain.
  for (const [which, now] of [[3, [0, 0, 0, 1]], [1, [0, 1, 0, 1]], [2, [0, 1, 1, 1]]]) assert.deepEqual([take(which, true), ups()], [1, now]);
  pass(20);
  assert.deepEqual(weather(), [0, 0, 0]);
  assert.equal(e.drops(), 0);
  take(1, false);
  assert.deepEqual(ups(), [0, 0, 1, 1]);
  take(0, true);
  pass(20);
  assert.deepEqual([ups(), weather()], [[1, 0, 1, 1], [1, 1, 1]]);
  // A metre from its plate is the most, as for all else.
  go(BACK, .25);
  const away = L.NICHE_X + L.NICHE_DEEP - L.PLATE_DEEP - eye()[0];
  assert.ok(away > 1 && !e.near(...place(1), 0), `from ${away} m`);
  assert.equal(e.grab(...place(0), 0, clock()), 0);
});

test('each flip of the second switch, up or down, brings one lightning 20 seconds later, where the player sees it', () => {
  const {e, open, cross, take, pass, go, bolt, floats, clock} = atNiche();
  open();
  cross();
  // The seconds until it flashes, and how bright it is in every tick from then on until it is over.
  const strike = () => {
    let waited = 0;
    for (; !bolt()[0] && waited < 30; waited += 1 / 60) pass(1 / 60);
    const levels = [];
    for (; bolt()[0]; pass(1 / 60)) levels.push(bolt()[0]);
    return [waited, levels];
  };
  assert.deepEqual(bolt(), [0, 0, 0, 0]);
  for (const [i, up] of [true, false].entries()) {
    take(1, up);
    const [waited, levels] = strike();
    near(waited, 19.5, 'half a second after the flip it is still this far', .05);
    assert.ok(levels[0] > .8 && levels.length < 75, `${levels}`);
    // It flashes twice and no more, or it could bring on a seizure.
    assert.equal(levels.filter((x, i) => i && x > levels[i - 1]).length, 1);
    assert.deepEqual([bolt()[0], bolt()[2], bolt()[3]], [0, i + 1, 0]);
    // The line from the eye goes between the curtains, clear of the window's middle.
    const [x, , z] = floats(L.PTR_FRAME, L.FRAME_EYE_START + 3).slice(L.FRAME_EYE_START), sine = bolt()[1], slope = sine / Math.sqrt(1 - sine ** 2);
    const [pane, hung] = [2.745, 2.38].map((y) => x + slope * (y + z)), hang = drape({floats}), row = Math.round(EYE / 2.39 * (L.DRAPE_HIGH - 1));
    assert.ok(Math.abs(pane) > .12 && Math.abs(pane) < .84, `${pane}`);
    assert.ok(hung > hang.point(0, row, L.DRAPE_WIDE - 1).p[0] && hung < hang.point(1, row, 0).p[0], `${hung}`);
  }
  // Three at once come one after the other, and nothing else follows.
  for (const up of [true, false, true]) take(1, up);
  const from = clock(), starts = [];
  for (let i = 0, was = 0; i < 60 * 40; i++, was = bolt()[2]) if (pass(1 / 60), bolt()[2] != was) starts.push((clock() - from) / 1000);
  assert.equal(starts.length, 3 + 1, 'the first reading and three strikes');
  assert.ok(starts.slice(1).every((at, i) => !i || at - starts[i] > 1.19), `${starts}`);
});

test('the third switch brings nothing, and the fourth a mirror ball that comes down, lights up and turns until it is off', () => {
  const {e, open, cross, take, pass, ball, bolt, weather, constants} = atNiche();
  open();
  cross();
  const before = [...constants.subarray(0, 48), ...constants.subarray(52)];
  take(2, true);
  pass(40);
  assert.deepEqual([...constants.subarray(0, 48), ...constants.subarray(52)], before);
  // Out of sight above the niche's ceiling, all of it.
  near(ball()[2], L.BALL_UP, 'it waits');
  assert.ok(L.BALL_Z + ball()[2] - L.BALL_R > L.NICHE_Z + L.NICHE_TALL);
  take(3, true);
  assert.ok(ball()[0] == 0 && ball()[2] < L.BALL_UP && ball()[2] > 0, 'on its way, and dark');
  pass(3);
  const [bright, turn, high] = ball();
  assert.ok(bright > 0 && high == 0);
  pass(2.6);
  near((ball()[1] - turn + 1) % 1, .1, 'it turns', .005);
  assert.deepEqual([ball()[0], bolt()[0], weather()], [bright, 0, [0, 0, 0]]);
  take(3, false);
  pass(3);
  assert.equal(ball()[0], 0);
  near(ball()[2], L.BALL_UP, 'and is gone');
  assert.equal(pass(1) & 8, 0, 'nothing moves');
});

test('the mirror ball hangs in the niche, clear of its walls and of the switches, with four lamps above it', () => {
  const all = corners(start()), ball = span(all.filter(({mat}) => mat == L.MAT_BALL)), plates = all.filter(({mat, p}) => mat == L.MAT_ROCKER && p[0] > 2);
  assert.ok(ball[0][0] > L.NICHE_X + .03 && ball[0][1] < L.NICHE_X + L.NICHE_DEEP - .03, `${ball[0]}`);
  assert.ok(ball[2][0] > Math.max(...plates.map(({p}) => p[2])) + .02, `${ball[2]}`);
  const lamps = all.filter(({mat}) => mat == L.MAT_SPOT), corner = ({p}) => +(p[0] > L.BALL_X) + 2 * (p[1] > L.BALL_Y);
  assert.deepEqual([...new Set(lamps.map(corner))].sort(), [0, 1, 2, 3]);
  assert.ok(lamps.every(({p}) => p[0] > L.NICHE_X && p[0] < L.NICHE_X + L.NICHE_DEEP && p[1] > L.NICHE_Y && p[1] < L.NICHE_Y + L.NICHE_WIDE));
});

test('rain gathers on the window as drops that join and run down, and dries when it is over', () => {
  const {e, open, cross, take, pass, weather, constants, floats} = atNiche(), list = () => { const n = e.drops(); return Array.from({length: n}, (_, i) => floats(L.PTR_GLASS, 4 * n).slice(4 * i, 4 * i + 4)); };
  open();
  cross();
  const sun = constants[4];
  take(0, true);
  // The sky closes first, and then it falls. The sun goes with it.
  pass(1);
  const [grey, falls] = weather();
  assert.ok(grey > 0 && grey < 1 && !falls && constants[4] < sun && constants[4] > 0, `${[grey, falls]}`);
  pass(9);
  const few = list().length;
  assert.ok(few > 50, `${few} drops`);
  assert.equal(constants[4], 0);
  pass(30);
  const all = list();
  assert.ok(all.length > 3 * few && all.length <= L.GLASS_DROPS, `${few}, then ${all.length} drops`);
  // On the two sashes' glass, up to a few millimetres large, and some of them on their way down.
  assert.ok(all.every(([x, z, r]) => Math.abs(x) > .056 && Math.abs(x) < .894 && z > .6 && z < 2.21 && r >= .0003 && r <= .0081));
  const running = all.filter(([, , , v]) => v > 0);
  assert.ok(running.length > 5 && running.length < 200 && running.every(([, , r]) => r > .002), `${running.length} run`);
  take(0, false);
  pass(7);
  const [clear, over, wet] = weather();
  assert.ok(!clear && !over && wet > .5 && constants[4] == sun, 'the sun is back, and all is wet still');
  pass(200);
  assert.deepEqual([weather(), e.drops()], [[0, 0, 0], 0]);
});

test('the puzzle brings the boat however the star and the switches are, and nothing takes back the niche, the rain or the boat', () => {
  const niche = atNiche(), {open, cross, take, ups, weather, dial} = niche;
  open();
  cross();
  for (const which of [0, 2]) take(which, true);
  niche.pass(20);
  assert.deepEqual([ups(), weather()], [[1, 0, 1, 0], [1, 1, 1]]);
  const wide = dial()[3], {go, turn, pass, loose, close, lay, boat} = atPuzzle(niche, null, 60, niche.clock());
  // Both sides of the table, from the right wall around its near end.
  turn(0);
  for (const stop of [[[.85, .3]], [[.85, -.4]], [[.95, -1.4], [-.95, -1.4]], [[-.85, -.5]], [[-.85, .1]]]) turn(0), go(...stop), loose().filter(close).forEach(lay);
  assert.deepEqual(loose(), []);
  turn(Math.PI);
  assert.equal(boat()[3], 1);
  pass(1);
  assert.deepEqual([ups(), weather(), dial()[3], boat()[3]], [[1, 0, 1, 0], [1, 1, 1], wide, 1]);
});

test('it rains alike on any frame rate', () => {
  // The niche is opened by the same steps, and then the time passes in frames of another length.
  const run = (rate) => {
    const {e, open, cross, take, clock, floats} = atNiche();
    open();
    cross();
    take(0, true);
    const from = clock();
    for (let i = 1; i <= 20 * rate; i++) e.frame(from + 1000 * i / rate, 1.5);
    return Buffer.from(floats(L.PTR_GLASS, 4 * e.drops()).slice().buffer);
  };
  const slow = run(25), fast = run(125);
  assert.ok(slow.length > 16000 && slow.equals(fast));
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
  near(ends(deck, 'z')[1], L.PIER_DECK, 'the deck', .025);
  near(ends(deck, 'out')[1], L.PIER_LONG + 2 * L.PIER_HEAD, 'its end', .1);
  ends(way, 'across').forEach((x, i) => near(x, [-L.PIER_HALF, L.PIER_HALF][i], 'its side', .03));
  // Nothing of it but piles and their braces reaches down to where a wave can.
  assert.ok(ends(at.filter(({mat}) => mat != L.MAT_PILE && mat != L.MAT_TIMBER), 'z')[0] > L.SEA_LEVEL + 2.5);
  assert.ok(ends(of(L.MAT_PILE), 'z')[0] < L.SEA_LEVEL - 4);
  // Its end is a bare platform: nothing on it is taller than the railing and the ropes' posts.
  assert.ok(ends(at.filter(({out}) => out > L.PIER_LONG), 'z')[1] < L.PIER_DECK + 1.2);
  assert.ok(all.every(({p, n}) => p[1] > 2.8 && Math.abs(Math.hypot(...n) - 1) < .01), 'nothing of it is in the house');
});

test('no two boards, posts or piles of the pier are quite the same', () => {
  const room = start(), n = room.count, all = corners({...room, count: n + room.e.pier()}).slice(n).map(({p, mat}) => {
    const x = p[0] - L.PIER_X, y = p[1] + L.PIER_Z;
    return {mat, z: p[2] - L.PIER_DECK, across: x * L.PIER_COS - y * L.PIER_SIN, out: x * L.PIER_SIN + y * L.PIER_COS};
  });
  // The way's boards, by where they lie: how far each reaches to the right, and how high.
  const boards = new Map();
  for (const {mat, z, across, out} of all) if (mat == L.MAT_DECK && z > -.02 && out > .1 && out < L.PIER_LONG - .1) {
    const i = Math.floor(out / L.PIER_BOARD), board = boards.get(i) ?? [0, -1];
    boards.set(i, [Math.max(board[0], across), Math.max(board[1], z)]);
  }
  assert.ok(boards.size > .95 * (L.PIER_LONG - .2) / L.PIER_BOARD, `${boards.size} boards`);
  for (const [k, least] of [[0, .01], [1, .004]]) {
    const each = [...boards.values()].map((board) => board[k]), many = new Set(each.map((v) => v.toFixed(4))).size;
    assert.ok(Math.max(...each) - Math.min(...each) > least && many > 30, `${many} of ${each.length}`);
  }
  // But one can walk on them: none sticks out by more than a few centimetres.
  assert.ok([...boards.values()].every(([, z]) => Math.abs(z) < .03));
  // The tops of the railing's posts are not where their feet are, and not in one line.
  const posts = all.filter(({mat, z, out}) => mat == L.MAT_PILE && z > .95 && z < 1.05 && out < L.PIER_LONG - 1).map(({across}) => Math.abs(across));
  assert.ok(Math.max(...posts) - Math.min(...posts) > .13 && Math.max(...posts) < L.PIER_HALF + .1, `${Math.min(...posts)} to ${Math.max(...posts)}`);
});

test('rocks lie on the shore, clear of the house and the pier, and grass grows between them', () => {
  const {e, floats} = start();
  e.shore();
  const LISTS = L.STONE_SHAPES * L.STONE_DETAILS, lists = floats(L.PTR_LISTS, LISTS + 2), sum = (list) => list.reduce((a, b) => a + b, 0);
  const count = sum(lists.subarray(0, LISTS)), blades = sum(lists.subarray(LISTS)), rows = (at, n) => Array.from({length: n}, (_, i) => floats(at, 8 * n).subarray(8 * i, 8 * i + 8));
  const stones = rows(L.PTR_STONES, count), tufts = rows(L.PTR_TUFTS, blades);
  assert.ok(count > 1500 && count < 4000 && blades > 8000 && blades < 24000, `${count} rocks and ${blades} tufts`);
  // How a rock's shape goes: a closed ball without spikes, whose directions look outwards. The last shapes are what the sea threw between them:
  // long logs, which say 2 where rocks say how open they are, and heaps of weed, which say 4 and more.
  const points = 6 * (L.STONE_CELLS + 1) ** 2, shapes = floats(L.PTR_SHAPES, 7 * points * L.STONE_SHAPES);
  for (let i = 0; i < shapes.length; i += 7) {
    const [x, y, z, a, b, c, open] = shapes.subarray(i), far = Math.hypot(x, y, z), which = i / 7 / points | 0;
    assert.ok(far < 1.25 && Math.abs(Math.hypot(a, b, c) - 1) < .01, `point ${i / 7}`);
    if (which < L.STONE_LOGS) assert.ok(far > .4 && (x * a + y * b + z * c) / far > .2 && open > .2 && open <= 1, `point ${i / 7}`);
    else if (which < L.STONE_SHAPES - 1) assert.ok(open == 2 && Math.hypot(y, z) < .3, `point ${i / 7}`);
    else assert.ok(open >= 4 && open <= 5 && Math.abs(y) < .45, `point ${i / 7}`);
  }
  const pier = (x, z) => [(x - L.PIER_X) * L.PIER_COS + (z - L.PIER_Z) * L.PIER_SIN, (x - L.PIER_X) * L.PIER_SIN - (z - L.PIER_Z) * L.PIER_COS];
  for (const [x, y, z, size, ...turn] of stones) {
    near(Math.hypot(...turn), 1, 'a turn', .001);
    assert.ok(-z - 1.2 * size > 2.8, 'none is in the house');
    const [across, out] = pier(x, z);
    if (Math.abs(across) < L.PIER_HALF && out > 0) assert.ok(y + .8 * size < L.PIER_DECK, 'none comes through the deck');
  }
  // Some logs, and more weed. The sea reaches where they lie, but only when it is high.
  let at = 0;
  const kinds = Array.from({length: LISTS}, (_, i) => { const list = stones.slice(at, at += lists[i]); return {shape: i % L.STONE_SHAPES, list}; });
  const [logs, weed] = [(shape) => shape >= L.STONE_LOGS && shape < L.STONE_SHAPES - 1, (shape) => shape == L.STONE_SHAPES - 1].map((of) => kinds.flatMap(({shape, list}) => of(shape) ? list : []));
  assert.ok(logs.length >= 20 && logs.length < 200 && weed.length > 20 && weed.length < 300, `${logs.length} logs and ${weed.length} heaps of weed`);
  assert.ok([...logs, ...weed].every(([, y]) => y > L.SEA_LEVEL + 1 && y < L.SEA_LEVEL + 7.5));
  // Small stones and boulders.
  const sizes = kinds.flatMap(({shape, list}) => shape < L.STONE_LOGS ? list.map((s) => s[3]) : []);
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

// Where the player stands in the room, by where they walk from the start, and which way they look.
const VIEWS = [
  {name: 'from the start', aspect: 2}, {name: 'at the window', steps: [[0, 1, 3], [1, 0, .55]], look: [-.26, .1], aspect: 2.7}, {name: 'down from it', steps: [[0, 1, 3], [1, 0, .55]], look: [-.26, .8], aspect: 2.7},
  {name: 'aside from it', steps: [[0, 1, 3], [1, 0, .55]], look: [-1.2, .2], aspect: 2.7}, {name: 'upright', steps: [[0, 1, 3]], look: [-.2, .3], aspect: .5}, {name: 'from the back', steps: [[0, -1, 3]], look: [-.3, 0], aspect: 1.8},
];
test('only what shows through the window is drawn outside, and nothing that shows is left out', () => {
  const room = start(), {e, floats} = room, LISTS = L.STONE_SHAPES * L.STONE_DETAILS, sum = (list) => list.reduce((a, b) => a + b, 0);
  e.shore();
  const counts = floats(L.PTR_COUNTS, LISTS + 2 + 4 * L.GRID_STRIPS), lists = floats(L.PTR_LISTS, LISTS + 2), total = sum(lists), V = floats(L.PTR_FRAME, 16);
  const own = (n, at) => Array.from({length: n}, (_, i) => floats(at, 8 * n).slice(8 * i, 8 * i + 8));
  const all = [...own(sum(lists.subarray(0, LISTS)), L.PTR_STONES), ...own(sum(lists.subarray(LISTS)), L.PTR_TUFTS)], cells = 6 * (L.GRID_ACROSS - 1) * (L.GRID_OUT - 1);
  // At first it is everything, which the page draws its shadows and its picture from above with.
  assert.deepEqual([...counts.subarray(0, LISTS + 2)], [...lists]);
  assert.ok(own(total, L.PTR_SHOWN).every((row, i) => row.join() == all[i].join()));
  for (const grid of [0, 1]) assert.equal(sum(counts.subarray(LISTS + 2).filter((_, i) => i % 2 && (i / 2 | 0) / L.GRID_STRIPS >> 0 == grid)), cells);
  // The corners of the window in the picture, and whether a point outside shows through it.
  const place = ([x, y, z]) => { const [X, Y, , W] = [0, 1, 2, 3].map((i) => V[i] * x + V[4 + i] * y + V[8 + i] * z + V[12 + i]); return [X, Y, W]; };
  const shows = (p) => {
    const [X, Y, W] = place(p), eye = floats(L.PTR_FRAME, L.FRAME_EYE_START + 3).subarray(L.FRAME_EYE_START), k = (-2.745 - eye[2]) / (p[2] - eye[2]);
    return W > 0 && Math.abs(X) < W && Math.abs(Y) < W && Math.abs(eye[0] + k * (p[0] - eye[0])) < 1 && Math.abs(eye[1] + k * (p[1] - eye[1]) - 1.4) < .9;
  };
  // As ring() in outside.vert has the grids' points.
  const point = (col, row, first, grow) => { const turn = (col / (L.GRID_ACROSS - 1) - .5) * L.GRID_TURN, r = first * grow ** row; return [Math.sin(turn) * r, -Math.cos(turn) * r - L.GRID_BACK]; };
  const G = floats(L.PTR_GROUND, 4 * L.GROUND_ACROSS * L.GROUND_OUT), clamp = (v, n) => Math.max(0, Math.min(n - 1, v));
  const high = (x, z) => G[4 * (clamp(Math.round(-z / L.GROUND_STEP), L.GROUND_OUT) * L.GROUND_ACROSS + clamp(Math.round(x / L.GROUND_STEP + L.GROUND_ACROSS / 2), L.GROUND_ACROSS))];
  let now = 0;
  for (const {name, steps = [], look = [0, 0], aspect} of VIEWS) {
    // Back to the start.
    e.init();
    const pass = (seconds) => { for (let i = 0; i < seconds * 60; i++) e.frame(now += 1000 / 60, aspect); };
    pass(.1);
    if (steps.length) e.look(-.34, 0, now);
    for (const [right, ahead, seconds] of steps) e.walk(0, right, ahead, now), pass(seconds);
    e.walk(0, 0, 0, now);
    e.look(look[0] + (steps.length ? .34 : 0), look[1], now);
    pass(.2);
    assert.equal(e.sight(1), 3, name);
    assert.equal(e.sight(1), 1, 'the same view is not worked out again');
    const n = sum(counts.subarray(0, LISTS + 2)), shown = new Set(own(n, L.PTR_SHOWN).map((row) => row.join()));
    const must = all.filter(([x, y, z, size], i) => shows([x, y, z]) && !(i < total - sum(lists.subarray(LISTS)) && y + 1.3 * size < L.SEA_LEVEL - 2.5));
    // Only a rock that others or the bank hide may be missing: from the eye to its top, and to both sides of that, something is in the way.
    const eye = [...floats(L.PTR_FRAME, L.FRAME_EYE_START + 3).subarray(L.FRAME_EYE_START)], rocks = all.slice(0, total - sum(lists.subarray(LISTS)));
    for (const row of must) if (!shown.has(row.join())) {
      const [x, y, z, size] = row, away = Math.hypot(x - eye[0], z - eye[2]), aside = [(eye[2] - z) / away * size, (x - eye[0]) / away * size];
      assert.ok(rocks.some((rock) => rock == row), `${name}: a tuft is missing`);
      for (const [side, up] of [[0, .8], [.6, .5], [-.6, .5]]) {
        const top = [x + side * aside[0], y + up * size, z + side * aside[1]], to = top.map((v, i) => v - eye[i]), long = Math.hypot(...to), d = to.map((v) => v / long);
        const blocked = rocks.some((rock) => {
          if (rock == row) return false;
          const off = eye.map((v, i) => rock[i] - v), along = off.reduce((s, v, i) => s + v * d[i], 0);
          return along > 0 && along < long && Math.hypot(...off.map((v, i) => v - along * d[i])) < .95 * rock[3];
        }) || Array.from({length: 200}, (_, i) => i / 200).some((t) => eye[1] + t * to[1] < high(eye[0] + t * to[0], eye[2] + t * to[2]) && eye[2] + t * to[2] < -3);
        assert.ok(blocked, `${name}: the rock at ${row} is missing`);
      }
    }
    // From inside the room the sill hides the shore, nearly.
    assert.ok(steps.length < 2 ? n < .1 * total : must.length > 100 && n < .6 * total, `${name}: ${n} of ${total}, ${must.length} of them for sure`);
    let drawn = 0;
    for (const [grid, first, grow] of [[0, L.LAND_FIRST, L.LAND_GROW], [1, L.SEA_FIRST, L.SEA_GROW]]) for (let col = 0; col < L.GRID_ACROSS - 1; col++) {
      const strip = col / L.GRID_STRIP | 0, wide = Math.min(L.GRID_STRIP, L.GRID_ACROSS - 1 - strip * L.GRID_STRIP), at = LISTS + 2 + 2 * (grid * L.GRID_STRIPS + strip);
      // The rows of the strip that are drawn, from the indices that outside.js gives to them.
      const from = (counts[at] / 6 - strip * L.GRID_STRIP * (L.GRID_OUT - 1)) / wide, to = from + counts[at + 1] / 6 / wide;
      if (counts[at + 1]) assert.ok(Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to <= L.GRID_OUT - 1);
      drawn += to - from;
      for (let row = 0; row < L.GRID_OUT - 1; row++) {
        const [x, z] = point(col, row, first, grow);
        // A wave lifts and carries the sea, and ground below the lowest one never shows.
        const heights = grid ? [-2.5, 0, 2.5].map((y) => L.SEA_LEVEL + y) : high(x, z) > L.SEA_LEVEL - 2.3 ? [high(x, z)] : [];
        if (heights.some((y) => shows([x, y, z]))) assert.ok(row >= from && row < to, `${name}: grid ${grid} lacks cell ${col}, ${row}`);
      }
    }
    assert.ok(6 * drawn < (steps.length < 2 ? .6 : 1.2) * cells, `${name}: ${6 * drawn} of ${2 * cells}`);
    if (name != 'at the window') continue;
    // Less grass is a first part of each list.
    const grown = [...counts.subarray(LISTS, LISTS + 2)];
    for (const share of [.5, 0]) {
      assert.equal(e.sight(share), 3);
      grown.forEach((n, i) => assert.ok(Math.abs(counts[LISTS + i] - share * n) <= .1 * n, `${counts[LISTS + i]} of ${n}`));
    }
  }
  // With the window behind the player there is nothing.
  e.look(Math.PI, 0, now);
  e.frame(now += 20, 1.8);
  assert.equal(e.sight(1), 0);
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

// A line such as `const vec3 SUN = vec3(1, 2, 3);` of a shader, or `const SUN: Vec3 = [1., 2., 3.];` of Rust.
const written = (file, name) => new RegExp(`\\b${name}(?:: Vec3)? = (?:vec3\\(|\\[)([^)\\]]+)`).exec(read('src/applications/interior/' + file))[1].split(',').map(Number);
test('the clear sky is blue above and pale at the horizon, brightest around the sun, and one for all who read it', () => {
  const table = start().floats(L.PTR_AIR, 4 * L.AIR_SIDE * L.AIR_ROWS), sun = written('scene.rs', 'SUN_AT');
  assert.ok(table.every((x) => Number.isFinite(x) && x >= 0));
  // As `air` in sky.glsl adds the rows up, `turn` degrees beside the sun and `rise` above the horizon.
  const air = (turn, rise) => {
    const [a, b] = [Math.atan2(sun[0], sun[1]) + turn * Math.PI / 180, rise * Math.PI / 180], d = [Math.sin(a) * Math.cos(b), Math.cos(a) * Math.cos(b), Math.sin(b)];
    const c = d.reduce((sum, x, i) => sum + x * sun[i], 0), at = Math.round(Math.sqrt(d[2]) * (L.AIR_SIDE - 1));
    const phases = [.0596831 * (1 + c * c), (1 - .78 ** 2) / (4 * Math.PI * (1 + .78 ** 2 - 1.56 * c) ** 1.5), 1];
    return [0, 1, 2].map((i) => phases.reduce((sum, phase, row) => sum + phase * table[4 * (row * L.AIR_SIDE + at) + i], 0));
  };
  const up = air(0, 90), away = air(150, 30), low = air(150, 1), near_ = air(0, 26), blue = ([r, , b]) => b / r;
  assert.ok(blue(up) > 2 && blue(away) > 2.5, `${up}, ${away}`);
  assert.ok(blue(low) < .8 * blue(away) && low[1] > 1.5 * away[1], `${low}`);
  assert.ok(near_[1] > 10 * up[1] && blue(near_) < 1.2, `${near_}`);
  // Among the clouds the sun is brighter than at the shore, and whiter.
  const day = written('air.rs', 'DAY'), clouds = [0, 1, 2].map((row) => table[4 * row * L.AIR_SIDE + 3]);
  assert.ok(clouds.every((x, i) => x > day[i] && x < 1.6 * day[i]) && blue(clouds) > blue(day), `${clouds}`);
  // What Rust and the shaders each write down.
  assert.deepEqual(written('sky.glsl', 'SUNLIGHT'), day);
  const [x, y, z] = sun;
  assert.deepEqual(written('sky.glsl', 'SUN'), [x, z, -y]);
});

test('a view of the outdoors darkens the room, one of the room brightens the outdoors, and what is looked at is sharp', () => {
  let now = 0;
  const {e, floats} = start(), lens = () => [...floats(L.PTR_LENS, 3)], pass = (seconds, rate = 60) => { for (let i = 0; i < seconds * rate; i++) e.frame(now += 1000 / rate, 2); };
  pass(2);
  // From the start the window is a small part of the picture, but in its middle: 0 is far away, or else 1 over the metres.
  const [room, out, sharp] = lens();
  assert.ok(room > .9 && room <= 1 && out > 1.25 && out <= 1.35 && sharp == 0, `${[room, out, sharp]}`);
  // Up to the window.
  e.look(-.34, 0, now);
  e.walk(0, 0, 1, now);
  pass(3);
  e.walk(0, 1, 0, now);
  pass(.55);
  e.walk(0, 0, 0, now);
  e.look(.12, .1, now);
  pass(4);
  const there = lens();
  assert.ok(there[0] < .5 && there[1] < 1.12 && there[2] < .02, `${there}`);
  // Down at the floor: the room gets its light back, but takes a moment for it, and the camera looks at something close.
  e.look(Math.PI - .5, 1, now);
  pass(1 / 60);
  const [first] = lens();
  assert.ok(first > there[0] && first < there[0] + .1, `${there[0]}, then ${first}`);
  pass(4);
  const down = lens();
  assert.ok(down[0] > .95 && down[2] > .3, `${down}`);
  // A pause leaves it as it is, and nothing is ever more than a number.
  now += 60000;
  pass(.1);
  assert.ok(lens().every(Number.isFinite));
});

test('by night the camera takes in as much of the outdoors as of the room', () => {
  const {wait, swipe, letGo, look, floats} = atSwitch();
  swipe(1.12, 1.22);
  letGo();
  wait(5);
  look(Math.PI, 0);
  wait(5);
  const [room, out] = floats(L.PTR_LENS, 2);
  near(room, 1, 'the room', .02);
  near(out, 1, 'outdoors', .02);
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

// The light in the atlas of a clear day (0), by night (1) or of an overcast day (2), from half floats.
const halves = ({e}, which = 0) => Float32Array.from(new Uint16Array(e.memory.buffer, e.ptr(L.PTR_LIT) + (which ? 16 * L.LIGHT_SIDE ** 2 * which : 0), 4 * L.LIGHT_SIDE * e.rows()), (x) =>
  (x >> 10 & 31 ? (1 + (x & 1023) / 1024) * 2 ** ((x >> 10 & 31) - 15) : (x & 1023) / 2 ** 24) * (x >> 15 ? -1 : 1));

// The sun and two passes, as rays.js does them, with the points shared out as `share` says.
function lit(share) {
  const room = start(), {e, floats, bytes} = room, n = e.points(), cuts = share.map((part) => e.row(part * n | 0));
  assert.deepEqual([cuts[0], cuts.at(-1)], [0, n]);
  const parts = cuts.slice(1).map((to, i) => [cuts[i], to]).reverse();
  for (const [from, to] of parts) e.sun(from, to);
  e.dawn();
  for (let pass = 1; pass <= 2; pass++) {
    for (const [from, to] of parts) e.trace(pass, from, to);
    e.settle(0);
  }
  const rows = e.rows(), fine = L.LIGHT_SIDE * L.LIGHT_FINE;
  const light = halves(room), sun = bytes(L.PTR_SUNLIT, fine * rows * L.LIGHT_FINE);
  // What an atlas has where the shader looks it up, for a corner of the mesh.
  const at = (list, wide, stride) => ([s, t]) => {
    const k = wide / L.LIGHT_SIDE, i = Math.floor(s * wide) + wide * Math.floor(t * rows * k);
    return [...list.subarray(i * stride, (i + 1) * stride)];
  };
  return {...room, n, light, sun, rows, lightAt: at(light, L.LIGHT_SIDE, 4), lampAt: at(halves(room, 1), L.LIGHT_SIDE, 4), greyAt: at(halves(room, 2), L.LIGHT_SIDE, 4), sunAt: at(sun, fine, 1)};
}

let whole;
test('the light does not depend on how the workers share it', () => {
  whole = lit([0, 1]);
  const shared = lit([0, .13, .4, .77, 1]), {n} = whole;
  assert.ok(n > 1e5 && n <= L.LIGHT_SIDE * whole.rows && whole.rows <= L.LIGHT_SIDE);
  for (const [at, size] of [[L.PTR_FOUND, 4 * STEP * n], [L.PTR_LIGHT, 12 * L.LIGHTS * n], [L.PTR_SUNLIT, whole.sun.length]])
    assert.ok(Buffer.compare(whole.bytes(at, size), shared.bytes(at, size)) == 0, `list ${at}`);
});

test('the sun comes through the window and, red, through the curtains', () => {
  const {light, sun, lightAt, sunAt} = whole, {edges} = drape(whole);
  // The curtains' share of the sun, as interior.frag finds it.
  const covered = (x, y) => {
    const k = (2.38 - y) / .8197, z = .4695 * k, X = x + .328 * k, [a, b, c, d] = edges(Math.min(L.DRAPE_HIGH - 1, Math.round(z / 2.39 * (L.DRAPE_HIGH - 1))));
    return X > a && X < b || X > c && X < d;
  };
  assert.ok(light.every(Number.isFinite) && light.every((x, i) => i % 4 == 3 || x >= 0));
  // Sunlit points of the floor: bare ones between the curtains, and ones behind the cloth.
  const all = corners(whole), floor = all.filter(({mat}) => mat == L.MAT_FLOOR);
  const corner = (x, y) => floor.find(({p}) => p[0] == x && p[1] == y).at, a = corner(-2, -2.5), b = corner(2, -2.5), c = corner(-2, 2.5);
  const seen = {bare: 0, cloth: 0, dark: 0, far: 0}, N = 160;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const at = [0, 1].map((k) => a[k] + (b[k] - a[k]) * i / N + (c[k] - a[k]) * j / N), [bare] = sunAt(at);
    if (bare > 200) seen[covered(4 * i / N - 2, 5 * j / N - 2.5) ? 'cloth' : 'bare']++;
    else if (!bare) seen.dark++;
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
  // The niche has its light before it opens, more than none and less than the wall around it.
  const mean = (mat) => { const list = all.filter((c) => c.mat == mat); return list.reduce((sum, {at}) => sum + lightAt(at)[1], 0) / list.length; };
  assert.ok(mean(L.MAT_NICHE) > .02 && mean(L.MAT_NICHE) < .8 * mean(L.MAT_PANEL), `${mean(L.MAT_NICHE)} and ${mean(L.MAT_PANEL)}`);
  // All of the room gets some light, also away from the window and the lamp.
  for (const x of [-1.5, 1.5]) assert.ok(lightAt([0, 1].map((k) => a[k] + (b[k] - a[k]) * (x + 2) / 4 + (c[k] - a[k]) * .1)).slice(0, 3).every((v) => v > .01));
});

test('by night the lamp alone lights the room, warm and most of all the table under it', () => {
  const {lampAt, lightAt} = whole, all = corners(whole), of = (test) => all.filter(test).map(({at}) => at);
  const mean = (places, look = lampAt) => [0, 1, 2].map((k) => places.reduce((sum, at) => sum + look(at)[k] / places.length, 0));
  const [table, floor, ceiling, shade] = [of(({mat, p, n}) => mat == L.MAT_TABLE && n[2] == 1 && p[2] > .74), of(({mat}) => mat == L.MAT_FLOOR), of(({mat}) => mat == L.MAT_CEILING), of(({mat}) => mat == L.MAT_ENAMEL)].map((places) => mean(places));
  assert.ok([table, floor, ceiling, shade].every(([r, g, b]) => r > g && g > b && b > 0), JSON.stringify([table, floor, ceiling, shade]));
  assert.ok(shade[0] > 10 * table[0] && table[0] > 3 * floor[0], JSON.stringify([shade, table, floor]));
  // By day the shade is dark inside, as the lamp is off.
  assert.ok(mean(of(({mat}) => mat == L.MAT_ENAMEL), lightAt)[0] < .2 * shade[0]);
});

test('an overcast day lights the room from the window alone, greyer and dimmer than a clear one', () => {
  const {greyAt, lightAt, light} = whole, all = corners(whole), grey = halves(whole, 2);
  assert.ok(grey.every(Number.isFinite) && grey.length == light.length);
  const mean = (mat, look) => { const list = all.filter((c) => c.mat == mat); return [0, 1, 2].map((k) => list.reduce((sum, {at}) => sum + look(at)[k] / list.length, 0)); };
  for (const mat of [L.MAT_FLOOR, L.MAT_CEILING, L.MAT_NICHE]) {
    const [day, dull] = [mean(mat, lightAt), mean(mat, greyAt)];
    assert.ok(dull.every((x, k) => x > .02 * day[k] && x < .8 * day[k]), `${dull} and ${day}`);
  }
});

test('closed curtains darken the room, and the light on show gets there in steps', () => {
  const visit = atWindow(whole), {e, rows} = whole;
  // The floor's and the ceiling's points, the first in the lists. The ceiling gets no sun, only what the room throws back.
  const all = corners(whole).filter(({mat}) => mat == L.MAT_CEILING).map(({at}) => at), ends = [0, 1].map((k) => [Math.min, Math.max].map((most) => most(...all.map((at) => at[k]))));
  const [[left, right], [low, high]] = ends.map((pair, k) => pair.map((x) => Math.floor(x * [L.LIGHT_SIDE, rows][k])));
  const ceiling = () => {
    const light = halves(whole);
    let sum = 0;
    for (let y = low; y <= high; y++) for (let x = left; x <= right; x++) sum += light[4 * (y * L.LIGHT_SIDE + x) + 1];
    return sum / (high - low + 1) / (right - left + 1);
  };
  const pass = (number, most, points = e.row(75000)) => (e.trace(number, 0, points), e.settle(most), ceiling());
  const open = pass(3, 0);
  for (const [from, to] of [[-.5, -.03], [.4, .03]]) {
    assert.equal(visit.grab(from), 1);
    visit.drag(from, to, 1);
    visit.wait(.2);
    visit.letGo();
    visit.wait(2);
  }
  assert.ok(visit.edge(1) - visit.edge(0) < .15);
  // The old light counts for one pass: this one goes half of the way.
  const half = pass(4, 1), closed = pass(4, 0);
  assert.ok(half < .95 * open && closed < .95 * half, `${open} to ${half} and ${closed}`);
  // The light knows nothing of the star, so none of it stays behind where the star was.
  const found = () => (e.trace(5, 0, e.row(75000)), whole.floats(L.PTR_FOUND, L.LIGHT_FOUND * e.row(75000)).slice()), before = found();
  whole.floats(L.PTR_DIAL, 2).set([-1, 0]);
  assert.deepEqual(found(), before);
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
  // Only the page's own element gets these, and `refuse` is a browser that does not want to.
  async requestFullscreen() { if (this.refuse) throw Error('refused'); this.document.fullscreenElement = this, this.document.onfullscreenchange(); }
}

// Runs the page's own script in a browser of stand-ins: a canvas, a WebGL that notes every call,
// and workers that run where they are made and answer a moment later. localStorage.interior holds `saved`.
async function open({saved, passed = 4, clouds = passed > 0, fullscreenEnabled = true} = {}) {
  const calls = [], frames = [], elements = {h: {textContent: 'loading'}, d: {}, g: {className: ''}}, workers = [];
  let now = 0;
  const gl = new Proxy({getProgramParameter: () => true, getShaderParameter: () => true, getUniformLocation: (_, name) => name, checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
    getInternalformatParameter: () => [4], getError: () => 0, getParameter: (name) => name == 'MAX_TEXTURE_SIZE' ? 4096 : 8, getExtension: (name) => /timer/.test(name) ? null : {}},
  {get: (o, k) => /^[A-Z]/.test(k) ? /^TEXTURE\d/.test(k) ? +k.slice(7) : k : (...args) => (calls.push([k, ...args]), o[k] ? o[k](...args) : {})});
  const canvas = {clientWidth: 800, clientHeight: 400, style: {}, setPointerCapture() {}, getContext: () => gl};
  const body = new Element('body'), localStorage = saved ? {interior: saved} : {};
  const document = {querySelector: () => canvas, getElementById: (id) => elements[id], createElement: (tag) => new Element(tag), body, hidden: false,
    documentElement: new Element('html'), fullscreenEnabled, fullscreenElement: null, async exitFullscreen() { document.fullscreenElement = null, document.onfullscreenchange(); }};
  document.documentElement.document = document;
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
  const page = {document, W: wasm, WebAssembly, Float32Array, Uint8Array, Uint16Array, Worker, setTimeout, localStorage, innerWidth: 800, innerHeight: 400, devicePixelRatio: 3,
    Blob: class { constructor(parts) { this.text = parts.join(''); } }, matchMedia: () => ({matches: false}), location: {hash: ''},
    URL: {createObjectURL: (blob) => (sources.set('blob:' + sources.size, blob.text), 'blob:' + (sources.size - 1)), revokeObjectURL() {}},
    navigator: {maxTouchPoints: 0, hardwareConcurrency: 2}, performance: {now: () => now}, requestAnimationFrame: (loop) => frames.push(loop)};
  page.window = page;
  runInNewContext(js, page);
  const play = (ms) => { for (const end = now + ms; now < end;) now += 50, frames.splice(0).forEach((loop) => loop(now)); };
  const passes = () => calls.filter(([name, , , , , , , , type]) => name == 'texSubImage2D' && type == 'HALF_FLOAT').length / (2 * L.LIGHTS);
  // Until the first picture, which comes after the fourth pass, or for as long as a test needs.
  for (const end = Date.now() + 60000; (passes() < passed || !body.children.length) && Date.now() < end;) await new Promise((done) => setTimeout(done, 20));
  assert.ok(passes() >= passed, elements.h.textContent);
  // The first picture of the clouds is drawn before anything is on show, unless a test needs the time before.
  if (clouds) play(1100);
  const [corner, dialog] = body.children.slice(-2), [long, full, mirror, fps, hud, help, wide] = dialog.children.map(({children}) => children[0]);
  return {calls, elements, play, page, canvas, localStorage, corner, dialog, long, full, mirror, fps, hud, help, wide, close: dialog.children.at(-1), stop: () => workers.forEach((worker) => worker.terminate())};
}

test('the page traces in workers, mirrors the room and shows the frame rate and times', async () => {
  const {calls, elements, play, page, stop} = await open();
  try {
    assert.match(elements.d.textContent, /^WASD to walk.*corner for options$/);
    assert.equal(elements.h.textContent, 'loading');
    // Drawn before the first frame and once: the slices of the clouds' grain, those of how open the air over the shore is, and the
    // surfaces of the shore, the pier and the sea, a layer each: stone, gravel, lichen, timber and foam. After them come the two layers of the ripples, which each frame draws.
    const [grain, airy, ...made] = calls.filter(([name]) => name == 'texStorage3D').map((call) => call.at(-1)), layers = calls.filter(([name]) => name == 'framebufferTextureLayer').map((call) => call.at(-1));
    assert.deepEqual([made, layers], [[5, 2], [grain, airy, 5, 2].flatMap((n) => [...Array(n).keys()])]);
    const drawn = calls.filter(([name, place]) => name == 'uniform1f' && place == 'K').map(([, , layer]) => layer).slice(grain + airy);
    assert.deepEqual(drawn.slice(0, 5), [0, 1, 2, 3, 4]);
    // The foam has the seconds that it moves by there, and the sea how wide a pixel is.
    assert.ok(drawn.slice(5).filter(Number.isInteger).every((layer, i) => layer == i % 2), `${drawn}`);
    const printed = calls.filter(([name, , , wide, high]) => name == 'blitFramebuffer' && wide == 1152 && high == 640).length;
    play(100);
    calls.length = 0;
    play(50);
    const all = calls.filter(([name]) => /^draw(Arrays|Elements)/.test(name)), sheets = 2 * (L.DRAPE_WIDE - 1) * (L.DRAPE_HIGH - 1) * 6;
    // What goes into each picture, one after the other: runs of vertices, first and how many, as a list of the room's own parts has several.
    const pictures = () => {
      const list = [];
      for (const [name, ...args] of calls) if (name == 'bindFramebuffer') list.push([]);
        else if (name == 'drawArrays') list.at(-1).push(args.slice(1));
      return list.filter((runs) => runs.length);
    };
    // Whether some runs are all vertices up to `end`, each once.
    const whole = (runs, end) => assert.equal([...runs].sort(([a], [b]) => a - b).reduce((at, [first, n]) => (assert.equal(first, at), at + n), 0), end);
    // The light on its way to what the last pass found. The mirror of the floor and that of the table, each with the curtains apart, a part of
    // the clouds' next picture and one of the sky that the sea mirrors, the ripples in two sizes, then the picture and the lens in five passes.
    const found = pictures(), alone = [[0, 3]], [light, floor, table, cloud, mirrored, ripple, small, picture, ...lens] = found;
    assert.deepEqual([light, cloud, mirrored, ripple, small, ...lens], [alone, alone, alone, alone, alone, ...Array(lens.length).fill(alone)]);
    assert.equal(lens.flat().length, 5);
    // The room but for its panes, the pier, the sky, and the panes, of which the two innermost stand for all. The rocks and the grass come list by list, and the
    // sea and what shows of the ground in strips.
    const [pier, sky, panes] = picture.slice(-3), inside = pier[0] - PANES;
    whole(picture.slice(0, -3), inside);
    assert.ok(picture[0].join() == [0, sheets].join() && inside > 4e4 && pier[1] > 1e4);
    assert.deepEqual([sky, panes], [[0, 3], [inside + PANES - 12, 12]]);
    // A mirror has the outer pane in place of the view, and not the puzzle, which lies flat on the table.
    const own = start(), mats = own.floats(L.PTR_VERTICES, own.count * L.VERTEX_STRIDE).filter((_, i) => i % L.VERTEX_STRIDE == 8), puzzle = [mats.indexOf(L.MAT_PIECE), mats.filter((mat) => mat == L.MAT_PIECE).length];
    for (const mirror of [floor, table]) whole([...mirror, puzzle], inside + 6);
    // Its picture was taken once, and the boat is not there yet.
    assert.equal(printed, 1);
    assert.ok(!calls.some(([name, , first]) => name == 'drawArrays' && first >= pier[0] + pier[1]), 'no boat');
    const grid = 6 * (L.GRID_ACROSS - 1) * (L.GRID_OUT - 1);
    // Each strip once for the sea and once for the ground, whose far end is under water.
    const strips = [];
    for (const [name, , size] of calls) if (name == 'useProgram') strips.push([]);
      else if (name == 'drawElements') strips.at(-1).push(size);
    // From the start of the room none of the ground shows.
    const [sea, ground = 0, ...rest] = strips.filter((list) => list.length).map((list) => list.reduce((a, b) => a + b));
    assert.ok(!rest.length && sea < grid / 2 && ground < sea / 2, `${sea} and ${ground} of ${grid}`);
    // The sill hides nearly all of the shore from here, and a list without anything in view takes no draw.
    const lists = all.filter(([name]) => name == 'drawElementsInstanced'), things = lists.reduce((sum, list) => sum + list.at(-1), 0);
    assert.ok(lists.length <= L.STONE_SHAPES * L.STONE_DETAILS + 2 && lists.every(([, , size, , , n]) => size > 0 && n > 0) && things < 200, `${things} in ${lists.length} lists`);
    // The foam moves on once, over all of the sea near the shore.
    assert.equal(all.filter(([name]) => name == 'drawArraysInstanced').length, 1);
    // The parts of the clouds' picture follow each other, a frame each, and only while the window is in sight. So do those of the mirrored sky.
    const place = () => calls.filter(([name]) => name == 'scissor').map(([, ...part]) => part), [[left, low, wide, high], [column, ...part], ...more] = place();
    assert.ok(!more.length && wide == 64 && high == 32);
    assert.deepEqual(part, [0, 64, 256]);
    calls.length = 0;
    play(50);
    assert.deepEqual(place(), [[(left + 64) % 2048, low + (left + 64 < 2048 ? 0 : 32), 64, 32], [(column + 64) % 512, 0, 64, 256]]);
    calls.length = 0;
    play(50);
    // The room comes first in depth, wherever the outside is.
    assert.deepEqual(calls.filter(([name]) => name == 'depthRange').map(([, ...range]) => range), [[0, .5], [.5, 1], [0, .5], [0, 1]]);
    assert.ok(!calls.some(([name]) => /^create/.test(name)), 'a frame makes nothing');
    // Turned away from the window there is nothing to draw outside.
    page.document.pointerLockElement = page.document;
    page.onmousemove({movementX: Math.PI / .0025, movementY: 0});
    calls.length = 0;
    play(50);
    const [, ...away] = pictures(), rooms = away.filter((runs) => runs.length > 1);
    assert.ok(!calls.some(([name]) => /^drawElements/.test(name)));
    whole(rooms.at(-1), inside);
    // A floor behind the player, or below the picture, needs no mirror.
    assert.ok(rooms.length <= 3 && away.length == rooms.length + lens.length);
    play(1100);
    // A frame every 50 ms.
    assert.equal(elements.h.textContent, '20 fps, 50.0 ms, worst 50.0 ms');
  } finally {
    stop();
  }
});

test('the mouse and a finger drag curtains, and walk and look elsewhere', async () => {
  const {calls, elements: {g}, play, page, canvas, dialog, stop} = await open();
  try {
    // A touch and a mouse at a part of the screen.
    const send = (type, x, y, pointerType = 'touch', pointerId = 1) => canvas['on' + type]({pointerType, pointerId, button: 0, isTrusted: false, clientX: 800 * x, clientY: 400 * y});
    const drapes = () => calls.filter(([name, , , , , w]) => name == 'texSubImage2D' && w == 2 * L.DRAPE_WIDE).length;
    play(100);
    // At the start the curtains are out of reach: a click locks the mouse.
    let locks = 0;
    canvas.requestPointerLock = () => { locks++; };
    send('pointerdown', .5, .5, 'mouse');
    play(50);
    assert.deepEqual([locks, g.className], [1, '']);
    // To the window by touch: turn, then walk.
    send('pointerdown', .9, .9);
    send('pointermove', .9 - .34 / .006 / 800, .9);
    send('pointerup', .5, .9);
    page.window.onkeydown({code: 'KeyW'});
    play(1150);
    page.window.onkeyup({code: 'KeyW'});
    play(100);
    const still = drapes();
    send('pointermove', .7, .5, 'mouse', 2);
    play(50);
    assert.deepEqual([g.className, canvas.style.cursor], ['n', 'grab']);
    // A free mouse drags what is under it.
    send('pointerdown', .7, .5, 'mouse', 2);
    play(50);
    assert.deepEqual([locks, g.className, canvas.style.cursor], [1, 'n h', 'grabbing']);
    send('pointermove', .85, .5, 'mouse', 2);
    play(300);
    assert.ok(drapes() > still + 3);
    send('pointerup', .85, .5, 'mouse', 2);
    play(50);
    assert.ok(!g.className.includes('h'));
    // So does a finger, but at the bottom of the screen it looks around.
    send('pointerdown', .7, .5);
    play(50);
    assert.ok(g.className.includes('h'));
    // Losing the focus lets go.
    page.window.onblur();
    page.window.onfocus();
    play(50);
    assert.ok(!g.className.includes('h'));
    send('pointerdown', .7, .9, 'touch', 4);
    play(50);
    assert.ok(!g.className.includes('h'));
    // A locked mouse holds what is in the middle, and Esc lets go.
    send('pointerup', .7, .9, 'touch', 4);
    page.document.pointerLockElement = canvas;
    page.window.onmousemove({movementX: 90, movementY: 0});
    play(50);
    assert.equal(g.className, 'n r');
    send('pointerdown', 0, 0, 'mouse', 2);
    play(50);
    assert.equal(g.className, 'n r h');
    page.document.pointerLockElement = null;
    page.document.onpointerlockchange();
    assert.deepEqual([g.className.includes('h'), g.className.includes('r'), dialog.open], [false, false, true], 'and opens the options');
  } finally {
    stop();
  }
});

test('a finger turns the star at the bottom of the screen too, and a worker finds its shadow', async () => {
  const {calls, elements: {g}, play, page, canvas, stop} = await open();
  try {
    const send = (type, x, y, pointerType = 'touch', pointerId = 1) => canvas['on' + type]({pointerType, pointerId, button: 0, isTrusted: false, clientX: x, clientY: y});
    play(100);
    page.window.onkeydown({code: 'KeyW'});
    play(650);
    page.window.onkeyup({code: 'KeyW'});
    // Look right and a little down, so that the star is in the lowest part.
    send('pointerdown', 700, 200);
    send('pointermove', 700 + .69 / .006, 200 + .55 / .006);
    send('pointerup', 0, 0);
    play(100);
    // A mouse finds it, and pieces of the puzzle around it. Down here a finger takes the star alone.
    const found = [], pieces = [];
    for (let x = 200; x < 600; x += 10) for (let y = 290; y < 400; y += 10) {
      send('pointermove', x, y, 'mouse', 2);
      play(50);
      if (g.className != 'n') continue;
      send('pointerdown', x, y);
      play(50);
      (g.className.includes('h') ? found : pieces).push([x, y]);
      send('pointerup', x, y);
    }
    assert.ok(found.length > 3 && pieces.length > 3, `in sight: ${found.length} and ${pieces.length}`);
    const [x, y] = found[found.length >> 1], casts = () => calls.filter(([name, , , , , w, , , type]) => name == 'texSubImage2D' && w == L.CAST_SIDE && type == 'FLOAT').length;
    const before = casts(), turns = () => calls.filter(([name, place]) => name == 'uniform4fv' && place == 'J').length;
    assert.ok(turns() > 0);
    send('pointerdown', x, y);
    play(50);
    assert.ok(g.className.includes('h'));
    send('pointermove', x + 70, y);
    play(200);
    send('pointerup', x + 70, y);
    play(500);
    assert.ok(!g.className.includes('h'));
    // Until its light is found the page turns what it has of that along.
    const behind = () => calls.filter(([name, place]) => name == 'uniform2f' && place == 'DJ').map(([, , cos, sin]) => Math.atan2(sin, cos));
    assert.ok(behind().some((by) => Math.abs(by) > .2), 'turned along');
    // First with few rays, then with all of them.
    for (const end = Date.now() + 20000; casts() < before + 2 && Date.now() < end;) await new Promise((done) => setTimeout(done, 20));
    assert.ok(casts() >= before + 2, `${casts() - before} shadows`);
    for (const end = Date.now() + 20000; Math.abs(behind().at(-1)) > 1e-3 && Date.now() < end;) await new Promise((done) => setTimeout(done, 20)), play(50);
    near(behind().at(-1), 0, 'found where it is');
    // The mouse takes a piece, and the page hears where it is for as long as it moves.
    const [a, b] = pieces[pieces.length >> 1], moves = () => calls.filter(([name, place]) => name == 'uniform4fv' && place == 'Z').length;
    const lying = moves();
    play(200);
    assert.equal(moves(), lying, 'at rest');
    send('pointerdown', a, b, 'mouse', 2);
    play(50);
    assert.equal(g.className, 'n h');
    send('pointermove', a + 30, b - 20, 'mouse', 2);
    play(200);
    assert.ok(moves() > lying + 2);
    send('pointerup', a + 30, b - 20, 'mouse', 2);
    play(1500);
    const down = moves();
    play(200);
    assert.deepEqual([moves(), g.className.includes('h')], [down, false], 'at rest again');
  } finally {
    stop();
  }
});

test('a finger swipes the switch: the page shows the night at once, and traces nothing for it', async () => {
  const {calls, elements: {g, d}, play, page, canvas, stop} = await open();
  try {
    const send = (type, x, y, pointerId = 1) => canvas['on' + type]({pointerType: 'touch', pointerId, button: 0, isTrusted: false, clientX: 800 * x, clientY: 400 * y});
    const uniforms = () => calls.filter(([name]) => name == 'uniform4fv').map(([, place, list]) => [place, [...list]]).filter(([place, list]) => place == 'K' && list.length == 4 * L.LIGHT_CONSTANTS);
    const help = d.textContent;
    play(100);
    // Turn around from the start, on the right of the screen, and walk up to it.
    send('pointerdown', .9, .9);
    send('pointermove', .9 + (Math.PI - .34) / .006 / 800, .9 + .35 / .006 / 400);
    send('pointerup', .9, .9);
    page.window.onkeydown({code: 'KeyW'});
    play(350);
    page.window.onkeyup({code: 'KeyW'});
    play(50);
    calls.length = 0;
    send('pointerdown', .5, .58);
    play(50);
    assert.ok(g.className.includes('h'), 'in the hand');
    for (let i = 1; i <= 4; i++) send('pointermove', .5, .58 - .04 * i), play(50);
    send('pointerup', .5, .42);
    play(1000);
    const [, last] = uniforms().at(-1);
    assert.deepEqual([last[4], last[39], last[47]], [0, 1, 1], 'no sun, all night, and the lamp on');
    // The light on show is the lamp's.
    const shares = calls.filter(([name, place]) => name == 'uniform4f' && place == 'F').map(([, , ...share]) => share.join());
    assert.ok(shares.includes('1,0,1,0'), `${shares}`);
    assert.ok(!g.className.includes('h'));
    assert.equal(d.textContent, help, 'no other text');
    // At rest a frame hands over nothing.
    calls.length = 0;
    play(50);
    assert.equal(uniforms().length, 0);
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
    assert.deepEqual([corner.tag, corner['aria-label'], corner.textContent], ['button', 'Options', undefined]);
    assert.match(corner.innerHTML, /^<svg .*<\/svg>$/, 'an icon and no text');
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
    assert.equal(localStorage.interior, '[512,true,false,true,true,true]');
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
    const {calls, elements: {d}, long, full, mirror, fps, help, stop} = await open({saved, passed: 0});
    stop();
    return [long.value, full.checked, mirror.checked, fps.checked, help.checked, !d.hidden, calls.some(([name, , , , w, h]) => name == 'texStorage2D' && w == long.value && h == 2 * w)];
  };
  assert.deepEqual(await sizes('[2048,true,false]'), ['2048', true, false, true, true, true, true], 'as kept before there were texts to hide');
  assert.deepEqual(await sizes('[2048,true,false,false,false]'), ['2048', true, false, false, false, false, true]);
  for (const broken of ['{', '[7]']) assert.deepEqual(await sizes(broken), ['1024', false, true, true, true, true, true]);
});

test('the options hide the frame times and the help, but not errors', async () => {
  const {elements: {h, d}, play, page, localStorage, corner, fps, help, close, stop} = await open();
  const pick = (input, value) => (input.checked = value, input.onchange());
  try {
    play(1200);
    assert.match(h.textContent, /^20 fps/);
    corner.onclick();
    pick(fps, false);
    pick(help, false);
    play(50);
    assert.deepEqual([h.textContent, d.hidden, localStorage.interior], ['', true, '[1024,false,true,false,false,true]']);
    close.onclick();
    play(1200);
    assert.equal(h.textContent, '');
    page.onerror('broken');
    play(1200);
    assert.equal(h.textContent, 'broken');
    // The last line is back at once, and the next one does not count the time without.
    corner.onclick();
    pick(fps, true);
    pick(help, true);
    play(50);
    assert.match(h.textContent, /^20 fps/);
    assert.ok(!d.hidden);
    h.textContent = '';
    close.onclick();
    play(1200);
    assert.equal(h.textContent, '20 fps, 50.0 ms, worst 50.0 ms');
  } finally {
    stop();
  }
});

test('the HUD is the icon of the options, which shows unless they hide it, and works all the same', async () => {
  const {page: {document: {body}}, localStorage, corner, dialog, hud, close, stop} = await open({passed: 0});
  try {
    assert.deepEqual([hud.checked, body.className], [true, 'hud'], 'as the page starts');
    corner.onclick();
    hud.checked = false;
    hud.onchange();
    assert.deepEqual([body.className, localStorage.interior], ['', '[1024,false,true,true,true,false]']);
    close.onclick();
    corner.onclick();
    assert.ok(dialog.open, 'the corner opens them without an icon');
  } finally {
    stop();
  }
  const again = await open({saved: '[1024,false,true,true,true,false]', passed: 0});
  again.stop();
  assert.deepEqual([again.hud.checked, again.page.document.body.className], [false, ''], 'kept');
  // The icon alone goes, not the button that it is on.
  const style = again.page.document.body.children.find(({tag}) => tag == 'style').textContent;
  assert.match(style, /body>button\{[^}]*opacity:0[;}]/);
  assert.match(style, /\.hud>button\{opacity:1\}/);
});

test('hidden frame times leave only the word that the page loads, until the first picture', async () => {
  const {elements: {h}, play, stop} = await open({saved: '[1024,false,true,false,true]', clouds: false});
  stop();
  play(50);
  assert.equal(h.textContent, 'loading', 'the clouds are not whole yet');
  play(1100);
  assert.equal(h.textContent, '');
});

test('the option for fullscreen follows the browser, which may refuse or leave it', async () => {
  const {page: {document, window}, canvas, play, corner, wide, stop} = await open({passed: 4});
  const pick = async (value) => (wide.checked = value, wide.onchange(), await new Promise((done) => setTimeout(done)), [wide.checked, !!document.fullscreenElement]);
  try {
    play(50);
    corner.onclick();
    assert.ok(!wide.parentNode.hidden && !wide.checked);
    assert.deepEqual(await pick(true), [true, true]);
    // The picture behind the menu takes the new size.
    canvas.clientWidth = 900;
    window.onresize();
    play(50);
    assert.equal(canvas.width, 1800);
    assert.deepEqual(await pick(false), [false, false]);
    await pick(true);
    await document.exitFullscreen();
    assert.ok(!wide.checked, 'left by Esc');
    document.documentElement.refuse = true;
    assert.deepEqual(await pick(true), [false, false]);
  } finally {
    stop();
  }
  const without = await open({passed: 0, fullscreenEnabled: false});
  without.stop();
  assert.ok(without.wide.parentNode.hidden);
});

test('the module has no imports, and nothing of the game or a level is in the page', () => {
  assert.deepEqual(Object.keys(names).sort(), ['boat', 'cast', 'dawn', 'drag', 'drops', 'frame', 'grab', 'hang', 'init', 'letGo', 'look', 'memory', 'near', 'paint', 'pause', 'pier', 'points', 'print', 'ptr', 'resume', 'row', 'rows', 'settle', 'shore', 'sight', 'sun', 'trace', 'walk']);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  assert.deepEqual(Object.keys(json('target/interior/shaders.json').small).sort(), ['clouds.frag', 'fade.frag', 'interior.frag', 'interior.vert', 'lens.frag', 'outside.frag', 'outside.vert', 'post.vert']);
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
