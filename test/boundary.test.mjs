// The core never names a module or the game (#339, ADR-0109, ADR-0111): nothing in
// src/core/ uses code outside it. A module may use the core, but nothing of the game.
// The compiler checks the Rust, as src/core/ must build alone, and so must a module with
// the parts of the core it uses (test/voices.test.mjs for audio). The rest
// is in the text: files a module or shader pulls in, imports in JS, the game's switches,
// the shared values that are the game's, and its things by name, comments included.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, execFileSync, spawnSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, posix} from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const folder = path => Object.fromEntries(readdirSync(root + path, {recursive: true}).filter(file => /\.\w+$/.test(file)).sort()
    .map(file => [file, readFileSync(root + path + file, 'utf8')]));
const core = folder('src/core/'), audio = folder('src/modules/audio/');
// What the build may hand to the core: generated for every page, in OUT_DIR. Of the
// shared values the core has those above the line that starts the audio module's, and
// of the level what is in level.rs.
const GENERATED = ['/materials.bin', '/layout.rs', '/level.rs'];
const [shared, sound, games] = readFileSync(root + 'src/layout.rs', 'utf8').split(/^\/\/ The (?:audio module|game)'s\.\n/m);
const level = page => readFileSync(root + page + 'level.rs', 'utf8');
// Pulled in by movement.rs with include!, so it is no module of its own.
const INCLUDED = ['limits.rs'];

// The shared values of src/layout.rs that are the game's or a module's, for JS and GLSL.
const values = text => new RegExp(`\\b(${[...text.matchAll(/^pub const (\w+):/gm)].map(([, name]) => name).join('|')})\\b`);
const GAMES = values(games), MODULES = values(sound);
const THINGS = /\b(guns?|weapons?|bolts?|islands?|reflections|suits?|daylight|plasma|enemy|enemies)\b/i;

// files: path in the folder `home` -> text. Returns what they pull in from elsewhere.
// A module may import files of the core, and has what `generated` lists of the build.
function reachesOut(files, home = 'src/core/', generated = GENERATED) {
  const mistakes = [];
  for (const [file, text] of Object.entries(files)) {
    const code = text.replace(/\/\*[^]*?\*\/|(^|\s)\/\/.*/g, '$1'), fail = what => mistakes.push(`${home}${file} ${what}`), module = home != 'src/core/';
    const inside = path => posix.join(posix.dirname(file), path) in files ||
        module && posix.join(home, posix.dirname(file), path).replace(/^src\/core\//, '') in core;
    if (!file.startsWith('tests/') && THINGS.test(text)) fail(`speaks of the ${THINGS.exec(text)[1]}`);
    if (!file.endsWith('.rs') && GAMES.test(code)) fail(`reads ${GAMES.exec(code)[1]} of the game`);
    if (!module && !file.endsWith('.rs') && MODULES.test(code)) fail(`reads ${MODULES.exec(code)[1]} of a module`);
    if (file.endsWith('.rs')) {
      for (const [, path] of code.matchAll(/(?:#\[path\s*=\s*|\binclude(?:_str|_bytes)?!\s*\(\s*)"([^"]*)"/g)) if (!inside(path)) fail(`includes ${path}`);
      for (const [, path] of code.matchAll(/env!\("OUT_DIR"\),\s*"([^"]*)"/g)) if (!generated.includes(path)) fail(`includes ${path} of the build`);
      // A test takes all of the module it tests, and nothing else is a glob of the crate.
      if (/\bcrate::\*/.test(code) || !file.startsWith('tests/') && /\bsuper::\*/.test(code)) fail('imports the whole crate');
      if (/feature\s*=\s*"game"/.test(code)) fail('asks whether this is the game');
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

// Compiles the files as a crate of their own with the level of `page`, without
// generating code. Returns the errors.
async function compile(files, page, ...options) {
  const dir = mkdtempSync(join(tmpdir(), 'core-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, 'core', file)), {recursive: true});
      writeFileSync(join(dir, 'core', file), text);
    }
    const modules = Object.keys(files).filter(file => /^\w+\.rs$/.test(file) && !INCLUDED.includes(file));
    writeFileSync(join(dir, 'lib.rs'), '#![cfg_attr(not(test), no_std)]\n#![allow(warnings)]\n' +
        modules.map(file => `#[path = "core/${file}"]\nmod ${file.slice(0, -3)};\n`).join(''));
    execFileSync(process.execPath, ['tools/compile-materials.mjs', dir], {cwd: root});
    writeFileSync(join(dir, 'layout.rs'), shared);
    writeFileSync(join(dir, 'level.rs'), level(page));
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
  assert.ok('math.rs' in core && 'refine.js' in core && 'renderer.js' in core && 'shaders/room.frag' in core);
  assert.deepEqual(reachesOut(core), []);
  assert.deepEqual(reachesOut({
    'a.rs': '// include!("../x.rs")\nuse crate::*;\n#[path = "tests/a.rs"]\nmod tests;\n#[path = "../enemy.rs"]\nmod enemy;\ninclude!("b.rs");\n' +
        'include!(concat!(env!("OUT_DIR"), "/rules.rs"));\nstatic M: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/materials.bin"));',
    'b.rs': 'use super::*;\nconst GAME: bool = cfg!(feature = "game");',
    'c.js': "import {a} from './d.js';\nimport {weapons} from '../weapons.js';\nimport('../hud.js');\nimport '../modules/audio/voices.js';\nif (FULL) a(F[HIT_X], CUE_RATE);",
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
    'src/core/d.js speaks of the gun',
    'src/core/shaders/a.frag includes ../../shaders/sun.glsl',
    'src/core/shaders/b.glsl asks for daylight or reflections',
  ]);
});

test('the audio module uses the core and nothing of the game', () => {
  const check = files => reachesOut(files, 'src/modules/audio/', ['/cues.rs']);
  assert.deepEqual(Object.keys(audio), ['cues.js', 'synth.rs', 'voices.js']);
  assert.deepEqual(check(audio), []);
  assert.deepEqual(check({
    'a.js': "import {pack} from '../../core/render.js';\nimport {cues} from '../../sound-cues.js';\nimport fs from 'node:fs';\nf(CUE_RATE, MUSIC_RATE);",
    'b.rs': 'include!(concat!(env!("OUT_DIR"), "/cues.rs"));\ninclude!(concat!(env!("OUT_DIR"), "/rules.rs"));\nuse crate::*;',
  }), [
    'src/modules/audio/a.js reads MUSIC_RATE of the game',
    'src/modules/audio/a.js imports ../../sound-cues.js',
    'src/modules/audio/a.js imports node:fs',
    'src/modules/audio/b.rs includes /rules.rs of the build',
    'src/modules/audio/b.rs imports the whole crate',
  ]);
});

test('the core page\'s Rust is src/core/ and one file, and nothing asks which page it is', () => {
  const page = readFileSync(root + 'src/core_page.rs', 'utf8').replace(/\/\/.*/g, '');
  const modules = [...page.matchAll(/^mod (\w+);/gm)].map(([, name]) => name);
  assert.ok(modules.length > 10);
  assert.deepEqual([...page.matchAll(/#\[path = "core\/(\w+)\.rs"\]\nmod \1;/g)].map(([, name]) => name), modules);
  assert.doesNotMatch(page, /\binclude(_str|_bytes)?!/);
  assert.deepEqual(modules.filter(name => !(name + '.rs' in core)), []);
  // The switches from before each page had a root of its own.
  for (const file of readdirSync(root + 'src', {recursive: true}).filter(file => /\.(rs|js)$/.test(file)))
    assert.doesNotMatch(readFileSync(root + 'src/' + file, 'utf8'), /\bGAME\b|feature\s*=\s*"game"/, file);
  assert.doesNotMatch(readFileSync(root + 'Cargo.toml', 'utf8'), /^(game|default)\s*=/m);
});

test('every slot in the core\'s shaders has one file of the game, and no file is left over', () => {
  const slots = Object.entries(core).filter(([file]) => file.startsWith('shaders/')).flatMap(([, text]) => [...text.matchAll(/^#slot (\S+)/gm)].map(([, name]) => name + '.glsl'));
  assert.deepEqual(slots.sort(), readdirSync(root + 'src/shaders/slots').sort());
});

test('src/core/ compiles alone, for both pages, with its tests and for the tools', async () => {
  const tools = ['diagnostics', 'preview-api', 'bench', 'map-walk'].flatMap(name => ['--cfg', `feature="${name}"`]);
  assert.deepEqual(await Promise.all([compile(core, CORE, wasm), compile(core, GAME, wasm), compile(core, GAME, wasm, ...tools), compile(core, CORE, '--test')]),
    [[], [], [], []]);
});

test('the build hands the core nothing of the game', () => {
  assert.match(games, /^pub const HEALTH: /m);
  assert.equal(sound.trim(), 'pub const CUE_RATE: usize = 32000; // samples of a sound effect per second');
  for (const text of [shared, level(GAME), level(CORE)])
    assert.doesNotMatch(text, /\b(CUE\w*|ENTITIES|ENEM\w+|WALKER\w*|ISLAND\w*|EXIT|LOCK|HACK\w*|HEALTH|SHIELD\w*|WEAPON\w*|GUN_\w+)\b/);
});

test('the compiler finds a core file that uses the game or a module', async () => {
  const add = (file, code) => compile({...core, [file]: core[file] + code}, GAME, wasm);
  const [named, method, value, module, rate] = await Promise.all([
    add('scatter.rs', '\nfn f() -> usize { crate::enemy::MAX }\n'),
    // gameplay.rs gives the core's Player this method.
    add('movement.rs', '\nfn f(p: &Player) -> bool { p.touches_pickup([0.; 3]) }\n'),
    add('clock.rs', '\nfn f() -> usize { super::layout::HACK_ROWS }\n'),
    add('clock.rs', '\nfn f() -> usize { super::synth::count() }\n'),
    add('clock.rs', '\nfn f() -> usize { super::layout::CUE_RATE }\n'),
  ]);
  assert.match(named.join('\n'), /cannot find.*`enemy`|unresolved.*`enemy`/);
  assert.match(method.join('\n'), /no method named `touches_pickup`/);
  assert.match(value.join('\n'), /cannot find.*`HACK_ROWS`/);
  assert.match(module.join('\n'), /cannot find.*`synth`|unresolved.*`synth`/);
  assert.match(rate.join('\n'), /cannot find.*`CUE_RATE`/);
});

// ADR-0111: a page that does not ask for a module builds without the module's files, and
// pays no byte for them where they are.
test('the core page is the same without the files of the audio module and the game\'s sounds', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'silent-'));
  t.after(() => rmSync(dir, {recursive: true}));
  const audio = ['src/modules', 'src/audio.js', 'src/sound-cues.js', 'assets/sounds', 'tools/compile-cues.mjs', 'tools/fit'];
  assert.deepEqual(audio.filter((path) => !existsSync(root + path)), [], 'moved, so update this list');
  for (const path of ['.cargo', 'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'package.json', 'build.rs', 'rooms.rs', 'recipes', 'src', 'assets', 'tools'])
    cpSync(root + path, join(dir, path), {recursive: true, filter: (from) => !audio.includes(from.slice(root.length))});
  assert.ok(audio.every((path) => !existsSync(join(dir, path))));
  symlinkSync(root + 'node_modules', join(dir, 'node_modules'));
  const {status, stderr} = spawnSync(process.execPath, ['tools/build.mjs'], {cwd: dir, env: {...process.env, CORE: '1'}, encoding: 'utf8'});
  assert.equal(status, 0, stderr);
  assert.ok(readFileSync(join(dir, 'dist/core/index.html')).equals(readFileSync(root + 'dist/core/index.html')), 'the same bytes');
});
