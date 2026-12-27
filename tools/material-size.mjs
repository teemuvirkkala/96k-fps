// What a material of assets/materials/catalog.json, or an operator that several of them use,
// costs in the page (#390). A layer cannot go, because their number is fixed, so the control
// has another shipped material in its place. The production build makes every page, in
// copies of the sources outside the checkout. See docs/size.md.
//   node tools/material-size.mjs [--material <id>,…] [--generator <op>,…] [--fallback <id>,…] [--json]
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {availableParallelism, tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual, parseArgs, promisify} from 'node:util';
import {copySources, revision, settings} from './asset-size.mjs';
import {readCurrentReport} from './compare-size.mjs';
import {compileMaterial, readCatalog} from './compile-materials.mjs';
import {OPERATORS, WARP} from './operators.mjs';
import {sections} from './system-size.mjs';
import {ENV} from './two-builds.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FOLDER = 'assets/materials', CATALOG = `${FOLDER}/catalog.json`, ENGINE = 'src/modules/materials/materials.rs', LIMITS = 'tools/budget.mjs';
// The plainest material that ships.
const FALLBACK = 'dark-metal';
// What decides which operators the page keeps.
const USED = '{ operators(MATERIALS) };';
const CODES = {...Object.fromEntries(Object.entries(OPERATORS).map(([name, {code}]) => [name, code])), warp: WARP.code};
const CAUTION = 'A cost is the page with the feature less a page with the fallback in its place, so it depends on that fallback and on the rest of the page. Never add costs up.';

const unique = (list) => [...new Set(list)];
const fail = (message) => { throw new Error(message); };

export function readMaterials(base = ROOT) {
  const layers = readCatalog(base);
  return {layers, materials: Object.fromEntries(unique(layers).map((id) => {
    const {rows, bytes} = compileMaterial(id, base);
    return [id, {recipeBytes: readFileSync(join(base, FOLDER, id + '.json')).length, compiledBytes: bytes.length,
      operators: unique(rows.flatMap(({op, warp}) => warp ? [op, 'warp'] : [op]))}];
  }))};
}

// The builds that answer what is asked, before any runs: {layers, keep} by name, where `keep`
// lists operators whose code stays though no material uses them, and the comparisons.
export function plan({layers, materials}, {material = [], generator = [], fallback = [FALLBACK]}) {
  if (!material.length && !generator.length) fail('Name a --material or a --generator');
  const ids = Object.keys(materials), builds = {baseline: {layers, keep: []}};
  const users = (op) => ids.filter((id) => materials[id].operators.includes(op));
  const known = (id, what) => ids.includes(id) || fail(`${what}: no layer has ${JSON.stringify(id)}, must be one of ${ids.join(', ')}`);
  const operators = (layers) => unique(layers.flatMap((id) => materials[id].operators));
  const add = (layers, keep = []) => {
    const found = Object.keys(builds).find((name) => isDeepStrictEqual(builds[name], {layers, keep}));
    if (found) return found;
    const changed = builds.baseline.layers.flatMap((id, i) => id === layers[i] ? [] : [`${i} ${id} → ${layers[i]}`]);
    const name = `layer ${changed.join(', ')}${keep.length ? `, with the code of ${keep.join(', ')}` : ''}`;
    builds[name] = {layers, keep};
    return name;
  };
  const gone = (from, to) => { const kept = operators(to); return operators(from).filter((op) => !kept.includes(op)); };
  // From a build to one with the fallback for these materials too. An operator that goes with
  // them is built once more with its code kept, which tells its code from the data.
  const step = (from, replaced, by) => {
    const {layers} = builds[from], left = layers.map((id) => replaced.includes(id) ? by : id);
    const removed = gone(layers, left);
    return {from, control: add(left), removed, kept: removed.length ? add(left, removed) : null};
  };
  fallback.forEach((id) => known(id, '--fallback'));
  const comparisons = fallback.flatMap((by) => [
    ...material.map((id) => {
      known(id, '--material');
      if (id === by) fail(`--fallback: ${id} cannot replace itself, so choose another`);
      return {kind: 'material', id, fallback: by, materials: [id], last: step('baseline', [id], by)};
    }),
    ...generator.map((op) => {
      if (!Object.hasOwn(CODES, op)) fail(`--generator: unknown ${JSON.stringify(op)}, must be one of ${Object.keys(CODES).join(', ')}`);
      const group = users(op);
      if (!group.length) fail(`--generator: no material uses ${op}, so the page has no code for it`);
      if (group.length === ids.length) fail(`--generator: every material uses ${op}, so no fallback is without it and its cost cannot be measured`);
      if (group.includes(by)) fail(`--fallback: ${by} uses ${op} itself, so its code would stay. Without it: ${ids.filter((id) => !group.includes(id)).join(', ')}`);
      const from = group.length > 1 ? add(layers.map((id) => group.slice(0, -1).includes(id) ? by : id)) : 'baseline';
      return {kind: 'generator', id: op, fallback: by, materials: group, others: from === 'baseline' ? null : {control: from, removed: gone(layers, builds[from].layers)}, last: step(from, group.slice(-1), by)};
    }),
  ]);
  return {builds, comparisons};
}

// The bytes of a build in one of the copies.
export async function buildPage(cwd) {
  await promisify(execFile)(process.execPath, ['tools/build.mjs'], {cwd, env: ENV, maxBuffer: 1 << 26});
  const {htmlBytes, components} = readCurrentReport(join(cwd, 'dist/size.json'), join(cwd, 'dist/index.html'));
  if (htmlBytes !== components['index.html'].raw) fail('The page is not as long as its size report says');
  const wasm = sections(readFileSync(join(cwd, 'dist/game.wasm')));
  return {config: settings(cwd), htmlBytes, sha256: createHash('sha256').update(readFileSync(join(cwd, 'dist/index.html'))).digest('hex'),
    wasmCode: wasm.get(10).data.length, wasmData: wasm.get(11).data.length};
}

function replaceOnce(text, old, now, file) {
  const parts = text.split(old);
  return parts.length === 2 ? parts.join(now) : fail(`${file}: expected one ${JSON.stringify(old)}`);
}

// Builds all of them and the baseline a second time, after other builds. Each copy keeps its target/, so
// that Cargo has less to do from its second build on.
async function runBuilds(builds, build, workers) {
  const queue = [...Object.entries(builds), ['repeat', builds.baseline]], results = {}, folders = [];
  const work = async () => {
    const cwd = mkdtempSync(join(tmpdir(), '96k-material-'));
    folders.push(cwd);
    copySources(cwd);
    const read = (file) => readFileSync(join(cwd, file), 'utf8'), engine = read(ENGINE), catalog = read(CATALOG);
    const withMask = (mask) => replaceOnce(engine, USED, `{ operators(MATERIALS) | ${mask} };`, ENGINE);
    withMask(0); // Stops before the first build if the engine changed.
    // A control may be over the budget. The limit is not in the page.
    writeFileSync(join(cwd, LIMITS), replaceOnce(read(LIMITS), 'BUDGET = 96 * 1024;', 'BUDGET = 1e6;', LIMITS));
    for (let next; (next = queue.shift());) {
      const [name, {layers, keep}] = next, mask = keep.reduce((bits, op) => bits | 1 << CODES[op], 0);
      writeFileSync(join(cwd, CATALOG), isDeepStrictEqual(layers, builds.baseline.layers) ? catalog : JSON.stringify({version: 1, layers}));
      writeFileSync(join(cwd, ENGINE), mask ? withMask(mask) : engine);
      results[name] = await build(cwd).catch((error) => fail(`${name} does not build:\n${error.stderr || error.message}`));
    }
  };
  try {
    const ends = await Promise.allSettled(Array.from({length: Math.min(workers, queue.length)}, () => work().catch((error) => {
      queue.length = 0; // The others need not go on.
      throw error;
    })));
    const failed = ends.find(({status}) => status === 'rejected');
    if (failed) throw failed.reason;
  } finally {
    for (const folder of folders) rmSync(folder, {recursive: true, force: true});
  }
  return results;
}

const NUMBERS = ['htmlBytes', 'wasmCode', 'wasmData'];
// Positive when the first costs more.
const marginal = (full, control) => Object.fromEntries(NUMBERS.map((key) => [key, full[key] - control[key]]));

// options: lists for plan(). build: buildPage(), or a test's own.
export async function materialSize(options, {build = buildPage, workers = Math.min(4, availableParallelism())} = {}) {
  const sources = readMaterials(), {builds, comparisons} = plan(sources, options);
  const {repeat, ...results} = await runBuilds(builds, build, workers), {config} = results.baseline;
  for (const [name, result] of Object.entries({...results, repeat}))
    if (!isDeepStrictEqual(config, result.config)) fail(`Mismatched build settings at ${name}`);
  if (repeat.sha256 !== results.baseline.sha256) fail(`The baseline is not repeatable: ${results.baseline.htmlBytes} and ${repeat.htmlBytes} bytes, ${results.baseline.sha256} and ${repeat.sha256}`);
  return {
    caution: CAUTION, config, repeated: true,
    builds: Object.fromEntries(Object.entries(builds).map(([name, {layers, keep}]) => {
      const {config, ...sizes} = results[name];
      return [name, {layers, keep, ...sizes}];
    })),
    comparisons: comparisons.map(({materials, fallback, others, last: {from, control, removed, kept}, ...rest}) => {
      const [full, without, code] = [from, control, kept].map((name) => results[name]);
      const recipe = (id) => ({id, layers: sources.layers.flatMap((other, i) => other === id ? [i] : []), ...sources.materials[id]});
      return {...rest, materials: materials.map(recipe), fallback: recipe(fallback),
        ...others && {others: {baseline: 'baseline', ...others, delta: marginal(results.baseline, full)}},
        last: {baseline: from, control, delta: marginal(full, without), removed,
          // The two builds differ in nothing but which operators the engine keeps.
          codeRemoved: code ? code.wasmCode > without.wasmCode : null,
          ...code && {kept, code: marginal(code, without), data: marginal(full, code)}}};
    }),
  };
}

const bytes = (n) => n.toLocaleString('en-US'), signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + bytes(Math.abs(n));
const row = (label, {htmlBytes, wasmCode, wasmData}) => `| ${label} | ${[htmlBytes, wasmCode, wasmData].map(signed).join(' | ')} |`;

export function format({revision, caution, config, builds, comparisons}) {
  const lines = [...revision ? [`revision ${revision}`] : [], ...Object.entries(config).filter(([, value]) => value !== undefined).map(([name, value]) => `${name}: ${String(value).replaceAll('\n', ' ')}`),
    '', '| Build | Page | Wasm code | Wasm data |', '|---|---:|---:|---:|',
    ...Object.entries(builds).map(([name, {htmlBytes, wasmCode, wasmData}]) => `| ${name} | ${[htmlBytes, wasmCode, wasmData].map(bytes).join(' | ')} |`),
    '', 'The baseline came out the same to the byte when it was built again.'];
  for (const {kind, id, materials, fallback, others, last} of comparisons) {
    const {removed, codeRemoved} = last, names = removed.join(', '), final = materials.at(-1).id;
    lines.push('', `${kind} ${id}, against ${fallback.id}`,
      ...[...materials, fallback].map(({id, layers, recipeBytes, compiledBytes}) => `  ${id}: layer ${layers.join(', ')}, recipe ${bytes(recipeBytes)} bytes, compiled ${bytes(compiledBytes)}`),
      '', '| Cost | Page | Wasm code | Wasm data |', '|---|---:|---:|---:|',
      ...others ? [row(`the other uses: ${materials.slice(0, -1).map(({id}) => id).join(', ')}`, others.delta)] : [],
      row(kind === 'generator' ? `the last use: ${final}` : final, last.delta),
      ...codeRemoved ? [row(`of that, the code of ${names}`, last.code), row('of that, the data', last.data)] : [], '',
      !removed.length ? 'Other materials use every operator of it, so this is data alone.' :
        !codeRemoved ? `Nothing uses ${names} any more, but its code stays: another operator shares it. That cost cannot be told apart.` :
          `The code of ${names} leaves the page with this use.` + (removed.length > 1 ? ' They go together, so their costs cannot be told apart.' : ''),
      ...others?.removed.length ? [`The other uses are also the last of ${others.removed.join(', ')}, so their row holds any code of those that leaves.`] : []);
  }
  return [...lines, '', caution].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const {values: {json, ...lists}} = parseArgs({options: {material: {type: 'string'}, generator: {type: 'string'}, fallback: {type: 'string'}, json: {type: 'boolean'}}});
    const options = Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, unique(list.split(',').filter(Boolean))]));
    const report = {revision: revision(), ...await materialSize(options)};
    console.log(json ? JSON.stringify(report, null, 2) : format(report));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
