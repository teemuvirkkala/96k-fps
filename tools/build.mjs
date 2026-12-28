// Builds dist/index.html: one self-contained page of at most 96 KiB.
//
//   src/applications/game/lib.rs + src/core/ + src/modules/  --cargo-->  wasm  --wasm-opt (wasm.mjs)-->  wasm
//   the shaders of src/modules/ + src/applications/game/shaders/  --glsl-min.mjs-->  shaders
//   src/applications/game/game.js + imported modules + shaders  --esbuild--> bundled JS
//   wasm  --short export names, as in the JS-->  wasm
//   JS, wasm  --context mixing (tools/cm/)-->  payload, behind its deflated unpacker
//   dist/index.html = small HTML + boot script + <plaintext> + payload
//
// The boot script fetches the page itself, notes its size in Z (shown with a
// link to download the unchanged file), takes the last bytes (the payload),
// inflates the unpacker with the browser's DecompressionStream and runs it. That
// unpacks the JS and the wasm and starts the JS.
// See docs/adr/0003-self-reading-page.md and docs/adr/0117-ship-the-packer.md.
//
// CORE=1 builds the core page in place of the game, dist/core/index.html: the
// same steps from src/applications/core/page.rs and src/applications/core/page.js (#339). MINIMAL=1 builds the
// minimal page, dist/minimal/index.html, from src/applications/minimal/ and src/core/ (#361), and
// WALKABLE=1 the walkable page, dist/walkable/index.html, from src/applications/walkable/ (#380).
// INTERIOR=1 builds the interior page, dist/interior/index.html, from src/applications/interior/. It has no
// limit on its size, and is compiled for speed.
// These four are too small to pay for the unpacker: one deflate stream holds their JS and wasm.
// Each builds without the files of the game and of the modules it does not take
// (test/boundary.test.mjs). It keeps its own files apart in dist/ and target/, so it
// never changes what a build of the game reads or writes.

import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {deflateRawSync} from 'node:zlib';
import {build, buildSync} from 'esbuild';
import {glslFloat as float, readLayout} from './layout.mjs';
import {BUDGET, CORE_BUDGET, MINIMAL_BUDGET, WALKABLE_BUDGET} from './budget.mjs';
import {deflatePage} from './deflate-page.mjs';
import {detailConstants} from './detail.mjs';
import {minify} from './glsl-min.mjs';
import {fillShader} from './glsl.mjs';
import {withNeeds} from './modules.mjs';
import {OPTIMIZE, STRIP, exportNames, renameExports, shortNames} from './wasm.mjs';

const root = new URL('..', import.meta.url).pathname;
const at = (p) => root + p;
const debug = process.argv.includes('--debug');
const diagnostics = process.argv.includes('--diagnostics');
// The pages. `modules` are those of src/modules/ that one takes in, `folder` is where in
// dist/ and target/ it has its files, `wasm` its Wasm module and `label` its row in the size
// table. The order of the shaders sets the minifier's names and
// their place in the page: the game's packs smaller than vertex shaders first or pairs.
const pages = {
  game: {
    label: 'index.html', title: '', modules: ['level', 'shadows', 'post', 'input', 'audio'], folder: '', script: 'src/applications/game/game.js', wasm: 'game.wasm', target: [], budget: BUDGET,
    shaders: {
      IF: 'island.frag', IV: 'island.vert', GF: 'gun.frag', BF: 'bolt.frag', FS: 'room.frag', DF: 'depth.frag', PF: 'post.frag',
      LF: 'load.frag', LV: 'load.vert', GV: 'gun.vert', BV: 'bolt.vert', VS: 'room.vert', SV: 'shadow.vert', PV: 'post.vert',
    },
  },
  core: {
    label: 'core page', title: ' core', modules: ['level', 'shadows', 'post', 'input'], folder: 'core/', script: 'src/applications/core/page.js', wasm: 'examples/core_page.wasm', target: ['--example', 'core_page'], budget: CORE_BUDGET,
    shaders: {FS: 'room.frag', DF: 'depth.frag', PF: 'post.frag', VS: 'room.vert', SV: 'shadow.vert', PV: 'post.vert'},
  },
  minimal: {
    label: 'minimal page', title: ' minimal', modules: [], folder: 'minimal/', script: 'src/applications/minimal/page.js', wasm: 'examples/minimal.wasm', target: ['--example', 'minimal', '--features', 'bare'], budget: MINIMAL_BUDGET,
    shaders: {FF: 'flat.frag', FV: 'flat.vert'},
  },
  walkable: {
    label: 'walkable page', title: ' walkable', modules: ['movement', 'environment', 'lighting', 'input'], folder: 'walkable/', script: 'src/applications/walkable/page.js', wasm: 'examples/walkable.wasm', target: ['--example', 'walkable', '--features', 'bare'], budget: WALKABLE_BUDGET,
    shaders: {WF: 'walkable.frag', WV: 'walkable.vert'},
  },
  interior: {
    label: 'interior page', title: ' interior', modules: ['movement', 'post', 'input'], folder: 'interior/', script: 'src/applications/interior/page.js', wasm: 'examples/interior.wasm', target: ['--example', 'interior', '--features', 'bare', '--config', 'profile.release.opt-level=3'], budget: Infinity,
    changelog: 'src/applications/interior/CHANGELOG.md', optimize: ['-O3'], hint: true, shaders: {IF: 'interior.frag', LF: 'lens.frag', EF: 'fade.frag', IV: 'interior.vert', PV: 'post.vert', OV: 'outside.vert', OF: 'outside.frag', CF: 'clouds.frag'},
  },
};
// An experiment (#385), never the game's page: `--gpu-detail upload` or `--gpu-detail height`
// builds the game with its detail tile drawn on the GPU (src/applications/game/gpu-detail.js) in
// dist/gpu-detail/, and `--no-fallback` without Rust's own tile, for the size of each part.
const GPU_DETAIL = {upload: 1, height: 2};
const detailArg = process.argv.indexOf('--gpu-detail'), detail = detailArg > 0 && process.argv[detailArg + 1];
const fallback = !process.argv.includes('--no-fallback');
if (detailArg > 0) {
  if (!Object.hasOwn(GPU_DETAIL, detail)) {
    console.error('Usage: node tools/build.mjs --gpu-detail upload|height [--no-fallback]');
    process.exit(1);
  }
  const features = ['gpu-detail', ...detail == 'upload' ? ['detail-heights'] : [], ...fallback ? ['detail-fallback'] : []];
  Object.assign(pages.game, {
    folder: `gpu-detail/${detail}${fallback ? '' : '-alone'}/`, target: ['--features', features.join()],
    shaders: {...pages.game.shaders, EF: 'detail.frag', ...detail == 'height' && {HF: 'detail-height.frag', DV: 'detail.vert'}},
  });
}
const chosen = ['core', 'minimal', 'walkable', 'interior'].filter(name => process.env[name.toUpperCase()] == '1');
if (chosen.length > 1) {
  console.error(`${chosen.map(name => name.toUpperCase() + '=1').join(' and ')} are different pages: choose one`);
  process.exit(1);
}
const core = chosen[0] == 'core', game = !chosen.length, page = pages[chosen[0] ?? 'game'];
// The game's version, or that of a page with a changelog of its own: the newest one there.
const version = page.changelog ? /^## (\d+\.\d+\.\d+\S*)$/m.exec(readFileSync(at(page.changelog), 'utf8'))?.[1] : JSON.parse(readFileSync(at('package.json'), 'utf8')).version;
if (!version) {
  console.error(`${page.changelog} has no version`);
  process.exit(1);
}
// With the modules that those need.
const modules = withNeeds(page.modules);
if (detail && (!game || diagnostics || process.argv.includes('--systems'))) {
  console.error('--gpu-detail is for a build of the game alone');
  process.exit(1);
}
if (!game && diagnostics) {
  console.error(`The ${page.label} has no diagnostics build`);
  process.exit(1);
}
if (!game && !core && process.argv.includes('--systems')) {
  console.error(`The ${page.label} has no report of its systems`);
  process.exit(1);
}
const reportArg = process.argv.indexOf('--report');
const reportPath = reportArg < 0 ? null : process.argv[reportArg + 1];
if (reportArg >= 0 && (!reportPath || reportPath.startsWith('--'))) {
  console.error('Usage: node tools/build.mjs [--report <path>]');
  process.exit(1);
}
if (diagnostics && reportPath) {
  console.error('--report is available for production builds, not diagnostics builds');
  process.exit(1);
}
if (reportPath && resolve(process.cwd(), reportPath) === resolve(at('dist/index.html'))) {
  console.error('--report cannot overwrite dist/index.html');
  process.exit(1);
}
const output = diagnostics ? 'dist/diagnostics/' : 'dist/' + page.folder;
const work = 'target/' + page.folder, compiled = work + 'wasm32-unknown-unknown/release/' + page.wasm;
mkdirSync(at(output), {recursive: true});
const target = diagnostics ? ['--features', process.argv.includes('--large') ? 'large-maps' : 'diagnostics'] : page.target;

// Fail at the authoring path before compiling Rust. Cargo owns OUT_DIR.
// The other pages have no weapons, and so not even their files or the cues they name.
async function weapons() {
  const [{compileWeapons, glassAxis}, {finishConstants}, {catalog, resolveModes}] =
      await Promise.all([import('./compile-weapons.mjs'), import('./weapon-finishes.mjs'), import('../src/applications/game/weapon-catalog.js')]);
  return {weaponFiles: compileWeapons(), gun: {GLASS_AXIS: glassAxis(resolveModes(catalog())), ...finishConstants()}};
}
const {weaponFiles, gun} = game ? await weapons() : {weaponFiles: {}, gun: {}};
// 1. Compile the pinned no_std crate with the wasm target and stack in .cargo/config.toml.
const messages = execFileSync('cargo', ['build', '--message-format=json-render-diagnostics', '--release', '--locked', ...target, '--target-dir', at(work)], {
  cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
});
const {out_dir} = messages.trim().split('\n').map(line => JSON.parse(line))
    .find(m => m.reason === 'build-script-executed');
for (const [file, data] of Object.entries(weaponFiles)) {
  if (!readFileSync(out_dir + '/' + file).equals(Buffer.from(data)))
    throw new Error('Stale weapon output ' + file);
}
const layout = readLayout(readFileSync(out_dir + '/layout.rs', 'utf8'), ['core', ...modules, ...game ? ['game'] : [], ...chosen[0] == 'interior' ? ['interior'] : []]);
// Reads the constants that build.rs wrote to a file of OUT_DIR.
const constantsIn = (text) => (name) => JSON.parse(new RegExp(`const ${name}: [^=]+ = ([^;]+);`).exec(text)[1]);
// What the shaders and the JS of the level module take from the level that the build made,
// besides src/layout.rs.
function levelConstants() {
  const depth = -Number(readFileSync(out_dir + '/end')) / 100;
  // test/boundary.test.mjs compiles the module with these too.
  const level = readFileSync(out_dir + '/level.rs', 'utf8'), constant = constantsIn(level);
  writeFileSync(at(work + 'level.rs'), level);
  const terminalStart = /const TERMINAL_START: f32 = (-?[\d.]+);/.exec(level)[1];
  // The most lights in a level, and the terminal's probe grid (src/lamps.rs).
  const lamps = constant('MAX_LIGHTS'), boxes = constant('CLIP_BOXES'), hosts = constant('MAX_HOSTS');
  const lampRows = 2 + 3 * boxes;
  const fillLevels = constant('FILL_LEVELS'), fillSize = [constant('FILL_COLS'), constant('FILL_ROWS'), fillLevels.length];
  // Each floor's probes take over over the last metre below it.
  const fillLevel = fillLevels.slice(1).map((z) => `smoothstep(${float(z - 1)}, ${float(z)}, P.y)`).join(' + ') || '0.';
  // As GLSL: array sizes, and where the baked room, its grids and the lift are (rooms.rs).
  const vec = (values) => `vec${values.length}(${values.map(v => float(+v.toFixed(5)))})`;
  const [, bakedFar] = constant('BAKED_ROOM'), probeAt = constant('PROBE_AT'), probeStep = constant('PROBE_STEP');
  const [dark, liftAt, liftHalf] = ['DARK_SIDES', 'LIFT_AT', 'LIFT_HALF'].map(constant);
  const shaderConstants = {
    ...detailConstants([], modules),
    // The uniform buffer of src/modules/lighting/light_pack.rs. LAMP_WORDS hold a bit for each lamp.
    LAMP_COUNT: String(lamps), LAMP_ROWS: String(lampRows), CLIP_BOXES: String(boxes), HOST_COUNT: String(hosts),
    LAMP_WORDS: String(Math.ceil(lamps / 32)),
    FILL_LEVEL: fillLevel, FILL_SIZE: vec(fillSize), FILL_AT: vec(constant('FILL_AT').map((v) => v / 100)),
    TERMINAL_START_Z: terminalStart, BAY_DEPTH: float(depth),
    PROBE_AT: vec(probeAt), PROBE_STEP: vec(probeStep),
    CONTACT_AT: vec(constant('CONTACT_AT')), CONTACT_SIZE: vec([layout.CONTACT_W, layout.CONTACT_H].map(n => n * .05)),
    BAKED_FAR: float(bakedFar),
    // Takes x to the probe grid's cells, one per metre around its middle.
    BAKED_X: float(.5 * layout.PROBE_X - probeAt[0] - probeStep[0] * (layout.PROBE_X - 1) / 2),
    DARK_LOW: float(dark[0]), DARK_HIGH: float(dark[1]),
    // A millimetre more than the slot takes its faces in.
    LIFT_TOP: float(liftAt[1] + .001), LIFT_AT: vec([liftAt[0], liftAt[2]]), LIFT_HALF: vec(liftHalf.map(v => v + .001)),
  };
  // For tools/lamps.mjs.
  const lampSizes = {count: lamps, stride: 4 * lampRows, hosts, shadows: constant('SHADOW_COUNT'), words: 4 * (lampRows * lamps + hosts)};
  writeFileSync(at(work + 'lamps.json'), JSON.stringify(lampSizes) + '\n');
  // What every WebGL2 device takes in one uniform block.
  if (lampSizes.words * 4 > 16384) throw Error(`the lamps take ${lampSizes.words * 4} bytes of at most 16384`);
  return {shaderConstants, defines: {
    LAMP_COUNT: String(lamps),
    LAMP_STRIDE: String(lampSizes.stride),
    LAMP_BUFFER: String(lampSizes.words),
    SHADOW_COUNT: String(lampSizes.shadows),
    FILL_SIZE: JSON.stringify(fillSize),
  }};
}
// And what the game's own take: the weapon's finishes, the island and the moving parts.
function gameConstants() {
  const {plants: plantKinds, pictures} = JSON.parse(readFileSync(out_dir + '/plants.json', 'utf8'));
  const constant = constantsIn(readFileSync(out_dir + '/rooms.rs', 'utf8')), island = constant('ISLAND'), exit = constant('EXIT');
  return {shaderConstants: {
    ...gun,
    ...detailConstants(constant('DETAIL_MAPS'), modules),
    PICTURES: String(pictures),
    OUTLINE_ROWS: String(pictures * 4 * 6),
    // Where the exit's sill is, in render space, or past the end of a level without one.
    EXIT_X: float(exit[0]), EXIT_Z: float(island ? -exit[1] : -1e4),
  }, defines: {
    ISLAND: String(island),
    EXIT_X: String(exit[0]),
    EXIT_Z: String(-exit[1]),
    KINDS: String(plantKinds.length + 1),
    FLOOR: String(pictures - 1),
    PICTURES: String(pictures),
    PART_ROWS: String(constant('ENEMY_PARTS')),
  }};
}
// What the level keeps and why, for tools/live-assets.mjs.
if (modules.includes('level') && !diagnostics) writeFileSync(at(work + 'live.json'), readFileSync(out_dir + '/live.json'));
const taken = [...modules.includes('level') ? [levelConstants()] : [], ...game ? [gameConstants()] : []];
const [shaderConstants, defines] = ['shaderConstants', 'defines'].map((kind) => Object.assign({}, ...taken.map((from) => from[kind])));
if (diagnostics) writeFileSync(at(output + 'layout.json'), JSON.stringify(layout));
execFileSync(at('node_modules/.bin/wasm-opt'), [
  ...page.optimize ?? OPTIMIZE, ...STRIP,
  at(compiled), '-o', at(output + 'game.wasm'),
], {stdio: 'inherit'});
const readableWasm = readFileSync(at(output + 'game.wasm'));
const exported = exportNames(readableWasm);

// 2. Shaders: insert #slot and #include files, fill in the constants, then minify (glsl-min.mjs, ADR-0065).
// Debug and diagnostics builds only drop comments and spaces: capture.mjs
// patches those shaders by their text.
const glsl = (f) => {
  const lines = fillShader(f, layout, shaderConstants, !game, modules)
      .replace(/\/\/.*|\/\*[^]*?\*\//g, '')
      .split('\n').map((l) => l.trim()).filter(Boolean);
  const body = lines.filter((l) => l[0] != '#').join(' ')
      .replace(/\s*([-+*\/=<>!&|,;:?(){}\[\]])\s*/g, '$1').replace(/\s+/g, ' ');
  return lines.filter((l) => l[0] == '#').join('\n') + '\n' + body;
};

const plainShaders = Object.fromEntries(Object.values(page.shaders).map((f) => [f, glsl(f)]));
const smallShaders = minify(plainShaders);
const shaders = debug || diagnostics ? plainShaders : smallShaders;
// Both versions, for tools/shader-compare.mjs and the tests.
writeFileSync(at(work + 'shaders.json'), JSON.stringify({plain: plainShaders, small: smallShaders}, null, 1) + '\n');
// esbuild writes the text of a define at every use, and the depth passes use
// some shaders again. Injected from one module, each is in the page once, and
// all of them side by side, where the packer finds what they share.
writeFileSync(at(work + 'shaders.js'), Object.entries(page.shaders)
    .map(([name, file]) => `export const ${name} = ${JSON.stringify(shaders[file])};\n`).join(''));

// 3. Bundle the game modules into the single inline script, with shaders inlined.
// The page renames the Wasm exports (ADR-0071): esbuild shortens every property
// with an export's name, so no export may share its name with a browser API that
// the game uses. Debug and diagnostics builds and dist/game.wasm keep the names.
const rename = !debug && !diagnostics;
const options = {
  entryPoints: [at(page.script)],
  inject: [at(work + 'shaders.js')],
  bundle: true,
  write: false,
  minify: !debug,
  ...rename && {mangleProps: new RegExp(`^(?:${exported.join('|')})$`), mangleCache: {}},
  format: 'iife',
  target: 'es2022',
  define: {
    BUNDLED: 'true',
    ...game && {
      RECOIL_TRACKS: weaponFiles['tracks.json'],
      WEAPON_ANCHORS: weaponFiles['anchors.json'],
      WEAPON_ROWS: weaponFiles['weapons.json'],
    },
    ...defines,
    DIAGNOSTICS: JSON.stringify(diagnostics),
    ...detail && {GPU_DETAIL: String(GPU_DETAIL[detail]), GPU_FALLBACK: String(fallback)},
    ...Object.fromEntries(Object.entries(layout).map(([name, value]) => [name, String(value)])),
  },
};
const result = detail ? await build({...options, plugins: [(await import('./gpu-detail/hooks.mjs')).hooks]}) : buildSync(options);
const jsBytes = Buffer.from(result.outputFiles[0].contents);
const names = rename ? shortNames(exported, result.mangleCache) : Object.fromEntries(exported.map((name) => [name, name]));
const wasm = renameExports(readableWasm, names);
// For the tests and tools that look into the page.
if (!diagnostics) writeFileSync(at(work + 'exports.json'), JSON.stringify(names, null, 1) + '\n');

// 4. Payload and the boot script that unpacks it. The payload must be the very last bytes
// of the file.
const end = game ? (await import('./cm/pack.mjs')).packPage(jsBytes, wasm) : deflatePage(jsBytes, wasm), {boot, payload} = end;
// viewport-fit=cover draws beside a display cutout too. Text and buttons keep clear of it
// with safe-area-inset, here and in src/applications/game/input.js.
// The loading screen (src/applications/game/load.js) starts as a grid with the text of #l, which
// the boot script counts up. Until it ends, in class o, it hides what the game adds after it.
const loading = `<style>#l{position:fixed;inset:0;margin:0;padding:7vh max(7vw,env(safe-area-inset-left));color:#5fe;font:bold 14px/1.6 monospace;text-shadow:0 0 6px #000,0 0 6px #000,0 0 6px #000;white-space:pre;pointer-events:none;overflow:hidden}
#l:before{content:"";position:fixed;inset:50% -100% -300%;transform-origin:50% 0;transform:perspective(40vh) rotateX(75deg);background:linear-gradient(#5fe 4px,#0000 0) 0 0/100% 16vh,linear-gradient(90deg,#5fe 4px,#0000 0) 50% 0/16vh;mask:linear-gradient(#0000,#000 15%)}
#l:is(.g,.e,.o):before{content:none}
#l:is(.e,.o){display:grid;place-items:center;font:bold clamp(20px,5vw,44px) monospace;letter-spacing:.15em;text-shadow:0 0 1em}
#l.o{opacity:0;transition:opacity .8s}
#l:not(.o)~:not(.rotate,dialog){visibility:hidden}</style><pre id=l>SIMULATION 96K-FPS

program   0%</pre>`.replace(/\}\n/g, '}');
// The interior page's hint, and what tells that a curtain is in reach (src/applications/interior/hand.js):
// a ring in the middle of the picture while the mouse is locked.
const HAND = '<style>#g{position:fixed;inset:0;display:grid;place-items:center;pointer-events:none;color:#fff;opacity:0;transition:opacity .2s}' +
  '#g.n{opacity:1}#g.r:before{content:"";width:18px;height:18px;border:2px solid;border-radius:50%;box-shadow:0 0 4px #000}#g.h:before{width:8px;height:8px}</style>' +
  '<div id=d style=bottom:0></div><div id=g></div>';
const head = '<!doctype html><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  `<title>96k-fps${page.title} ${version}</title>`+'<style>body{margin:0;background:#000}canvas{position:fixed;width:100%;height:100%;touch-action:none}' +
  '#h,#d{position:fixed;padding:8px;color:#8f8;font:12px monospace}#h{left:env(safe-area-inset-left)}#d{right:0}</style>' +
  `<canvas></canvas><div id=h>${game && !diagnostics ? '' : 'loading'}</div>${game && !diagnostics ? loading : ''}${game ? '<a id=d href="" download=96k-fps.html></a>' : page.hint ? HAND : ''}` +
  `<script>${boot}</script><plaintext style=display:none>`;
const html = Buffer.concat([Buffer.from(head), payload]);
writeFileSync(at(output + 'index.html'), html);
// The phone test page beside it runs these exact bytes (bench/frame/).
if (!debug && !diagnostics && !detail && game) (await import('./frame-bench.mjs')).writeFrameBench({plain: plainShaders, small: smallShaders}, names, layout);

if (diagnostics) process.exit(0);

// 5. Report. The game's parts are packed one by one and add up to the page. The other pages
// compress JS and wasm together, so theirs, measured alone, add up to a little more.
// A test lowers the limit to see the build fail; nothing raises it.
const limit = Math.min(page.budget, process.env.PAGE_LIMIT || Infinity);
const z = (b) => deflateRawSync(b, {level: 9}).length;
const rows = [
  ...game ? [
    ['HTML + unpacker', head.length + end.stub.raw, head.length + end.stub.packed],
    ['JS + shaders', jsBytes.length, end.js.length],
    ['wasm', wasm.length, end.wasm.length],
  ] : [
    ['HTML + boot script', head.length, head.length],
    ['JS + shaders', jsBytes.length, z(jsBytes)],
    ['wasm', wasm.length, z(wasm)],
    ['payload (JS + wasm)', end.raw.length, payload.length],
  ],
  [page.label, html.length, html.length],
];
console.log('part'.padEnd(22) + 'raw'.padStart(8) + 'packed'.padStart(9));
for (const [name, r, p] of rows) console.log(name.padEnd(22) + String(r).padStart(8) + String(p).padStart(9) + (!game && name == page.label && limit < Infinity ? `   budget ${limit}` : ''));
console.log(`version ${version}, ` + (limit < Infinity ? `budget used: ${(100 * html.length / limit).toFixed(1)}% of ${limit} bytes` : 'no limit on the size'));
const sizeReport = JSON.stringify(Object.fromEntries(rows.map(([n, r, p]) => [n, {raw: r, packed: p}])), null, 2) + '\n';
writeFileSync(at(output + 'size.json'), sizeReport);
if (reportPath) {
  const destination = resolve(process.cwd(), reportPath);
  mkdirSync(dirname(destination), {recursive: true});
  writeFileSync(destination, sizeReport);
}
if (process.argv.includes('--systems')) {
  const {systemSize} = await import('./system-size.mjs');
  const report = await systemSize({options, compiled: at(compiled), shaders: Object.values(page.shaders), core, at, jsBytes, wasm, end, html, budget: limit});
  writeFileSync(at(work + 'system-size.json'), JSON.stringify(report, null, 2) + '\n');
}
if (html.length > limit) {
  console.error(`${output}index.html is ${html.length - limit} bytes over budget`);
  if (!detail) process.exit(1); // An experiment may say so: its size is a result.
}
