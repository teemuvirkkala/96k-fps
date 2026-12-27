// Fits a material or a sound to a target by changing its recipe again and again
// (#213). Writes the best few to target/fit/ and changes no source file: a person
// picks one and puts it in the source. See docs/recipe-fitting.md.
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {availableParallelism, tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {cues} from '../src/applications/game/sound-cues.js';
import {cargoError} from './cached-wasm.mjs';
import {copySources, measure} from './asset-size.mjs';
import {expandRows, readCatalog, shippedMaterial} from './compile-materials.mjs';
import {readPng, readWav, sideBySide, spectrumPicture, wav} from './fit/files.mjs';
import * as material from './fit/material.mjs';
import {search} from './fit/search.mjs';
import * as sound from './fit/sound.mjs';
import {materialPicture} from './picture.mjs';
import {createPreviewWasm} from './preview-wasm.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const SIZES = [64, 128, 256, 512], FULL = 512;
export const USAGE = `Usage: npm run fit -- material <id> --target <picture.png|recipe.json|id> [options]
       npm run fit -- sound <id> --target <sound.wav|recipe.json|id> [options]
  <id>          the material in assets/materials or the cue in assets/sounds/cues.json to start from
  --target      what to look or sound like
  --roughness, --metalness, --emission <picture.png>   more maps of the target
  --start       start from this recipe.json, such as an earlier candidate
  --keep        rows of a material to leave as they are, by id: plate,dots
  --operators   also add, remove, swap and connect rows of a material
  --seconds     how long to search, 60 by default
  --steps       search this many changes instead, for a result that can be repeated
  --seed        of the first candidate, 1 by default; the others count on from it
  --candidates  how many searches to run side by side, 3 by default
  --size        texture side while searching: ${SIZES.join(', ')}; 128 by default
  --byte-cost   the difference that is worth one packed byte, 0.0005 by default
  --out         folder for the results, target/fit/<id> by default
  --no-page     do not build the page with each candidate to measure it`;

export function parseArgs(args) {
  const [kind, id, ...rest] = args;
  if (!['material', 'sound'].includes(kind)) throw new Error(`Unknown kind ${JSON.stringify(kind)}: expected material or sound`);
  const ids = kind === 'material' ? readCatalog().filter(Boolean) : Object.keys(cues);
  if (!ids.includes(id)) throw new Error(`Unknown ${kind} ${JSON.stringify(id)}: expected ${ids.join(', ')}`);
  const options = {kind, id, maps: {}, operators: false, keep: [], page: true, seed: 1, candidates: 3, size: 128, byteCost: .0005, out: join(root, 'target/fit', id)};
  const text = {'--target': v => options.target = v, '--start': v => options.start = v, '--out': v => options.out = resolve(v)};
  const whole = {'--steps': [1, 1e9], '--seed': [0, 2 ** 32 - 1], '--candidates': [1, 16]};
  while (rest.length) {
    const name = rest.shift(), forMaterial = ['--operators', '--keep', '--size', '--roughness', '--metalness', '--emission'].includes(name);
    if (forMaterial && kind !== 'material') throw new Error(`${name}: is for materials only`);
    if (name === '--operators') { options.operators = true; continue; }
    if (name === '--no-page') { options.page = false; continue; }
    const known = name in text || name in whole || forMaterial || ['--seconds', '--byte-cost'].includes(name);
    if (!known) throw new Error(`Unknown option ${JSON.stringify(name)}`);
    const value = rest.shift();
    if (value === undefined || value.startsWith('--')) throw new Error(`${name}: needs a value`);
    const number = value.trim() ? Number(value) : NaN;
    if (name in text) text[name](value);
    else if (name in whole) {
      const [min, max] = whole[name];
      if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${name}: is ${value}, must be a whole number from ${min} to ${max}`);
      options[name.slice(2)] = number;
    } else if (name === '--size') {
      if (!SIZES.includes(number)) throw new Error(`--size: is ${value}, must be one of ${SIZES.join(', ')}`);
      options.size = number;
    } else if (name === '--seconds' || name === '--byte-cost') {
      if (!Number.isFinite(number) || number < 0) throw new Error(`${name}: is ${value}, must be a number from 0`);
      options[name === '--seconds' ? 'seconds' : 'byteCost'] = number;
    } else if (name === '--keep') options.keep = value.split(',');
    else options.maps[name.slice(2)] = value;
  }
  if (options.target === undefined) throw new Error('--target: is missing');
  if (Object.keys(options.maps).length && !options.target.endsWith('.png')) throw new Error('--roughness, --metalness and --emission need a picture as --target');
  if (options.steps !== undefined && options.seconds !== undefined) throw new Error('Give --steps or --seconds, not both');
  if (options.steps === undefined) options.seconds ??= 60;
  return options;
}

// The generators as the page has them, with the preview's checks and, from the
// benchmarks, any texture size.
export function buildGenerators() {
  const target = join(root, 'target/fit-wasm');
  try {
    execFileSync('cargo', ['build', '--locked', '--release', '--quiet', '--features', 'preview-api,bench', '--target-dir', target],
      {cwd: root, stdio: ['ignore', 'ignore', 'pipe'], maxBuffer: 1 << 26});
  } catch (error) {
    throw new Error('The generators do not build:\n' + cargoError(error).message);
  }
  return new WebAssembly.Module(readFileSync(join(target, 'wasm32-unknown-unknown/release/game.wasm')));
}

// Runs material programs at one size.
export function materialGenerator(module, layer, size) {
  const instance = new WebAssembly.Instance(module);
  if (instance.exports.bench_allocate(size)) throw new Error(`no memory for ${size}² textures`);
  const {previewMaterial} = createPreviewWasm(instance);
  return bytes => previewMaterial(bytes, layer);
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file}: ${error.code === 'ENOENT' ? 'does not exist' : error.message}`);
  }
}

function readFile(file) {
  if (!existsSync(file)) throw new Error(`${file}: does not exist`);
  return readFileSync(file);
}

const layerOf = id => readCatalog().indexOf(id);

// The rows, those of fragments included, or the cue behind an id or a file that an earlier run wrote.
function readRecipe(kind, name) {
  const {compile} = kind === 'material' ? material : sound;
  let recipe;
  if (kind === 'material') recipe = readCatalog().includes(name) ? shippedMaterial(layerOf(name)).expanded : expandRows(readJson(name)?.rows).rows;
  else recipe = Object.hasOwn(cues, name) ? cues[name] : readJson(name);
  try {
    compile(recipe);
  } catch (error) {
    throw new Error(`${name}: ${error.message}`);
  }
  return recipe;
}

// Everything a search needs, as plain data that a Worker can take.
export function prepare(options, module) {
  const {kind, id, target} = options, start = readRecipe(kind, options.start ?? id);
  if (kind === 'sound') {
    const pcm = target.endsWith('.wav') ? readWav(readFile(target), target) : sound.createSynth(new WebAssembly.Instance(module).exports)(sound.compile(readRecipe(kind, target)));
    if (!pcm.some(v => v)) throw new Error(`${target}: is silent`);
    if (pcm.length > 6 * sound.RATE) throw new Error(`${target}: is ${(pcm.length / sound.RATE).toFixed(1)} s long, the limit is 6 s`);
    return {options, start, pcm, module};
  }
  const layer = layerOf(id), picture = target.endsWith('.png');
  const files = picture ? Object.fromEntries(Object.entries({colour: target, ...options.maps}).map(([map, file]) => [map, readPng(readFile(file), file)])) : {};
  const unknown = options.keep.find(row => !start.some(({id}) => id === row));
  if (unknown !== undefined) throw new Error(`--keep: no row has the id ${JSON.stringify(unknown)}`);
  const recipe = readRecipe(kind, picture ? options.start ?? id : target);
  // The target at the size of the search and at full size.
  const texels = Object.fromEntries([...new Set([options.size, FULL])].map(size => {
    const tile = materialGenerator(module, layer, size)(material.compile(recipe));
    return [size, picture ? material.pictureTexels(files, tile) : tile];
  }));
  return {options, start, layer, texels, seen: picture ? Object.keys(files) : undefined, module};
}

// {start, change, compile, measure} for search(). Only `size` differs between the
// search and the final comparison.
export function problemOf({options, start, layer, texels, seen, pcm, module}, size = options.size) {
  const {kind, id, byteCost} = options;
  if (kind === 'sound') {
    const play = sound.createSynth(new WebAssembly.Instance(module).exports), target = sound.describe(pcm), packed = sound.packedSize(id);
    return {start, compile: sound.compile, change: sound.change, generate: play,
      measure: bytes => ({difference: sound.difference(target, sound.describe(play(bytes))), cost: byteCost * packed(bytes)})};
  }
  const generate = materialGenerator(module, layer, size), target = material.describe(texels[size]), packed = material.packedSize(layer);
  return {start, compile: material.compile, change: (rows, random) => material.change(rows, random, options), generate,
    measure: bytes => ({difference: material.difference(target, material.describe(generate(bytes)), seen), cost: byteCost * packed(bytes)})};
}

function searchInWorker(prepared, limits) {
  return new Promise((done, failed) => {
    const worker = new Worker(new URL(import.meta.url), {workerData: {fit: prepared, limits}});
    worker.on('message', done);
    worker.on('error', failed);
    worker.on('exit', code => failed(new Error(`a search stopped with code ${code}`)));
  });
}

// The best of each search, no more of them at once than there are processors.
export async function searchAll(prepared) {
  const {seed, candidates, steps, seconds} = prepared.options, results = [], waiting = Array.from({length: candidates}, (_, k) => k);
  await Promise.all(Array.from({length: Math.min(candidates, availableParallelism())}, async () => {
    for (let k; (k = waiting.shift()) !== undefined;) results[k] = {seed: seed + k, ...await searchInWorker(prepared, {seed: seed + k, steps, seconds})};
  }));
  return results;
}

const median = values => values.toSorted((a, b) => a - b)[values.length >> 1];

// Compares the start and the results at full size and times the generator, taking
// turns so that both see the same machine. The best result first.
export function confirm(prepared, results) {
  const problem = problemOf(prepared, FULL);
  const rows = [{name: 'start', recipe: prepared.start}, ...results].map(row => {
    const bytes = problem.compile(row.recipe);
    return {...row, bytes, output: problem.generate(bytes), difference: problem.measure(bytes).difference, times: []};
  });
  for (let round = 0; round < 7; round++) for (const {bytes, times} of rows) {
    const from = performance.now();
    problem.generate(bytes);
    times.push(performance.now() - from);
  }
  const [start, ...found] = rows.map(({times, ...row}) => ({...row, ms: median(times)}));
  return [start, ...found.toSorted((a, b) => a.difference - b.difference).map((row, k) => ({...row, name: `#${k + 1}`}))];
}

// A recipe as its source file has it: a material's file, or a cue's entry in one.
export function sourceText({kind, id}, recipe) {
  if (kind === 'sound') {
    const {layers, ...cue} = recipe;
    return `${JSON.stringify({...cue, id}).slice(0, -1)},"layers":[\n${layers.map(layer => '    ' + JSON.stringify(layer)).join(',\n')}]}\n`;
  }
  return `{"version":1,"id":${JSON.stringify(id)},"rows":[\n${recipe.map(row => '  ' + JSON.stringify(row)).join(',\n')}\n]}\n`;
}

// Puts a recipe in the sources in `cwd`, a copy of the repository.
export function adopt(cwd, options, recipe) {
  const {kind, id} = options;
  if (kind === 'material') return writeFileSync(join(cwd, `assets/materials/${id}.json`), sourceText(options, recipe));
  const file = join(cwd, 'assets/sounds/cues.json'), document = JSON.parse(readFileSync(file, 'utf8')), slot = document.cues.findIndex(cue => cue.id === id);
  if (slot < 0) throw new Error(`assets/sounds/cues.json: has no cue ${id}`);
  document.cues[slot] = {...recipe, id};
  writeFileSync(file, JSON.stringify(document));
}

// The change of the complete page for each recipe, built in a temporary copy.
export function pageChanges(options, recipes, build = cwd => measure(cwd).htmlBytes) {
  const cwd = mkdtempSync(join(tmpdir(), '96k-fit-'));
  try {
    copySources(cwd);
    const before = build(cwd);
    return recipes.map(recipe => {
      adopt(cwd, options, recipe);
      return build(cwd) - before;
    });
  } finally {
    rmSync(cwd, {recursive: true, force: true});
  }
}

const signed = n => n === undefined ? '-' : n > 0 ? `+${n}` : String(n);

export function table({kind}, rows) {
  const head = ['candidate', 'difference', 'recipe bytes', 'page change', ...kind === 'material' ? ['operators'] : [], `ms${kind === 'material' ? ` at ${FULL}²` : ''}`, 'seed', 'steps', 'refused'];
  const lines = [head, ...rows.map(row => [row.name, row.difference.toFixed(4), row.bytes.length, signed(row.page),
    ...kind === 'material' ? [row.recipe.length] : [], row.ms.toFixed(kind === 'material' ? 0 : 2), row.seed ?? '-', row.steps ?? '-', row.invalid ?? '-'].map(String))];
  const widths = head.map((_, k) => Math.max(...lines.map(line => line[k].length)));
  return lines.map(line => line.map((cell, k) => k ? cell.padStart(widths[k]) : cell.padEnd(widths[k])).join('  ')).join('\n');
}

// Writes the recipes and the previews to look at or listen to.
function writeResults(prepared, rows) {
  const {options} = prepared, {kind, out} = options;
  mkdirSync(out, {recursive: true});
  const write = (file, data) => writeFileSync(join(out, file), data), label = name => name === 'start' ? 'start' : `candidate-${name.slice(1)}`;
  for (const {name, recipe, output} of rows) {
    write(`${label(name)}.json`, sourceText(options, recipe));
    write(...kind === 'material' ? [`${label(name)}.png`, materialPicture(output)] : [`${label(name)}.wav`, wav(output)]);
  }
  const target = kind === 'material' ? prepared.texels[FULL] : prepared.pcm, all = [target, ...rows.map(({output}) => output)];
  write(...kind === 'material' ? ['target.png', materialPicture(target)] : ['target.wav', wav(target)]);
  write('compare.png', kind === 'material' ? materialPicture(sideBySide(all)) : spectrumPicture(all));
  write('report.json', JSON.stringify({options, rows: rows.map(({output, bytes, ...row}) => ({...row, bytes: bytes.length}))}, null, 1) + '\n');
}

export async function fit(options, log = console.log) {
  const prepared = prepare(options, buildGenerators());
  log(`Searching from ${options.start ?? options.id} towards ${options.target}: ${options.candidates} ${options.candidates === 1 ? 'search' : 'searches'}, ` +
    (options.steps ? `${options.steps} steps each` : `${options.seconds} s each`));
  const rows = confirm(prepared, await searchAll(prepared));
  if (options.page) {
    log('Building the page with each of them');
    // The start is in the page already, unless it came from a file.
    const built = options.start === undefined ? rows.slice(1) : rows, changes = pageChanges(options, built.map(({recipe}) => recipe));
    rows[0].page = 0;
    built.forEach((row, k) => { row.page = changes[k]; });
  }
  writeResults(prepared, rows);
  log(`${table(options, rows)}\n${join(options.out, 'compare.png')} shows ${['the target', 'the start', ...rows.slice(1).map(({name}) => name)].join(', ')} from left to right`);
  return rows;
}

if (!isMainThread && workerData?.fit) {
  parentPort.postMessage(search(problemOf(workerData.fit), workerData.limits));
} else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exit(1);
  }
  try {
    await fit(options);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
