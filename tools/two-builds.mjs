// Builds the working tree and git revisions apart from the working tree, which stays
// as it is, like the index and the branch. See docs/wasm-preview.md.
//
// buildBoth() reads all that two sides give, for tools/compare-builds.mjs. They are checked out into folders of their own under target/, the
// working tree as `git add -A` would commit it, and built there by their own
// tools/build.mjs. What a build gives is kept under the hash of its git tree, so a commit and a
// clean working tree share it. tools/read-content.mjs reads all but the level
// and the weapons.
//
// keptBuilds() gives only a page and what belongs to it, for the tools that ask often. It
// builds in one copy that keeps its target/, so that Cargo has less to do.
import {execFile} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {promisify} from 'node:util';
import {deserialize, serialize} from 'node:v8';
import {cargoError} from './cached-wasm.mjs';

const FILE = fileURLToPath(import.meta.url), CONTENT = resolve(FILE, '../read-content.mjs'), ROOT = resolve(FILE, '../..');
const KEPT = 8; // results, of about 40 MB each
const run = promisify(execFile);

// ------------------------------------------------- two revisions, checked out

// A git hook sets the first three. The others would build another map.
const {GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE, MAPS_DIR, RECIPES_DIR, BREACH, WALKER, CORE, MINIMAL, WALKABLE, INTERIOR, ...ENV} = process.env;
export {ENV};

const git = async (args, env) =>
  (await run('git', args, {cwd: ROOT, env: {...ENV, ...env}, maxBuffer: 1 << 26})).stdout.trim();

// The path of the repository. what: the caller, for the error if there is none.
const gitDir = what => git(['rev-parse', '--absolute-git-dir']).catch(error => {
  throw new Error(error.code === 'ENOENT' ? 'git was not found' : what + ' needs a git clone');
});

async function findCommit(revision) {
  await gitDir('the comparison');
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
  const {packages} = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8')), {dependencies, devDependencies} = packages[''];
  const complete = folder => Object.keys({...dependencies, ...devDependencies}).every(name => {
    const file = join(folder, 'node_modules', name, 'package.json');
    return existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).version === packages['node_modules/' + name].version;
  });
  // A copy that is used again has them, unless the lock file changed.
  if (complete(dir)) return;
  rmSync(join(dir, 'node_modules'), {recursive: true, force: true});
  if (complete(ROOT)) symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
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

async function buildPage(dir, args = []) {
  // After a refused recipe, the page of the build before would pass for its own.
  rmSync(join(dir, 'dist'), {recursive: true, force: true});
  await run('node', ['tools/build.mjs', ...args], {cwd: dir, env: ENV, maxBuffer: 1 << 26}).catch(error => {
    // The page is written all the same, and its size is part of the answer.
    if (!/ bytes over budget\s*$/.test(error.stderr)) throw error;
  });
}

async function build(dir) {
  const options = {cwd: dir, env: ENV, maxBuffer: 1 << 26};
  await buildPage(dir);
  // `cargo rustc` gives the feature to the game alone. With --features, Cargo
  // would compile the build script and check every map a second time.
  const collision = /^level-data = /m.test(readFileSync(join(dir, 'Cargo.toml'), 'utf8'));
  if (collision) await run('cargo', ['rustc', '--release', '--locked', '--quiet', '--target-dir', join(dir, 'target'), '--', '--cfg', 'feature="level-data"'], options);
  // One that cannot be read leaves the other, and only its own comparison fails.
  const attempt = async read => read().then(value => ({value}), error => ({error: error.message}));
  const file = join(dir, 'content.kept');
  const [, level, weapons] = await Promise.all([run('node', [CONTENT, dir, outputs(dir), file], {cwd: ROOT, env: ENV, maxBuffer: 1 << 26}),
    attempt(async () => readLevel(dir, collision)), attempt(() => readWeapons(dir))]);
  return {level, weapons, ...deserialize(readFileSync(file))};
}

// The build script's output folder.
function outputs(dir) {
  const builds = join(dir, 'target/wasm32-unknown-unknown/release/build');
  return readdirSync(builds).map(name => join(builds, name, 'out')).find(path => existsSync(join(path, 'rooms.rs')));
}

// The level's constants, in Rust. Older revisions have them all in rooms.rs.
const levelSource = out => ['level.rs', 'rooms.rs'].map(file => join(out, file)).filter(path => existsSync(path)).map(path => readFileSync(path, 'utf8')).join('');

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

export const round = v => Math.round(v * 100) / 100 + 0;
const cm = metres => metres.map(v => round(v * 100));

// Lights as src/modules/lighting/light_pack.rs packs them, or nothing for another version.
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
// - rooms: their low and high corners
// What a revision does not have is undefined.
function readLevel(dir, collision) {
  const out = outputs(dir), read = file => readFileSync(join(out, file), 'utf8'), rooms = levelSource(out);
  const listing = read('level.txt'), constant = name => {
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
    // src/modules/movement/movement.rs: the low corner and the high one.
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
      return {name: 'enemy', at: cm(at), recipe: Object.keys(recipe), fields: {...fields, ...recipe, ...walker && kinds[walker.kind][1]}, around: {room: cm(room), route: walker?.route.map(cm)}};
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
    budget: Object.fromEntries([.../^Budget \{ (.*) \}$/m.exec(listing)[1].matchAll(/(\w+): (\d+)/g)].map(([, name, n]) => [name, +n])),
    triangles: memory(Float32Array, 'PTR_VERTICES', vertices * 9),
    items,
    rooms: [...listing.matchAll(/^ROOM +\d+ +id=(\S+) .*?at=\(([^)]+)\).*? size=\(([^)]+)\)/gm)].map(([, id, at, size]) => {
      const [[x, y, z], [w, l, h]] = [at, size].map(text => text.split(',').map(Number));
      return {id, low: [x - w / 2, y - l / 2, z], high: [x + w / 2, y + l / 2, z + h]};
    }),
    grids: {
      // Three texels of four floats per probe, one for each colour.
      'bounce light in the baked room': {size: [px, pz, py], axes: at && [axis(px, at[0], step[0]), axis(pz, -at[2], -step[2]), axis(py, at[1], step[1])],
        values: Float32Array.from({length: probes.length}, (_, i) => {
          const point = Math.floor(i / 12), x = point % px, z = Math.floor(point / px) % pz, y = Math.floor(point / px / pz);
          return probes[4 * (3 * px * (py * z + y) + px * Math.floor(i % 12 / 4) + x) + i % 4];
        })},
      // The fourth value is only the order in which src/modules/lighting/lighting.rs filled them.
      'bounce light in the other rooms': fill && {size: [cols, rows, levels.length],
        axes: [axis(cols, fill[0] / 100, 1.5), axis(rows, fill[1] / 100, 1.5), levels.map(z => round(100 * z + 120))],
        values: memory(Float32Array, 'PTR_FILL', cols * rows * levels.length * 4).filter((_, i) => i % 4 < 3)},
      'contact map': {size: [cw, ch, 1], axes: contact && [axis(cw, contact[0] + .025, .05), axis(ch, -contact[1] - .025, -.05), [0]],
        values: memory(Uint8Array, 'PTR_CONTACT', cw * ch * 4)},
    },
  };
}

// ------------------------------------------------------- the weapons of one build

// The values that tests record and a change to the recipes changes, by the test's
// file, computed as it does. This runs in the checkout, with its own modules. What
// an older revision does not have is left out.
const RECORDED = `
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
const values = {}, record = (file, work) => work().then(found => { values[file] = found; }, () => {});
const modules = (...files) => Promise.all(files.map(file => import(file)));
await record('test/attachments.test.mjs', async () => {
  const [{weapons}, {ring}, {weaponMeshes}] = await modules(existsSync('src/weapons.js') ? './src/weapons.js' : './src/applications/game/weapons.js', './bench/weapon-mesh/a.mjs', './bench/weapon-mesh/reference.mjs');
  const first = weapons.slice(0, 2), hashes = weaponMeshes(ring, first, v => createHash('sha256').update(v).digest('hex'));
  return Object.fromEntries(first.map(({id}, i) => ['mesh of ' + id, hashes[i]]));
});
const [{compile}] = await modules('./bench/weapon-mesh/recipe.mjs').catch(() => [{}]);
await record('test/build.test.mjs', async () => ({BASE_VERTICES: compile({includeLongrail: false}).report.vertices}));
await record('test/weapon-recipe-c.test.mjs', async () => {
  const {vertices, parts} = compile().report;
  return {'base vertices': compile({includeLongrail: false}).report.vertices, 'full vertices': vertices, 'full parts': parts};
});
console.log(JSON.stringify(values));`;

// - documents: the recipes by name
// - recipe: the bytes that all weapons make together
// - meshes by weapon, base first: 7 floats a vertex, as the page uploads them
// - recorded: see RECORDED
async function readWeapons(dir) {
  const folder = join(dir, 'assets/weapons');
  const documents = Object.fromEntries(readdirSync(folder).filter(file => file.endsWith('.json')).sort()
    .map(file => [file.slice(0, -5), JSON.parse(readFileSync(join(folder, file), 'utf8'))]));
  const page = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(join(dir, 'dist/game.wasm')))).exports;
  if (!documents.assemblies || !documents.catalog?.equipped) throw new Error('it has other recipes');
  const {base, equipped} = documents.catalog;
  const meshes = Object.fromEntries([base, ...equipped].map((id, slot) => {
    const count = page.weapon_generate(slot);
    if (!count) throw new Error(`it has no mesh for ${id}`);
    return [id, new Float32Array(page.memory.buffer, page.weapon_ptr(), count * 7).slice()];
  }));
  const {stdout} = await run('node', ['--input-type=module', '-e', RECORDED], {cwd: dir, env: ENV, maxBuffer: 1 << 26});
  return {documents, recipe: readFileSync(join(outputs(dir), 'weapons.bin')), meshes, recorded: JSON.parse(stdout)};
}

// ----------------------------------------------------------------------------

// What was kept, if it still is, and marks it as used.
function readKept(file) {
  try {
    const result = deserialize(readFileSync(file)), now = new Date();
    utimesSync(file, now, now);
    return result;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// Drops all but the results used last. Another comparison may do so too.
function tidy(folder) {
  const files = readdirSync(folder).filter(name => name.endsWith('.kept')).map(name => join(folder, name))
    .flatMap(file => { const found = statSync(file, {throwIfNoEntry: false}); return found ? [{file, used: found.mtimeMs}] : []; });
  for (const {file} of files.sort((a, b) => b.used - a.used).slice(KEPT)) rmSync(file, {force: true});
}

// Writes a result beside its place first, so that nobody reads half of one.
function keep(file, result) {
  const draft = `${file}.${randomUUID()}`;
  writeFileSync(draft, serialize(result));
  renameSync(draft, file);
}

// Builds what is not kept yet and returns both sides, the revision first: {name, parts},
// with the {value} of each part by name, or the {error} that kept it from being read.
export async function buildBoth(revision) {
  const commit = await findCommit(revision), kept = join(ROOT, 'target/compare');
  mkdirSync(kept, {recursive: true});
  const folder = mkdtempSync(join(kept, 'build-'));
  try {
    const sides = [{name: await git(['rev-parse', '--short', commit]), tree: await git(['rev-parse', commit + '^{tree}'])},
      {name: 'the working tree', ...await snapshot(folder)}];
    // A result also depends on how this file reads a build.
    const reader = createHash('sha256').update(readFileSync(FILE)).update(readFileSync(CONTENT)).update(process.versions.v8).digest('hex').slice(0, 8);
    const results = new Map(), missing = [], failed = [];
    for (const side of sides) {
      side.file = join(kept, `${side.tree}-${reader}.kept`);
      if (results.has(side.tree) || missing.some(({tree}) => tree === side.tree)) continue;
      const result = readKept(side.file);
      result ? results.set(side.tree, result) : missing.push(side);
    }
    const attempt = (side, work) => work().catch(error => { failed.push(`${side.name} does not build:\n${reason(error)}`); });
    for (const [i, side] of missing.entries()) {
      side.dir = join(folder, String(i));
      mkdirSync(side.dir);
      await attempt(side, () => checkout(side, folder, side.dir));
    }
    // Both run to their end, so nothing writes to the folder when it goes.
    if (!failed.length) await Promise.all(missing.map(side => attempt(side, async () => {
      const result = await build(side.dir);
      results.set(side.tree, result);
      keep(side.file, result);
    })));
    // A cloud clone may hold a main from long ago, and nothing here fetches.
    if (failed.length && revision === undefined) failed.push(`${sides[0].name} is where the branch left main as last fetched here: try git fetch origin main if that is too old`);
    if (failed.length) throw new Error(failed.join('\n\n'));
    tidy(kept);
    return sides.map(({name, tree}) => ({name, parts: results.get(tree)}));
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}

// ------------------------------------------------ one copy that is used again

const DEAD = 30_000; // milliseconds after which a lock that nobody touched counts for nothing

// Runs `work` while no other call, of this server or another, uses the same folder.
async function alone(folder, work) {
  const lock = join(folder, 'lock'), own = randomUUID();
  for (;;) {
    try {
      writeFileSync(lock, own, {flag: 'wx'});
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const held = statSync(lock, {throwIfNoEntry: false});
    if (held && Date.now() - held.mtimeMs > DEAD) rmSync(lock, {force: true});
    else await sleep(100);
  }
  const owned = () => existsSync(lock) && readFileSync(lock, 'utf8') === own;
  const beat = setInterval(() => { if (owned()) utimesSync(lock, new Date(), new Date()); }, 1000);
  try {
    const result = await work();
    if (!owned()) throw new Error('another call took the copy over, as after a sleep of the computer: try again');
    return result;
  } finally {
    clearInterval(beat);
    if (owned()) rmSync(lock, {force: true});
  }
}

// The working tree of snapshot() with these files in it, {path: text, or null for none}, as a git tree.
async function changedTree(folder, {env}, files) {
  const own = {...env, GIT_INDEX_FILE: join(folder, 'changed-index')}, draft = join(folder, 'document');
  cpSync(env.GIT_INDEX_FILE, own.GIT_INDEX_FILE);
  for (const [path, text] of Object.entries(files)) {
    if (text === null) {
      await git(['update-index', '--force-remove', path], own);
      continue;
    }
    writeFileSync(draft, text);
    const blob = await git(['hash-object', '-w', '--no-filters', draft], own);
    await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], own);
  }
  return git(['write-tree'], own);
}

// What each kind of build gives from its folder and the build script's: the page and
// its Wasm as bytes, the rest as text.
const KINDS = {
  page: {options: [], features: [], read: (dir, out) => ({html: readFileSync(join(dir, 'dist/index.html')), wasm: readFileSync(join(dir, 'dist/game.wasm')),
    layout: readFileSync(join(out, 'layout.rs'), 'utf8')})},
  // What draws the page belongs to it: the hooks in its source change with tools/capture.mjs.
  diagnostics: {options: ['--diagnostics'], features: ['--features', 'diagnostics'], read: async dir => ({html: readFileSync(join(dir, 'dist/diagnostics/index.html')),
    catalog: readFileSync(join(dir, 'assets/weapons/catalog.json'), 'utf8'),
    layout: readFileSync(join(dir, 'dist/diagnostics/layout.json'), 'utf8'),
    install: (await run('node', ['--input-type=module', '-e', "process.stdout.write(String((await import('./tools/capture.mjs')).install))"], {cwd: dir, env: ENV, maxBuffer: 1 << 26})).stdout})},
};

async function buildCopy(kind, copy, repository, tree, env) {
  const {options, features, read} = KINDS[kind], index = copy + '.index';
  mkdirSync(copy, {recursive: true});
  // A call that was stopped may have left this.
  rmSync(index + '.lock', {force: true});
  // Like git reset --hard: it writes only the files that differ, so Cargo sees no other as new.
  await git(['-C', copy, '-c', 'core.fsmonitor=false', 'read-tree', '--reset', '-u', tree], {...env, GIT_DIR: repository, GIT_WORK_TREE: copy, GIT_INDEX_FILE: index});
  await installPackages(copy);
  await run('cargo', ['--version'], {cwd: copy, env: ENV});
  // An older revision writes none, and that of another build would pass for its own.
  const lamps = join(copy, 'target/lamps.json');
  rmSync(lamps, {force: true});
  await buildPage(copy, options);
  // The folder may hold outputs of several build scripts. Cargo names the one that counts.
  const {stdout} = await run('cargo', ['build', '--message-format=json-render-diagnostics', '--release', '--locked', '--quiet', ...features, '--target-dir', join(copy, 'target')],
    {cwd: copy, env: ENV, maxBuffer: 1 << 26});
  const {out_dir} = stdout.trim().split('\n').map(line => JSON.parse(line)).find(({reason}) => reason === 'build-script-executed');
  return {...await read(copy, out_dir), listing: readFileSync(join(out_dir, 'level.txt'), 'utf8'), lamps: existsSync(lamps) ? readFileSync(lamps, 'utf8') : undefined};
}

// Builds a page for each side: {} is the working tree, {files} that with other files in
// it, {path: text}, and {revision} a commit, branch or tag. kind: of KINDS. what: the
// caller, for an error. Returns {name, tree} of each, with what KINDS and buildCopy() read.
export async function keptBuilds(kind, sides, what) {
  const repository = await gitDir(what), kept = join(ROOT, 'target/kept', kind);
  mkdirSync(kept, {recursive: true});
  const folder = mkdtempSync(join(kept, 'call-')), results = [];
  // A result also depends on how this file reads a build, and on the packer in Node.
  const reader = createHash('sha256').update(readFileSync(FILE)).update(process.version).digest('hex').slice(0, 8);
  try {
    const own = await snapshot(folder);
    for (const {revision, files} of sides) {
      const commit = revision === undefined ? undefined : await findCommit(revision);
      const name = commit ? await git(['rev-parse', '--short', commit]) : files ? 'the change' : 'the working tree';
      const tree = commit ? await git(['rev-parse', commit + '^{tree}']) : files ? await changedTree(folder, own, files) : own.tree;
      const file = join(kept, `${tree}-${reader}.kept`);
      const result = readKept(file) ?? await alone(kept, async () => {
        // Another call may have built it meanwhile.
        const found = readKept(file);
        if (found) return found;
        const built = await buildCopy(kind, join(kept, 'copy'), repository, tree, own.env);
        keep(file, built);
        return built;
      }).catch(error => { throw new Error(`${name} does not build:\n${reason(error)}`); });
      results.push({name, tree, ...result});
    }
    tidy(kept);
    return results;
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}
