// The core never names a module or an application (#339, ADR-0109, ADR-0111): nothing in
// src/core/ uses code outside it. A module may use the core, but nothing of the game or
// of another module. The compiler checks the Rust, as src/core/ must build alone, and so
// must a module with the parts of the core it uses (test/voices.test.mjs for audio). The rest
// is in the text: files a module or shader pulls in, imports in JS, the game's switches,
// the shared values that are the game's, and its things by name, comments included. At the
// end each page without the game is built from its own files alone (#361).
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, posix} from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const folder = path => Object.fromEntries(readdirSync(root + path, {recursive: true}).filter(file => /\.\w+$/.test(file)).sort()
    .map(file => [file, readFileSync(root + path + file, 'utf8')]));
const core = folder('src/core/'), levels = folder('src/modules/level/'), audio = folder('src/modules/audio/'), minimal = folder('src/minimal/');
// The shared values of each owner, apart in src/layout.rs, and the constants of a page's
// level that the build hands to the level module.
const [shared, building, sound, games] = readFileSync(root + 'src/layout.rs', 'utf8').split(/^\/\/ The (?:level module|audio module|game)'s\.\n/m);
const level = page => readFileSync(root + page + 'level.rs', 'utf8');
// Pulled in by movement.rs with include!, so it is no module of its own.
const INCLUDED = ['limits.rs'];

const values = text => new RegExp(`\\b(${[...text.matchAll(/^pub const (\w+):/gm)].map(([, name]) => name).join('|')})\\b`);
const THINGS = /\b(guns?|weapons?|bolts?|islands?|reflections|suits?|daylight|plasma|enemy|enemies)\b/i;
// What the build may hand to each in OUT_DIR, and the shared values that are not its own.
const HOMES = {
  'src/core/': {generated: ['/layout.rs'], modules: values(building + sound)},
  'src/minimal/': {generated: [], modules: values(building + sound)},
  'src/modules/level/': {generated: ['/materials.bin', '/level.rs'], modules: values(sound)},
  'src/modules/audio/': {generated: ['/cues.rs'], modules: values(building)},
};
const GAMES = values(games);

// files: path in the folder `home` -> text. Returns what they pull in from elsewhere.
// All but the core itself may use files of the core.
function reachesOut(files, home = 'src/core/') {
  const {generated, modules} = HOMES[home];
  const mistakes = [];
  for (const [file, text] of Object.entries(files)) {
    const code = text.replace(/\/\*[^]*?\*\/|(^|\s)\/\/.*/g, '$1'), fail = what => mistakes.push(`${home}${file} ${what}`);
    const inside = path => posix.join(posix.dirname(file), path) in files ||
        posix.join(home, posix.dirname(file), path).replace(/^src\/core\//, '') in core;
    if (!file.startsWith('tests/') && THINGS.test(text)) fail(`speaks of the ${THINGS.exec(text)[1]}`);
    if (!file.endsWith('.rs') && GAMES.test(code)) fail(`reads ${GAMES.exec(code)[1]} of the game`);
    if (!file.endsWith('.rs') && modules.test(code)) fail(`reads ${modules.exec(code)[1]} of a module`);
    if (file.endsWith('.rs')) {
      for (const [, path] of code.matchAll(/(?:#\[path\s*=\s*|\binclude(?:_str|_bytes)?!\s*\(\s*)"([^"]*)"/g)) if (!inside(path)) fail(`includes ${path}`);
      for (const [, path] of code.matchAll(/env!\("OUT_DIR"\),\s*"([^"]*)"/g)) if (!generated.includes(path)) fail(`includes ${path} of the build`);
      // A test takes all of the module it tests, and nothing else is a glob of the crate.
      if (/\bcrate::\*/.test(code) || !file.startsWith('tests/') && /\bsuper::\*/.test(code)) fail('imports the whole crate');
      if (/feature\s*=\s*"(game|minimal)"/.test(code)) fail('asks whether this is the game');
    } else if (file.endsWith('.js')) {
      for (const [, path] of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]*)['"]/g)) if (!inside(path)) fail(`imports ${path}`);
      if (/\b(FULL|ISLAND)\b/.test(code)) fail('asks whether this is the game');
    } else {
      for (const [, path] of code.matchAll(/^#include (\S+)/gm)) if (!inside(path)) fail(`includes ${path}`);
      if (/\b(SKY|REFLECT)\b/.test(code)) fail('asks for daylight or reflections');
    }
  }
  return mistakes;
}

// Compiles the files as a crate of their own, without generating code: the core, and with
// `module` the level module on it, for the level of `page`. Returns the errors.
async function compile({core: files = core, module, page}, ...options) {
  const dir = mkdtempSync(join(tmpdir(), 'core-'));
  try {
    const paths = Object.entries({core: files, ...module && {'modules/level': module}})
        .flatMap(([home, texts]) => Object.entries(texts).map(([file, text]) => [posix.join(home, file), text]));
    for (const [path, text] of paths) {
      mkdirSync(dirname(join(dir, path)), {recursive: true});
      writeFileSync(join(dir, path), text);
    }
    const roots = paths.map(([path]) => path).filter(path => /^(core|modules\/level)\/\w+\.rs$/.test(path) && !INCLUDED.includes(posix.basename(path)));
    writeFileSync(join(dir, 'lib.rs'), '#![cfg_attr(not(test), no_std)]\n#![allow(warnings)]\n' +
        roots.map(path => `#[path = "${path}"]\nmod ${posix.basename(path, '.rs')};\n`).join(''));
    writeFileSync(join(dir, 'layout.rs'), module ? shared + building : shared);
    if (module) {
      execFileSync(process.execPath, ['tools/compile-materials.mjs', dir], {cwd: root});
      writeFileSync(join(dir, 'level.rs'), level(page));
    }
    // rustc runs in the repository, which pins its version.
    return await new Promise(done => execFile('rustc', ['--crate-name=core_alone', '--crate-type=lib', '--edition=2024', '--emit=metadata',
      '--out-dir', dir, ...options, join(dir, 'lib.rs')], {cwd: root, env: {...process.env, OUT_DIR: dir}}, (error, _, stderr) =>
      done(error ? stderr.match(/^error.*/gm) ?? [String(error)] : [])));
  } finally {
    rmSync(dir, {recursive: true});
  }
}
const wasm = '--target=wasm32-unknown-unknown', GAME = 'target/', CORE = 'target/core/';

test('the core includes, imports and asks for nothing outside src/core/', () => {
  assert.deepEqual(Object.keys(core), ['camera.rs', 'geometry.rs', 'layout.rs', 'math.rs', 'render.js', 'tests/geometry.rs', 'tests/math.rs']);
  assert.deepEqual(reachesOut(core), []);
  assert.deepEqual(reachesOut({
    'a.rs': '// include!("../x.rs")\nuse crate::*;\n#[path = "tests/a.rs"]\nmod tests;\n#[path = "../enemy.rs"]\nmod enemy;\ninclude!("b.rs");\n' +
        'include!(concat!(env!("OUT_DIR"), "/rules.rs"));\nstatic M: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/layout.rs"));',
    'b.rs': 'use super::*;\nconst GAME: bool = cfg!(feature = "game");',
    'c.js': "import {a} from './d.js';\nimport {weapons} from '../weapons.js';\nimport('../hud.js');\nimport '../modules/audio/voices.js';\nif (FULL) a(F[HIT_X], CUE_RATE);",
    'e.js': 'f(PTR_LAMPS);',
    'd.js': '// FULL\nexport const a = 1; // as the gun has it',
    'tests/a.rs': 'use super::*;',
    'shaders/a.frag': '#version 300 es\n#include b.glsl\n// #include c.glsl\n#include ../../shaders/sun.glsl',
    'shaders/b.glsl': '// SKY\n#slot sky\nfloat x = REFLECT ? 1. : 0.;',
  }), [
    'src/core/a.rs speaks of the enemy',
    'src/core/a.rs includes ../enemy.rs',
    'src/core/a.rs includes /rules.rs of the build',
    'src/core/a.rs imports the whole crate',
    'src/core/b.rs imports the whole crate',
    'src/core/b.rs asks whether this is the game',
    'src/core/c.js speaks of the weapons',
    'src/core/c.js reads HIT_X of the game',
    'src/core/c.js reads CUE_RATE of a module',
    'src/core/c.js imports ../weapons.js',
    'src/core/c.js imports ../hud.js',
    'src/core/c.js imports ../modules/audio/voices.js',
    'src/core/c.js asks whether this is the game',
    'src/core/e.js reads PTR_LAMPS of a module',
    'src/core/d.js speaks of the gun',
    'src/core/shaders/a.frag includes ../../shaders/sun.glsl',
    'src/core/shaders/b.glsl asks for daylight or reflections',
  ]);
});

test('the level module uses the core and nothing of the game or of audio', () => {
  const check = files => reachesOut(files, 'src/modules/level/');
  assert.ok('state.rs' in levels && 'refine.js' in levels && 'renderer.js' in levels && 'shaders/room.frag' in levels);
  assert.deepEqual(check(levels), []);
  assert.deepEqual(check({
    'a.js': "import {start} from '../../core/render.js';\nimport {createVoices} from '../audio/voices.js';\nimport {hud} from '../../hud.js';\nf(PTR_LAMPS, CUE_RATE);",
    'b.rs': 'include!(concat!(env!("OUT_DIR"), "/level.rs"));\ninclude!(concat!(env!("OUT_DIR"), "/cues.rs"));',
    'shaders/c.frag': '#include ../../../shaders/slots/sky.glsl',
  }), [
    'src/modules/level/a.js reads CUE_RATE of a module',
    'src/modules/level/a.js imports ../audio/voices.js',
    'src/modules/level/a.js imports ../../hud.js',
    'src/modules/level/b.rs includes /cues.rs of the build',
    'src/modules/level/shaders/c.frag includes ../../../shaders/slots/sky.glsl',
  ]);
});

test('the minimal page uses the core and no module', () => {
  const check = files => reachesOut(files, 'src/minimal/');
  assert.deepEqual(Object.keys(minimal), ['flat.frag', 'flat.vert', 'page.js', 'page.rs', 'scene.rs']);
  assert.deepEqual(check(minimal), []);
  assert.deepEqual(check({
    'page.js': "import {start} from '../core/render.js';\nimport {still} from '../modules/level/scene.js';\nf(MAX_VERTICES);",
    'page.rs': '#[path = "../core/math.rs"]\nmod math;\n#[path = "../modules/level/ray.rs"]\nmod ray;',
  }), [
    'src/minimal/page.js reads MAX_VERTICES of a module',
    'src/minimal/page.js imports ../modules/level/scene.js',
    'src/minimal/page.rs includes ../modules/level/ray.rs',
  ]);
});

test('the audio module uses the core and nothing of the game or of a level', () => {
  const check = files => reachesOut(files, 'src/modules/audio/');
  assert.deepEqual(Object.keys(audio), ['cues.js', 'synth.rs', 'voices.js']);
  assert.deepEqual(check(audio), []);
  assert.deepEqual(check({
    'a.js': "import {pack} from '../../core/render.js';\nimport {cues} from '../../sound-cues.js';\nimport fs from 'node:fs';\nf(CUE_RATE, MUSIC_RATE);",
    'c.js': "import {still} from '../level/scene.js';\nf(PTR_LAMPS);",
    'b.rs': 'include!(concat!(env!("OUT_DIR"), "/cues.rs"));\ninclude!(concat!(env!("OUT_DIR"), "/rules.rs"));\nuse crate::*;',
  }), [
    'src/modules/audio/a.js reads MUSIC_RATE of the game',
    'src/modules/audio/a.js imports ../../sound-cues.js',
    'src/modules/audio/a.js imports node:fs',
    'src/modules/audio/c.js reads PTR_LAMPS of a module',
    'src/modules/audio/c.js imports ../level/scene.js',
    'src/modules/audio/b.rs includes /rules.rs of the build',
    'src/modules/audio/b.rs imports the whole crate',
  ]);
});

test('the core page\'s Rust is src/core/, the level module and one file, and nothing asks which page it is', () => {
  const page = readFileSync(root + 'src/core_page.rs', 'utf8').replace(/\/\/.*/g, '');
  const modules = [...page.matchAll(/^mod (\w+);/gm)].map(([, name]) => name);
  assert.ok(modules.length > 10);
  assert.deepEqual([...page.matchAll(/#\[path = "(?:core|modules\/level)\/(\w+)\.rs"\]\nmod \1;/g)].map(([, name]) => name), modules);
  assert.doesNotMatch(page, /\binclude(_str|_bytes)?!/);
  assert.deepEqual(modules.filter(name => !(name + '.rs' in core || name + '.rs' in levels)), []);
  // The switches from before each page had a root of its own.
  for (const file of readdirSync(root + 'src', {recursive: true}).filter(file => /\.(rs|js)$/.test(file)))
    assert.doesNotMatch(readFileSync(root + 'src/' + file, 'utf8'), /\bGAME\b|feature\s*=\s*"game"/, file);
  assert.doesNotMatch(readFileSync(root + 'Cargo.toml', 'utf8'), /^(game|default)\s*=/m);
});

test('every slot in the level module\'s shaders has one file of the game, and no file is left over', () => {
  const slots = Object.entries(levels).filter(([file]) => file.startsWith('shaders/')).flatMap(([, text]) => [...text.matchAll(/^#slot (\S+)/gm)].map(([, name]) => name + '.glsl'));
  assert.deepEqual(slots.sort(), readdirSync(root + 'src/shaders/slots').sort());
});

test('src/core/ compiles alone, also with its tests, and with the level module for both pages, with its tests and for the tools', async () => {
  const tools = ['diagnostics', 'preview-api', 'bench', 'map-walk'].flatMap(name => ['--cfg', `feature="${name}"`]), module = levels;
  assert.deepEqual(await Promise.all([compile({}, wasm), compile({}, '--test'), compile({module, page: CORE}, wasm), compile({module, page: GAME}, wasm),
    compile({module, page: GAME}, wasm, ...tools), compile({module, page: CORE}, '--test')]), [[], [], [], [], [], []]);
});

test('the build hands the core and the level module nothing of the game', () => {
  assert.match(games, /^pub const HEALTH: /m);
  assert.equal(sound.trim(), 'pub const CUE_RATE: usize = 32000; // samples of a sound effect per second');
  assert.match(building, /^pub const MAX_VERTICES: /m);
  for (const text of [shared, building, level(GAME), level(CORE)])
    assert.doesNotMatch(text, /\b(CUE\w*|ENTITIES|ENEM\w+|WALKER\w*|ISLAND\w*|EXIT|LOCK|HACK\w*|HEALTH|SHIELD\w*|WEAPON\w*|GUN_\w+)\b/);
});

test('the compiler finds a file of the core or the level module that uses what it may not', async () => {
  const add = (file, code) => compile({module: {...levels, [file]: levels[file] + code}, page: GAME}, wasm);
  const inCore = (file, code) => compile({core: {...core, [file]: core[file] + code}}, wasm);
  const [named, method, value, module, rate, ray, lamps] = await Promise.all([
    add('scatter.rs', '\nfn f() -> usize { crate::enemy::MAX }\n'),
    // gameplay.rs gives the module's Player this method.
    add('movement.rs', '\nfn f(p: &Player) -> bool { p.touches_pickup([0.; 3]) }\n'),
    add('clock.rs', '\nfn f() -> usize { super::layout::HACK_ROWS }\n'),
    add('clock.rs', '\nfn f() -> usize { super::synth::count() }\n'),
    add('clock.rs', '\nfn f() -> usize { super::layout::CUE_RATE }\n'),
    inCore('geometry.rs', '\nfn f() -> usize { super::ray::GROUPS }\n'),
    inCore('camera.rs', '\nfn f() -> usize { super::layout::PTR_LAMPS }\n'),
  ]);
  assert.match(named.join('\n'), /cannot find.*`enemy`|unresolved.*`enemy`/);
  assert.match(method.join('\n'), /no method named `touches_pickup`/);
  assert.match(value.join('\n'), /cannot find.*`HACK_ROWS`/);
  assert.match(module.join('\n'), /cannot find.*`synth`|unresolved.*`synth`/);
  assert.match(rate.join('\n'), /cannot find.*`CUE_RATE`/);
  assert.match(ray.join('\n'), /cannot find.*`ray`|unresolved.*`ray`/);
  assert.match(lamps.join('\n'), /cannot find.*`PTR_LAMPS`/);
});

// The files that each page without the game is made of (docs/development.md#what-each-page-needs).
// Both take the tools, the core and its shared values.
const TOOLS = ['.cargo', 'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'package.json', 'build.rs',
  ...['build', 'budget', 'glsl', 'glsl-min', 'layout', 'wasm'].map(name => `tools/${name}.mjs`)];
// The map compiler knows every object that a map can hold, so the types of the game's come
// along (entity.rs, mesh.rs). They run in the build only.
const MAPS = ['rooms.rs', 'recipes/src', 'tools/compile-materials.mjs', 'tools/operators.mjs',
  ...['build_cache', 'entity', 'graph', 'lamps', 'maps', 'mesh', 'mesh_source', 'music_source', 'validate'].map(name => `src/${name}.rs`)];
const PAGES = {
  minimal: {values: shared, files: [...TOOLS, 'src/core', 'src/minimal']},
  core: {values: shared + "// The level module's.\n" + building,
    files: [...TOOLS, ...MAPS, 'src/core', 'src/modules/level', 'src/core_page.rs', 'src/core.js', 'assets/core-page', 'assets/materials']},
};

// Copies the files of a page alone to a new folder, never touching the checkout. `build`
// builds it there and returns the errors, and `out` lists what the build script wrote.
function alone(t, page) {
  const dir = mkdtempSync(join(tmpdir(), page + '-')), {values, files} = PAGES[page];
  t.after(() => rmSync(dir, {recursive: true}));
  for (const path of files) cpSync(root + path, join(dir, path), {recursive: true});
  writeFileSync(join(dir, 'src/layout.rs'), values);
  symlinkSync(root + 'node_modules', join(dir, 'node_modules'));
  const env = {...process.env, CORE: '', MINIMAL: '', [page.toUpperCase()]: '1'};
  const release = join(dir, 'target', page, 'wasm32-unknown-unknown/release/build');
  return {
    dir,
    build: () => new Promise(done => execFile(process.execPath, ['tools/build.mjs'], {cwd: dir, env}, (error, _, stderr) => done(error ? stderr || String(error) : ''))),
    out: () => readdirSync(release).map(name => join(release, name, 'out')).filter(existsSync).flatMap(path => readdirSync(path)).sort(),
  };
}

// Adds `code` to a file of the folder and says what the build has against it.
async function adding({dir, build}, file, code) {
  const path = join(dir, file), text = readFileSync(path, 'utf8');
  writeFileSync(path, text + code);
  try {
    return await build();
  } finally {
    writeFileSync(path, text);
  }
}
const built = page => readFileSync(`${root}dist/${page}/index.html`);

// The same bytes with and without the other files: a page pays nothing for a module it does
// not take, such as audio, nor for the game.
test('each page without the game builds from its own files alone, to the same bytes', {concurrency: true}, async t => {
  await Promise.all([
    t.test('the minimal page has no module', async t => {
      const page = alone(t, 'minimal');
      assert.ok(!existsSync(join(page.dir, 'src/modules')) && !existsSync(join(page.dir, 'assets')));
      assert.equal(await page.build(), '');
      assert.ok(readFileSync(join(page.dir, 'dist/minimal/index.html')).equals(built('minimal')));
      assert.deepEqual(page.out(), ['layout.rs']);
      assert.match(await adding(page, 'src/minimal/page.rs', '\n#[path = "../modules/level/clock.rs"]\nmod clock;\n'), /couldn't read `src\/minimal\/\.\.\/modules\/level\/clock\.rs`/);
      assert.match(await adding(page, 'src/minimal/page.rs', '\nconst LAMPS: usize = layout::PTR_LAMPS;\n'), /cannot find .*`PTR_LAMPS`/);
      assert.match(await adding(page, 'src/minimal/page.js', "\nimport '../modules/audio/voices.js';\n"), /Could not resolve "\.\.\/modules\/audio\/voices\.js"/);
      assert.match(await adding(page, 'src/minimal/flat.frag', '\n#include ../modules/level/shaders/tone.glsl\n'), /ENOENT.*modules\/level\/shaders\/tone\.glsl/);
      assert.equal(await page.build(), '', 'as it was');
    }),
    t.test('the core page has the level module, without the game and audio', async t => {
      const page = alone(t, 'core');
      assert.deepEqual(readdirSync(join(page.dir, 'src/modules')), ['level']);
      assert.deepEqual(readdirSync(join(page.dir, 'assets')).sort(), ['core-page', 'materials']);
      assert.equal(await page.build(), '');
      assert.ok(readFileSync(join(page.dir, 'dist/core/index.html')).equals(built('core')));
      assert.deepEqual(page.out().filter(file => /^(cues|plants|rooms|styles|tracks|weapon)/.test(file)), []);
      assert.match(await adding(page, 'src/core_page.rs', '\nmod enemy;\n'), /file not found for module `enemy`/);
      assert.match(await adding(page, 'src/core_page.rs', '\ninclude!(concat!(env!("OUT_DIR"), "/cues.rs"));\n'), /couldn't read .*cues\.rs/);
      assert.match(await adding(page, 'src/core.js', "\nimport './modules/audio/voices.js';\n"), /Could not resolve "\.\/modules\/audio\/voices\.js"/);
      assert.match(await adding(page, 'src/modules/level/shaders/room.frag', '\n#include ../../../shaders/slots/sky.glsl\n'), /ENOENT.*shaders\/slots\/sky\.glsl/);
    }),
  ]);
});
