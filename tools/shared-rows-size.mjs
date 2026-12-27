// What the page would save if materials shared their compiled rows (#395): builds the game with the decoder of
// bench/shared-rows/unpack.rs in copies of the sources, and compares pages, textures, memory and times with
// the game as it is. The results are in bench/shared-rows/README.md.
//   node tools/shared-rows-size.mjs [--matches] [<build> ...]
// Without names it makes every build, in about a minute and a half, and writes target/shared-rows.json. `main` always
// comes along. --matches only lists the rows that materials have in common.
import {createHash} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {availableParallelism, tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual, parseArgs} from 'node:util';
import {copySources, revision} from './asset-size.mjs';
import {MODELS, pack, readSettings} from './cm/pack.mjs';
import {compileMaterial, compileRows, readCatalog} from './compile-materials.mjs';
import {buildPage} from './material-size.mjs';
import {applyEdits} from './module-fixtures.mjs';
import {DECODER, alignPlates, encode, flat, loadDecoder, matches, rowsOf} from './shared-rows.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), SIDE = 512, RUNS = 5;
// The decoder takes microseconds of a start, so one build with it is enough to show that.
const TIMED = ['main', 'fragments with patches'];
const FOLDER = 'src/modules/materials', ENGINE = `${FOLDER}/materials.rs`, COMPILER = 'tools/compile-materials.mjs', MATERIALS = 'assets/materials';

// ------------------------------------------------------------ the builds

// Ten small materials with no run that two of them could share for less than it takes.
const PATTERNS = [
  {op: 'noise', cells: 7, octaves: 4, seed: 31}, {op: 'cells', cells: 9, mode: 1, seed: 58}, {op: 'brick', columns: 3, rows: 5, inset: 6, bevel: 7},
  {op: 'stripe', kx: 13, ky: 4}, {op: 'dots', count: 11}, {op: 'rect', x: 120, y: 70, width: 90, height: 40, bevel: 8},
  {op: 'disc', x: 60, y: 150, diameter: 77, bevel: 12}, {op: 'noise', cells: 22, octaves: 2, seed: 95}, {op: 'cells', cells: 17, mode: 2, seed: 140}, {op: 'dots', count: 29},
];
const UNLIKE = PATTERNS.map((pattern, i) => ({version: 1, id: `unlike-${i}`, rows: [
  {id: 'pattern', ...pattern},
  {op: 'color', in: 'pattern', from: [0, 1, 2].map(k => (37 * i + 71 * k + 11) % 256), to: [0, 1, 2].map(k => (91 * i + 53 * k + 140) % 256)},
  {op: 'normal', in: 'pattern', strength: 5 + 9 * i},
]}));

// encoding: the options of encode(), or none for the flat rows. aligned: the tall plates get the registers of the
// full one. unlike: the ten materials above in place of those of the game, against `flat, nothing repeats`.
// check: the decoder of the page also refuses what the build has checked already.
export const BUILDS = {
  'main': {},
  'decoder alone': {encoding: {table: true, only: []}},
  'fragments': {encoding: {table: true}},
  'fragments with patches': {encoding: {table: true, patches: true}},
  'fragments with patches, checked': {encoding: {table: true, patches: true}, check: true},
  'fragments with patches, plates only': {encoding: {table: true, patches: true, only: [8, 9]}},
  'earlier rows': {encoding: {}},
  'earlier rows with patches': {encoding: {patches: true}},
  'plates with the same registers': {aligned: true},
  'earlier rows with patches, same registers': {encoding: {patches: true}, aligned: true},
  'flat, nothing repeats': {unlike: true},
  'fragments with patches, nothing repeats': {encoding: {table: true, patches: true}, unlike: true, against: 'flat, nothing repeats'},
};

const PROGRAMS = 'const programs = readCatalog().map(id => compileMaterial(id).bytes);';
const END = `fn material_end(mut pc: usize) -> usize {
    while MATERIALS[pc] != END {
        pc += PARAM_COUNT[MATERIALS[pc] as usize] as usize + 1;`;
// materials.bin stays for what the build works out from the rows, and is not in the page.
const reader = ({table = false, patches = false}, check) => `#[path = "unpack.rs"]
mod unpack;
static mut FLAT: [u8; MATERIALS_SIZE] = [0; MATERIALS_SIZE];
const MATERIALS_SIZE: usize = MATERIALS.len();

fn rows() -> &'static [u8] {
    // SAFETY: single-threaded, and nothing keeps the rows while they are written.
    unsafe {
        let flat = &mut *(&raw mut FLAT);
        if flat[0] == END {
            unpack::unpack::<${table}, ${patches}, ${!!check}>(&PARAM_COUNT, include_bytes!("shared.bin"), flat);
        }
        flat
    }
}

fn material_end(rows: &[u8], mut pc: usize) -> usize {
    while rows[pc] != END {
        pc += PARAM_COUNT[rows[pc] as usize] as usize + 1;`;

// What a build changes: the new contents of files by path. read: gives the text of one as it is.
export function changes(name, read) {
  const {encoding, aligned, unlike, check} = BUILDS[name], programs = programsOf(name);
  return {
    ...unlike && Object.fromEntries([[`${MATERIALS}/catalog.json`, JSON.stringify({version: 1, layers: UNLIKE.map(({id}) => id)})],
      ...UNLIKE.map(material => [`${MATERIALS}/${material.id}.json`, JSON.stringify(material)])]),
    ...applyEdits(name, [
      ...aligned ? [[COMPILER, PROGRAMS, `const {alignPlates} = await import('./shared-rows.mjs');\n    ${PROGRAMS.replace('readCatalog()', 'alignPlates(readCatalog()').replace(';', ');')}`]] : [],
      ...encoding ? [
        [ENGINE, END, reader(encoding, check)],
        [ENGINE, '    for k in 0..NMAT {\n        let end = material_end(p);', '    let rows = rows();\n    for k in 0..NMAT {\n        let end = material_end(rows, p);'],
        [ENGINE, 'return &MATERIALS[p..=end];', 'return &rows[p..=end];'],
      ] : [],
    ], read),
    ...encoding && {[`${FOLDER}/unpack.rs`]: readFileSync(DECODER), [`${FOLDER}/shared.bin`]: encode(programs.map(rowsOf), encoding).stream},
  };
}

export function programsOf(name) {
  const {aligned, unlike} = BUILDS[name];
  const programs = unlike ? UNLIKE.map(({rows}) => compileRows(rows)) : readCatalog().map(id => compileMaterial(id).bytes);
  return aligned ? alignPlates(programs) : programs;
}

// ------------------------------------------------------------ what a build gives

const instantiate = module => new WebAssembly.Instance(module).exports;

// The textures of the game as it starts: colour with gloss, normals with metal and emission, and the detail tile.
function textures(e) {
  const bytes = (at, length) => Buffer.from(new Uint8Array(e.memory.buffer, e.ptr(at), length)), layers = 10 * SIDE * SIDE * 4;
  return [bytes(0, layers), bytes(1, layers), bytes(5, 256 * 256 * 4)];
}

async function build(name, dir) {
  const {config, htmlBytes, sha256, wasmCode, wasmData} = await buildPage(dir), wasm = readFileSync(join(dir, 'dist/game.wasm'));
  const {encoding} = BUILDS[name], programs = programsOf(name).map(rowsOf), all = Buffer.from(flat(programs));
  // The page must hold the rows in one form only. A stream without copies has them as they are.
  const stream = encoding ? Buffer.from(encode(programs, encoding).stream) : all;
  if (!wasm.includes(stream)) throw Error('the Wasm has not the rows as they were encoded');
  if (wasm.indexOf(all) !== wasm.lastIndexOf(all) || wasm.includes(all) !== stream.includes(all)) throw Error('the Wasm has the flat rows too');
  return {config, page: htmlBytes, sha256, wasmCode, wasmData, wasm, module: new WebAssembly.Module(wasm)};
}

// Builds `main` in a copy of the sources, and the rest in copies of that one, target/ included for its
// compiled maps. `main` is built once more after another build.
async function buildAll(names) {
  const folder = mkdtempSync(join(tmpdir(), '96k-shared-rows-')), queue = [...names.filter(name => name !== 'main'), 'main'], built = {};
  const dirs = Array.from({length: Math.min(4, availableParallelism(), queue.length)}, (_, i) => join(folder, String(i))), [first] = dirs;
  const one = (name, dir) => build(name, dir).catch(error => { throw Error(`${name}: ${error.stderr || error.message}`); });
  let repeat;
  const work = async dir => {
    for (let name; (name = queue.shift());) {
      const files = Object.entries(changes(name, file => readFileSync(join(dir, file), 'utf8')));
      const before = files.map(([file]) => existsSync(join(dir, file)) && readFileSync(join(dir, file)));
      for (const [file, text] of files) writeFileSync(join(dir, file), text);
      const result = await one(name, dir);
      name === 'main' ? repeat = result : built[name] = result;
      files.forEach(([file], i) => before[i] ? writeFileSync(join(dir, file), before[i]) : rmSync(join(dir, file)));
    }
  };
  try {
    mkdirSync(first);
    copySources(first);
    built.main = await one('main', first);
    for (const dir of dirs.slice(1)) cpSync(first, dir, {recursive: true, preserveTimestamps: true});
    // After a failure the others stop at the build they are at.
    const ends = await Promise.allSettled(dirs.map(dir => work(dir).catch(error => { queue.length = 0; throw error; })));
    for (const {reason} of ends) if (reason) throw reason;
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
  if (repeat.sha256 !== built.main.sha256) throw Error(`main is not repeatable: ${built.main.page} and ${repeat.page} bytes`);
  for (const [name, {config}] of Object.entries(built)) if (!isDeepStrictEqual(config, built.main.config)) throw Error(`${name}: other build settings than main`);
  return built;
}

// The memory of an instance before and after it starts the level, and its textures.
function start({module}) {
  const e = instantiate(module), before = e.memory.buffer.byteLength;
  e.init(SIDE, 0);
  return {memory: [before, e.memory.buffer.byteLength], textures: textures(e)};
}

// Milliseconds from a fresh instance to the started level, by name. The builds take turns.
function times(built) {
  const all = Object.fromEntries(TIMED.filter(name => built[name]).map(name => [name, []]));
  for (let i = 0; i < RUNS; i++) for (const name in all) {
    const e = instantiate(built[name].module), start = performance.now();
    e.init(SIDE, 0);
    all[name].push(performance.now() - start);
  }
  return Object.fromEntries(Object.entries(all).map(([name, list]) => [name, list.toSorted((a, b) => a - b)[RUNS >> 1]]));
}

// How many packed bytes the Wasm grows by if only its rows change, as if the decoder were free.
const packed = new Map();
function rowsAlone(name, {wasm}) {
  const size = data => {
    const key = createHash('sha256').update(data).digest('hex');
    if (!packed.has(key)) packed.set(key, pack(data, readSettings()[MODELS].wasm).length);
    return packed.get(key);
  };
  const old = Buffer.from(flat(programsOf(name).map(rowsOf))), at = wasm.indexOf(old), {encoding} = BUILDS[name];
  const now = Buffer.from(encode(programsOf(name).map(rowsOf), encoding).stream);
  return size(Buffer.concat([wasm.subarray(0, at), now, wasm.subarray(at + old.length)])) - size(wasm);
}

// Microseconds that the decoder takes for a stream, without the call and the copies around it.
function decodeTime(decode, stream, encoding) {
  const time = given => { const start = performance.now(); for (let i = 0; i < 2000; i++) decode(given, {...encoding, check: false}); return (performance.now() - start) / 2; };
  const empty = encoding.table ? [0] : [];
  time(stream);
  return time(stream) - time(empty);
}

// ------------------------------------------------------------ the reports

const nameOf = layer => `${layer} ${readCatalog()[layer]}`;

// For each two materials, and each with itself, the longest exact run and the longest with patches, if it
// has at least 20 bytes. Most of the many shorter ones are single rows.
export function listMatches(least = 20) {
  const best = new Map(), all = matches(programsOf('main').map(rowsOf), {least});
  for (const match of all) {
    const {exact, places: [[p], [q]], bytes, registers, values} = match, key = `${p}/${q}/${exact}`, worth = bytes - 2 * (registers + values);
    if (!best.has(key) || worth > best.get(key).worth) best.set(key, {...match, worth});
  }
  return ['| Materials | From rows | Rows | Bytes | Other registers | Other values |', '|---|---|---:|---:|---:|---:|',
    ...[...best.values()].toSorted((a, b) => b.bytes - a.bytes).map(({exact, places: [[p, i], [q, j]], rows, bytes, registers, values}) =>
      `| ${nameOf(p)}, ${p === q ? 'itself' : nameOf(q)} | ${i}, ${j} | ${rows} | ${bytes} | ${exact ? 'exact | –' : `${registers} | ${values}`} |`)].join('\n');
}

const number = n => n.toLocaleString('en'), signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + number(Math.abs(n));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values, positionals: asked} = parseArgs({options: {matches: {type: 'boolean'}}, allowPositionals: true});
  const unknown = asked.find(name => !Object.hasOwn(BUILDS, name));
  if (unknown) throw Error(`No build is named ${unknown}. They are: ${Object.keys(BUILDS).join(', ')}`);
  console.log(listMatches() + '\n');
  if (values.matches) process.exit();
  const wanted = new Set(['main', ...asked.length ? asked : Object.keys(BUILDS)]);
  for (const name of wanted) if (BUILDS[name].against) wanted.add(BUILDS[name].against);
  const names = Object.keys(BUILDS).filter(name => wanted.has(name)), decode = loadDecoder(), streams = {};
  // Before a build uses a stream that its page does not check.
  for (const name of names) {
    const {encoding} = BUILDS[name], programs = programsOf(name).map(rowsOf), all = flat(programs);
    const {stream, fragments, copies} = encoding ? encode(programs, encoding) : {stream: all, fragments: [], copies: []};
    if (encoding && !Buffer.from(decode(stream, encoding) ?? []).equals(Buffer.from(all))) throw Error(`${name}: the stream does not give the rows`);
    streams[name] = {bytes: stream.length, fragments: fragments.length, copies: copies.length, us: encoding ? decodeTime(decode, stream, encoding) : 0};
  }
  const built = await buildAll(names), took = times(built), started = Object.fromEntries(names.map(name => [name, start(built[name])]));
  const rows = names.map(name => {
    const {page, wasmCode, wasmData} = built[name], other = BUILDS[name].against ?? 'main', {textures, ...rest} = started[name];
    return {name, ...streams[name], page, change: page - built[other].page, alone: BUILDS[name].encoding && !BUILDS[name].aligned ? rowsAlone(name, built[other]) : null, code: wasmCode - built[other].wasmCode, data: wasmData - built[other].wasmData,
      ...rest, ms: took[name] ?? null, same: textures.every((texture, k) => texture.equals(started[other].textures[k]))};
  });
  console.log(`revision ${revision()}\n${Object.entries(built.main.config).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}: ${String(value).replaceAll('\n', ' ')}`).join('\n')}\n`);
  console.log('| Build | Rows, bytes | Fragments / copies | Page | Change | Rows alone | Wasm code | Wasm data | Memory, MiB | Start, ms | Decoder, µs | Textures |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
  for (const {name, bytes, fragments, copies, page, change, alone, code, data, memory, ms, us, same} of rows)
    console.log(`| ${[name, number(bytes), `${fragments} / ${copies}`, number(page), signed(change), alone === null ? '–' : signed(alone), signed(code), signed(data), memory.map(n => (n / 2 ** 20).toFixed(1)).join(' → '), ms?.toFixed(0) ?? '–', us ? us.toFixed(1) : '–',
      BUILDS[name].unlike && !BUILDS[name].against ? 'not compared' : same ? 'same bytes' : 'DIFFERENT'].join(' | ')} |`);
  if (!asked.length) {
    mkdirSync(join(ROOT, 'target'), {recursive: true});
    writeFileSync(join(ROOT, 'target/shared-rows.json'), JSON.stringify(rows, null, 2) + '\n');
  }
  if (rows.some(({name, same}) => !same && !(BUILDS[name].unlike && !BUILDS[name].against))) process.exitCode = 1;
}
