// What each page keeps of the recipes (#392, docs/size.md#what-each-page-keeps). The Rust
// tests of src/live.rs have the rules for each material.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {compileMaterial, readCatalog} from '../tools/compile-materials.mjs';
import {readLayout} from '../tools/layout.mjs';
import {format, listing} from '../tools/live-assets.mjs';
import {OPERATORS} from '../tools/operators.mjs';
import {sections} from '../tools/system-size.mjs';
import {clone, env} from './clone.mjs';

const json = path => JSON.parse(readFileSync(path, 'utf8')), CODE = 10;
const layers = readCatalog(), CORE = ['deck', 'wall-panels', 'dark-metal', 'light-panel', 'light-strip', 'tall-wall-plates', 'full-wall-plate'];
// The materials whose whole program a module has.
const inside = (wasm, base) => layers.filter(id => wasm.includes(compileMaterial(id, base).bytes));
const named = (rows, kind, kept = true) => rows.filter(row => row.kind === kind && row.kept === kept).map(({id}) => id);

test('the game holds every material and the core page those that its room shows', () => {
  assert.deepEqual(inside(readFileSync('dist/game.wasm')), layers);
  assert.deepEqual(inside(readFileSync('dist/core/game.wasm')), CORE);
});

test('the listing says what stays and why', () => {
  const pages = listing(), {game, core} = pages, numbered = ids => ids.map(id => `${layers.indexOf(id)} ${id}`);
  assert.deepEqual(named(game, 'material'), numbered(layers));
  assert.deepEqual(named(core, 'material'), numbered(CORE));
  assert.deepEqual(named(core, 'material', false), ['3 pipe', '5 cargo-container', '6 station']);
  assert.deepEqual(named(game, 'map'), ['level']);
  assert.deepEqual(named(game, 'material operator').sort(),
    Object.keys(OPERATORS).filter(op => layers.some(id => compileMaterial(id).expanded.some(row => row.op === op))).sort());
  assert.deepEqual(core.filter(({kind}) => ['weapon', 'sound', 'plant', 'music', 'enemy'].includes(kind)), []);
  assert.deepEqual([pages.walkable, pages.minimal, pages.interior], [[], [], []]);
  for (const row of [...game, ...core]) assert.equal(row.kept, row.why.length > 0, row.id);
  assert.match(format(pages), /^\| material \| 8 tall-wall-plates \| yes \| the level's box \(material 1\);/m);
  assert.match(format(pages), /^\| material \| 3 pipe \| no \| nothing uses it \|$/m);
});

test('no triangle of the core page has a material without a program', () => {
  const layout = readLayout(readFileSync('src/layout.rs', 'utf8'));
  const e = new WebAssembly.Instance(new WebAssembly.Module(readFileSync('dist/core/game.wasm'))).exports, count = e.init(16, 0);
  const mesh = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_VERTICES), count * layout.VERTEX_STRIDE), found = new Set();
  for (let i = 8; i < mesh.length; i += layout.VERTEX_STRIDE) found.add(mesh[i] % layout.LAYER_SPAN);
  assert.deepEqual([...found].sort((a, b) => a - b), [0, 1, 2, 7, 16, 17, 18, 19]);
});

// `sampled` in src/live.rs has the same choice in Rust. Change both together.
test('the shader draws each material with the layers that the build keeps for it', () => {
  const text = readFileSync('src/modules/level/room.frag', 'utf8'), vertex = readFileSync('src/modules/level/room.vert', 'utf8');
  assert.ok(text.includes('bool slab = METAL && (M == 6. || M == 8.);'));
  assert.deepEqual([...text.matchAll(/\blayer = ([^,;]+)/g)].map(([, value]) => value), ['slab ? 2. : M >= 9. ? 7. : M', '9.', '8.', '9.', '6.']);
  assert.match(text, /if \(!METAL && M >= 80\.\) \{\s*layer = 6\.;/);
  assert.match(vertex, /if \(k > 15 && k < 80\) \{[^}]*M = 4\./);
});

// So nothing escapes the checks of the build because no list names it.
test('every map recipe and weapon is listed, so that the build checks it', () => {
  const maps = json('assets/maps/catalog.json'), files = folder => readdirSync(folder, {withFileTypes: true}).filter(file => file.isFile() && file.name.endsWith('.json')).map(({name}) => name.slice(0, -5)).sort();
  for (const [folder, list] of [['', ['catalog', ...maps.maps]], ['rooms', maps.templates], ['assemblies', maps.assemblies], ['fixtures', maps.fixtures],
    ['fixture-templates', maps.fixtureTemplates], ['themes', maps.themes]]) assert.deepEqual(files('assets/maps/' + folder), list.toSorted(), folder);
  assert.deepEqual(files('assets/weapons'), ['catalog', 'assemblies', 'finishes', ...json('assets/weapons/catalog.json').modes].sort());
});

test('a material and an operator come with their first user and go with their last', async t => {
  const cwd = clone(t, 'live'), before = readFileSync('dist/core/index.html');
  const change = (path, edit) => {
    const file = join(cwd, 'assets', path + '.json'), text = readFileSync(file, 'utf8'), document = JSON.parse(text);
    edit(document);
    writeFileSync(file, JSON.stringify(document));
    return () => writeFileSync(file, text);
  };
  const build = async () => {
    await promisify(execFile)(process.execPath, ['tools/build.mjs'], {cwd, env: {...env, CORE: '1'}});
    const wasm = readFileSync(join(cwd, 'dist/core/game.wasm'));
    return {wasm, materials: inside(wasm, cwd), code: sections(wasm).get(CODE).data.length};
  };
  const cells = ({rows}) => rows.unshift({id: 'cracks', op: 'cells', cells: 4, mode: 1, seed: 9});
  const code = sections(readFileSync('dist/core/game.wasm')).get(CODE).data.length;
  // The first pipe of the room. A material that it does not show uses a new operator.
  const undo = [change('core-page/maps/fixtures/hung-lamp', ({boxes}) => boxes.push({at: [0, 0, 10], size: [20, 20, 10], material: 'pipe'})),
    change('materials/cargo-container', cells)];
  const pipe = await build();
  assert.deepEqual(pipe.materials, layers.filter(id => CORE.includes(id) || id === 'pipe'));
  assert.equal(pipe.code, code, 'nothing kept uses the operator');
  undo.push(change('materials/pipe', cells));
  const cracked = await build();
  assert.deepEqual(cracked.materials, pipe.materials);
  assert.ok(cracked.code > code + 100, `the operator's code: ${cracked.code - code} bytes`);
  for (const back of undo) back();
  assert.deepEqual((await build()).materials, CORE);
  assert.deepEqual(readFileSync(join(cwd, 'dist/core/index.html')), before);
});
