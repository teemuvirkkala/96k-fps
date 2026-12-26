// The recipe server's parts (#363, ADR-0112): an application chooses its modules of
// tools, and each needs only the files it imports. The game's own server is in
// test/mcp.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, dirname, join, posix} from 'node:path';
import {pathToFileURL} from 'node:url';
import {connect} from './mcp-client.mjs';
import {OPERATORS} from '../tools/operators.mjs';
import {previewMaterial} from '../tools/preview/materials.mjs';
import {previewMesh} from '../tools/preview/meshes.mjs';

const root = new URL('..', import.meta.url).pathname;
const SERVER = 'tools/mcp/server.mjs', MATERIALS = 'tools/mcp/materials.mjs', MESHES = 'tools/mcp/meshes.mjs';

// The files that these import, at the top or later, and those that they import in turn.
function closure(...files) {
  const found = new Set(files);
  for (const file of found) {
    if (!/\.m?js$/.test(file)) continue;
    const code = readFileSync(root + file, 'utf8').replace(/^\s*\/\/.*/gm, '');
    for (const [, path] of code.matchAll(/(?:\} from |^import |\bimport\()'([^']*)'/gm)) {
      if (path.startsWith('.')) found.add(posix.join(posix.dirname(file), path));
      else assert.match(path, /^node:/, `${file} imports a package`);
    }
  }
  return [...found].sort();
}

function folder(t, files = []) {
  const cwd = mkdtempSync(join(tmpdir(), 'mcp-modules-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  copy(cwd, files);
  return cwd;
}
const copy = (cwd, files) => files.forEach(file => cpSync(root + file, join(cwd, file), {recursive: true, filter: from => !from.startsWith(root + 'recipes/target')}));

function write(cwd, file, text, options) {
  mkdirSync(dirname(join(cwd, file)), {recursive: true});
  writeFileSync(join(cwd, file), text, options);
}

const names = ({result}) => result.tools.map(({name}) => name);

test('the server knows no tool, and materials and meshes nothing of the game', () => {
  assert.deepEqual(closure(SERVER), [SERVER, 'tools/mcp/tool.mjs']);
  const materials = ['tools/cached-wasm.mjs', 'tools/compile-materials.mjs', MATERIALS, 'tools/mcp/tool.mjs', 'tools/operators.mjs', 'tools/picture.mjs',
    'tools/preview-wasm.mjs', 'tools/preview/crate.mjs', 'tools/preview/materials.mjs'];
  assert.deepEqual(closure(MATERIALS), materials);
  // The map compiler also checks the meshes.
  assert.deepEqual(closure(MESHES), ['tools/cached-wasm.mjs', 'tools/changes.mjs', 'tools/maps.mjs', MESHES, 'tools/mcp/schemas.mjs', 'tools/mcp/tool.mjs', 'tools/picture.mjs',
    'tools/preview-wasm.mjs', 'tools/preview/crate.mjs', 'tools/preview/documents.mjs', 'tools/preview/drafts.mjs', 'tools/preview/meshes.mjs']);
  // The compilers and previews work without the server.
  for (const file of readdirSync(root + 'tools', {recursive: true}).filter(file => file.endsWith('.mjs') && !/^mcp\b/.test(file)))
    assert.doesNotMatch(readFileSync(root + 'tools/' + file, 'utf8'), /(from|import)\W+'[^']*\bmcp(\.mjs|\/)/, file);
});

test('a server of materials alone needs no Cargo for its list and no file of the game', async t => {
  const cwd = folder(t, ['package.json', ...closure(SERVER, MATERIALS)]);
  write(cwd, 'tools/materials-server.mjs', "import {materials} from './mcp/materials.mjs';\nimport {serve} from './mcp/server.mjs';\nserve(import.meta.url, [materials]);\n");
  write(cwd, 'bin/cargo', `#!/bin/sh\ntouch '${cwd}/used'\nexit 1\n`, {mode: 0o755});
  const {ask, call} = connect(t, cwd, {...process.env, PATH: join(cwd, 'bin') + delimiter + process.env.PATH}, 'tools/materials-server.mjs');
  const {result: hello} = await ask('initialize', {protocolVersion: '2025-11-25'});
  assert.equal(hello.serverInfo.name, '96k-fps-recipes');
  assert.equal(hello.instructions, 'Use these tools in place of scripts and builds of your own. They change no source file.\n' +
    '- Before an edit, try the change and show the picture: preview_material (list_operators has what a material can use).\n' +
    'The first call that builds can take a minute in a fresh container.');
  assert.deepEqual(names(await ask('tools/list')), ['list_operators', 'preview_material']);
  const {texts: [operators]} = await call('list_operators', {});
  for (const name of Object.keys(OPERATORS)) assert.match(operators, new RegExp(`^${name} `, 'm'));
  assert.deepEqual((await ask('tools/call', {name: 'preview_weapon', arguments: {weapon: 'splitrail'}})).error, {code: -32602, message: 'Unknown tool: preview_weapon'});
  assert.ok(!existsSync(join(cwd, 'used')), 'no Cargo');

  // A preview runs the crate, so that needs its sources, its recipes and what build.rs runs.
  copy(cwd, ['Cargo.toml', 'Cargo.lock', '.cargo', 'rust-toolchain.toml', 'build.rs', 'rooms.rs', 'recipes', 'src', 'assets',
    ...closure(MESHES, 'tools/compile-weapons.mjs', 'tools/compile-cues.mjs').filter(file => file.startsWith('tools/'))]);
  write(cwd, 'tools/both-server.mjs', "import {materials} from './mcp/materials.mjs';\nimport {meshes} from './mcp/meshes.mjs';\nimport {serve} from './mcp/server.mjs';\nserve(import.meta.url, [materials, meshes]);\n");
  for (const file of ['mcp.mjs', 'mcp/game', 'preview/weapons.mjs', 'preview/maps.mjs', 'weapon-picture.mjs', 'map-picture.mjs']) assert.ok(!existsSync(join(cwd, 'tools', file)), file);
  const both = connect(t, cwd, process.env, 'tools/both-server.mjs');
  assert.deepEqual(names(await both.ask('tools/list')), ['list_operators', 'preview_material', 'preview_mesh']);
  const [deck, crate] = await Promise.all([both.call('preview_material', {layer: 0}), both.call('preview_mesh', {mesh: 'crate'})]);
  assert.ok(deck.pictures?.[0].equals(previewMaterial({layer: 0}).picture), deck.error);
  assert.ok(crate.pictures?.[0].equals(previewMesh({mesh: 'crate'}).picture), crate.error);
});

test('calls run at once, on files as they are now, and one that fails stops no other', async t => {
  const cwd = folder(t), tool = pathToFileURL(root + 'tools/mcp/tool.mjs'), server = pathToFileURL(root + SERVER);
  write(cwd, 'value.mjs', 'export const value = 1;\n');
  write(cwd, 'odd.mjs', `import {existsSync, writeFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {text} from '${tool}';
import {value} from './value.mjs';
const plain = {description: 'x', cargo: false, properties: {}};
export const odd = {
  value: {...plain, run: () => { console.log('noise'); return [text(String(value))]; }},
  meet: {...plain, properties: {me: {type: 'string'}, other: {type: 'string'}}, async run({me, other}) {
    writeFileSync(new URL(me, import.meta.url), '');
    for (let i = 0; i < 500 && !existsSync(new URL(other, import.meta.url)); i++) await wait(20);
    return [text(existsSync(new URL(other, import.meta.url)) ? 'met' : 'alone')];
  }},
  refuse: {...plain, run: () => { throw new Error('no such thing'); }},
  crash: {...plain, run: () => new Promise(() => setTimeout(() => { throw new Error('later'); }))},
  leave: {...plain, run: () => process.exit()},
};
`);
  write(cwd, 'entry.mjs', `import {serve} from '${server}';\nimport {odd} from './odd.mjs';\nserve(import.meta.url, [odd]);\n`);
  const {call, errors} = connect(t, cwd, process.env, 'entry.mjs');
  assert.deepEqual((await call('value')).texts, ['1']);
  assert.match(errors(), /noise/, 'what a tool prints is no answer');
  const replies = await Promise.all([call('meet', {me: 'a', other: 'b'}), call('refuse'), call('crash'), call('leave'), call('meet', {me: 'b', other: 'a'})]);
  assert.deepEqual(replies.map(({texts, error}) => error ?? texts[0]), ['met', 'no such thing', 'later', 'leave stopped without an answer', 'met']);
  write(cwd, 'value.mjs', 'export const value = 2;\n');
  assert.deepEqual((await call('value')).texts, ['2']);

  // A choice of modules that cannot work ends the server before it answers.
  const start = modules => {
    write(cwd, 'wrong.mjs', `import {serve} from '${server}';\nimport {odd} from './odd.mjs';\nserve(import.meta.url, ${modules});\n`);
    const {status, stdout, stderr} = spawnSync('node', ['wrong.mjs'], {cwd, encoding: 'utf8', input: '{"jsonrpc":"2.0","id":1,"method":"ping"}\n'});
    return [status, stdout, /^Error: (.*)/m.exec(stderr)?.[1]];
  };
  assert.deepEqual(start('[odd, {meet: odd.meet}]'), [1, '', 'Two modules have a tool meet']);
  assert.deepEqual(start("[{a: {description: 'x', properties: {}}}]"), [1, '', 'a: must say whether it needs cargo']);
});

test('the page is the same without the files of the server', t => {
  const without = ['tools/mcp.mjs', 'tools/mcp'], cwd = folder(t);
  assert.ok(without.every(path => existsSync(root + path)), 'moved, so update this list');
  for (const path of ['.cargo', 'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'package.json', 'build.rs', 'rooms.rs', 'recipes', 'src', 'assets', 'tools', 'bench/frame'])
    cpSync(root + path, join(cwd, path), {recursive: true, filter: from => !without.includes(from.slice(root.length)) && from !== root + 'recipes/target'});
  assert.ok(without.every(path => !existsSync(join(cwd, path))));
  symlinkSync(root + 'node_modules', join(cwd, 'node_modules'));
  const {status, stderr} = spawnSync(process.execPath, ['tools/build.mjs'], {cwd, encoding: 'utf8'});
  assert.equal(status, 0, stderr);
  assert.ok(readFileSync(join(cwd, 'dist/index.html')).equals(readFileSync(root + 'dist/index.html')), 'the same bytes');
});
