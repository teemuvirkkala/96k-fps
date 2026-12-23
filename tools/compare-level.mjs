// What a change does to the level, against any git revision (#264). See docs/wasm-preview.md.
//
//   npm run compare-level                      against where the branch left main
//   npm run compare-level -- <revision>        against a commit, branch or tag
//   npm run compare-level -- <revision> --all  every line of long lists
//
// Both sides are checked out into folders of their own under target/, the
// working tree as `git add -A` would commit it, and built there by their own
// tools/build.mjs. The working tree, the index and the branch stay as they are.
// What a build gives is kept under the hash of its git tree, so a commit and a
// clean working tree share it.
//
// Places are centimetres as in assets/maps: X and Y horizontal, Z up.
import {execFile} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {deserialize, serialize} from 'node:v8';
import {LAYERS} from './operators.mjs';
import {cargoError} from './preview.mjs';

const FILE = fileURLToPath(import.meta.url), ROOT = resolve(FILE, '../..');
const run = promisify(execFile);

// ------------------------------------------------- two revisions, checked out

// A git hook sets the first three. The others would build another map.
const {GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE, MAPS_DIR, BREACH, WALKER, ...ENV} = process.env;

const git = async (args, env) =>
  (await run('git', args, {cwd: ROOT, env: {...ENV, ...env}, maxBuffer: 1 << 26})).stdout.trim();

async function findCommit(revision) {
  try {
    await git(['rev-parse', '--git-dir']);
  } catch (error) {
    throw new Error(error.code === 'ENOENT' ? 'git was not found' : 'compare_level needs a git clone');
  }
  const commit = name => git(['rev-parse', '--verify', '--quiet', '--end-of-options', name + '^{commit}']).catch(() => {});
  if (revision !== undefined) {
    const found = await commit(revision);
    if (!found) throw new Error(`revision: unknown ${JSON.stringify(revision)}`);
    return found;
  }
  // Of the two, merge-base takes the one that the branch left last.
  const mains = (await Promise.all(['refs/remotes/origin/main', 'refs/heads/main'].map(commit))).filter(Boolean);
  const base = mains.length && await git(['merge-base', 'HEAD', ...mains]).catch(() => {});
  if (!base) throw new Error('revision: this clone does not show where the branch left main, so name one');
  return base;
}

// The working tree as a git tree, untracked files included. The new objects go
// to a folder of ours and the index is a copy, so the repository stays as it is.
async function snapshot(folder) {
  const [index, objects] = (await git(['rev-parse', '--path-format=absolute', '--git-path', 'index', '--git-path', 'objects'])).split('\n');
  const env = {GIT_INDEX_FILE: join(folder, 'index'), GIT_OBJECT_DIRECTORY: join(folder, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES: objects};
  mkdirSync(env.GIT_OBJECT_DIRECTORY);
  if (existsSync(index)) cpSync(index, env.GIT_INDEX_FILE);
  await git(['add', '-A'], env);
  return {tree: await git(['write-tree'], env), env};
}

// Gives the checkout the npm packages that its lock file names: ours if they
// are the same.
async function installPackages(dir) {
  if (existsSync(join(dir, 'node_modules'))) return;
  const {packages} = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
  const installed = name => {
    const file = join(ROOT, 'node_modules', name, 'package.json');
    return existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).version;
  };
  const {dependencies, devDependencies} = packages[''];
  if (Object.keys({...dependencies, ...devDependencies}).every(name => installed(name) === packages['node_modules/' + name].version))
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
  else await run('npm', ['ci', '--no-audit', '--no-fund'], {cwd: dir, env: ENV, maxBuffer: 1 << 26});
}

async function checkout({tree, env}, folder, dir) {
  const own = {...env, GIT_INDEX_FILE: join(folder, 'checkout-index')};
  await git(['read-tree', tree], own);
  await git(['checkout-index', '-a', `--prefix=${dir}/`], own);
  await installPackages(dir);
  // The first cargo of all may download a toolchain, and must do so alone.
  await run('cargo', ['--version'], {cwd: dir, env: ENV});
}

async function build(dir) {
  const options = {cwd: dir, env: ENV, maxBuffer: 1 << 26};
  await run('node', ['tools/build.mjs'], options).catch(error => {
    // The page is written all the same, and its size is part of the answer.
    if (!/ bytes over budget\s*$/.test(error.stderr)) throw error;
  });
  // `cargo rustc` gives the feature to the game alone. With --features, Cargo
  // would compile the build script and check every map a second time.
  const collision = /^level-data = /m.test(readFileSync(join(dir, 'Cargo.toml'), 'utf8'));
  if (collision) await run('cargo', ['rustc', '--release', '--locked', '--quiet', '--target-dir', join(dir, 'target'), '--', '--cfg', 'feature="level-data"'], options);
  try {
    return readLevel(dir, collision);
  } catch (error) {
    throw Object.assign(error, {built: true});
  }
}

// The useful part of a failed build. tools/build.mjs ends in Node's own trace,
// also for a Cargo run that has already said what is wrong.
function reason(error) {
  const text = String(error.stderr || error.message), [head] = text.split(/^(?:node:|file:\/\/)/m);
  const thrown = /^\w*Error: .*/m.exec(text)?.[0];
  return cargoError({code: error.syscall?.startsWith('spawn') && error.code, stderr: head.trim() || thrown || text}).message;
}

// ------------------------------------------------------------ one built level

// The value at the start of a text that Rust printed with {:?}: a struct as an
// object, a variant as its name.
export function readDebug(text) {
  const tokens = text.matchAll(/-?\d[\d.]*(?:e-?\d+)?|\w+|[[\](){},:&]/g);
  let [token] = tokens.next().value;
  const next = () => { token = tokens.next().value?.[0]; };
  const list = (end, item) => {
    const items = [];
    for (next(); token !== end; ) {
      items.push(item());
      if (token === ',') next();
    }
    next();
    return items;
  };
  const value = () => {
    while (token === '&') next();
    if (token === '[') return list(']', value);
    if (token === '(') return list(')', value);
    const word = token;
    next();
    if (/^-?\d/.test(word)) return +word;
    if (token !== '{') return word;
    return Object.fromEntries(list('}', () => {
      const name = token;
      next(); // Now at the colon.
      next();
      return [name, value()];
    }));
  };
  return value();
}

const round = v => Math.round(v * 100) / 100 + 0;
const cm = metres => metres.map(v => round(v * 100));

// Lights as src/light_pack.rs packs them, or nothing for another version.
function readLights(data) {
  const [version, hosts, count, breakable, colours, boxes, floors, doorways] = data;
  if (version !== 1) return;
  let at = 8 + 2 * floors + 13 * hosts + 2 * doorways;
  const words = (n, width = 1) => Array.from({length: n}, () => Array.from({length: width}, () => (at += 2, data.readInt16LE(at - 2))));
  const bytes = n => data.subarray(at, at += n);
  const palette = words(colours, 3).map(colour => colour.map(v => round((v & 65535) / 408)));
  const [places, radii, powers] = [words(count, 3), words(count), words(count)];
  const [colour, , flags] = [bytes(count), bytes(count), bytes(count)];
  const [bounds, levels, sides] = [words(boxes, 4), words(boxes), bytes(boxes)], reach = [[]];
  for (let i = 0; i < boxes; i++) {
    reach.at(-1).push([...bounds[i], ...levels[i], sides[i] & 15]);
    if (sides[i] & 16) reach.push([]);
  }
  return places.map((at, i) => ({name: 'light', at, fields: {'colour %': palette[colour[i]], 'radius': radii[i][0], 'intensity %': powers[i][0],
    shadow: !!(flags[i] & 1), flicker: !!(flags[i] & 2), breakable: i < breakable}, around: {reach: reach[i].map(String).sort()}}));
}

// A level's parts, from a finished build in `dir`, with its collision if the
// revision can give it:
// - triangles: 9 floats a vertex, as the page uploads them
// - items by row: {name, at, fields, around}. `around` holds what the place
//   alone decides, so an item that moves may change it
// - grids: values at the points where three axes meet
// What a revision does not have is undefined.
function readLevel(dir, collision) {
  const builds = join(dir, 'target/wasm32-unknown-unknown/release/build');
  const out = readdirSync(builds).map(name => join(builds, name, 'out')).find(path => existsSync(join(path, 'rooms.rs')));
  const read = file => readFileSync(join(out, file), 'utf8'), rooms = read('rooms.rs');
  const constant = name => {
    const found = new RegExp(`\\bconst ${name}: [^=]+ = `).exec(rooms);
    return found ? readDebug(rooms.slice(found.index + found[0].length)) : undefined;
  };
  const layout = Object.fromEntries([...read('layout.rs').matchAll(/^pub const (\w+): \w+ = ([\d.-]+);/gm)].map(([, name, value]) => [name, +value]));
  const page = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(join(dir, 'dist/game.wasm')))).exports;
  const vertices = page.init();
  if (!vertices || layout.VERTEX_STRIDE !== 9) throw new Error('it has no level, or other vertices');
  const memory = (Type, name, length) => new Type(page.memory.buffer, page.ptr(layout[name]), length).slice();

  const items = {};
  if (collision) {
    const wasm = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(join(dir, 'target/wasm32-unknown-unknown/release/game.wasm')))).exports;
    wasm.init();
    const rows = (supports, width) => Array.from({length: wasm.collision_count(supports)}, (_, i) =>
      new Float32Array(wasm.memory.buffer, wasm.collision_at(supports) + 4 * width * i, width).slice());
    // src/movement.rs: the low corner and the high one.
    items.solids = rows(0, 6).map(v => ({name: 'solid', at: cm([(v[0] + v[3]) / 2, (v[1] + v[4]) / 2, v[2]]), fields: {size: cm([0, 1, 2].map(k => v[k + 3] - v[k]))}}));
    // Low x and y, high x and y, the heights at both ends and the axis they run along.
    items.supports = rows(1, 7).map(v => ({name: 'support', at: cm([(v[0] + v[2]) / 2, (v[1] + v[3]) / 2, Math.min(v[4], v[5])]),
      fields: {size: cm([v[2] - v[0], v[3] - v[1]]), climb: round(100 * (v[5] - v[4])), along: 'xy'[v[6]]}}));
  }
  const spawns = constant('ENTITIES'), enemies = constant('ENEMIES') ?? [], walkers = constant('WALKERS') ?? [], kinds = constant('WALKER_KINDS');
  items.entities = spawns && [
    ...spawns.map(({kind, at, on, ...fields}) => ({name: kind.toLowerCase(), at, fields: {...fields, 'stands on': on < 0 ? 'the level' : spawns[on].kind.toLowerCase()}})),
    // The walkers come last.
    ...enemies.map(({at, room, recipe, ...fields}, i) => {
      const walker = walkers[i - enemies.length + walkers.length];
      return {name: 'enemy', at: cm(at), fields: {...fields, ...recipe, ...walker && kinds[walker.kind][1]}, around: {room: cm(room), route: walker?.route.map(cm)}};
    }),
  ];
  const start = constant('SPAWN');
  items['player start'] = start && [{name: 'start', at: cm(start), fields: {}}];
  items.lights = readLights(readFileSync(join(out, 'level.lights')));

  // Render metres (x, y, z) are map centimetres (x, -z, y).
  const axis = (n, start, step) => Array.from({length: n}, (_, i) => round(100 * (start + step * i)));
  const [at, step, contact, fill, levels] = ['PROBE_AT', 'PROBE_STEP', 'CONTACT_AT', 'FILL_AT', 'FILL_LEVELS'].map(constant);
  const {PROBE_X: px, PROBE_Y: py, PROBE_Z: pz, CONTACT_W: cw, CONTACT_H: ch} = layout;
  const [cols, rows] = [constant('FILL_COLS'), constant('FILL_ROWS')];
  const probes = memory(Float32Array, 'PTR_PROBES', px * py * pz * 12);
  return {
    page: readFileSync(join(dir, 'dist/index.html')).length,
    budget: Object.fromEntries([.../^Budget \{ (.*) \}$/m.exec(read('level.txt'))[1].matchAll(/(\w+): (\d+)/g)].map(([, name, n]) => [name, +n])),
    triangles: memory(Float32Array, 'PTR_VERTICES', vertices * 9),
    items,
    grids: {
      // Three texels of four floats per probe, one for each colour.
      'bounce light in the baked room': {size: [px, pz, py], axes: at && [axis(px, at[0], step[0]), axis(pz, -at[2], -step[2]), axis(py, at[1], step[1])],
        values: Float32Array.from({length: probes.length}, (_, i) => {
          const point = Math.floor(i / 12), x = point % px, z = Math.floor(point / px) % pz, y = Math.floor(point / px / pz);
          return probes[4 * (3 * px * (py * z + y) + px * Math.floor(i % 12 / 4) + x) + i % 4];
        })},
      // The fourth value is only the order in which src/lighting.rs filled them.
      'bounce light in the other rooms': fill && {size: [cols, rows, levels.length],
        axes: [axis(cols, fill[0] / 100, 1.5), axis(rows, fill[1] / 100, 1.5), levels.map(z => round(100 * z + 120))],
        values: memory(Float32Array, 'PTR_FILL', cols * rows * levels.length * 4).filter((_, i) => i % 4 < 3)},
      'contact map': {size: [cw, ch, 1], axes: contact && [axis(cw, contact[0] + .025, .05), axis(ch, -contact[1] - .025, -.05), [0]],
        values: memory(Uint8Array, 'PTR_CONTACT', cw * ch * 4)},
    },
  };
}

// ----------------------------------------------------------------- comparison

const NEAR = .01; // Centimetres: rounding moves a vertex less than this.
const LOOK = 1e-3; // The same for a normal or a texture coordinate.

function trianglesOf({triangles: v}) {
  return Array.from({length: v.length / 27}, (_, i) => {
    const corners = [0, 9, 18].map(k => v.subarray(27 * i + k, 27 * i + k + 9));
    // Each lamp's face has a layer of its own from 16 on, in the lamps' order.
    return {layer: corners[0][8] > 15 ? 4 : corners[0][8], at: corners.map(c => [100 * c[0], -100 * c[2], 100 * c[1]]), normals: corners.map(c => c.subarray(3, 6)), uvs: corners.map(c => c.subarray(6, 8))};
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

export function compareTriangles(old, now) {
  const [before, after] = [old, now].map(trianglesOf), places = new Places(after), used = new Set();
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
const MESH_LAYERS = {...LAYERS, 6: 'lift door', 8: 'bay door', 9: 'lift lamp', 10: 'bay door lamp', 12: 'boost', 13: 'health pickup'};

const number = v => v.toLocaleString('en-US', {maximumFractionDigits: 2});
const counted = (n, noun) => `${number(n)} ${noun}${n === 1 ? '' : 's'}`;
const listed = names => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
const point = at => `(${at.join(', ')})`;
const area = bounds => bounds.map(([lo, hi], k) => `${'xyz'[k]} ${[...new Set([lo, hi].map(v => +v.toFixed(1) + 0))].join('..')}`).join(', ');
const shift = by => by.flatMap((v, k) => v ? [`${'xyz'[k]} ${v > 0 ? '+' : ''}${v}`] : []).join(', ') + ' cm';
const step = (from, to) => `${number(from)} → ${number(to)} (${to > from ? '+' : ''}${number(to - from)})`;
const shown = value => value === undefined ? 'none' : typeof value === 'string' ? value : JSON.stringify(value);
const named = ({name, at, fields}) => `${name === 'solid' || name === 'support' ? fields.size.join('×') + ' ' : ''}${name} at ${point(at)}`;
const byLayer = triangles => Object.entries(Object.groupBy(triangles, t => t.layer)).sort((a, b) => b[1].length - a[1].length)
  .map(([layer, list]) => `${number(list.length)} ${MESH_LAYERS[layer] ?? 'layer ' + layer}`).join(', ');
const grouped = (list, key) => Object.values(Object.groupBy(list, key));

function meshRow({moved, changed, removed, added}, names) {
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

// names: what the text calls the two levels. limit: lines per row, before `more`
// says where the others are.
export function reportLevels(old, now, names, {limit = Infinity, more = ''} = {}) {
  const rows = [['mesh', meshRow(compareTriangles(old, now), names)]], left = [];
  for (const [name, items] of Object.entries(now.items))
    old.items[name] ? rows.push([name, itemsRow(compareItems(old.items[name], items), names)]) : left.push(name);
  for (const [name, grid] of Object.entries(now.grids)) {
    const result = old.grids[name] && compareGrid(old.grids[name], grid);
    result ? rows.push([name, gridRow(result, name === 'contact map')]) : left.push(name);
  }
  const sizes = [
    ...Object.entries(now.budget).filter(([name, n]) => old.budget[name] !== n).map(([name, n]) => `budget: ${name} ${step(old.budget[name] ?? 0, n)}`),
    ...old.page === now.page ? [] : [`page: ${step(old.page, now.page)} bytes`],
  ];
  const lines = [], changed = rows.filter(([, row]) => row);
  if (changed.length) {
    lines.push(`level: changed since ${names[0]}, places in cm as in assets/maps`);
    for (const [name, row] of changed) {
      const extra = row.lines.length - limit;
      lines.push(`${name}: ${row.head}`, ...row.lines.slice(0, limit).map(line => '  ' + line), ...extra > 0 ? [`  and ${counted(extra, 'line')} more${more}`] : []);
    }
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
  return [...lines, ...sizes].join('\n');
}

// ----------------------------------------------------------------------------

// Compares the working tree with a revision and returns the report. all: without
// a limit on its length.
export async function compareLevel({revision, all = false} = {}) {
  const commit = await findCommit(revision), kept = join(ROOT, 'target/compare');
  mkdirSync(kept, {recursive: true});
  const folder = mkdtempSync(join(kept, 'build-'));
  try {
    const sides = [{name: await git(['rev-parse', '--short', commit]), tree: await git(['rev-parse', commit + '^{tree}'])},
      {name: 'the working tree', ...await snapshot(folder)}];
    // A result also depends on how this file reads a build.
    const reader = createHash('sha256').update(readFileSync(FILE)).update(process.versions.v8).digest('hex').slice(0, 8);
    const levels = new Map(), missing = [], failed = [];
    for (const side of sides) {
      side.file = join(kept, `${side.tree}-${reader}.level`);
      if (existsSync(side.file)) levels.set(side.tree, deserialize(readFileSync(side.file)));
      else if (!missing.some(({tree}) => tree === side.tree)) missing.push(side);
    }
    const attempt = (side, work) => work().catch(error => { failed.push(error.built ? `${side.name} builds, but this tool cannot read its level: ${error.message}` : `${side.name} does not build:\n${reason(error)}`); });
    for (const [i, side] of missing.entries()) {
      side.dir = join(folder, String(i));
      mkdirSync(side.dir);
      await attempt(side, () => checkout(side, folder, side.dir));
    }
    // Both run to their end, so nothing writes to the folder when it goes.
    if (!failed.length) await Promise.all(missing.map(side => attempt(side, async () => {
      const level = await build(side.dir);
      levels.set(side.tree, level);
      const draft = `${side.file}.${randomUUID()}`;
      writeFileSync(draft, serialize(level));
      renameSync(draft, side.file);
    })));
    // A cloud clone may hold a main from long ago, and nothing here fetches.
    if (failed.length && revision === undefined) failed.push(`${sides[0].name} is where the branch left main as last fetched here: try git fetch origin main if that is too old`);
    if (failed.length) throw new Error(failed.join('\n\n'));
    return reportLevels(...sides.map(({tree}) => levels.get(tree)), sides.map(({name}) => name),
      all ? {} : {limit: 8, more: `: npm run compare-level -- ${sides[0].name} --all`});
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === FILE) {
  const args = process.argv.slice(2), all = args.includes('--all'), names = args.filter(arg => arg !== '--all');
  try {
    if (names.length > 1 || names[0]?.startsWith('-')) throw new Error('Usage: npm run compare-level -- [revision] [--all]');
    console.log(await compareLevel({revision: names[0], all}));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
