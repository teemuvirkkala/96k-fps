// The core never names a module or an application (#339, ADR-0109, ADR-0111): nothing in
// src/core/ uses code outside it. A module may use the core and the modules that
// tools/modules.mjs says it needs (#380, ADR-0114), but nothing of an application. The compiler
// checks the Rust: src/core/ must build alone, and so must each module with only those. The rest
// is in the text: files a module or shader pulls in, imports in JS, the game's switches,
// the shared values that are the game's, and its things by name, comments included. At the
// end each page without the game is built from its own files alone (#361).
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, posix} from 'node:path';
import {NEEDS, withNeeds} from '../tools/modules.mjs';

const root = new URL('..', import.meta.url).pathname;
const folder = path => Object.fromEntries(readdirSync(root + path, {recursive: true}).filter(file => /\.\w+$/.test(file)).sort()
    .map(file => [file, readFileSync(root + path + file, 'utf8')]));
const core = folder('src/core/'), minimal = folder('src/applications/minimal/'), walkable = folder('src/applications/walkable/'), interior = folder('src/applications/interior/');
const modules = Object.fromEntries(Object.keys(NEEDS).map(name => [name, folder(`src/modules/${name}/`)]));
// The shared values of each owner, apart in src/layout.rs, and the constants of a page's
// level that the build hands to the environment module.
const [shared, ...sections] = readFileSync(root + 'src/layout.rs', 'utf8').split(/^\/\/ The (.+)'s\.\n/m);
const owned = Object.fromEntries(Array.from({length: sections.length / 2}, (_, i) => [sections[2 * i].replace(/ module$/, ''), sections[2 * i + 1]]));
const {game: games, ...building} = owned, level = page => readFileSync(root + page + 'level.rs', 'utf8');
// Pulled in by collision.rs with include!, so it is no module of its own.
const INCLUDED = ['limits.rs'];

const values = text => [...text.matchAll(/^pub const (\w+):/gm)].map(([, name]) => name);
const THINGS = /\b(guns?|weapons?|bolts?|islands?|reflections|suits?|daylight|plasma|enemy|enemies)\b/i;
// What the build may hand to each module in OUT_DIR, besides the shared values.
const GENERATED = {'src/core/': ['/layout.rs'], 'src/modules/environment/': ['/level.rs'], 'src/modules/materials/': ['/materials.bin'], 'src/modules/audio/': ['/cues.rs']};

// files: path in the folder `home` -> text. Returns what they pull in from elsewhere.
// All but the core itself may use files of the core and of the modules in `needs`, and an
// application its own shared values.
function reachesOut(files, home = 'src/core/', needs = []) {
  const mistakes = [], generated = GENERATED[home] ?? [], own = [/^src\/modules\/(\w+)/.exec(home)?.[1], home.replace(/^src\/applications\/(\w+)\/$/, '$1 page'), ...needs];
  for (const [file, text] of Object.entries(files)) {
    const code = text.replace(/\/\*[^]*?\*\/|(^|\s)\/\/.*/g, '$1'), fail = what => mistakes.push(`${home}${file} ${what}`);
    const inside = path => {
      if (posix.join(posix.dirname(file), path) in files) return true;
      const at = posix.join(home, posix.dirname(file), path);
      return at.startsWith('src/core/') && at.slice(9) in core || needs.some(name => at.startsWith(`src/modules/${name}/`) && at.slice(`src/modules/${name}/`.length) in modules[name]);
    };
    // The interior page has reflections of its own, and an option for them.
    const thing = THINGS.exec(home == 'src/applications/interior/' ? text.replace(/\breflections\b/gi, '') : text);
    if (!file.startsWith('tests/') && thing) fail(`speaks of the ${thing[1]}`);
    if (!home.startsWith('src/applications/') && /\bapplications\//.test(text)) fail('names an application');
    if (!file.endsWith('.rs')) for (const [owner, constants] of Object.entries(owned)) if (!own.includes(owner))
      for (const name of values(constants)) if (new RegExp(`\\b${name}\\b`).test(code)) fail(`reads ${name} of ${owner == 'game' ? 'the game' : owner.endsWith(' page') ? 'the ' + owner : 'module ' + owner}`);
    if (file.endsWith('.rs')) {
      for (const [, path] of code.matchAll(/(?:#\[path\s*=\s*|\binclude(?:_str|_bytes)?!\s*\(\s*)"([^"]*)"/g)) if (!inside(path)) fail(`includes ${path}`);
      for (const [, path] of code.matchAll(/env!\("OUT_DIR"\),\s*"([^"]*)"/g)) if (!generated.includes(path)) fail(`includes ${path} of the build`);
      // A test takes all of the module it tests, and nothing else is a glob of the crate.
      if (/\bcrate::\*/.test(code) || !file.startsWith('tests/') && /\bsuper::\*/.test(code)) fail('imports the whole crate');
      if (/feature\s*=\s*"(game|bare)"/.test(code)) fail('asks whether this is the game');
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
const checked = (name, files = modules[name]) => reachesOut(files, `src/modules/${name}/`, withNeeds([name]).slice(0, -1));

// Compiles the files as a crate of their own, without generating code: the core, and with
// `use`, modules by name -> files, those on it, for the level of `page`. Returns the errors.
async function compile({core: files = core, use = {}, page}, ...options) {
  const dir = mkdtempSync(join(tmpdir(), 'core-'));
  try {
    const homes = Object.entries({core: files, ...Object.fromEntries(Object.entries(use).map(([name, texts]) => ['modules/' + name, texts]))});
    const paths = homes.flatMap(([home, texts]) => Object.entries(texts).map(([file, text]) => [posix.join(home, file), text]));
    for (const [path, text] of paths) {
      mkdirSync(dirname(join(dir, path)), {recursive: true});
      writeFileSync(join(dir, path), text);
    }
    const roots = paths.map(([path]) => path).filter(path => /^(core|modules\/\w+)\/\w+\.rs$/.test(path) && !INCLUDED.includes(posix.basename(path)));
    writeFileSync(join(dir, 'lib.rs'), '#![cfg_attr(not(test), no_std)]\n#![allow(warnings)]\n' +
        roots.map(path => `#[path = "${path}"]\nmod ${posix.basename(path, '.rs')};\n`).join(''));
    writeFileSync(join(dir, 'layout.rs'), shared + Object.keys(use).map(name => owned[name] ?? '').join(''));
    if (use.materials) execFileSync(process.execPath, ['tools/compile-materials.mjs', dir], {cwd: root});
    if (use.environment) writeFileSync(join(dir, 'level.rs'), level(page));
    if (use.audio) execFileSync(process.execPath, ['tools/compile-cues.mjs', dir], {cwd: root});
    // rustc runs in the repository, which pins its version.
    return await new Promise(done => execFile('rustc', ['--crate-name=core_alone', '--crate-type=lib', '--edition=2024', '--emit=metadata',
      '--out-dir', dir, ...options, join(dir, 'lib.rs')], {cwd: root, env: {...process.env, OUT_DIR: dir}}, (error, _, stderr) =>
      done(error ? stderr.match(/^error.*/gm) ?? [String(error)] : [])));
  } finally {
    rmSync(dir, {recursive: true});
  }
}
// The files of a module and of all that it needs, and of no other.
const using = (...names) => Object.fromEntries(withNeeds(names).map(name => [name, modules[name]]));
const wasm = '--target=wasm32-unknown-unknown', GAME = 'target/', CORE = 'target/core/';

test('the core includes, imports and asks for nothing outside src/core/', () => {
  assert.deepEqual(Object.keys(core), ['camera.rs', 'depth.frag', 'geometry.rs', 'layout.rs', 'math.rs', 'render.js', 'tests/geometry.rs', 'tests/math.rs']);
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
    'src/core/c.js reads CUE_RATE of module audio',
    'src/core/c.js reads HIT_X of the game',
    'src/core/c.js imports ../weapons.js',
    'src/core/c.js imports ../hud.js',
    'src/core/c.js imports ../modules/audio/voices.js',
    'src/core/c.js asks whether this is the game',
    'src/core/e.js reads PTR_LAMPS of module lighting',
    'src/core/d.js speaks of the gun',
    'src/core/shaders/a.frag includes ../../shaders/sun.glsl',
    'src/core/shaders/b.glsl asks for daylight or reflections',
  ]);
});

test('each module uses the core and the modules it declares, and nothing of an application', () => {
  assert.deepEqual(readdirSync(root + 'src/modules').sort(), Object.keys(NEEDS).sort(), 'every folder has its line in tools/modules.mjs');
  for (const name of Object.keys(NEEDS)) assert.deepEqual(checked(name), []);
  assert.ok('state.rs' in modules.level && 'renderer.js' in modules.level && 'refine.js' in modules.materials);
  assert.deepEqual(Object.keys(modules.audio), ['cues.js', 'synth.rs', 'voices.js']);
  assert.deepEqual(checked('level', {
    'a.js': "import {start} from '../../core/render.js';\nimport '../materials/refine.js';\nimport {createVoices} from '../audio/voices.js';\nimport {createPost} from '../post/post.js';\n" +
        "import {hud} from '../../applications/game/hud.js';\nf(PTR_LAMPS, PTR_ALBEDO, CUE_RATE);",
    'b.rs': 'include!(concat!(env!("OUT_DIR"), "/level.rs"));\ninclude!(concat!(env!("OUT_DIR"), "/cues.rs"));',
    'c.frag': '#include ../lighting/light.glsl\n#include ../../applications/game/shaders/slots/sky.glsl',
  }), [
    'src/modules/level/a.js names an application',
    'src/modules/level/a.js reads CUE_RATE of module audio',
    'src/modules/level/a.js imports ../audio/voices.js',
    'src/modules/level/a.js imports ../post/post.js',
    'src/modules/level/a.js imports ../../applications/game/hud.js',
    'src/modules/level/b.rs includes /level.rs of the build',
    'src/modules/level/b.rs includes /cues.rs of the build',
    'src/modules/level/c.frag names an application',
    'src/modules/level/c.frag includes ../../applications/game/shaders/slots/sky.glsl',
  ]);
  assert.deepEqual(checked('audio', {
    'a.js': "import {pack} from '../../core/render.js';\nimport {cues} from '../../sound-cues.js';\nimport fs from 'node:fs';\nf(CUE_RATE, MUSIC_RATE);",
    'c.js': "import {still} from '../level/scene.js';\nf(PTR_LAMPS);",
    'b.rs': 'include!(concat!(env!("OUT_DIR"), "/cues.rs"));\ninclude!(concat!(env!("OUT_DIR"), "/rules.rs"));\nuse crate::*;',
  }), [
    'src/modules/audio/a.js reads MUSIC_RATE of the game',
    'src/modules/audio/a.js imports ../../sound-cues.js',
    'src/modules/audio/a.js imports node:fs',
    'src/modules/audio/c.js reads PTR_LAMPS of module lighting',
    'src/modules/audio/c.js imports ../level/scene.js',
    'src/modules/audio/b.rs includes /rules.rs of the build',
    'src/modules/audio/b.rs imports the whole crate',
  ]);
});

test('modules that need each other are refused, and so is a module that does not exist', () => {
  assert.deepEqual(withNeeds(['movement']), ['collision', 'movement']);
  assert.deepEqual(withNeeds(Object.keys(NEEDS)).toSorted(), Object.keys(NEEDS).toSorted());
  assert.throws(() => withNeeds(['a'], {a: ['b'], b: ['c'], c: ['b']}), /^Error: Modules need each other: b -> c -> b$/);
  assert.throws(() => withNeeds(['a'], {a: ['a']}), /Modules need each other: a -> a/);
  assert.throws(() => withNeeds(['level', 'rain']), /^Error: No module is named rain$/);
  assert.throws(() => withNeeds(['a'], {a: ['rain']}), /No module is named rain, which a needs/);
});

test('the minimal page uses the core and no module', () => {
  const check = files => reachesOut(files, 'src/applications/minimal/');
  assert.deepEqual(Object.keys(minimal), ['flat.frag', 'flat.vert', 'page.js', 'page.rs', 'scene.rs']);
  assert.deepEqual(check(minimal), []);
  assert.deepEqual(check({
    'page.js': "import {start} from '../../core/render.js';\nimport {still} from '../../modules/level/scene.js';\nf(MAX_VERTICES);",
    'page.rs': '#[path = "../../core/math.rs"]\nmod math;\n#[path = "../../modules/level/ray.rs"]\nmod ray;',
  }), [
    'src/applications/minimal/page.js reads MAX_VERTICES of module level',
    'src/applications/minimal/page.js imports ../../modules/level/scene.js',
    'src/applications/minimal/page.rs includes ../../modules/level/ray.rs',
  ]);
});

test('the walkable page uses the core and the modules it names, and nothing of a level', () => {
  const check = files => reachesOut(files, 'src/applications/walkable/', withNeeds(WALKABLE_MODULES));
  assert.deepEqual(Object.keys(walkable), ['page.js', 'page.rs', 'scene.rs', 'walkable.frag', 'walkable.vert']);
  assert.deepEqual(check(walkable), []);
  // The movement and the collision are the modules' own: no page has a copy.
  for (const [name, code] of [['movement', /fn stride\(/], ['collision', /fn (slide|probe|overlaps)\(/]]) {
    assert.match(modules[name][name + '.rs'], code);
    for (const files of [walkable, folder('src/applications/core/'), folder('src/applications/game/'), modules.level])
      for (const [file, text] of Object.entries(files)) if (!file.startsWith('tests/')) assert.doesNotMatch(text, code, file);
  }
  assert.deepEqual(check({
    'page.js': "import {createPost} from '../../modules/post/post.js';\nimport {createRenderer} from '../../modules/level/renderer.js';\nimport '../../modules/input/walk.js';\nf(MAX_VERTICES);",
    'page.rs': '#[path = "../../modules/movement/clock.rs"]\nmod clock;\n#[path = "../../modules/animation/door.rs"]\nmod door;',
  }), [
    'src/applications/walkable/page.js reads MAX_VERTICES of module level',
    'src/applications/walkable/page.js imports ../../modules/post/post.js',
    'src/applications/walkable/page.js imports ../../modules/level/renderer.js',
    'src/applications/walkable/page.rs includes ../../modules/animation/door.rs',
  ]);
});

test('the interior page uses the core and the modules it names, and its shared values are its own', () => {
  const check = files => reachesOut(files, 'src/applications/interior/', withNeeds(INTERIOR_MODULES));
  assert.deepEqual(Object.keys(interior), ['CHANGELOG.md', 'README.md', 'air.rs', 'boat.rs', 'charts.rs', 'cloth.rs', 'clouds.frag', 'clouds.glsl', 'clouds.js', 'dial.rs', 'dimmer.rs', 'disco.rs', 'drape.rs', 'eye.rs', 'fade.frag', 'glass.rs', 'hand.js', 'interior.frag', 'interior.vert', 'lens.frag', 'lens.js', 'light.rs', 'lightning.rs', 'menu.js', 'outside.frag', 'outside.glsl', 'outside.js', 'outside.rs', 'outside.vert', 'page.js', 'page.rs', 'paint.rs', 'panel.rs', 'puzzle.rs', 'rays.js', 'scene.rs', 'shore.rs', 'sight.rs', 'sky.glsl', 'star.rs', 'stats.js', 'story.rs', 'switch.rs', 'weather.rs']);
  assert.deepEqual(check(interior), []);
  assert.deepEqual(check({
    'page.js': "import '../../modules/post/post.js';\nimport '../../modules/shadows/shadows.js';\nimport '../walkable/page.js';\nf(PTR_LIT, MAX_VERTICES);",
    'page.rs': '#[path = "../../modules/movement/clock.rs"]\nmod clock;\n#[path = "../../modules/level/ray.rs"]\nmod ray;',
    'menu.js': "'Reflections and weapons'",
  }), [
    'src/applications/interior/page.js reads MAX_VERTICES of module level',
    'src/applications/interior/page.js imports ../../modules/shadows/shadows.js',
    'src/applications/interior/page.js imports ../walkable/page.js',
    'src/applications/interior/page.rs includes ../../modules/level/ray.rs',
    'src/applications/interior/menu.js speaks of the weapons',
  ]);
  // No other page and no module reads them.
  assert.deepEqual(reachesOut({'page.js': 'f(PTR_LIT);'}, 'src/applications/walkable/'), ['src/applications/walkable/page.js reads PTR_LIT of the interior page']);
});

test('the core page\'s Rust is src/core/, the level module with what it needs and one file, and nothing asks which page it is', () => {
  const page = readFileSync(root + 'src/applications/core/page.rs', 'utf8').replace(/\/\/.*/g, '');
  const files = [...page.matchAll(/^mod (\w+);/gm)].map(([, name]) => name);
  const found = [...page.matchAll(/#\[path = "\.\.\/\.\.\/((?:core|modules\/\w+)\/(\w+))\.rs"\]\nmod \2;/g)];
  assert.deepEqual(found.map(([, , name]) => name), files);
  // All of the Rust of those modules, and of no other.
  const rust = texts => Object.keys(texts).filter(file => /^\w+\.rs$/.test(file) && !INCLUDED.includes(file));
  assert.deepEqual(found.map(([, path]) => path + '.rs').sort(),
    Object.entries({core, ...using('level')}).flatMap(([name, texts]) => rust(texts).map(file => (name == 'core' ? 'core/' : `modules/${name}/`) + file)).sort());
  assert.doesNotMatch(page, /\binclude(_str|_bytes)?!/);
  // The switches from before each page had a root of its own.
  for (const file of readdirSync(root + 'src', {recursive: true}).filter(file => /\.(rs|js)$/.test(file)))
    assert.doesNotMatch(readFileSync(root + 'src/' + file, 'utf8'), /\bGAME\b|feature\s*=\s*"game"/, file);
  assert.doesNotMatch(readFileSync(root + 'Cargo.toml', 'utf8'), /^(game|default)\s*=/m);
});

test('every slot in the modules\' shaders has one file of the game, and no file is left over', () => {
  const slots = Object.values(modules).flatMap(Object.values).flatMap(text => [...text.matchAll(/^#slot (\S+)/gm)].map(([, name]) => name + '.glsl'));
  assert.deepEqual(slots.sort(), readdirSync(root + 'src/applications/game/shaders/slots').sort());
});

test('src/core/ compiles alone, and each module with only what it needs, with its tests and for the tools', async () => {
  const tools = ['diagnostics', 'preview-api', 'bench', 'map-walk'].flatMap(name => ['--cfg', `feature="${name}"`]);
  const rust = Object.keys(NEEDS).filter(name => Object.keys(modules[name]).some(file => file.endsWith('.rs')));
  // Collision works without anything that moves.
  assert.deepEqual(withNeeds(['collision']), ['collision']);
  const cases = [[{}, wasm], [{}, '--test'], ...rust.map(name => [{use: using(name), page: GAME}, wasm]), [{use: using('level'), page: CORE}, wasm],
    [{use: using('level'), page: GAME}, wasm, ...tools], ...['collision', 'level'].map(name => [{use: using(name), page: CORE}, '--test'])];
  assert.deepEqual(await Promise.all(cases.map(args => compile(...args))), cases.map(() => []));
});

test('the build hands the core and the modules nothing of the game', () => {
  assert.match(games, /^pub const HEALTH: /m);
  assert.equal(building.audio.trim(), 'pub const CUE_RATE: usize = 32000; // samples of a sound effect per second');
  assert.match(building.level, /^pub const MAX_VERTICES: /m);
  for (const text of [shared, building.materials, building.lighting, building.level, level(GAME), level(CORE)])
    assert.doesNotMatch(text, /\b(CUE\w*|ENTITIES|ENEM\w+|WALKER\w*|ISLAND\w*|EXIT|LOCK|HACK\w*|HEALTH|SHIELD\w*|WEAPON\w*|GUN_\w+)\b/);
});

test('the compiler finds a file of the core or a module that uses what it may not', async () => {
  const add = (name, file, code) => compile({use: {...using(name), [name]: {...modules[name], [file]: modules[name][file] + code}}, page: GAME}, wasm);
  const inCore = (file, code) => compile({core: {...core, [file]: core[file] + code}}, wasm);
  const found = await Promise.all([
    [/cannot find.*`enemy`|unresolved.*`enemy`/, add('environment', 'scatter.rs', '\nfn f() -> usize { crate::enemy::MAX }\n')],
    // gameplay.rs gives the module's Player this method.
    [/no method named `touches_pickup`/, add('movement', 'movement.rs', '\nfn f(p: &Player) -> bool { p.touches_pickup([0.; 3]) }\n')],
    [/cannot find.*`HACK_ROWS`/, add('movement', 'clock.rs', '\nfn f() -> usize { super::layout::HACK_ROWS }\n')],
    [/cannot find.*`synth`|unresolved.*`synth`/, add('movement', 'clock.rs', '\nfn f() -> usize { super::synth::count() }\n')],
    [/cannot find.*`CUE_RATE`/, add('level', 'state.rs', '\nfn f() -> usize { super::layout::CUE_RATE }\n')],
    // Collision does without movement, and movement without a level.
    [/cannot find.*`movement`|unresolved.*`movement`/, add('collision', 'collision.rs', '\nfn f(p: &super::movement::Player) {}\n')],
    [/cannot find.*`state`|unresolved.*`state`/, add('movement', 'movement.rs', '\nfn f(s: &super::state::Core) {}\n')],
    [/cannot find.*`ray`|unresolved.*`ray`/, inCore('geometry.rs', '\nfn f() -> usize { super::ray::GROUPS }\n')],
    [/cannot find.*`PTR_LAMPS`/, inCore('camera.rs', '\nfn f() -> usize { super::layout::PTR_LAMPS }\n')],
  ].map(async ([error, errors]) => [error, (await errors).join('\n')]));
  for (const [error, errors] of found) assert.match(errors, error);
});

// The files that each page without the game is made of (docs/development.md#what-each-page-needs).
// All take the tools, the core and its shared values.
const TOOLS = ['.cargo', 'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'package.json', 'build.rs',
  ...['build', 'budget', 'deflate-page', 'detail', 'glsl', 'glsl-min', 'layout', 'modules', 'wasm'].map(name => `tools/${name}.mjs`)];
// The map compiler knows every object that a map can hold, so the types of the game's come
// along (entity.rs). They run in the build only.
const MAPS = ['rooms.rs', 'recipes/src', 'tools/compile-materials.mjs', 'tools/operators.mjs',
  ...['build_cache', 'entity', 'graph', 'lamps', 'live', 'maps', 'mesh_source', 'music_source', 'validate'].map(name => `src/${name}.rs`)];
const CORE_MODULES = ['level', 'shadows', 'post', 'input'], WALKABLE_MODULES = ['movement', 'environment', 'lighting', 'input'],
    INTERIOR_MODULES = ['movement', 'post', 'input'];
const valuesFor = names => shared + names.filter(name => name in owned).map(name => `// The ${name} module's.\n${owned[name]}`).join('');
const PAGES = {
  walkable: {values: valuesFor(withNeeds(WALKABLE_MODULES)),
    files: [...TOOLS, 'src/core', ...withNeeds(WALKABLE_MODULES).map(name => 'src/modules/' + name), 'src/applications/walkable']},
  interior: {values: `${valuesFor(withNeeds(INTERIOR_MODULES))}// The interior page's.\n${owned['interior page']}`,
    files: [...TOOLS, 'src/core', ...withNeeds(INTERIOR_MODULES).map(name => 'src/modules/' + name), 'src/applications/interior']},
  minimal: {values: shared, files: [...TOOLS, 'src/core', 'src/applications/minimal']},
  core: {values: valuesFor(withNeeds(CORE_MODULES)),
    files: [...TOOLS, ...MAPS, 'src/core', ...withNeeds(CORE_MODULES).map(name => 'src/modules/' + name), 'src/applications/core/page.rs', 'src/applications/core/page.js', 'assets/core-page', 'assets/materials']},
};

// Copies the files of a page alone to a new folder, never touching the checkout. `build`
// builds it there and returns the errors, and `out` lists what the build script wrote.
function alone(t, page) {
  const dir = mkdtempSync(join(tmpdir(), page + '-')), {values, files} = PAGES[page];
  t.after(() => rmSync(dir, {recursive: true}));
  for (const path of files) cpSync(root + path, join(dir, path), {recursive: true});
  writeFileSync(join(dir, 'src/layout.rs'), values);
  symlinkSync(root + 'node_modules', join(dir, 'node_modules'));
  const env = {...process.env, CORE: '', MINIMAL: '', WALKABLE: '', INTERIOR: '', [page.toUpperCase()]: '1'};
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
      assert.match(await adding(page, 'src/applications/minimal/page.rs', '\n#[path = "../../modules/movement/clock.rs"]\nmod clock;\n'), /couldn't read `src\/applications\/minimal\/\.\.\/\.\.\/modules\/movement\/clock\.rs`/);
      assert.match(await adding(page, 'src/applications/minimal/page.rs', '\nconst LAMPS: usize = layout::PTR_LAMPS;\n'), /cannot find .*`PTR_LAMPS`/);
      assert.match(await adding(page, 'src/applications/minimal/page.js', "\nimport '../../modules/audio/voices.js';\n"), /Could not resolve "\.\.\/\.\.\/modules\/audio\/voices\.js"/);
      assert.match(await adding(page, 'src/applications/minimal/flat.frag', '\n#include ../../modules/lighting/tone.glsl\n'), /ENOENT.*modules\/lighting\/tone\.glsl/);
      assert.equal(await page.build(), '', 'as it was');
    }),
    t.test('the walkable page has five modules and no assets', async t => {
      const page = alone(t, 'walkable');
      assert.deepEqual(readdirSync(join(page.dir, 'src/modules')).sort(), ['collision', 'environment', 'input', 'lighting', 'movement']);
      assert.deepEqual(readdirSync(join(page.dir, 'src/applications')), ['walkable']);
      assert.ok(!existsSync(join(page.dir, 'assets')));
      assert.equal(await page.build(), '');
      assert.ok(readFileSync(join(page.dir, 'dist/walkable/index.html')).equals(built('walkable')));
      assert.deepEqual(page.out(), ['layout.rs']);
      assert.match(await adding(page, 'src/applications/walkable/page.rs', '\n#[path = "../../modules/animation/door.rs"]\nmod door;\n'), /couldn't read .*animation\/door\.rs/);
      assert.match(await adding(page, 'src/applications/walkable/page.js', "\nimport '../../modules/post/post.js';\n"), /Could not resolve "\.\.\/\.\.\/modules\/post\/post\.js"/);
    }),
    t.test('the interior page has seven modules and no assets', async t => {
      const page = alone(t, 'interior');
      assert.deepEqual(readdirSync(join(page.dir, 'src/modules')).sort(), ['collision', 'environment', 'input', 'lighting', 'movement', 'post', 'targets']);
      assert.deepEqual(readdirSync(join(page.dir, 'src/applications')), ['interior']);
      assert.ok(!existsSync(join(page.dir, 'assets')));
      assert.equal(await page.build(), '');
      assert.ok(readFileSync(join(page.dir, 'dist/interior/index.html')).equals(built('interior')));
      assert.deepEqual(page.out(), ['layout.rs']);
      assert.match(await adding(page, 'src/applications/interior/page.js', "\nimport '../walkable/page.js';\n"), /Could not resolve "\.\.\/walkable\/page\.js"/);
    }),
    t.test('the core page has its modules, without the game and audio', async t => {
      const page = alone(t, 'core');
      assert.deepEqual(readdirSync(join(page.dir, 'src/modules')).sort(), withNeeds(CORE_MODULES).sort());
      assert.ok(!existsSync(join(page.dir, 'src/modules/audio')));
      assert.deepEqual(readdirSync(join(page.dir, 'assets')).sort(), ['core-page', 'materials']);
      assert.equal(await page.build(), '');
      assert.ok(readFileSync(join(page.dir, 'dist/core/index.html')).equals(built('core')));
      assert.deepEqual(page.out().filter(file => /^(cues|plants|rooms|styles|tracks|weapon)/.test(file)), []);
      assert.match(await adding(page, 'src/applications/core/page.rs', '\nmod enemy;\n'), /file not found for module `enemy`/);
      assert.match(await adding(page, 'src/applications/core/page.rs', '\ninclude!(concat!(env!("OUT_DIR"), "/cues.rs"));\n'), /couldn't read .*cues\.rs/);
      assert.match(await adding(page, 'src/applications/core/page.js', "\nimport '../../modules/audio/voices.js';\n"), /Could not resolve "\.\.\/\.\.\/modules\/audio\/voices\.js"/);
      assert.match(await adding(page, 'src/modules/level/room.frag', '\n#include ../../applications/game/shaders/slots/sky.glsl\n'), /ENOENT.*game\/shaders\/slots\/sky\.glsl/);
    }),
  ]);
});
