// What it would save if weapons and enemies shared the code for their shapes (#394): builds the
// game with flat weapon rows and with shared geometry, in copies, and compares pages, meshes
// and times with the game as it is. The changes are in tools/geometry-fixtures.mjs and the
// results in bench/geometry/README.md.
//   node tools/geometry-size.mjs [<build> ...]
// Without names it makes every build, in about a minute and a half, and writes target/geometry-size.json.
// `main` always comes along.
import {execFile} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {availableParallelism, tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {copySources} from './asset-size.mjs';
import {MODELS, pack, readPage, readSettings} from './cm/pack.mjs';
import {trianglesOf, matchTriangles} from './compare-level.mjs';
import {BUILDS, edited} from './geometry-fixtures.mjs';
import {readLayout} from './layout.mjs';
import {withNeeds} from './modules.mjs';
import {createPreviewWasm} from './preview-wasm.mjs';
import {share} from './system-size.mjs';
import {readDebug} from './two-builds.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), RUNS = 3;
const RELEASE = 'target/wasm32-unknown-unknown/release';
// What the build hands to the page besides the weapons' own rows: poses and collision of the
// enemies, the level, the rules, the anchors on the weapons and the ranges that modes leave out.
const SAME = ['rooms.rs', 'level.rs', 'rules.rs', 'anchors.json', 'weapons.json', 'weapons-preview.json'];
// Of a weapon's unit of 10 cm, or of a normal: the limit of test/weapon-compiler.test.mjs. A step that
// repeats rounds in f32.
const NEAR = 6e-5, CELL = .01;

const run = (cwd, command, args) => promisify(execFile)(command, args, {cwd, maxBuffer: 1 << 28, encoding: 'buffer', env: {...process.env, CORE: '', MINIMAL: '', WALKABLE: ''}});

// ------------------------------------------------------------ the same meshes

// The meshes of all weapons in two builds, with 7 floats a vertex. gun.vert blends between two
// weapons vertex by vertex, so triangles may change places only if they do so in every weapon
// alike. Each may start at another corner but not wind the other way, and its material and
// motion group stay. Returns what differs.
export function compareWeapons(old, now) {
  const wrong = now.findIndex((mesh, slot) => mesh.length !== old[slot]?.length);
  if (wrong >= 0 || old.length !== now.length) return `${now[wrong]?.length / 7} vertices in place of ${old[wrong]?.length / 7}`;
  const middle = (mesh, t) => [0, 1, 2].map(k => (mesh[t + k] + mesh[t + 7 + k] + mesh[t + 14 + k]) / 3);
  // A weapon that draws the triangle. In the others it may be a point, like many more.
  const drawn = (meshes, t) => Math.max(0, meshes.findIndex(m => [0, 1, 2].some(k => m[t + k] !== m[t + 7 + k] || m[t + k] !== m[t + 14 + k])));
  const cell = (slot, layer, at) => `${slot}/${layer}/${at}`, cells = new Map();
  for (let t = 0; t < now[0].length; t += 21) {
    const slot = drawn(now, t), key = cell(slot, now[slot][t + 6], middle(now[slot], t).map(v => Math.floor(v / CELL)));
    cells.has(key) ? cells.get(key).push(t) : cells.set(key, [t]);
  }
  const equal = (a, b, turn) => old.every((mesh, slot) => {
    for (let c = 0; c < 3; c++) for (let k = 0; k < 7; k++) {
      const [from, to] = [mesh[a + 7 * c + k], now[slot][b + (c + turn) % 3 * 7 + k]];
      if (k === 6 ? from !== to : !(Math.abs(from - to) <= NEAR)) return false;
    }
    return true;
  });
  for (let t = 0; t < old[0].length; t += 21) {
    const slot = drawn(old, t), near = middle(old[slot], t).map(v => [...new Set([v - NEAR, v + NEAR].map(u => Math.floor(u / CELL)))]);
    const lists = near[0].flatMap(x => near[1].flatMap(y => near[2].map(z => cells.get(cell(slot, old[slot][t + 6], [x, y, z])) ?? [])));
    const found = lists.some(list => {
      const i = list.findIndex(b => [0, 1, 2].some(turn => equal(t, b, turn)));
      return i >= 0 && list.splice(i, 1);
    });
    if (!found) return `weapon ${slot}: no triangle like the one from vertex ${t / 7}, ${[...old[slot].subarray(t, t + 7)].map(v => +v.toFixed(4))}`;
  }
}

// Two lists of moving parts with 9 floats a vertex. Each part is drawn alone, so its triangles may
// come in another order and start at another corner, but not wind the other way. counts: the
// vertices of each part.
export function compareParts(old, now, counts) {
  if (old.length !== now.length) return `${now.length / 9} vertices in place of ${old.length / 9}`;
  let first = 0;
  for (const [i, count] of counts.entries()) {
    const [a, b] = [old, now].map(mesh => trianglesOf({triangles: mesh.subarray(9 * first, 9 * (first + count))}));
    const {moved, changed, removed, added} = matchTriangles(a, b);
    if (changed.length) return `part ${i}: other ${changed[0].what} on ${changed.length} triangles`;
    if (moved.length || removed.length || added.length) return `part ${i}: other triangles`;
    first += count;
  }
  if (9 * first !== old.length) return `the parts have ${first} of ${old.length / 9} vertices`;
}

// ------------------------------------------------------------ one build

const changed = path => statSync(join(path, 'weapons.bin')).mtimeMs;
const instantiate = wasm => new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;

function meshes(e, layout, slots) {
  const copy = (at, length) => new Float32Array(e.memory.buffer, at, length).slice();
  const weapons = Array.from({length: slots}, (_, slot) => { const count = e.weapon_generate(slot); return copy(e.weapon_ptr(), 7 * count); });
  const level = copy(e.ptr(layout.PTR_VERTICES), 9 * e.init(256, 0));
  return {weapons, level, parts: copy(e.ptr(layout.PTR_PART_MESH), 9 * layout.PART_VERTICES)};
}

// Raw and packed bytes of the weapons' rows, and of all the Wasm around them. The compiler puts
// shape code into other functions, so only their sum is a fair size of the generators. The packed
// ones are estimates.
function sizes(dir, recipe) {
  const {wasm} = readPage(readFileSync(join(dir, 'dist/index.html'))), settings = readSettings()[MODELS].wasm;
  const at = wasm.indexOf(recipe), labels = Array(wasm.length).fill('code');
  if (at < 0) throw Error('the page does not hold the weapon rows');
  labels.fill('recipe', at, at + recipe.length);
  const packed = share(wasm, labels, pack(wasm, settings).length, settings);
  return {code: [wasm.length - recipe.length, packed.get('code')], recipe: [recipe.length, packed.get('recipe')]};
}

async function build(name, dir) {
  const failed = error => { throw Error(`${name}: ${error.stderr || error.message}`); };
  await run(dir, process.execPath, ['tools/build.mjs']).catch(failed);
  const builds = join(dir, RELEASE, 'build');
  const out = readdirSync(builds).map(entry => join(builds, entry, 'out'))
    .filter(path => existsSync(join(path, 'weapons.bin'))).toSorted((a, b) => changed(b) - changed(a))[0];
  const read = file => readFileSync(join(out, file));
  const recipe = read('weapons.bin'), wasm = readFileSync(join(dir, 'dist/game.wasm')), {slots, omitted} = JSON.parse(read('weapons-preview.json'));
  const layout = readLayout(read('layout.rs').toString(), ['core', ...withNeeds(['level', 'shadows', 'post', 'input', 'audio']), 'game']);
  const result = {
    name, wasm, slots, bytes: readFileSync(join(dir, 'dist/index.html')).length, ...sizes(dir, recipe),
    meshes: meshes(instantiate(wasm), layout, slots), same: Object.fromEntries(SAME.map(file => [file, read(file).toString().replaceAll(out, '')])),
  };
  // The previews have a generator of their own, with every check and operator.
  if (BUILDS[name].shared) {
    // `cargo rustc` gives the feature to the game alone, so no map is checked a second time.
    await run(dir, 'cargo', ['rustc', '--release', '--locked', '--quiet', '--lib', '--', '--cfg', 'feature="preview-api"']).catch(failed);
    const e = instantiate(readFileSync(join(dir, RELEASE, 'game.wasm'))), {previewWeapon} = createPreviewWasm(e);
    result.preview = {...meshes(e, layout, slots), given: Array.from({length: slots}, (_, slot) => previewWeapon(recipe, slot, omitted).vertices)};
  }
  return result;
}

// Builds `main` in a copy of the sources, and the rest in copies of that one, target/ included for
// its compiled maps. cpSync rounds the files' times, so Cargo still runs the build script in each: what
// it writes has its own folder in it, and must not name that of another build.
async function buildAll(names) {
  const folder = mkdtempSync(join(tmpdir(), '96k-geometry-')), dirs = Array.from({length: Math.min(4, availableParallelism())}, (_, i) => join(folder, String(i)));
  const [first] = dirs, built = {};
  try {
    mkdirSync(first);
    copySources(first);
    built.main = await build('main', first);
    // The longest first: the previews need a second build.
    const queue = names.filter(name => name !== 'main').toSorted((a, b) => !!BUILDS[b].shared - !!BUILDS[a].shared);
    for (const dir of dirs.slice(1, queue.length)) cpSync(first, dir, {recursive: true, preserveTimestamps: true});
    const work = async dir => {
      for (let name; (name = queue.shift());) {
        const files = Object.entries(edited(name, file => readFileSync(join(dir, file), 'utf8')));
        const before = files.map(([file]) => existsSync(join(dir, file)) && readFileSync(join(dir, file)));
        for (const [file, text] of files) writeFileSync(join(dir, file), text);
        built[name] = await build(name, dir);
        files.forEach(([file], i) => before[i] ? writeFileSync(join(dir, file), before[i]) : rmSync(join(dir, file)));
      }
    };
    // After a failure the others stop at the build they are at.
    const done = await Promise.allSettled(dirs.slice(0, queue.length).map(dir => work(dir).catch(error => { queue.length = 0; throw error; })));
    for (const {reason} of done) if (reason) throw reason;
    return built;
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}

// ------------------------------------------------------------ the comparison

// rooms.rs without the rows of the enemies' shapes: a build may write those another way, and what
// they draw is compared.
const withoutRows = text => text.replace(/^.*const MODEL_ROWS.*\n/m, '').replace(/shapes: &\[(?:\[[^\]]*\](?:, )?)*\]/g, 'shapes');

// The first thing that a build draws otherwise than the game, if any.
function difference(main, now) {
  for (const file of SAME) if (withoutRows(main.same[file]) !== withoutRows(now.same[file])) return `${file} differs`;
  const models = /const MODELS: [^=]+ = /.exec(main.same['rooms.rs']);
  const counts = readDebug(main.same['rooms.rs'].slice(models.index + models[0].length)).flatMap(({parts}) => parts.map(({vertices}) => vertices));
  const drawn = ({weapons, level, parts}) => {
    const found = compareWeapons(main.meshes.weapons, weapons);
    if (found) return found;
    if (!exact(level, main.meshes.level)) return 'the level differs';
    const other = compareParts(main.meshes.parts, parts, counts);
    return other && `enemies, ${other}`;
  };
  const found = drawn(now.meshes);
  if (found || !now.preview) return found;
  // The previews must draw what this very build of the game does.
  const {weapons, parts, given} = now.preview, same = (a, b) => a.every((mesh, slot) => exact(mesh, b[slot]));
  return same(weapons, now.meshes.weapons) && same(given, now.meshes.weapons) && compareParts(now.meshes.parts, parts, counts) === undefined ? undefined : 'the previews differ';
}

const exact = (a, b) => Buffer.from(a.buffer).equals(Buffer.from(b.buffer));
const median = list => list.toSorted((a, b) => a - b)[list.length >> 1];

// Milliseconds to draw all weapons, and to start the level with its enemies. The builds take turns,
// each in a fresh instance, as the page has one.
function times(built) {
  const all = built.map(() => [[], []]);
  for (let i = 0; i < RUNS; i++) for (const [k, {wasm, slots}] of built.entries()) {
    const e = instantiate(wasm), start = performance.now();
    for (let slot = 0; slot < slots; slot++) e.weapon_generate(slot);
    const middle = performance.now();
    e.init(256, 0);
    all[k][0].push(middle - start);
    all[k][1].push(performance.now() - middle);
  }
  return all.map(([weapons, start]) => ({weapons: median(weapons), start: median(start)}));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const asked = process.argv.slice(2), unknown = asked.find(name => !Object.hasOwn(BUILDS, name));
  if (unknown) throw Error(`No build is named ${unknown}. They are: ${Object.keys(BUILDS).join(', ')}`);
  const names = Object.keys(BUILDS).filter(name => !asked.length || name === 'main' || asked.includes(name)), built = await buildAll(names);
  const {main} = built, took = times(names.map(name => built[name])), signed = n => (n > 0 ? '+' : '') + n;
  const rows = names.map((name, i) => {
    const {bytes, code, recipe, meshes: {weapons, parts}} = built[name];
    const differs = BUILDS[name].equal === false ? 'not compared' : difference(main, built[name]);
    return {name, bytes, change: bytes - main.bytes, code, recipe, vertices: [weapons[0].length / 7, parts.length / 9], ms: took[i], differs,
      exact: !differs && weapons.every((mesh, slot) => exact(mesh, main.meshes.weapons[slot])) && exact(parts, main.meshes.parts)};
  });
  console.log('| Build | Page | Change | Other Wasm, raw / packed | Weapon rows, raw / packed | Vertices, weapon / enemies | Weapons, ms | Start, ms | Meshes |\n|---|---:|---:|---:|---:|---:|---:|---:|---|');
  for (const {name, bytes, change, code, recipe, vertices, ms, differs, exact} of rows)
    console.log(`| ${[name, bytes.toLocaleString('en'), signed(change), ...[code, recipe, vertices].map(pair => pair.map(n => n.toLocaleString('en')).join(' / ')),
      ms.weapons.toFixed(1), ms.start.toFixed(0), differs ?? (exact ? 'same bytes' : 'equal')].join(' | ')} |`);
  if (!asked.length) {
    mkdirSync(join(ROOT, 'target'), {recursive: true});
    writeFileSync(join(ROOT, 'target/geometry-size.json'), JSON.stringify(rows, null, 2) + '\n');
  }
  if (rows.some(({name, differs}) => differs && BUILDS[name].equal !== false)) process.exitCode = 1;
}
