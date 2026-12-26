// The core never names the game (#339, ADR-0109): nothing in src/core/ uses code
// outside it. The compiler checks the Rust, as src/core/ must build alone. The rest
// is in the text: files a module or shader pulls in, imports in JS, the game's switches,
// the shared values that are the game's, and its things by name, comments included.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, posix} from 'node:path';
import {compileWeapons} from '../tools/compile-weapons.mjs';

const root = new URL('..', import.meta.url).pathname;
const core = Object.fromEntries(readdirSync(root + 'src/core', {recursive: true}).filter(file => /\.\w+$/.test(file)).sort()
    .map(file => [file, readFileSync(root + 'src/core/' + file, 'utf8')]));
// What the build may hand to the core: generated for every page, in OUT_DIR. Of the
// shared values the core has those above the line that starts the game's, and of the
// level what is in level.rs.
const GENERATED = ['/materials.bin', '/cues.rs', '/layout.rs', '/level.rs'];
const [shared, games] = readFileSync(root + 'src/layout.rs', 'utf8').split("// The game's.\n");
const cues = compileWeapons()['cues.rs'];
const level = page => readFileSync(root + page + 'level.rs', 'utf8');
// Pulled in by movement.rs with include!, so it is no module of its own.
const INCLUDED = ['limits.rs'];

// The shared values of src/layout.rs that are the game's, for JS and GLSL.
const GAMES = new RegExp(`\\b(${[...games.matchAll(/^pub const (\w+):/gm)].map(([, name]) => name).join('|')})\\b`);
const THINGS = /\b(guns?|weapons?|bolts?|islands?|reflections|suits?|daylight|plasma|enemy|enemies)\b/i;

// files: path in src/core/ -> text. Returns what they pull in from elsewhere.
function reachesOut(files) {
  const mistakes = [];
  for (const [file, text] of Object.entries(files)) {
    const code = text.replace(/\/\*[^]*?\*\/|(^|\s)\/\/.*/g, '$1'), fail = what => mistakes.push(`src/core/${file} ${what}`);
    const inside = path => posix.join(posix.dirname(file), path) in files;
    if (!file.startsWith('tests/') && THINGS.test(text)) fail(`speaks of the ${THINGS.exec(text)[1]}`);
    if (!file.endsWith('.rs') && GAMES.test(code)) fail(`reads ${GAMES.exec(code)[1]} of the game`);
    if (file.endsWith('.rs')) {
      for (const [, path] of code.matchAll(/(?:#\[path\s*=\s*|\binclude(?:_str|_bytes)?!\s*\(\s*)"([^"]*)"/g)) if (!inside(path)) fail(`includes ${path}`);
      for (const [, path] of code.matchAll(/env!\("OUT_DIR"\),\s*"([^"]*)"/g)) if (!GENERATED.includes(path)) fail(`includes ${path} of the build`);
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
    writeFileSync(join(dir, 'cues.rs'), cues);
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
    'c.js': "import {a} from './d.js';\nimport {weapons} from '../weapons.js';\nimport('../hud.js');\nif (FULL) a(F[HIT_X]);",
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
    'src/core/c.js imports ../weapons.js',
    'src/core/c.js imports ../hud.js',
    'src/core/c.js asks whether this is the game',
    'src/core/d.js speaks of the gun',
    'src/core/shaders/a.frag includes ../../shaders/sun.glsl',
    'src/core/shaders/b.glsl asks for daylight or reflections',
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
  for (const text of [shared, cues, level(GAME), level(CORE)])
    assert.doesNotMatch(text, /\b(ENTITIES|ENEM\w+|WALKER\w*|ISLAND\w*|EXIT|LOCK|HACK\w*|HEALTH|SHIELD\w*|WEAPON\w*|GUN_\w+)\b/);
});

test('the compiler finds a core file that uses the game', async () => {
  const add = (file, code) => compile({...core, [file]: core[file] + code}, GAME, wasm);
  const [named, method, value] = await Promise.all([
    add('scatter.rs', '\nfn f() -> usize { crate::enemy::MAX }\n'),
    // gameplay.rs gives the core's Player this method.
    add('movement.rs', '\nfn f(p: &Player) -> bool { p.touches_pickup([0.; 3]) }\n'),
    add('clock.rs', '\nfn f() -> usize { super::layout::HACK_ROWS }\n'),
  ]);
  assert.match(named.join('\n'), /cannot find.*`enemy`|unresolved.*`enemy`/);
  assert.match(method.join('\n'), /no method named `touches_pickup`/);
  assert.match(value.join('\n'), /cannot find.*`HACK_ROWS`/);
});
