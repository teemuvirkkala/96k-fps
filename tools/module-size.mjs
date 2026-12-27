// What each optional module of src/modules/ costs in a page (#380): builds the walkable and the
// core page with and without it, in copies without the module's folder, and compares the
// packed pages. The scene, the tools and the settings stay the same. The changes are in
// tools/module-fixtures.mjs. See docs/size.md.
//   node tools/module-size.mjs [<build> ...]
// Without names it prints the table and writes target/module-size.json. With names it only
// makes those builds, to see that they work.
import {execFile} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {availableParallelism, tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {copySources} from './asset-size.mjs';
import {readLayout} from './layout.mjs';
import {BUILDS, PAIRS, edited} from './module-fixtures.mjs';
import {NEEDS} from './modules.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const {PTR_VERTICES, VERTEX_STRIDE} = readLayout(readFileSync(join(ROOT, 'src/layout.rs'), 'utf8'));

// The triangles that a walkable page starts with.
async function triangles(dir) {
  const {instance: {exports: e}} = await WebAssembly.instantiate(readFileSync(join(dir, 'dist/walkable/game.wasm')));
  const count = e.init();
  return Buffer.from(e.memory.buffer, e.ptr(PTR_VERTICES), 4 * VERTEX_STRIDE * count);
}

async function build(name) {
  const {page, without, files = {}} = BUILDS[name], dir = mkdtempSync(join(tmpdir(), '96k-module-'));
  try {
    copySources(dir);
    for (const [file, text] of Object.entries(edited(name, (file) => readFileSync(join(dir, file), 'utf8')))) writeFileSync(join(dir, file), text);
    for (const module of without) rmSync(join(dir, 'src/modules', module), {recursive: true});
    for (const [file, make] of Object.entries(files)) writeFileSync(join(dir, file), make());
    // A page may be over its limit here.
    const limits = join(dir, 'tools/budget.mjs');
    writeFileSync(limits, readFileSync(limits, 'utf8').replace(/(_BUDGET = )[^;]+/g, '$1BUDGET'));
    const env = {...process.env, CORE: '', MINIMAL: '', WALKABLE: '', INTERIOR: '', [page.toUpperCase()]: '1'};
    await promisify(execFile)(process.execPath, ['tools/build.mjs'], {cwd: dir, env}).catch((error) => { throw Error(`${name}: ${error.stderr}`); });
    return {bytes: readFileSync(join(dir, `dist/${page}/index.html`)).length, room: page == 'walkable' && await triangles(dir)};
  } finally {
    rmSync(dir, {recursive: true});
  }
}

const asked = process.argv.slice(2), names = asked.length ? asked : Object.keys(BUILDS), built = {};
const unknown = names.find((name) => !Object.hasOwn(BUILDS, name));
if (unknown) throw Error(`No build is named ${unknown}. They are: ${Object.keys(BUILDS).join(', ')}`);
// The core page's first: its map compiler takes the longest.
const queue = names.toSorted((a, b) => (BUILDS[b].page == 'core') - (BUILDS[a].page == 'core'));
await Promise.all(Array.from({length: Math.min(4, availableParallelism())}, async () => {
  for (let name; (name = queue.shift());) built[name] = await build(name);
}));
for (const name of names) console.log(`${name.padEnd(18)} ${built[name].bytes.toLocaleString('en').padStart(7)}`);
if (!asked.length) {
  for (const [name, {room}] of Object.entries(built))
    if (room && !room.equals(built.walkable.room)) throw Error(`${name}: the room is not the walkable page's`);
  const rows = PAIRS.map(([module, more, less, along]) => ({module, page: BUILDS[more].page, needs: NEEDS[module.split(' ')[0]], along, bytes: built[more].bytes - built[less].bytes}));
  console.log('\n| Module | Page | Needs | Packed bytes | Counted with it |\n|---|---|---|---:|---|');
  for (const {module, page, needs, along, bytes} of rows) console.log(`| ${module} | ${page} | ${needs.join(', ') || '–'} | ${bytes.toLocaleString('en')} | ${along || '–'} |`);
  mkdirSync(join(ROOT, 'target'), {recursive: true});
  writeFileSync(join(ROOT, 'target/module-size.json'), JSON.stringify({builds: Object.fromEntries(names.map((name) => [name, built[name].bytes])), rows}, null, 2) + '\n');
}
