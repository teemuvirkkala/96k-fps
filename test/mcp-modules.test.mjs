// The recipe server's parts (#363, ADR-0112): an application chooses its modules of
// tools, and each needs only the files it imports. The game's own server is in
// test/mcp.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, dirname, join, posix} from 'node:path';
import {pathToFileURL} from 'node:url';
import {connect} from './mcp-client.mjs';
import {discovery, fromRust} from '../tools/mcp/recipes.mjs';
import {OPERATORS} from '../tools/operators.mjs';
import {previewMaterial} from '../tools/preview/materials.mjs';
import {previewMesh} from '../tools/preview/meshes.mjs';

const root = new URL('..', import.meta.url).pathname;
const SERVER = 'tools/mcp/server.mjs', RECIPES = 'tools/mcp/recipes.mjs', CHECKS = 'tools/mcp/checks.mjs', MATERIALS = 'tools/mcp/materials.mjs', MESHES = 'tools/mcp/meshes.mjs';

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
  const recipes = [RECIPES, 'tools/mcp/tool.mjs', 'tools/recipe-documents.mjs', 'tools/recipe-format.mjs'];
  assert.deepEqual(closure(RECIPES), recipes);
  // What tries the changes of a call, for the checks and for each preview.
  const trying = ['tools/changes.mjs', 'tools/mcp/schemas.mjs', 'tools/mcp/tool.mjs', 'tools/picture.mjs', 'tools/preview/documents.mjs', 'tools/recipe-documents.mjs', 'tools/recipe-tree.mjs'];
  assert.deepEqual(closure(CHECKS), [CHECKS, 'tools/check/diagnose.mjs', ...trying].filter(file => file !== 'tools/preview/documents.mjs').sort());
  const drawing = ['tools/cached-wasm.mjs', 'tools/preview-wasm.mjs', 'tools/preview/crate.mjs', 'tools/recipe-format.mjs'];
  assert.deepEqual(closure(MATERIALS), [MATERIALS, ...trying, ...drawing, 'tools/check/diagnose.mjs', 'tools/check/materials.mjs', 'tools/compile-materials.mjs', 'tools/describe-materials.mjs', 'tools/operators.mjs', 'tools/preview/materials.mjs'].sort());
  // The map compiler also checks the meshes.
  assert.deepEqual(closure(MESHES), [MESHES, RECIPES, ...trying, ...drawing, 'tools/check/maps.mjs', 'tools/maps.mjs', 'tools/preview/drafts.mjs', 'tools/preview/meshes.mjs'].sort());
  // The compilers and previews work without the server.
  for (const file of readdirSync(root + 'tools', {recursive: true}).filter(file => file.endsWith('.mjs') && !/^mcp\b/.test(file)))
    assert.doesNotMatch(readFileSync(root + 'tools/' + file, 'utf8'), /(from|import)\W+'[^']*\bmcp(\.mjs|\/)/, file);
});

test('a server of materials alone needs no Cargo for its list and no file of the game', async t => {
  const cwd = folder(t, ['package.json', 'assets/materials', ...closure(SERVER, RECIPES, CHECKS, MATERIALS)]);
  write(cwd, 'tools/materials-server.mjs', "import {checks} from './mcp/checks.mjs';\nimport {materialRecipes, materials} from './mcp/materials.mjs';\nimport {discovery} from './mcp/recipes.mjs';\nimport {serve} from './mcp/server.mjs';\n" +
    'serve(import.meta.url, [discovery([materialRecipes]), checks([materialRecipes]), materials], [materialRecipes]);\n');
  write(cwd, 'bin/cargo', `#!/bin/sh\ntouch '${cwd}/used'\nexit 1\n`, {mode: 0o755});
  const {ask, call} = connect(t, cwd, {...process.env, PATH: join(cwd, 'bin') + delimiter + process.env.PATH}, 'tools/materials-server.mjs');
  const {result: hello} = await ask('initialize', {protocolVersion: '2025-11-25'});
  assert.equal(hello.serverInfo.name, '96k-fps-recipes');
  assert.equal(hello.instructions, 'Use these tools in place of scripts and builds of your own. They change no source file.\n' +
    '- To find recipes, and the format of each kind before you write one: list_recipes, get_recipe and describe_recipe.\n' +
    '- To check changes to any recipes before you look at them or edit a file: check_recipes.\n' +
    '- Before an edit, try the change and show the picture: preview_material (list_operators has what a material can use).\n' +
    'The first call that builds can take a minute in a fresh container.');
  const list = await ask('tools/list'), finders = ['list_recipes', 'get_recipe', 'describe_recipe'];
  assert.deepEqual(names(list), [...finders, 'check_recipes', 'list_operators', 'preview_material']);
  // It has no other kind, though the folder of another is there.
  write(cwd, 'assets/meshes/crate.json', '{"version":1,"id":"crate","rows":[]}');
  assert.deepEqual(list.result.tools.find(({name}) => name === 'describe_recipe').inputSchema.properties.kind.enum, ['materials']);
  assert.deepEqual((await call('list_recipes', {})).data.kinds.map(({kind}) => kind), ['materials']);
  assert.equal((await call('list_recipes', {kind: 'meshes'})).error, 'kind: is "meshes", must be one of materials');
  assert.equal((await call('get_recipe', {path: 'meshes/crate'})).error, 'path: "meshes/crate" must start with one of materials/, as list_recipes gives it');
  const {texts: [operators]} = await call('list_operators', {});
  for (const name of Object.keys(OPERATORS)) assert.match(operators, new RegExp(`^${name} `, 'm'));
  assert.deepEqual((await ask('tools/call', {name: 'preview_weapon', arguments: {weapon: 'splitrail'}})).error, {code: -32602, message: 'Unknown tool: preview_weapon'});
  // It checks materials without Cargo, and knows no recipe of another kind.
  const edit = (path, value) => call('check_recipes', {changes: [{op: 'replace', path, value}]});
  const [fits, wrong, other] = await Promise.all([edit('/materials/deck/rows/0/columns', 4), edit('/materials/deck/rows/0/columns', 0), edit('/meshes/crate/rows', [])]);
  assert.deepEqual([fits.data.valid, fits.data.checked, fits.data.changed], [true, ['materials'], ['/materials/deck']]);
  assert.deepEqual(wrong.data.errors.map(({code, index, path}) => [code, index, path]), [['invalid_value', 0, '/materials/deck/rows/0/columns']]);
  assert.deepEqual(other.data.errors.map(({code, index, path}) => [code, index, path]), [['unknown_document', 0, '/meshes/crate/rows']]);
  // A fragment counts for every material that uses it, and a wrong argument is one of the change.
  const plate = '/materials/fragments/plate-base', users = ['/materials/tall-wall-plates', '/materials/full-wall-plate'];
  const [shared, broken, argument, gone] = await Promise.all([edit(plate + '/rows/0/inset', 3), edit(plate + '/rows/0/inset', 999), edit(users[1] + '/rows/0/args/columns', 0),
    call('check_recipes', {changes: [{op: 'remove', path: plate}]})]);
  assert.deepEqual([shared.data.valid, shared.data.sizes.map(({path}) => path)], [true, users]);
  assert.deepEqual(broken.data.errors.map(({code, index, path, via}) => [code, index, path, via]), [['invalid_value', 0, plate + '/rows/0/inset', [users[0] + '/rows/0']]]);
  assert.deepEqual(argument.data.errors.map(({code, index, path, via}) => [code, index, path, via]), [['invalid_value', 0, plate + '/rows/0/columns', [users[1] + '/rows/0']]]);
  assert.deepEqual(gone.data.errors.map(({code, index, path}) => [code, index, path]), [['missing_document', 0, plate]]);
  const {document} = (await call('get_recipe', {path: 'materials/fragments/plate-base'})).data;
  const spare = await call('check_recipes', {changes: [{op: 'add', path: '/materials/fragments/spare', value: {...document, id: 'spare'}}]});
  assert.deepEqual([spare.data.valid, spare.data.warnings.map(({code, path}) => [code, path])], [true, [['not_used', '/materials/fragments/spare']]]);
  assert.ok(!existsSync(join(cwd, 'used')), 'no Cargo');

  // A preview runs the crate, so that needs its sources, its recipes and what build.rs runs.
  copy(cwd, ['Cargo.toml', 'Cargo.lock', '.cargo', 'rust-toolchain.toml', 'build.rs', 'rooms.rs', 'recipes', 'src', 'assets',
    ...closure(MESHES, 'tools/compile-weapons.mjs', 'tools/compile-cues.mjs').filter(file => file.startsWith('tools/'))]);
  write(cwd, 'tools/both-server.mjs', "import {checks} from './mcp/checks.mjs';\nimport {materialRecipes, materials} from './mcp/materials.mjs';\nimport {meshRecipes, meshes} from './mcp/meshes.mjs';\nimport {serve} from './mcp/server.mjs';\n" +
    'const kinds = [materialRecipes, meshRecipes];\nserve(import.meta.url, [checks(kinds), materials, meshes], kinds);\n');
  for (const file of ['mcp.mjs', 'mcp/game', 'preview/weapons.mjs', 'preview/maps.mjs', 'weapon-picture.mjs', 'map-picture.mjs']) assert.ok(!existsSync(join(cwd, 'tools', file)), file);
  const both = connect(t, cwd, process.env, 'tools/both-server.mjs');
  assert.deepEqual(names(await both.ask('tools/list')), ['check_recipes', 'list_operators', 'preview_material', 'preview_mesh']);
  const flat = {changes: [{op: 'replace', path: '/meshes/crate/rows/3/by', value: 900}, {op: 'replace', path: '/materials/deck/rows/0/columns', value: 0}]};
  const [deck, crate, mistakes] = await Promise.all([both.call('preview_material', {layer: 0}), both.call('preview_mesh', {mesh: 'crate'}), both.call('check_recipes', flat)]);
  assert.deepEqual(mistakes.data.errors.map(({index, path}) => [index, path]), [[1, '/materials/deck/rows/0/columns'], [0, '/meshes/crate/rows/3/by']]);
  assert.ok(deck.pictures?.[0].equals(previewMaterial({layer: 0}).picture), deck.error);
  assert.ok(crate.pictures?.[0].equals(previewMesh({mesh: 'crate'}).picture), crate.error);
});

test('recipes are found in pages, as they are on disk, and nothing outside their folder', async t => {
  const cwd = folder(t, ['package.json', 'recipes/schemas', ...closure(SERVER, RECIPES)]), id = i => 'm' + String(i).padStart(3, '0');
  write(cwd, 'tools/finder.mjs', "import {discovery, fromRust} from './mcp/recipes.mjs';\nimport {serve} from './mcp/server.mjs';\nserve(import.meta.url, [discovery([fromRust('meshes'), fromRust('maps')])]);\n");
  write(cwd, 'bin/cargo', `#!/bin/sh\ntouch '${cwd}/used'\nexit 1\n`, {mode: 0o755});
  const mesh = id => `{"version":1,"id":"${id}","rows":[{"op":"box","size":[2,2,2],"material":"pipe"}],"odd":[1.50,"é"]}\n`;
  for (let i = 0; i < 120; i++) write(cwd, `assets/meshes/${id(i)}.json`, mesh(id(i)));
  write(cwd, 'secret.json', '{"secret":true}');
  for (const [target, link] of [['../../secret.json', 'assets/meshes/link.json'], ['../..', 'assets/meshes/up']]) symlinkSync(target, join(cwd, link));
  for (const name of ['README.md', 'Odd name.json', '.hidden.json']) write(cwd, 'assets/meshes/' + name, '{}');
  const {call} = connect(t, cwd, {...process.env, PATH: join(cwd, 'bin') + delimiter + process.env.PATH}, 'tools/finder.mjs');

  // A kind without a folder has no recipes. Pages follow each other without a gap, also if
  // the last file of one is gone by then.
  assert.deepEqual((await call('list_recipes', {})).data.kinds.map(({kind, documents}) => [kind, documents]), [['meshes', 120], ['maps', 0]]);
  assert.deepEqual((await call('list_recipes', {kind: 'maps'})).data, {kind: 'maps', total: 0, documents: []});
  const found = [];
  let after;
  do {
    const {texts, data} = await call('list_recipes', {kind: 'meshes', ...after && {after}});
    assert.equal(data.total, 120 - (after ? 1 : 0));
    found.push(...data.documents);
    if (data.next) assert.match(texts[0], new RegExp(`\\n\\d+ more: call again with "after":"${data.next}"$`));
    if (!after) rmSync(join(cwd, `assets/${data.next}.json`));
    after = data.next;
  } while (after);
  assert.deepEqual(found, Array.from({length: 120}, (_, i) => ({path: 'meshes/' + id(i), id: id(i), shape: 'mesh'})));
  assert.equal((await call('list_recipes', {after: 'meshes/m001'})).error, 'after: needs kind');

  // The file as it is, its bytes hashed, and as it is a moment later.
  const hash = text => createHash('sha256').update(text).digest('hex'), first = await call('get_recipe', {path: 'meshes/m001'});
  assert.equal(first.texts[1], mesh('m001'));
  assert.deepEqual(first.data, {path: 'meshes/m001', hash: hash(mesh('m001')), kind: 'meshes', shape: 'mesh', document: JSON.parse(mesh('m001'))});
  const changed = mesh('m001').replace('2,2,2', '4,2,2');
  write(cwd, 'assets/meshes/m001.json', changed);
  assert.deepEqual((await call('get_recipe', {path: 'meshes/m001'})).data, {...first.data, hash: hash(changed), document: JSON.parse(changed)});
  write(cwd, 'assets/meshes/m000.json', '{"version":1,');
  assert.match((await call('get_recipe', {path: 'meshes/m000'})).error, /^assets\/meshes\/m000\.json: /);
  const {data: {documents: [broken, whole]}} = await call('list_recipes', {kind: 'meshes'});
  assert.match(broken.error, /^assets\/meshes\/m000\.json: /);
  assert.equal(whole.shape, 'mesh');

  // Only what the list has can be read.
  for (const path of ['meshes/../../secret', 'meshes/link', 'meshes/up/secret', 'meshes/m001.json', 'meshes//m001', 'meshes/m001/', 'meshes/', 'meshes', 'meshes/README', 'meshes/m001\0', 'meshes\\m001'])
    assert.match((await call('get_recipe', {path})).error, /^path: /, path);
  for (const path of ['', '../secret', '/etc/passwd', join(cwd, 'assets/meshes/m001'), 'assets/meshes/m001', './meshes/m001', '__proto__/x'])
    assert.match((await call('get_recipe', {path})).error, /^path: .* must start with one of meshes\/, maps\/, as list_recipes gives it$/, path);
  assert.equal((await call('get_recipe', {path: 'meshes/m001.json'})).error, 'path: unknown "meshes/m001.json", must be one of meshes/m001');
  assert.equal((await call('get_recipe', {path: 'meshes/m999'})).error, 'path: unknown "meshes/m999", see list_recipes with kind "meshes"');
  assert.equal((await call('get_recipe', {})).error, 'path: missing');
  assert.ok(!existsSync(join(cwd, 'used')) && !existsSync(join(cwd, 'target')), 'no Cargo and no build');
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
  assert.throws(() => discovery([fromRust('meshes'), fromRust('meshes')]), {message: 'Two modules describe the same kind of recipe'});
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
