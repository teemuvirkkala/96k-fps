// What `npm run material-size` builds and how it reads the sizes (docs/size.md). The builds here are
// made up: they count what the real sources of each copy say, so no test waits for Cargo.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {compileMaterials} from '../tools/compile-materials.mjs';
import {format, materialSize, plan, readMaterials} from '../tools/material-size.mjs';
import {OPERATORS} from '../tools/operators.mjs';

const DISC = 1 << OPERATORS.disc.code, RECT = 1 << OPERATORS.rect.code, PLATES = ['wall-panels', 'station', 'tall-wall-plates'];

// 1,000 bytes, the programs, and 50 of code that rect and disc share, as in the engine.
function fake({drift = () => 0, sizeOf = (data, code) => 1000 + data + code} = {}) {
  const folders = new Set(), seen = [];
  const build = async (cwd) => {
    folders.add(cwd);
    const {layers, materials} = readMaterials(cwd), engine = readFileSync(join(cwd, 'src/modules/materials/materials.rs'), 'utf8');
    const mask = +(/operators\(MATERIALS\) \| (\d+) };/.exec(engine)?.[1] ?? 0);
    const used = layers.some((id) => ['rect', 'disc'].some((op) => materials[id].operators.includes(op)));
    const wasmData = compileMaterials(cwd).length, wasmCode = used || mask & (RECT | DISC) ? 50 : 0;
    seen.push({layers, mask});
    const htmlBytes = sizeOf(wasmData, wasmCode) + drift(seen.length);
    return {config: {node: 'x'}, htmlBytes, sha256: String(htmlBytes), wasmCode, wasmData};
  };
  return {build, folders, seen};
}

test('a material costs its page less one with the fallback in the same slot', async () => {
  const {layers, materials} = readMaterials();
  // What the copies change or build again.
  const own = () => ['assets/materials/catalog.json', 'src/modules/materials/materials.rs', 'tools/budget.mjs', 'dist/index.html'].map((file) => readFileSync(file)), before = own();
  const {build, folders, seen} = fake(), options = {material: ['full-wall-plate'], fallback: ['dark-metal', 'wall-panels']};
  const report = await materialSize(options, {build, workers: 2});
  assert.deepEqual(report, await materialSize(options, {build, workers: 1}), 'another run gives the same report');
  assert.equal(report.repeated, true);
  const [plain, plates] = report.comparisons, plate = materials['full-wall-plate'].compiledBytes;
  assert.equal(plain.last.delta.htmlBytes, plate - materials['dark-metal'].compiledBytes);
  assert.equal(plates.last.delta.htmlBytes, plate - materials['wall-panels'].compiledBytes, 'the fallback decides the cost');
  assert.ok(plates.last.delta.htmlBytes < 0, 'a control can be the larger page');
  assert.deepEqual([plain.last.removed, plain.last.codeRemoved], [[], null]);
  assert.deepEqual(plain.materials[0], {id: 'full-wall-plate', layers: [9], ...materials['full-wall-plate'], recipeBytes: readFileSync('assets/materials/full-wall-plate.json').length});
  // Nothing but that layer differs, and the baseline is built first and last.
  assert.deepEqual(report.builds[plain.last.control].layers, layers.with(9, 'dark-metal'));
  assert.deepEqual([seen[4], seen.at(-1)], [{layers, mask: 0}, {layers, mask: 0}]);
  const text = format(report);
  assert.match(text, /layer 9 full-wall-plate → dark-metal/);
  assert.match(text, /\| full-wall-plate \| −\d+ \| 0 \| −\d+ \|/);
  for (const folder of folders) assert.ok(!existsSync(folder));
  assert.deepEqual(own(), before);
});

test('the last use of an operator is its code and its data', async () => {
  const {materials} = readMaterials(), {build, seen} = fake();
  const {comparisons: [rect]} = await materialSize({generator: ['rect']}, {build});
  assert.deepEqual(rect.materials.map(({id}) => id), PLATES);
  const data = PLATES.map((id) => materials[id].compiledBytes - materials['dark-metal'].compiledBytes);
  assert.equal(rect.others.delta.htmlBytes, data[0] + data[1]);
  assert.deepEqual(rect.others.removed.toSorted(), ['disc', 'mix']);
  assert.deepEqual(rect.last.removed, ['rect']);
  assert.equal(rect.last.codeRemoved, true);
  assert.deepEqual([rect.last.delta, rect.last.code, rect.last.data].map(({htmlBytes}) => htmlBytes), [50 + data[2], 50, data[2]]);
  assert.deepEqual(seen.filter(({mask}) => mask).map(({mask}) => mask), [RECT]);
});

test('code that another operator shares is not counted as removed', async () => {
  const report = await materialSize({generator: ['disc']}, {build: fake().build}), {last, others} = report.comparisons[0];
  assert.equal(others, undefined);
  assert.deepEqual([last.removed, last.codeRemoved], [['disc'], false]);
  assert.match(format(report), /Nothing uses disc any more, but its code stays: another operator shares it\. That cost cannot be told apart\./);
});

test('operators that go together are told as one', () => {
  const material = (...operators) => ({operators}), sources = {layers: ['a', 'b'], materials: {a: material('normal', 'cells', 'blur'), b: material('normal')}};
  const {builds, comparisons: [{last}]} = plan(sources, {generator: ['cells'], fallback: ['b']});
  assert.deepEqual(last.removed, ['cells', 'blur']);
  assert.deepEqual(builds[last.kept], {layers: ['b', 'b'], keep: ['cells', 'blur']});
});

test('a control that cannot answer is refused before any build', async () => {
  for (const [options, message] of [
    [{}, /^Name a --material or a --generator$/],
    [{material: ['brass']}, /^--material: no layer has "brass", must be one of deck, /],
    [{material: ['deck'], fallback: ['brass']}, /^--fallback: no layer has "brass"/],
    [{material: ['dark-metal']}, /^--fallback: dark-metal cannot replace itself/],
    [{generator: ['toString']}, /^--generator: unknown "toString"/],
    [{generator: ['blur']}, /^--generator: no material uses blur/],
    [{generator: ['normal']}, /^--generator: every material uses normal/],
    [{generator: ['rect'], fallback: ['station']}, /^--fallback: station uses rect itself, so its code would stay\. Without it: deck, /],
  ]) await assert.rejects(materialSize(options, {build: () => assert.fail('it built')}), {message}, JSON.stringify(options));
  const {status, stderr, stdout} = spawnSync(process.execPath, ['tools/material-size.mjs', '--material', 'brass', '--json'], {encoding: 'utf8'});
  assert.deepEqual([status, stdout], [1, '']);
  assert.match(stderr, /^--material: no layer has "brass"/);
});

test('a baseline that drifts, other tools and a failed build stop it, and the copies go', async () => {
  const options = {material: ['full-wall-plate']};
  const drifting = fake({drift: (n) => n === 3 ? 1 : 0});
  await assert.rejects(materialSize(options, {build: drifting.build, workers: 1}), /^Error: The baseline is not repeatable/);
  const mixed = fake();
  await assert.rejects(materialSize(options, {workers: 1, build: async (cwd) => ({...await mixed.build(cwd), config: {node: mixed.seen.length}})}), /Mismatched build settings at layer 9/);
  const broken = fake();
  await assert.rejects(materialSize(options, {workers: 2, build: async (cwd) => {
    const built = await broken.build(cwd);
    return built.wasmData === compileMaterials().length ? built : Promise.reject(Error('no page'));
  }}), /layer 9 full-wall-plate → dark-metal does not build:\nno page/);
  for (const {folders} of [drifting, mixed, broken]) for (const folder of folders) assert.ok(!existsSync(folder));
});
