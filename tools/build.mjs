// Builds dist/index.html: one self-contained page of at most 96 KiB.
//
//   src/lib.rs + src/core/ + src/modules/  --cargo-->  wasm  --wasm-opt (wasm.mjs)-->  wasm
//   src/modules/level/shaders/* + src/shaders/*  --glsl-min.mjs-->  shaders
//   src/game.js + imported modules + shaders  --esbuild--> bundled JS
//   wasm  --short export names, as in the JS-->  wasm
//   [3-byte JS length][JS][wasm]  --deflate-raw-->  payload
//   dist/index.html = small HTML + boot script + <plaintext> + payload
//
// The boot script fetches the page itself, notes its size in Z (shown with a
// link to download the unchanged file), takes the last bytes (the payload),
// inflates them with the browser's DecompressionStream and runs the JS.
// See docs/adr/0003-self-reading-page.md.
//
// CORE=1 builds the core page in place of the game, dist/core/index.html: the
// same steps from src/core_page.rs and src/core.js (#339). It keeps its own files
// apart in dist/core/ and target/core/, so it never changes what a build of the
// game reads or writes.

import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {deflateRawSync, constants} from 'node:zlib';
import {buildSync} from 'esbuild';
import {glslFloat as float, readLayout} from './layout.mjs';
import {BUDGET, CORE_BUDGET, packerNotice} from './budget.mjs';
import {writeFrameBench} from './frame-bench.mjs';
import {minify} from './glsl-min.mjs';
import {fillShader} from './glsl.mjs';
import {OPTIMIZE, STRIP, exportNames, renameExports, shortNames} from './wasm.mjs';

const root = new URL('..', import.meta.url).pathname;
const at = (p) => root + p;
const debug = process.argv.includes('--debug');
const {version} = JSON.parse(readFileSync(at('package.json'), 'utf8'));
const diagnostics = process.argv.includes('--diagnostics');
const core = process.env.CORE == '1';
if (core && diagnostics) {
  console.error('The core page has no diagnostics build');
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
const output = diagnostics ? 'dist/diagnostics/' : core ? 'dist/core/' : 'dist/';
const work = core ? 'target/core/' : 'target/', compiled = work + 'wasm32-unknown-unknown/release/' + (core ? 'examples/core_page.wasm' : 'game.wasm');
mkdirSync(at(output), {recursive: true});
const target = core ? ['--example', 'core_page'] : diagnostics ? ['--features', process.argv.includes('--large') ? 'large-maps' : 'diagnostics'] : [];

// Fail at the authoring path before compiling Rust. Cargo owns OUT_DIR.
// The core page has no weapons, and so not even their files or the cues they name.
async function weapons() {
  const [{compileWeapons, glassAxis}, {finishConstants}, {catalog, resolveModes}] =
      await Promise.all([import('./compile-weapons.mjs'), import('./weapon-finishes.mjs'), import('../src/weapon-catalog.js')]);
  return {weaponFiles: compileWeapons(), gun: {GLASS_AXIS: glassAxis(resolveModes(catalog())), ...finishConstants()}};
}
const {weaponFiles, gun} = core ? {weaponFiles: {}, gun: {}} : await weapons();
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
const layout = readLayout(readFileSync(out_dir + '/layout.rs', 'utf8'));
const {plants: plantKinds, pictures} = JSON.parse(readFileSync(out_dir + '/plants.json', 'utf8'));
const depth = -Number(readFileSync(out_dir + '/end')) / 100;
// The level's constants: the level module's, then the game's. test/boundary.test.mjs
// compiles the module with its own.
const [level, game] = ['level', 'rooms'].map(file => readFileSync(`${out_dir}/${file}.rs`, 'utf8')), rooms = level + game;
writeFileSync(at(work + 'level.rs'), level);
const terminalStart = /const TERMINAL_START: f32 = (-?[\d.]+);/.exec(rooms)[1];
// The most lights in a level, and the terminal's probe grid (src/lamps.rs).
const constant = (name) => JSON.parse(new RegExp(`const ${name}: [^=]+ = ([^;]+);`).exec(rooms)[1]);
const lamps = constant('MAX_LIGHTS'), boxes = constant('CLIP_BOXES'), hosts = constant('MAX_HOSTS');
const lampRows = 2 + 3 * boxes, island = constant('ISLAND'), exit = constant('EXIT');
const fillLevels = constant('FILL_LEVELS'), fillSize = [constant('FILL_COLS'), constant('FILL_ROWS'), fillLevels.length];
// Each floor's probes take over over the last metre below it.
const fillLevel = fillLevels.slice(1).map((z) => `smoothstep(${float(z - 1)}, ${float(z)}, P.y)`).join(' + ') || '0.';
// What the shaders take from the build besides src/layout.rs, as GLSL: the
// weapon's finishes, array sizes, and where the baked room, its grids and the
// lift are (rooms.rs).
const vec = (values) => `vec${values.length}(${values.map(v => float(+v.toFixed(5)))})`;
const [, bakedFar] = constant('BAKED_ROOM'), probeAt = constant('PROBE_AT'), probeStep = constant('PROBE_STEP');
const [dark, liftAt, liftHalf] = ['DARK_SIDES', 'LIFT_AT', 'LIFT_HALF'].map(constant);
const shaderConstants = {
  ...gun,
  // The uniform buffer of src/modules/level/light_pack.rs. LAMP_WORDS hold a bit for each lamp.
  LAMP_COUNT: String(lamps), LAMP_ROWS: String(lampRows), CLIP_BOXES: String(boxes), HOST_COUNT: String(hosts),
  LAMP_WORDS: String(Math.ceil(lamps / 32)),
  FILL_LEVEL: fillLevel, FILL_SIZE: vec(fillSize), FILL_AT: vec(constant('FILL_AT').map((v) => v / 100)),
  TERMINAL_START_Z: terminalStart, BAY_DEPTH: float(depth),
  PROBE_AT: vec(probeAt), PROBE_STEP: vec(probeStep),
  CONTACT_AT: vec(constant('CONTACT_AT')), CONTACT_SIZE: vec([layout.CONTACT_W, layout.CONTACT_H].map(n => n * .05)),
  BAKED_FAR: float(bakedFar),
  PICTURES: String(pictures),
  OUTLINE_ROWS: String(pictures * 4 * 6),
  // Where the exit's sill is, in render space, or past the end of a level without one.
  EXIT_X: float(exit[0]), EXIT_Z: float(island ? -exit[1] : -1e4),
  // Takes x to the probe grid's cells, one per metre around its middle.
  BAKED_X: float(.5 * layout.PROBE_X - probeAt[0] - probeStep[0] * (layout.PROBE_X - 1) / 2),
  DARK_LOW: float(dark[0]), DARK_HIGH: float(dark[1]),
  // A millimetre more than the slot takes its faces in.
  LIFT_TOP: float(liftAt[1] + .001), LIFT_AT: vec([liftAt[0], liftAt[2]]), LIFT_HALF: vec(liftHalf.map(v => v + .001)),
};
if (diagnostics) writeFileSync(at(output + 'layout.json'), JSON.stringify(layout));
// For tools/lamps.mjs.
const lampSizes = {count: lamps, stride: 4 * lampRows, hosts, shadows: constant('SHADOW_COUNT'), words: 4 * (lampRows * lamps + hosts)};
writeFileSync(at(work + 'lamps.json'), JSON.stringify(lampSizes) + '\n');
// What every WebGL2 device takes in one uniform block.
if (lampSizes.words * 4 > 16384) throw Error(`the lamps take ${lampSizes.words * 4} bytes of at most 16384`);
execFileSync(at('node_modules/.bin/wasm-opt'), [
  ...OPTIMIZE, ...STRIP,
  at(compiled), '-o', at(output + 'game.wasm'),
], {stdio: 'inherit'});
const readableWasm = readFileSync(at(output + 'game.wasm'));
const exported = exportNames(readableWasm);

// 2. Shaders: insert #slot and #include files, fill in the constants, then minify (glsl-min.mjs, ADR-0065).
// Debug and diagnostics builds only drop comments and spaces: capture.mjs
// patches those shaders by their text.
const glsl = (f) => {
  const lines = fillShader(f, layout, shaderConstants, core)
      .replace(/\/\/.*|\/\*[^]*?\*\//g, '')
      .split('\n').map((l) => l.trim()).filter(Boolean);
  const body = lines.filter((l) => l[0] != '#').join(' ')
      .replace(/\s*([-+*\/=<>!&|,;:?(){}\[\]])\s*/g, '$1').replace(/\s+/g, ' ');
  return lines.filter((l) => l[0] == '#').join('\n') + '\n' + body;
};

// The order sets the minifier's names and the place in the page. This one packs
// smaller than vertex shaders first or pairs.
const shaderNames = core ? {FS: 'room.frag', SF: 'shadow.frag', PF: 'post.frag', VS: 'room.vert', SV: 'shadow.vert', PV: 'post.vert'} : {
  IF: 'island.frag', IV: 'island.vert', GF: 'gun.frag', BF: 'bolt.frag', FS: 'room.frag', SF: 'shadow.frag', PF: 'post.frag',
  GV: 'gun.vert', BV: 'bolt.vert', VS: 'room.vert', SV: 'shadow.vert', PV: 'post.vert',
};
const plainShaders = Object.fromEntries(Object.values(shaderNames).map((f) => [f, glsl(f)]));
const smallShaders = minify(plainShaders);
const shaders = debug || diagnostics ? plainShaders : smallShaders;
// Both versions, for tools/shader-compare.mjs and the tests.
writeFileSync(at(work + 'shaders.json'), JSON.stringify({plain: plainShaders, small: smallShaders}, null, 1) + '\n');
// esbuild writes the text of a define at every use, and the depth passes use
// some shaders again. Injected from one module, each is in the page once, and
// all of them side by side, where the packer finds what they share.
writeFileSync(at(work + 'shaders.js'), Object.entries(shaderNames)
    .map(([name, file]) => `export const ${name} = ${JSON.stringify(shaders[file])};\n`).join(''));

// 3. Bundle the game modules into the single inline script, with shaders inlined.
// The page renames the Wasm exports (ADR-0071): esbuild shortens every property
// with an export's name, so no export may share its name with a browser API that
// the game uses. Debug and diagnostics builds and dist/game.wasm keep the names.
const rename = !debug && !diagnostics;
const options = {
  entryPoints: [at(core ? 'src/core.js' : 'src/game.js')],
  inject: [at(work + 'shaders.js')],
  bundle: true,
  write: false,
  minify: !debug,
  ...rename && {mangleProps: new RegExp(`^(?:${exported.join('|')})$`), mangleCache: {}},
  format: 'iife',
  target: 'es2022',
  define: {
    BUNDLED: 'true',
    ...!core && {
      RECOIL_TRACKS: weaponFiles['tracks.json'],
      WEAPON_ANCHORS: weaponFiles['anchors.json'],
      WEAPON_ROWS: weaponFiles['weapons.json'],
    },
    ISLAND: String(island),
    EXIT_X: String(exit[0]),
    EXIT_Z: String(-exit[1]),
    KINDS: String(plantKinds.length + 1),
    FLOOR: String(pictures - 1),
    PICTURES: String(pictures),
    LAMP_COUNT: String(lamps),
    LAMP_STRIDE: String(lampSizes.stride),
    LAMP_BUFFER: String(lampSizes.words),
    SHADOW_COUNT: String(lampSizes.shadows),
    PART_ROWS: String(constant('ENEMY_PARTS')),
    FILL_SIZE: JSON.stringify(fillSize),
    DIAGNOSTICS: JSON.stringify(diagnostics),
    ...Object.fromEntries(Object.entries(layout).map(([name, value]) => [name, String(value)])),
  },
};
const result = buildSync(options);
const jsBytes = Buffer.from(result.outputFiles[0].contents);
const names = rename ? shortNames(exported, result.mangleCache) : Object.fromEntries(exported.map((name) => [name, name]));
const wasm = renameExports(readableWasm, names);
// For the tests and tools that look into the page.
if (!diagnostics) writeFileSync(at(work + 'exports.json'), JSON.stringify(names, null, 1) + '\n');

// 4. Payload.
const raw = Buffer.concat([
  Buffer.from([jsBytes.length & 255, jsBytes.length >> 8 & 255, jsBytes.length >> 16]),
  jsBytes, wasm,
]);
const payload = deflateRawSync(raw, {level: 9, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY});

// 5. Page. The payload must be the very last bytes of the file.
const boot = `fetch('').then(r=>r.arrayBuffer()).then(b=>(Z=b.byteLength,new Response(new Blob([b.slice(-${payload.length})]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())).then(b=>{b=new Uint8Array(b);let n=b[0]|b[1]<<8|b[2]<<16;Function('W',new TextDecoder().decode(b.subarray(3,3+n)))(b.subarray(3+n))}).catch(e=>h.textContent=e)`;
// viewport-fit=cover draws beside a display cutout too. Text and buttons keep clear of it
// with safe-area-inset, here and in src/input.js.
const head = '<!doctype html><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  `<title>96k-fps${core ? ' core' : ''} ${version}</title>`+'<style>body{margin:0;background:#000}canvas{position:fixed;width:100%;height:100%;touch-action:none}' +
  '#h,#d{position:fixed;padding:8px;color:#8f8;font:12px monospace}#h{left:env(safe-area-inset-left)}#d{right:0}</style>' +
  `<canvas></canvas><div id=h>loading</div>${core ? '' : '<a id=d href="" download=96k-fps.html></a>'}` +
  `<script>${boot}</script><plaintext style=display:none>`;
const html = Buffer.concat([Buffer.from(head), payload]);
writeFileSync(at(output + 'index.html'), html);
// The phone test page beside it runs these exact bytes (bench/frame/).
if (!debug && !diagnostics && !core) writeFrameBench({plain: plainShaders, small: smallShaders}, names, layout);

if (diagnostics) process.exit(0);

// 6. Report. Compressed sizes of the parts are measured alone, so they add up
// to a little more than the payload.
// A test lowers the limit to see the build fail; nothing raises it.
const limit = Math.min(core ? CORE_BUDGET : BUDGET, process.env.PAGE_LIMIT || Infinity);
const z = (b) => deflateRawSync(b, {level: 9}).length;
const rows = [
  ['HTML + boot script', head.length, head.length],
  ['JS + shaders', jsBytes.length, z(jsBytes)],
  ['wasm', wasm.length, z(wasm)],
  ['payload (JS + wasm)', raw.length, payload.length],
  [core ? 'core page' : 'index.html', html.length, html.length],
];
console.log('part'.padEnd(22) + 'raw'.padStart(8) + 'packed'.padStart(9));
for (const [name, r, p] of rows) console.log(name.padEnd(22) + String(r).padStart(8) + String(p).padStart(9) + (name == 'core page' ? `   budget ${limit}` : ''));
console.log(`version ${version}, budget used: ${(100 * html.length / limit).toFixed(1)}% of ${limit} bytes`);
const notice = !core && packerNotice(html.length);
// GitHub Actions shows ::warning lines on the run and the pull request.
if (notice) console.warn((process.env.GITHUB_ACTIONS ? '::warning title=Page size::' : 'warning: ') + notice);
const sizeReport = JSON.stringify(Object.fromEntries(rows.map(([n, r, p]) => [n, {raw: r, packed: p}])), null, 2) + '\n';
writeFileSync(at(output + 'size.json'), sizeReport);
if (reportPath) {
  const destination = resolve(process.cwd(), reportPath);
  mkdirSync(dirname(destination), {recursive: true});
  writeFileSync(destination, sizeReport);
}
if (process.argv.includes('--systems')) {
  const {systemSize} = await import('./system-size.mjs');
  const report = await systemSize({options, compiled: at(compiled), shaders: Object.values(shaderNames), core, at, jsBytes, wasm, raw, payload, html, budget: limit});
  writeFileSync(at(work + 'system-size.json'), JSON.stringify(report, null, 2) + '\n');
}
if (html.length > limit) {
  console.error(`${output}index.html is ${html.length - limit} bytes over budget`);
  process.exit(1);
}
