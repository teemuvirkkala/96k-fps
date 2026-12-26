// The core never names the game (#339, ADR-0109): nothing in src/core/ uses code
// outside it. The compiler checks the Rust, as src/core/ must build alone. The rest
// is in the text: files a module pulls in, imports in JS and the game's switches.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, posix} from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const core = Object.fromEntries(readdirSync(root + 'src/core', {recursive: true}).filter(file => /\.\w+$/.test(file)).sort()
    .map(file => [file, readFileSync(root + 'src/core/' + file, 'utf8')]));
// What the build may hand to the core: generated for every page, in OUT_DIR.
const GENERATED = ['/materials.bin'];
// Pulled in by movement.rs with include!, so it is no module of its own.
const INCLUDED = ['limits.rs'];

// files: path in src/core/ -> text. Returns what they pull in from elsewhere.
function reachesOut(files) {
  const mistakes = [];
  for (const [file, text] of Object.entries(files)) {
    const code = text.replace(/\/\*[^]*?\*\/|(^|\s)\/\/.*/g, '$1'), fail = what => mistakes.push(`src/core/${file} ${what}`);
    const inside = path => posix.join(posix.dirname(file), path) in files;
    if (file.endsWith('.rs')) {
      for (const [, path] of code.matchAll(/(?:#\[path\s*=\s*|\binclude(?:_str|_bytes)?!\s*\(\s*)"([^"]*)"/g)) if (!inside(path)) fail(`includes ${path}`);
      for (const [, path] of code.matchAll(/env!\("OUT_DIR"\),\s*"([^"]*)"/g)) if (!GENERATED.includes(path)) fail(`includes ${path} of the build`);
      // A test takes all of the module it tests, and nothing else is a glob of the crate.
      if (/\bcrate::\*/.test(code) || !file.startsWith('tests/') && /\bsuper::\*/.test(code)) fail('imports the whole crate');
      if (/feature\s*=\s*"game"/.test(code)) fail('asks whether this is the game');
    } else if (file.endsWith('.js')) {
      for (const [, path] of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]*)['"]/g)) if (!inside(path)) fail(`imports ${path}`);
      if (/\bFULL\b/.test(code)) fail('asks whether this is the game');
    }
  }
  return mistakes;
}

// Compiles the files as a crate of their own, without generating code. Returns the errors.
async function compile(files, ...options) {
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
    // rustc runs in the repository, which pins its version.
    return await new Promise(done => execFile('rustc', ['--crate-name=core_alone', '--crate-type=lib', '--edition=2024', '--emit=metadata',
      '--out-dir', dir, ...options, join(dir, 'lib.rs')], {cwd: root, env: {...process.env, OUT_DIR: dir}}, (error, _, stderr) =>
      done(error ? stderr.match(/^error.*/gm) ?? [String(error)] : [])));
  } finally {
    rmSync(dir, {recursive: true});
  }
}
const wasm = ['--target=wasm32-unknown-unknown'];

test('the core includes, imports and asks for nothing outside src/core/', () => {
  assert.ok('math.rs' in core && 'refine.js' in core);
  assert.deepEqual(reachesOut(core), []);
  assert.deepEqual(reachesOut({
    'a.rs': '// include!("../x.rs")\nuse crate::*;\n#[path = "tests/a.rs"]\nmod tests;\n#[path = "../enemy.rs"]\nmod enemy;\ninclude!("b.rs");\n' +
        'include!(concat!(env!("OUT_DIR"), "/rules.rs"));\nstatic M: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/materials.bin"));',
    'b.rs': 'use super::*;\nconst GAME: bool = cfg!(feature = "game");',
    'c.js': "import {a} from './d.js';\nimport {weapons} from '../weapons.js';\nimport('../hud.js');\nif (FULL) a();",
    'd.js': '// FULL\nexport const a = 1;',
    'tests/a.rs': 'use super::*;',
  }), [
    'src/core/a.rs includes ../enemy.rs',
    'src/core/a.rs includes /rules.rs of the build',
    'src/core/a.rs imports the whole crate',
    'src/core/b.rs imports the whole crate',
    'src/core/b.rs asks whether this is the game',
    'src/core/c.js imports ../weapons.js',
    'src/core/c.js imports ../hud.js',
    'src/core/c.js asks whether this is the game',
  ]);
});

test('src/core/ compiles alone, with its tests and for the tools', async () => {
  const tools = ['diagnostics', 'preview-api', 'bench'].flatMap(name => ['--cfg', `feature="${name}"`]);
  assert.deepEqual(await Promise.all([compile(core, ...wasm), compile(core, ...wasm, ...tools), compile(core, '--test')]), [[], [], []]);
});

test('the compiler finds a core file that uses the game', async () => {
  const add = (file, code) => compile({...core, [file]: core[file] + code}, ...wasm);
  const [named, method] = await Promise.all([
    add('scatter.rs', '\nfn f() -> usize { crate::enemy::MAX }\n'),
    // gameplay.rs gives the core's Player this method.
    add('movement.rs', '\nfn f(p: &Player) -> bool { p.touches_pickup([0.; 3]) }\n'),
  ]);
  assert.match(named.join('\n'), /cannot find.*`enemy`|unresolved.*`enemy`/);
  assert.match(method.join('\n'), /no method named `touches_pickup`/);
});
