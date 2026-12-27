// What differs between two levels (#264), as tools/two-builds.mjs reads them, for
// tools/compare-builds.mjs. See docs/development.md#compare-with-a-revision.
//
// Places are centimetres as in assets/maps: X and Y horizontal, Z up.
import {layout} from './capture.mjs';
import {LAYERS} from './operators.mjs';
import {round} from './two-builds.mjs';

// ----------------------------------------------------------------- comparison

const NEAR = .01; // Centimetres: rounding moves a vertex less than this.
const LOOK = 1e-3; // The same for a normal or a texture coordinate.

export function trianglesOf({triangles: v}) {
  return Array.from({length: v.length / 27}, (_, i) => {
    const corners = [0, 9, 18].map(k => v.subarray(27 * i + k, 27 * i + k + 9));
    // Each lamp's face has a layer of its own from 16 on, in the lamps' order.
    const layer = corners[0][8] % layout.LAYER_SPAN;
    return {layer: layer > 15 && layer < 80 ? 4 : layer, at: corners.map(c => [100 * c[0], -100 * c[2], 100 * c[1]]), normals: corners.map(c => c.subarray(3, 6)), uvs: corners.map(c => c.subarray(6, 8))};
  });
}

const middle = ({at}, by = [0, 0, 0]) => [0, 1, 2].map(k => (at[0][k] + at[1][k] + at[2][k]) / 3 + by[k]);

// Finds triangles by their middles, in cells of a millimetre.
class Places {
  constructor(triangles) {
    this.cells = new Map();
    for (const t of triangles) {
      const key = middle(t).map(v => Math.floor(v * 10)).join();
      this.cells.has(key) ? this.cells.get(key).push(t) : this.cells.set(key, [t]);
    }
  }
  // Those within NEAR of `at`, which may lie just across a cell's edge.
  *around(at) {
    const cells = at.map(v => [...new Set([Math.floor((v - NEAR) * 10), Math.floor((v + NEAR) * 10)])]);
    for (const x of cells[0]) for (const y of cells[1]) for (const z of cells[2]) yield* this.cells.get(`${x},${y},${z}`) ?? [];
  }
}

// What differs between a triangle moved by `by` and one with the same corners in
// the same order, or nothing if the corners differ. A moved triangle keeps its
// mapping when the texture moves along with it or stays put in the world.
function differences(a, b, by) {
  const shift = by ?? [0, 0, 0];
  const turn = [0, 1, 2].find(r => a.at.every((p, i) => p.every((v, k) => Math.abs(v + shift[k] - b.at[(i + r) % 3][k]) < NEAR)));
  if (turn === undefined) return;
  const off = (name, origin) => a[name].some((p, i) => p.some((v, k) =>
    Math.abs(v - (origin && a[name][0][k]) - b[name][(i + turn) % 3][k] + (origin && b[name][turn][k])) > LOOK));
  return [...a.layer !== b.layer ? ['material'] : [], ...off('normals', 0) ? ['normals'] : [], ...off('uvs', by ? 1 : 0) ? ['mapping'] : []];
}

// Triangles that share corners, as one piece each.
function pieces(triangles) {
  const parent = triangles.map((_, i) => i), corner = new Map();
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  triangles.forEach((t, i) => t.at.forEach(p => {
    const key = p.map(v => Math.round(v * 100) + 0).join();
    corner.has(key) ? parent[find(i)] = find(corner.get(key)) : corner.set(key, i);
  }));
  return Object.values(Object.groupBy(triangles, (_, i) => find(i)));
}

const boundsOf = triangles => [0, 1, 2].map(k => triangles.reduce(([lo, hi], {at}) =>
  [Math.min(lo, at[0][k], at[1][k], at[2][k]), Math.max(hi, at[0][k], at[1][k], at[2][k])], [Infinity, -Infinity]));

// Pairs of the same key, the nearest first. accept: a last check, which may say no.
function nearest(old, now, keyOf, placeOf, accept = () => true) {
  const [from, to] = [old, now].map(list => Object.groupBy(list, keyOf)), pairs = [];
  for (const key of Object.keys(from)) for (const a of from[key]) for (const b of to[key] ?? [])
    pairs.push([Math.hypot(...placeOf(a).map((v, k) => v - placeOf(b)[k])), a, b]);
  const used = new Set();
  return pairs.sort((p, q) => p[0] - q[0]).filter(([, a, b]) => !used.has(a) && !used.has(b) && accept(a, b) && used.add(a) && used.add(b))
    .map(([, a, b]) => [a, b]);
}

export const compareTriangles = (old, now) => matchTriangles(trianglesOf(old), trianglesOf(now));

// Lists of {layer, at, normals, uvs}, with three of each but the layer. `at` is in
// hundredths of the unit of the mesh.
export function matchTriangles(before, after) {
  const places = new Places(after), used = new Set();
  const pair = (a, wanted, by) => {
    for (const b of places.around(middle(a, by))) {
      if (used.has(b)) continue;
      const found = differences(a, b, by);
      if (found && wanted(found)) return used.add(b), found;
    }
  };
  // Equal ones first, so that a changed one cannot take their place.
  const rest = before.filter(a => !pair(a, found => !found.length)), changed = [], gone = [];
  for (const a of rest) {
    const what = pair(a, () => true);
    what ? changed.push({...a, what: what.join(' and ')}) : gone.push(a);
  }
  // A piece has moved if every triangle of it is there again, as far away.
  const [left, right] = [gone, after.filter(b => !used.has(b))].map(list => pieces(list).map(triangles => ({triangles, bounds: boundsOf(triangles)})));
  const low = ({bounds}) => bounds.map(([lo]) => lo);
  const key = ({triangles}) => triangles.map(t => t.layer).sort((a, b) => a - b).join(), extent = ({bounds}) => bounds.map(([lo, hi]) => hi - lo);
  const moved = nearest(left, right, key, low, (a, b) => {
    if (extent(a).some((v, k) => Math.abs(v - extent(b)[k]) > 2 * NEAR)) return false;
    const by = low(b).map((v, k) => v - low(a)[k]), targets = new Places(b.triangles), taken = new Set();
    return a.triangles.every(t => [...targets.around(middle(t, by))].some(u => !taken.has(u) && differences(t, u, by)?.length === 0 && taken.add(u)));
  }).map(([a, b]) => ({from: a, to: b, triangles: a.triangles, by: low(b).map((v, k) => round(v - low(a)[k]))}));
  const [from, to] = ['from', 'to'].map(side => new Set(moved.map(m => m[side])));
  return {moved, changed, removed: left.filter(p => !from.has(p)).map(p => p.triangles), added: right.filter(p => !to.has(p)).map(p => p.triangles)};
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function compareItems(old, now) {
  const place = ({at}) => at, here = item => `${item.name} ${item.at}`, all = item => JSON.stringify([item.name, item.at, item.fields, item.around]);
  let [removed, added] = [old, now];
  const take = (...args) => {
    const pairs = nearest(removed, added, ...args), used = new Set(pairs.flat());
    [removed, added] = [removed, added].map(list => list.filter(item => !used.has(item)));
    return pairs;
  };
  take(all, place);
  const changed = take(here, place).map(([a, b]) => {
    const [from, to] = [a, b].map(item => ({...item.fields, ...item.around}));
    return {item: a, fields: [...new Set([...Object.keys(from), ...Object.keys(to)])].filter(name => !same(from[name], to[name])).map(name => ({name, from: from[name], to: to[name]}))};
  });
  const moved = take(item => JSON.stringify([item.name, item.fields]), place).map(([a, b]) => ({item: a, by: b.at.map((v, k) => round(v - a.at[k]))}));
  return {moved, changed, removed, added};
}

// Compares what both grids have a point for. An older revision may not say
// where its grid lies: then it lay where it does now.
export function compareGrid(old, now) {
  const axes = old.axes ?? (same(old.size, now.size) ? now.axes : undefined);
  if (!axes) return;
  const from = axes.map(list => new Map(list.map((v, i) => [v, i])));
  const [nx, ny] = old.size, [mx, my, mz] = now.size, width = now.values.length / (mx * my * mz);
  // Below a thousandth of the dimmest corner's light, a difference is rounding.
  const least = now.values instanceof Float32Array ? 1e-6 : 0;
  const result = {resized: same(axes, now.axes) ? undefined : [old.size, now.size], points: mx * my * mz, shared: 0, count: 0, most: 0, scale: 0, bounds: [0, 1, 2].map(() => [Infinity, -Infinity])};
  for (let i = 0; i < result.points; i++) {
    const at = [i % mx, Math.floor(i / mx) % my, Math.floor(i / mx / my)].map((n, k) => now.axes[k][n]);
    const [x, y, z] = at.map((v, k) => from[k].get(v));
    if (x === undefined || y === undefined || z === undefined) continue;
    result.shared++;
    let most = 0;
    for (let k = 0; k < width; k++) {
      const a = old.values[width * (x + nx * (y + ny * z)) + k], b = now.values[width * i + k];
      most = Math.max(most, Math.abs(a - b));
      result.scale = Math.max(result.scale, Math.abs(a));
    }
    if (most <= least) continue;
    result.count++;
    result.bounds.forEach((bound, k) => { bound[0] = Math.min(bound[0], at[k]); bound[1] = Math.max(bound[1], at[k]); });
    if (most > result.most) Object.assign(result, {most, at});
  }
  return result;
}

// --------------------------------------------------------------------- report

// The layers of the mesh, which room.frag extends past the materials.
const MESH_LAYERS = {...LAYERS, 6: 'lift door', 8: 'bay door', 9: 'lift lamp', 10: 'bay door lamp', 12: 'boost', 13: 'health pickup', 15: 'observation', 80: 'concrete', 81: 'rock', 82: 'hazard', 83: 'depth-840', 84: 'depth-836'};

export const number = v => v.toLocaleString('en-US', {maximumFractionDigits: 2});
export const counted = (n, noun) => `${number(n)} ${noun}${n === 1 ? '' : 's'}`;
export const listed = names => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
const point = at => `(${at.join(', ')})`;
export const area = bounds => bounds.map(([lo, hi], k) => `${'xyz'[k]} ${[...new Set([lo, hi].map(v => +v.toFixed(1) + 0))].join('..')}`).join(', ');
const shift = by => by.flatMap((v, k) => v ? [`${'xyz'[k]} ${v > 0 ? '+' : ''}${v}`] : []).join(', ') + ' cm';
export const step = (from, to) => `${number(from)} → ${number(to)} (${to > from ? '+' : ''}${number(to - from)})`;
const shown = value => value === undefined ? 'none' : typeof value === 'string' ? value : JSON.stringify(value);
const named = ({name, at, fields}) => `${name === 'solid' || name === 'support' ? fields.size.join('×') + ' ' : ''}${name} at ${point(at)}`;
const byLayer = triangles => Object.entries(Object.groupBy(triangles, t => t.layer)).sort((a, b) => b[1].length - a[1].length)
  .map(([layer, list]) => `${number(list.length)} ${MESH_LAYERS[layer] ?? 'layer ' + layer}`).join(', ');
// A list of lines below their head, and what to do for those beyond `limit`.
export const cut = (lines, limit, more) => [...lines.slice(0, limit).map(line => '  ' + line), ...lines.length > limit ? [`  and ${counted(lines.length - limit, 'line')} more${more}`] : []];
const grouped = (list, key) => Object.values(Object.groupBy(list, key));

export function meshRow({moved, changed, removed, added}, names) {
  const lines = [], heads = [], sum = list => list.reduce((n, piece) => n + piece.length, 0);
  const place = triangles => `${byLayer(triangles)}: ${area(boundsOf(triangles))}`;
  const longest = lists => lists.toSorted((a, b) => b.length - a.length);
  if (moved.length) heads.push(`${number(sum(moved.map(m => m.triangles)))} moved`);
  for (const group of grouped(moved, m => shift(m.by)))
    lines.push(`moved ${shift(group[0].by)}, ${counted(group.length, 'piece')}, ${place(group.flatMap(m => m.triangles))}`);
  for (const group of grouped(changed, t => t.what)) {
    heads.push(`${number(group.length)} in place with another ${group[0].what}`);
    lines.push(...longest(pieces(group)).map(piece => `another ${group[0].what}, ${place(piece)}`));
  }
  for (const [list, name] of [[removed, names[0]], [added, names[1]]]) if (list.length) {
    heads.push(`${number(sum(list))} only in ${name}`);
    lines.push(...longest(list).map(piece => `only in ${name}, ${place(piece)}`));
  }
  return heads.length && {head: 'triangles ' + heads.join(', '), lines};
}

function itemsRow({moved, changed, removed, added}, names) {
  const heads = Object.entries({moved, changed, removed, added}).flatMap(([what, list]) => list.length ? [`${number(list.length)} ${what}`] : []);
  return heads.length && {head: heads.join(', '), lines: [
    ...grouped(moved, m => shift(m.by)).map(group => {
      const some = group.slice(0, 3).map(m => named(m.item));
      return `moved ${shift(group[0].by)}: ${some.join('; ')}${group.length > 3 ? ` and ${number(group.length - 3)} more` : ''}`;
    }),
    ...changed.map(({item, fields}) => `${named(item)}: ` + fields.map(({name, from, to}) => {
      const text = `${name} ${shown(from)} → ${shown(to)}`;
      return text.length < 80 ? text : `another ${name}`;
    }).join(', ')),
    ...removed.map(item => `only in ${names[0]}: ${named(item)}`),
    ...added.map(item => `only in ${names[1]}: ${named(item)}`),
  ]};
}

function gridRow({resized, points, shared, count, most, at, scale, bounds}, contact) {
  const lines = resized ? [`the grid went from ${resized.map(size => size.join('×')).join(' to ')}` +
    `${same(...resized) ? ' at another place' : ''}: compared where both have a point, ${number(shared)} of ${number(points)}`] : [];
  if (count) lines.push(contact ? `at most ${most} of 255, at ${point(at.slice(0, 2))}; changed in ${area(bounds.slice(0, 2))}` :
    `at most ${most.toPrecision(2)}, ${number(100 * most / scale)}% of the largest value, at ${point(at)}; changed in ${area(bounds)}`);
  return lines.length && {head: `${number(count)} of ${number(shared)} ${contact ? 'texels' : 'probes'} differ`, lines};
}

// What the first line of a reply calls the places where something differs: the
// rooms, or the level for what is in none. What an enemy's own recipe says has no
// place, and neither has light.
function placesOf(old, now, mesh, items) {
  const found = new Set();
  const add = ({rooms = []}, at) => {
    const far = rooms.map(({id, low, high}) => ({id, by: Math.hypot(...at.map((v, k) => Math.max(low[k] - v, v - high[k], 0)))})).sort((a, b) => a.by - b.by);
    // What is set into a wall counts as the room's.
    found.add(far[0]?.by < 30 ? `room ${far[0].id}` : 'level');
  };
  const all = (side, triangles) => triangles.forEach(t => add(side, middle(t)));
  mesh.moved.forEach(({from, to}) => { all(old, from.triangles); all(now, to.triangles); });
  all(now, mesh.changed);
  mesh.removed.forEach(piece => all(old, piece));
  mesh.added.forEach(piece => all(now, piece));
  for (const {moved, changed, removed, added} of items) {
    moved.forEach(({item, by}) => { add(old, item.at); add(now, item.at.map((v, k) => v + by[k])); });
    changed.filter(({item, fields}) => fields.some(({name}) => !item.recipe?.includes(name))).forEach(({item}) => add(now, item.at));
    removed.forEach(item => add(old, item.at));
    added.forEach(item => add(now, item.at));
  }
  return [...found];
}

// names: what the text calls the two levels. limit: lines per row, before `more`
// says where the others are. Returns what tools/compare-content.mjs does.
export function reportLevels(old, now, names, {limit = Infinity, more = ''} = {}) {
  const mesh = compareTriangles(old, now), rows = [['mesh', meshRow(mesh, names)]], left = [], differences = [];
  for (const [name, items] of Object.entries(now.items)) {
    if (!old.items[name]) {
      left.push(name);
      continue;
    }
    const found = compareItems(old.items[name], items);
    differences.push(found);
    rows.push([name, itemsRow(found, names)]);
  }
  for (const [name, grid] of Object.entries(now.grids)) {
    const result = old.grids[name] && compareGrid(old.grids[name], grid);
    result ? rows.push([name, gridRow(result, name === 'contact map')]) : left.push(name);
  }
  const budget = Object.entries(now.budget).filter(([name, n]) => old.budget[name] !== n).map(([name, n]) => `budget: ${name} ${step(old.budget[name] ?? 0, n)}`);
  const sizes = [
    ...budget,
    ...old.page === now.page ? [] : [`page: ${step(old.page, now.page)} bytes`],
  ];
  const lines = [], changed = rows.filter(([, row]) => row);
  if (changed.length) {
    lines.push(`level: changed since ${names[0]}, places in cm as in assets/maps`);
    for (const [name, row] of changed) lines.push(`${name}: ${row.head}`, ...cut(row.lines, limit, more));
    const kept = rows.filter(([, row]) => !row).map(([name]) => name);
    if (old.page === now.page) kept.push('page size');
    if (kept.length) lines.push(`same: ${listed(kept)}`);
  } else {
    // Supports go with the solids, the start with the entities, and the grids are the probes.
    const compared = names => names.some(name => rows.some(([row]) => row === name));
    const kept = ['mesh', 'solids', 'entities', 'lights'].filter(name => compared([name]));
    lines.push(`level: same ${listed([...kept, ...compared(Object.keys(now.grids)) ? ['probes'] : []])} as ${names[0]}`);
  }
  if (left.length) lines.push(`left out, since ${names[0]} does not give them: ${listed(left)}`);
  const places = placesOf(old, now, mesh, differences), light = changed.length > 0 && changed.every(([name]) => name.startsWith('bounce light'));
  const differs = changed.length + budget.length > 0, recipe = !places.length && differences.some(({changed}) => changed.length);
  return {changed: differs, left, text: [...lines, ...sizes].join('\n'),
    names: places.length || !differs || recipe ? places : [light ? 'bounce light' : 'level']};
}
