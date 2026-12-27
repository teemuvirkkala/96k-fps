// The recipe server (#93, ADR-0084): its protocol, each tool, and that a preview
// shows what the game generates.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {drive, layout, sealIn, starter} from './frame.mjs';
import {MITE} from './mite.mjs';
import {mistakes} from './json-schema.mjs';
import {connect} from './mcp-client.mjs';
import {read} from './png.mjs';
import {applyChanges, splitPath} from '../tools/changes.mjs';
import {compileRows, shippedMaterial} from '../tools/compile-materials.mjs';
import {describeMaterials} from '../tools/describe-materials.mjs';
import {SECTIONS, compileMaps} from '../tools/maps.mjs';
import {LAYERS, OPERATORS, WARP} from '../tools/operators.mjs';
import {STATES} from '../tools/enemy-picture.mjs';
import {MARKS} from '../tools/map-picture.mjs';
import {VIEWS, materialPicture} from '../tools/picture.mjs';
import {camera, grown} from '../tools/plant-picture.mjs';
import {readPlants} from '../tools/recipes.mjs';
import {createPreviewWasm} from '../tools/preview-wasm.mjs';
import {previewWasm} from '../tools/preview/crate.mjs';
import {previewEnemy} from '../tools/preview/enemies.mjs';
import {mapRecords, previewMap} from '../tools/preview/maps.mjs';
import {compileWeapon} from '../tools/preview/weapons.mjs';

const PLATE = {id: 'plate', op: 'brick', columns: 2, rows: 2, inset: 3, bevel: 2}, NORMAL = {op: 'normal', in: 'plate', strength: 12};
const EXAMPLE = [PLATE, {op: 'color', in: 'plate', from: [84, 98, 116], to: [132, 148, 166]}, NORMAL];
const catalog = JSON.parse(readFileSync('assets/weapons/catalog.json'));

// A PATH whose cargo installs a toolchain on its first run, as rustup does in a
// fresh container: a second run that starts meanwhile fails.
function freshCargo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cargo-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin/cargo'), `#!/bin/sh
if [ ! -e '${dir}/installed' ]; then
  mkdir '${dir}/installing' || { echo 'error: component download failed' >&2; exit 1; }
  sleep 1
  touch '${dir}/installed'
fi
PATH="$REAL_PATH" exec cargo "$@"
`, {mode: 0o755});
  return {...process.env, REAL_PATH: process.env.PATH, PATH: join(dir, 'bin') + delimiter + process.env.PATH};
}

// Every file of a folder outside target/ with its contents.
function snapshot(dir) {
  return Object.fromEntries(readdirSync(dir, {recursive: true}).filter(file => !/^target(\/|$)/.test(file) && statSync(join(dir, file)).isFile())
    .sort().map(file => [file, createHash('sha256').update(readFileSync(join(dir, file))).digest('hex')]));
}

test('a fresh clone without npm packages serves every tool over stdio', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'mcp-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['.mcp.json', 'Cargo.toml', 'Cargo.lock', 'build.rs', 'rooms.rs', 'recipes', '.cargo', 'rust-toolchain.toml',
    'package.json', 'src', 'tools', 'assets']) cpSync(path, join(cwd, path), {recursive: true});
  const before = snapshot(cwd);
  const {ask, call, write, waiting} = connect(t, cwd, freshCargo(t));

  const {result: hello} = await ask('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '1'}});
  assert.equal(hello.protocolVersion, '2025-06-18');
  assert.ok(hello.capabilities.tools);
  assert.equal((await ask('initialize', {protocolVersion: '1999-01-01'})).result.protocolVersion, '2025-11-25');
  write('{"jsonrpc":"2.0","method":"notifications/initialized"}');
  const {result: {tools}} = await ask('tools/list');
  assert.deepEqual(tools.map(tool => tool.name), ['list_recipes', 'get_recipe', 'describe_recipe', 'check_recipes', 'list_operators', 'preview_material', 'preview_weapon', 'list_parts', 'preview_enemy', 'preview_mesh', 'preview_plant', 'preview_map', 'check_maps', 'compare_builds', 'view_level', 'walk_level', 'measure_cost']);
  // A client may show only the names and these instructions until a tool is looked up.
  for (const {name} of tools) assert.match(hello.instructions, new RegExp(`\\b${name}\\b`));
  for (const name of ['view_level', 'walk_level', 'measure_cost']) assert.ok(JSON.stringify(tools.find(tool => tool.name === name)).length <= 1500, name);
  for (const tool of tools) assert.ok(tool.description && tool.inputSchema.type === 'object' && tool.annotations.readOnlyHint, tool.name);
  assert.equal((await ask('tools/call', {name: 'write_file'})).error.code, -32602);
  assert.equal((await ask('resources/list')).error.code, -32601);
  const parse = new Promise(done => waiting.set(null, done));
  write('not json');
  assert.equal((await parse).error.code, -32700);

  // Cold, and both build at once. The server answers meanwhile.
  const maps = call('check_maps'), materials = [0, 1].map(() => call('preview_material', {layer: 0, rows: EXAMPLE, channels: ['albedo', 'normal']}));
  let built = false;
  materials[0].then(() => built = true);
  const {texts: [operators]} = await call('list_operators', {});
  for (const name of Object.keys(OPERATORS)) assert.match(operators, new RegExp(`^${name} `, 'm'));
  assert.deepEqual((await ask('ping')).result, {});
  assert.ok(!built, 'the build does not block other calls');

  const [first, second] = await Promise.all(materials);
  assert.equal(first.error, undefined);
  assert.deepEqual(first.texts, ['20 bytes, 3 rows', 'albedo', 'normal']);
  assert.ok(first.pictures.every((picture, i) => picture.equals(second.pictures[i])), 'the same picture every time');
  const [lit, albedo] = first.pictures.map(read);
  assert.deepEqual([lit.width, lit.height], [512, 512]);
  assert.deepEqual([albedo.pixel(0, 0), albedo.pixel(128, 128)], [[84, 98, 116], [132, 148, 166]]);
  const [seam, plate] = [lit.pixel(0, 0), lit.pixel(128, 128)];
  assert.ok(plate[0] < plate[1] && plate[1] < plate[2] && seam.every((v, k) => v < plate[k]), 'blue-grey plates with dark seams');
  // The lamp is up on the left: a plate's top bevel is brighter than its bottom one.
  assert.ok(lit.pixel(128, 8)[1] > lit.pixel(128, 247)[1]);

  const listing = (await maps).texts[0];
  const mapIds = JSON.parse(readFileSync('assets/maps/catalog.json')).maps;
  assert.deepEqual(listing.split('\n').map(line => line.split(':')[0]), mapIds);
  for (const line of listing.split('\n')) assert.match(line, /^\w+: solids \d+\/320, supports \d\/8, lights \d+\/64, vertices [\d,]+\/48,000$/);

  // Mistakes name the row and the field, and the next call works.
  for (const [args, message] of [
    [{layer: 0, rows: [{...PLATE, columns: 0}, NORMAL]}, 'rows[0] brick: columns is 0, must be a whole number 1 to 128'],
    [{layer: 0, rows: [PLATE, {op: 'shade', in: 'plat'}, NORMAL]}, 'rows[1] shade: in is "plat", which no row makes'],
    [{layer: 0, rows: []}, /^rows: must be a list of rows/],
    [{layer: 0, program: EXAMPLE}, 'program: unknown argument, must be one of material, layer, changes, baseHashes, before, rows, channels'],
    [{layer: 10}, 'layer: is 10, must be 0 to 9'],
    [{layer: '0'}, 'layer: must be an integer'],
    [{}, 'layer: missing, or give material'],
    [{layer: 0, chanels: []}, /^chanels: unknown argument/],
    [{layer: 0, channels: ['colour']}, /^channels\[0\]: is "colour", must be one of albedo, /],
  ]) {
    const {error} = await call('preview_material', args);
    typeof message === 'string' ? assert.equal(error, message) : assert.match(error ?? '', message);
  }

  // Every shipped recipe has a picture.
  const layers = LAYERS.flatMap((name, layer) => name === 'empty' ? [] : [layer]);
  const shipped = await Promise.all(layers.map(layer => call('preview_material', {layer})));
  assert.ok(shipped.every(({pictures}) => read(pictures[0]).width === 512));
  assert.ok(shipped[0].texts[0].includes('\nassets/materials/deck.json, for layer 0, deck:\n' + JSON.stringify(PLATE) + ',\n'));
  assert.match(shipped[9].texts[0], /\nassets\/materials\/full-wall-plate\.json, for layer 9, full wall plate:\n\{"use":"plate-base",[^]*\nWith the rows of materials\/fragments\/plate-base$/);
  // A change to a fragment shows in a material that uses it, and rows can use one too.
  const {rows} = JSON.parse(readFileSync('assets/materials/full-wall-plate.json')), wide = [{op: 'replace', path: '/materials/fragments/plate-base/rows/0/inset', value: 9}];
  const [inset, pasted] = await Promise.all([call('preview_material', {layer: 9, changes: wide, before: true}), call('preview_material', {layer: 9, rows})]);
  assert.ok(inset.pictures[0].equals(shipped[9].pictures[0]) && !inset.pictures[1].equals(shipped[9].pictures[0]));
  assert.ok(pasted.pictures[0].equals(shipped[9].pictures[0]));
  const weapons = await Promise.all(catalog.modes.map(weapon => call('preview_weapon', {weapon})));
  for (const {texts, pictures} of weapons) {
    assert.match(texts[0], /^[\d,]+ vertices, [\d,]+ bytes for the recipe of splitrail, longrail, launcher together$/);
    assert.ok(read(pictures[0]).width > 500);
  }
  assert.equal(new Set(weapons.map(({pictures}) => pictures[0].toString('base64'))).size, weapons.length);

  // Changed documents: a colour, the shared mesh and a weapon that is not in the catalog.
  const document = name => JSON.parse(readFileSync(join(cwd, `assets/weapons/${name}.json`)));
  const finishes = document('finishes'), assemblies = document('assemblies');
  finishes.finishes[0].color = [1, 0, 0];
  assemblies.assemblies.grip = assemblies.assemblies.grip.slice(0, 1);
  const [red, short, scout, again] = await Promise.all([
    call('preview_weapon', {weapon: 'splitrail', source: {finishes}}),
    call('preview_weapon', {weapon: 'splitrail', source: {assemblies}}),
    call('preview_weapon', {weapon: 'scout', view: 'left', source: {scout: {version: 1, id: 'scout', extends: 'longrail', name: 'SCOUT', zoom: 4}}}),
    call('preview_weapon', {weapon: 'splitrail'}),
  ]);
  assert.equal(red.texts[0], weapons[0].texts[0]);
  assert.ok(!red.pictures[0].equals(weapons[0].pictures[0]));
  assert.notEqual(short.texts[0], weapons[0].texts[0]);
  assert.match(scout.texts[0], /for the recipe of splitrail, scout together$/);
  assert.ok(again.pictures[0].equals(weapons[0].pictures[0]), 'a tried change does not stay');
  // The same colour as a small change, next to the files on disk, and the rows behind it.
  const tint = {weapon: 'splitrail', changes: [{op: 'replace', path: '/finishes/finishes/0/color', value: [1, 0, 0]}]};
  const [reddened, both, parts, whole, extra] = await Promise.all([call('preview_weapon', tint), call('preview_weapon', {...tint, before: true}),
    call('list_parts', {weapon: 'splitrail', material: 9}), call('list_parts', {weapon: 'splitrail'}),
    call('preview_weapon', {weapon: 'splitrail', views: ['back', 'top'], highlight: ['/assemblies/assemblies/display/0']})]);
  assert.ok(reddened.pictures[0].equals(red.pictures[0]));
  assert.equal(both.texts[0], weapons[0].texts[0].replace(/[\d,]+(?= vertices| bytes)/g, '$& → $& (0)') + '\ncells: splitrail angle before, splitrail angle after');
  assert.match(parts.texts[0], /^1 of \d+ rows of splitrail\n\/assemblies\/assemblies\/display\/0  block  9  at -1\.302, 0\.61, 0  size 0\.1, 0\.38, 0\.78$/);
  assert.ok(Buffer.byteLength(whole.texts[0]) <= 10_000);
  assert.match(whole.texts[0], /^\(\d+ of \d+ left out: ask for assembly rails alone, a material or a box\)$/m);
  assert.match(extra.texts[0], /\nhighlighted:\n  \/assemblies\/assemblies\/display\/0  block  9  .*\ncells: splitrail back, splitrail top$/);
  finishes.finishes[0].roughness = 2;
  for (const [args, message] of [
    [{}, 'weapon: missing'],
    [{weapon: 'launcher', weapons: ['splitrail']}, 'weapons: not together with weapon'],
    [{weapon: 'launcher', views: []}, 'views: must have at least one'],
    [{weapon: 'launcher', views: ['below']}, /^views\[0\]: is "below", must be one of angle, /],
    [{weapon: 'launcher', before: true}, 'before: needs changes or source'],
    [{weapon: 'launcher', before: 'yes'}, 'before: must be a boolean'],
    [{weapon: 'launcher', highlight: ['/assemblies/assemblies/rails']}, 'highlight[0]: "/assemblies/assemblies/rails" names no row of launcher'],
    [{weapon: 'launcher', changes: [{op: 'remove', path: '/launcher/parts/9'}]}, 'changes[0].path: "/launcher/parts/9" does not exist: /launcher/parts has 7 entries'],
    [{weapon: 'pistol'}, 'weapon: unknown "pistol", must be one of splitrail, longrail, launcher'],
    [{weapon: 'launcher', view: 'below'}, `view: is "below", must be one of ${Object.keys(VIEWS).join(', ')}`],
    [{weapon: 'launcher', source: {launcher: {...document('launcher'), damage: 0}}}, 'Invalid weapon field launcher.damage'],
    [{weapon: 'launcher', source: {luncher: {}}}, /^source: unknown document "luncher"/],
    [{weapon: 'launcher', source: {finishes}}, 'Invalid weapon field finishes.json finishes.0.roughness'],
  ]) {
    const {error} = await call('preview_weapon', args);
    typeof message === 'string' ? assert.equal(error, message) : assert.match(error ?? '', message);
  }

  assert.equal((await call('list_parts', {weapon: 'launcher', box: [0, 1]})).error, 'box: must have 6 values');
  assert.equal((await call('list_parts', {weapon: 'launcher', assembly: 'rails'})).error,
    'assembly: unknown "rails", must be one of frame, grip, stock, receiver, hardware, vents, panels, display, wiring, parts, additions');

  // One map, with parts of its listing. The longest replies are cut and say so.
  const sections = Object.keys(SECTIONS), line = id => listing.split('\n').find(text => text.startsWith(id + ':'));
  assert.equal((await call('check_maps', {map: 'level'})).texts[0], line('level'));
  for (const map of mapIds) for (const chosen of [sections, ...sections.map(name => [name])]) {
    const [reply] = (await call('check_maps', {map, sections: chosen})).texts;
    assert.ok(reply.startsWith(line(map) + '\n'), map);
    assert.deepEqual([...reply.matchAll(/^(\w+):$/gm)].map(([, name]) => name), chosen);
    assert.ok(Buffer.byteLength(reply) <= 10_000, `${map} ${chosen}: ${Buffer.byteLength(reply)} bytes`);
    const left = reply.match(/^\((\d+) of (\d+) left out: /m);
    // The walker's map is the level with one more enemy. The lights of both fill a reply alone.
    assert.equal(!!left, ['level', 'walker'].includes(map) && chosen.includes('lights'), `${map} ${chosen}`);
    // The lamps come first, then what lies behind them in the list.
    if (left) assert.equal(reply.match(/^LIGHT /gm).length, Math.min(left[2] - left[1], line(map).match(/lights (\d+)/)[1]));
  }

  // This copy has no history. test/compare-builds.test.mjs, test/kept-builds.test.mjs and
  // test/view-level.test.mjs use one that has.
  assert.equal((await call('measure_cost', {changes: []})).error, 'measure_cost needs a git clone');
  assert.equal((await call('walk_level', {actions: []})).error, 'walk_level needs a git clone');
  assert.equal((await call('compare_builds', {})).error, 'the comparison needs a git clone');
  assert.match((await call('compare_builds', {parts: ['shaders']})).error, /^parts\[0\]: is "shaders", must be one of materials, plants, /);

  // Maps that are not saved: the service bay 50 cm north, behind a longer corridor.
  const mapDocument = path => JSON.parse(readFileSync(join(cwd, `assets/maps/${path}.json`)));
  const wasm = () => createHash('sha256').update(readFileSync(join(cwd, 'target/wasm32-unknown-unknown/release/game.wasm'))).digest('hex');
  const build = () => execFileSync('node', ['tools/maps.mjs'], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
  const shippedMaps = [build(), wasm()];
  const start = mapDocument('assemblies/start'), level = mapDocument('level'), corridor = mapDocument('rooms/start-corridor');
  corridor.size[1] += 50;
  start.rooms.forEach((room, i) => room.at[1] += i ? 50 : 25);
  for (const {id, at} of level.assemblies) at[1] += id === 'start' ? 0 : 50;
  const moved = {'assemblies/start': start, level, 'rooms/start-corridor': corridor};
  const bay = async args => /^ROOM .* id=start\/service-bay .* at=(\S+)/m.exec((await call('check_maps', {map: 'level', sections: ['rooms'], ...args})).texts?.[0])?.[1];
  const nowhere = mapDocument('assemblies/start');
  nowhere.objects[0].room = 'nowhere';
  const spare = {...mapDocument('rooms/cell'), id: 'spare'}, more = mapDocument('catalog');
  more.templates.push('spare');
  // All at once: each sees its own source.
  const [north, still, lost, added] = await Promise.all([bay({source: moved}), bay({}),
    call('check_maps', {source: {'assemblies/start': nowhere}}), call('check_maps', {source: {catalog: more, 'rooms/spare': spare}})]);
  assert.deepEqual([north, still, await bay({})], ['(0,1710,0)', '(0,1660,0)', '(0,1660,0)']);
  assert.equal(lost.error, 'assets/maps/level.json: assemblies[0] → assets/maps/assemblies/start.json: objects[0].room: unknown room `start/nowhere`');
  assert.equal(added.texts?.[0], listing);
  // The same as small changes. The slash in a document's name may stay or be escaped.
  const small = [{op: 'replace', path: '/rooms~1start-corridor/size/1', value: corridor.size[1]}, {op: 'replace', path: '/level/assemblies', value: level.assemblies},
    ...start.rooms.map((room, i) => ({op: 'replace', path: `/assemblies/start/rooms/${i}/at/1`, value: room.at[1]}))];
  const [byChanges, astray, fresh] = await Promise.all([bay({changes: small}),
    call('check_maps', {changes: [{op: 'replace', path: '/assemblies/start/objects/0/rom', value: 'x'}]}),
    call('check_maps', {changes: [{op: 'add', path: '/catalog/templates/-', value: 'spare'}, {op: 'add', path: '/rooms/spare', value: spare}]})]);
  assert.equal(byChanges, north);
  assert.equal(astray.error, 'changes[0].path: "/assemblies/start/objects/0/rom" does not exist: /assemblies~1start/objects/0 has no such field');
  assert.equal(fresh.texts?.[0], listing);
  const views = await Promise.all([{changes: small}, {source: moved}].map(args => call('preview_map', {map: 'level', ...args})));
  assert.deepEqual(views[0], views[1]);
  for (const [args, message] of [
    [{map: 'levle'}, `map: unknown "levle", must be one of ${mapIds.join(', ')}`],
    [{sections: ['rooms']}, 'sections: needs map'],
    [{map: 'level', sections: ['parts']}, `sections[0]: is "parts", must be one of ${sections.join(', ')}`],
    [{source: {'rooms/spare': spare}}, /^source: unknown document "rooms\/spare", must be one of assemblies\/airlock, .*, themes\/service-lamp, walker$/],
    [{source: {catalog: {...more, templates: ['../../../src/x']}, 'rooms/../../../src/x': {}}}, /^source: unknown document/],
  ]) {
    const {error} = await call('check_maps', args);
    typeof message === 'string' ? assert.equal(error, message) : assert.match(error ?? '', message);
  }

  // Pictures of maps. The bay has two stacked crates on the left, one on the right
  // and the far doorway in the middle.
  const bayView = {map: 'level', room: 'start/service-bay', view: 'inside'}, nearer = mapDocument('assemblies/start');
  nearer.objects.find(({id}) => id === 'service-crate-east').at[1] += 100;
  const [inside, twice, crate, back] = await Promise.all([call('preview_map', bayView), call('preview_map', bayView),
    call('preview_map', {...bayView, source: {'assemblies/start': nearer}}), call('preview_map', {...bayView, turn: 2})]);
  assert.match(inside.texts?.[0] ?? inside.error, /^start\/service-bay: [\d,]+ of the [\d,]+ vertices in level$/);
  const {width, height, pixel} = read(inside.pictures[0]), cargo = ([r, g, b]) => r > g && g > 2 * b;
  assert.deepEqual([width, height], [1200, 600]);
  for (const [x, y] of [[430, 290], [430, 370], [890, 420]]) assert.ok(cargo(pixel(x, y)), `a crate at ${x},${y}: ${pixel(x, y)}`);
  const [open, wall] = [pixel(600, 290), pixel(740, 290)];
  assert.ok(open.every((v, k) => 2 * v < wall[k]), 'the doorway is dark between lit walls');
  assert.ok(inside.pictures[0].equals(twice.pictures[0]), 'the same picture every time');
  assert.ok(!inside.pictures[0].equals(crate.pictures[0]), 'a moved crate shows');
  assert.ok(!cargo(read(crate.pictures[0]).pixel(960, 490)) && cargo(pixel(960, 490)), 'it leaves its old place');
  assert.ok(!inside.pictures[0].equals(back.pictures[0]), 'turn looks the other way');
  // The generators are built by now.
  for (const map of mapIds) {
    const began = performance.now(), {texts, pictures, error} = await call('preview_map', {map});
    assert.match(texts?.[0] ?? error, new RegExp(`^${map}: [\\d,]+ vertices$`));
    assert.ok(read(pictures[0]).width > 300);
    assert.ok(performance.now() - began < 5000, `${map} took ${performance.now() - began} ms`);
  }
  for (const [args, message] of [
    [{map: 'levle'}, `map: unknown "levle", must be one of ${mapIds.join(', ')}`],
    [{map: 'breach', room: 'service-bay'}, 'room: unknown "service-bay", must be one of start/corridor, start/service-bay, start/passage-a, start/passage-b, start/first-bay'],
    [{map: 'level', view: 'inside'}, 'view: inside needs room'],
    [{map: 'level', room: 'start/corridor', turn: 1}, 'turn: needs view inside'],
    [{...bayView, turn: 4}, 'turn: is 4, must be 0 to 3'],
    [{map: 'level', source: {'assemblies/start': nowhere}}, lost.error],
  ]) assert.equal((await call('preview_map', args)).error, message);
  assert.deepEqual([build(), wasm()], shippedMaps, 'a tried map reaches no build');
  assert.deepEqual(readdirSync(join(cwd, 'target')).filter(name => /^(map|recipe)-source/.test(name)), [], 'no tried source is kept');
  assert.deepEqual(snapshot(cwd), before, 'no tool writes outside target/');

  // One list of changes to every kind gives in each preview what the same edit in the files
  // gives, and the files as they are before it.
  const east = start.objects.findIndex(({id}) => id === 'service-crate-east');
  const edits = [['meshes/crate/rows/3/by', -20], ['enemies/crawler/poses/repair/glow', 5], ['materials/deck/rows/0/columns', 4], ['weapons/finishes/finishes/0/color', [1, 0, 0]],
    ['maps/assemblies/start/objects/' + east + '/at/1', start.objects[east].at[1] + 100], ['plants/plants/plants/2/hang', .9], ['sounds/cues/cues/0/gain', .5]].map(([path, value]) => ({op: 'replace', path: '/' + path, value}));
  const known = readdirSync(join(cwd, 'assets'), {recursive: true}).filter(file => file.endsWith('.json')).map(file => file.slice(0, -5)), documentAt = id => JSON.parse(readFileSync(join(cwd, `assets/${id}.json`)));
  const same = edits.map(change => {
    const {id, keys} = splitPath(change.path, known);
    return {...change, value: keys.reduce((at, key) => at[key], documentAt(id))};
  });
  const shows = [['preview_mesh', {mesh: 'crate'}], ['preview_enemy', {enemy: 'crawler'}], ['preview_material', {material: 'deck', channels: ['roughness']}], ['preview_weapon', {weapon: 'longrail'}],
    ['preview_plant', {plant: 'huasai', view: 'crown'}], ['preview_map', {map: 'level', room: 'start/service-bay', view: 'inside'}], ['list_parts', {weapon: 'longrail', material: 9}]];
  const run = more => Promise.all(shows.map(([tool, args]) => call(tool, {...args, ...tool !== 'list_parts' && more, ...tool === 'list_parts' && more.changes && {changes: more.changes}})));
  // The calls run at once, and none sees the changes of another. Where nothing changes, those that need no map compiler are enough.
  const quick = ['preview_mesh', 'preview_material', 'preview_weapon', 'preview_plant'];
  const [clean, tried, pairs, idle, checked] = await Promise.all([run({}), run({changes: edits}), run({changes: edits, before: true}), Promise.all(shows.map(([tool, args]) => quick.includes(tool) && call(tool, {...args, changes: same, before: true}))), call('check_recipes', {changes: edits})]);
  assert.deepEqual([checked.data.errors, checked.data.changed.length, checked.data.warnings?.filter(({code}) => code !== 'not_checked')], [undefined, edits.length, []]);
  const written = Object.entries(applyChanges(edits, {known, read: documentAt})), kept = written.map(([id]) => [id, readFileSync(join(cwd, `assets/${id}.json`))]);
  const save = files => files.forEach(([id, contents]) => writeFileSync(join(cwd, `assets/${id}.json`), contents));
  save(written.map(([id, document]) => [id, JSON.stringify(document)]));
  const [saved, all] = await Promise.all([run({}), call('check_recipes', {})]);
  save(kept);
  assert.deepEqual([all.data.valid, all.data.changed, all.data.limits, all.data.maps], [true, [], checked.data.limits, checked.data.maps]);
  // Weapons have both in one picture, side by side, and the others one after another.
  const halves = picture => {
    const {width, height, pixel} = read(picture), part = from => Array.from({length: 60 * 60}, (_, i) => pixel(from + Math.floor(i % 60 / 60 * (width / 2 - 8)), 40 + Math.floor(Math.floor(i / 60) / 60 * (height - 50))).join());
    return [part(0), part(width / 2)].map(String);
  };
  shows.forEach(([tool], i) => {
    if (tool === 'preview_plant' && /Playwright/.test(clean[i].error)) return;
    assert.equal(tried[i].error, undefined, tool);
    assert.deepEqual(tried[i], saved[i], tool);
    if (tool === 'list_parts') return;
    assert.ok(!tried[i].pictures[0].equals(clean[i].pictures[0]), tool);
    // The browser's pictures are written in another way, so those are only compared whole.
    if (tool === 'preview_plant') assert.ok(!pairs[i].pictures[0].equals(idle[i].pictures[0]), tool);
    else if (tool === 'preview_weapon') {
      const [[old, now], [twice, again]] = [pairs[i], idle[i]].map(({pictures}) => halves(pictures[0]));
      assert.ok(old !== now && old === twice && twice === again, tool);
    } else {
      assert.ok(pairs[i].pictures.every((picture, k) => picture.equals([clean[i], tried[i]][k % 2].pictures[k >> 1])), tool);
      assert.deepEqual(pairs[i].texts.slice(-2).map(text => text.replace(/^\S+ /, '')), ['before:', 'after:'], tool);
      if (idle[i]) assert.ok(idle[i].pictures[0].equals(idle[i].pictures[1]), tool);
    }
    // Every count of what is as before says so.
    if (!idle[i]) return;
    assert.match(idle[i].texts[0], /→ [\d,]+ \(0\)/, tool);
    assert.doesNotMatch(idle[i].texts[0], /\([+-]\d/, tool);
  });

  // Files are read on every call: a broken map and a new colour on disk count at
  // once, and neither stops a preview that does not need them.
  const hall = join(cwd, 'assets/maps/rooms/hall.json');
  writeFileSync(hall, readFileSync(hall, 'utf8').replace('"extends":"junction"', '"extends":"bend"'));
  finishes.finishes[0].roughness = document('finishes').finishes[0].roughness;
  writeFileSync(join(cwd, 'assets/weapons/finishes.json'), JSON.stringify(finishes));
  // The materials are compiled in Node, so this needs no Rust build.
  const previews = () => readdirSync(join(cwd, 'target/preview')).map(file => [file, statSync(join(cwd, 'target/preview', file)).mtimeMs]);
  const cached = previews(), panel = join(cwd, 'assets/materials/light-panel.json'), source = readFileSync(panel, 'utf8');
  writeFileSync(panel, source.replace('"to":[255,255,255]', '"to":[255,0,0]'));
  const {pictures: [tinted], texts: [note]} = await call('preview_material', {layer: 4});
  assert.match(note, /^29 bytes, 6 rows\n[^]*"to":\[255,0,0\]/);
  const [redness, greenness] = read(tinted).pixel(256, 256);
  assert.ok(redness > greenness);
  writeFileSync(panel, source.replace('"bias":0.5', '"bias":5'));
  assert.equal((await call('preview_material', {layer: 4})).error,
    'assets/materials/light-panel.json: rows[3] sb: bias is 5, must be -4 to 3.96875');
  assert.deepEqual(previews(), cached);
  writeFileSync(panel, source);
  const [broken, edited, material] = await Promise.all([call('check_maps'), call('preview_weapon', {weapon: 'splitrail'}),
    call('preview_material', {layer: 0, rows: EXAMPLE})]);
  assert.match(broken.error ?? '', /^assets\/maps\/rooms\/hall\.json: extends: unknown template `bend`/);
  assert.doesNotMatch(broken.error, /panicked|RUST_BACKTRACE|rerun-if-changed/);
  assert.ok(edited.pictures[0].equals(red.pictures[0]));
  assert.ok(material.pictures[0].equals(first.pictures[0]));
});

test('an enemy recipe has a picture in every state, and the maps can try it', async t => {
  // In the repository itself, where previews may write to target/ alone.
  const folders = ['assets', 'src', 'tools'], state = () => folders.map(snapshot), before = state();
  const {call} = connect(t, '.');
  const show = args => call('preview_enemy', args);
  const recipe = change => {
    const crawler = JSON.parse(readFileSync('assets/enemies/crawler.json'));
    change?.(crawler);
    return crawler;
  };
  const same = await show({enemy: 'crawler'});
  assert.deepEqual([same.error, same.texts], [undefined, ['1,656 vertices in 4 parts, 390 bytes for the model']]);
  // The build is done, so nothing below may need another.
  const previews = () => readdirSync('target/preview').map(file => [file, statSync(join('target/preview', file)).mtimeMs]), cached = previews();
  const poses = await Promise.all(STATES.map(state => show({enemy: 'crawler', state})));
  assert.ok(poses[0].pictures[0].equals(same.pictures[0]), 'the same picture every time, at rest by default');
  assert.equal(new Set(poses.map(({pictures}) => pictures[0].toString('base64'))).size, STATES.length);
  const front = read((await show({enemy: 'crawler', state: 'warning', view: 'front'})).pictures[0]);
  let red = 0;
  for (let y = 0; y < front.height; y += 16) for (let x = 0; x < front.width; x += 16) {
    const [r, g, b] = front.pixel(x, y);
    red += r > 240 && g < 90 && b < 90;
  }
  assert.ok(red > 50, `the lamp is lit red in ${red} places`);

  // Changed, new and walking enemies.
  const [raised, mite, strider, dead] = await Promise.all([
    show({enemy: 'crawler', source: recipe(r => r.poses.repair.arm += 20)}), show({enemy: 'mite', state: 'charge', source: MITE}),
    show({enemy: 'strider'}), show({enemy: 'strider', state: 'dead'})]);
  assert.equal(raised.texts[0], same.texts[0]);
  assert.ok(!raised.pictures[0].equals(same.pictures[0]));
  assert.match(mite.texts[0], /^360 vertices in 3 parts, \d+ bytes for the model$/);
  assert.match(strider.texts[0], /^936 vertices in \d+ parts, 77 bytes for the model$/);
  assert.ok(!strider.pictures[0].equals(dead.pictures[0]));
  assert.ok((await show({enemy: 'crawler'})).pictures[0].equals(same.pictures[0]), 'a tried change does not stay');

  // Mistakes name the file and the field.
  const bent = recipe(r => r.shapes[0].top = [0, 0, 0]);
  for (const [args, message] of [
    [{}, 'enemy: missing'],
    [{enemy: 'spider'}, 'enemy: unknown "spider", must be one of crawler, strider'],
    [{enemy: '../x', source: MITE}, 'enemy: "../x" is not an ID'],
    [{enemy: 'crawler', state: 'asleep'}, `state: is "asleep", must be one of ${STATES.join(', ')}`],
    [{enemy: 'strider', state: 'warning'}, 'state: strider has legs and only walks, must be one of repair, dead'],
    [{enemy: 'crawler', source: bent}, /^assets\/enemies\/crawler\.json: shapes\[0\]\.top: /],
    [{enemy: 'crawler', source: recipe(r => r.parts[1].at = [0, 0, 900])}, /^assets\/enemies\/crawler\.json: parts\[1\]\.at/],
    [{enemy: 'crawler', source: recipe(r => delete r.poses.dead)}, /^assets\/enemies\/crawler\.json: poses\.dead/],
    [{enemy: 'mite', source: recipe()}, /^assets\/enemies\/mite\.json: id: /],
  ]) {
    const {error} = await show(args);
    typeof message === 'string' ? assert.equal(error, message) : assert.match(error ?? '', message);
  }
  // One that only a map refuses still has a picture: a route is for legs.
  const {texts: [lost], pictures} = await show({enemy: 'strider', source: recipe(r => r.id = 'strider')});
  assert.match(lost, /^1,656 vertices .*\nThe maps refuse it:\nassets\/maps\/walker\.json: .*route/);
  assert.ok(pictures[0].equals(same.pictures[0]));

  const maps = source => call('check_maps', {map: 'level', source});
  const [plain, tried, refused] = await Promise.all([maps({}),
    maps({'enemies/crawler': recipe(r => r.poses.dead.lamp = 0), 'enemies/mite': MITE}), maps({'enemies/crawler': bent})]);
  assert.match(plain.texts[0], /^level: /);
  assert.deepEqual(tried, plain);
  assert.match(refused.error ?? '', /^assets\/enemies\/crawler\.json: shapes\[0\]\.top: /);
  assert.match((await maps({'enemies/../x': MITE})).error, /^source: unknown document "enemies\/\.\.\/x", must be one of .*enemies\/crawler, enemies\/strider/);
  assert.deepEqual(previews(), cached, 'a changed recipe needs no Wasm build');
  assert.deepEqual(state(), before, 'no tool writes outside target/');
});

test('a mesh recipe has a picture, alone and on an enemy', async t => {
  const {call} = connect(t, '.');
  const show = args => call('preview_mesh', args), json = file => JSON.parse(readFileSync(file));
  const crate = change => {
    const recipe = json('assets/meshes/crate.json');
    change?.(recipe);
    return recipe;
  };
  const [plain, front, deeper, lid] = await Promise.all([show({mesh: 'crate'}), show({mesh: 'crate', view: 'front'}),
    show({mesh: 'crate', source: crate(r => r.rows[3].by = -20)}), show({mesh: 'lid', source: crate(r => { r.id = 'lid'; r.rows.length = 1; })})]);
  assert.deepEqual([plain.error, plain.texts, lid.texts], [undefined, ['228 vertices, 18 bytes'], ['36 vertices, 12 bytes']]);
  assert.ok(!plain.pictures[0].equals(front.pictures[0]) && !plain.pictures[0].equals(deeper.pictures[0]));
  // Its rim and panel face the same way, so from straight ahead they have one shade.
  const {width, height, pixel} = read(front.pictures[0]), row = Array.from({length: width - 40}, (_, x) => pixel(x + 20, height >> 1).join());
  assert.equal(new Set(row).size, 1);

  for (const [args, message] of [
    [{}, 'mesh: missing'],
    [{mesh: 'barrel'}, 'mesh: unknown "barrel", must be one of cover, crate'],
    [{mesh: '../x', source: crate()}, 'mesh: "../x" is not an ID'],
    [{mesh: 'crate', source: crate(r => r.rows[2].by = 60)}, 'assets/meshes/crate.json: rows[2].by: 60 cm leaves nothing of the back face'],
    [{mesh: 'crate', source: crate(r => r.rows.splice(1, 1))}, /^assets\/meshes\/crate\.json: rows\[1\]: an empty selection/],
  ]) {
    const {error} = await show(args);
    typeof message === 'string' ? assert.equal(error, message) : assert.match(error ?? '', message);
  }
  // An enemy can try a mesh that is not saved.
  const mite = {...MITE, shapes: [...MITE.shapes, {op: 'mesh', part: 'body', mesh: 'lid', at: [0, 0, 1]}]};
  const lidded = await call('preview_enemy', {enemy: 'mite', source: mite, meshes: {lid: crate(r => { r.id = 'lid'; r.rows.length = 1; })}});
  assert.match(lidded.texts?.[0] ?? lidded.error, /^396 vertices in 3 parts/);
  assert.match((await call('preview_enemy', {enemy: 'mite', source: mite})).error, /shapes\[4\]\.mesh: unknown mesh `lid`: cover, crate/);
});

test('check_recipes finds the mistakes of every kind and of what uses it, and changes nothing', async t => {
  const {call} = connect(t, '.'), before = snapshot('assets');
  const check = async (changes, more) => (await call('check_recipes', {...changes && {changes: changes.map(([op, path, value]) => ({op, path, ...value !== undefined && {value}}))}, ...more})).data;
  const found = ({valid, errors}) => (assert.equal(valid, false), errors.map(({code, index, path}) => [code, index, path]));

  const disk = await check();
  assert.deepEqual([disk.valid, disk.changed, disk.checked, disk.warnings], [true, [], ['materials', 'sounds', 'weapons', 'plants', 'maps'], []]);
  assert.deepEqual(disk.maps.map(({id}) => id), JSON.parse(readFileSync('assets/maps/catalog.json')).maps);
  assert.ok(disk.limits.every(({used, limit}) => used <= limit) && disk.sizes.every(({bytes}) => bytes > 0));

  // A mistake of each kind in one call: none hides another.
  const wrong = await check([['replace', '/materials/deck/rows/0/columns', 0], ['replace', '/sounds/cues/cues/2/gain', 9], ['replace', '/weapons/launcher/damage', 0], ['replace', '/weapons/finishes/finishes/0/roughness', 2],
    ['replace', '/weapons/longrail/zoom', -1], ['replace', '/plants/plants/plants/2/hang', 99], ['replace', '/meshes/crate/rows/3/by', 900], ['replace', '/enemies/crawler/shapes/0/top', [0, 0, 0]],
    ['replace', '/maps/assemblies/start/objects/0/room', 'nowhere']]);
  assert.deepEqual(found(wrong).sort(([, a], [, b]) => a - b), [['invalid_value', 0, '/materials/deck/rows/0/columns'], ['invalid_value', 1, '/sounds/cues/cues/2/gain'], ['invalid_value', 2, '/weapons/launcher/damage'],
    ['invalid_value', 3, '/weapons/finishes/finishes/0/roughness'], ['invalid_value', 4, '/weapons/longrail/zoom'], ['invalid_value', 5, '/plants/plants/plants/2/hang'], ...found(wrong).filter(([, index]) => index > 5).sort(([, a], [, b]) => a - b)]);
  assert.deepEqual(new Set(found(wrong).map(([, index]) => index).filter(index => index > 5)), new Set([6, 7, 8]));
  assert.ok(wrong.errors.every(({message}) => message));
  const plant = wrong.errors.find(({index}) => index === 5);
  assert.deepEqual([plant.actual, typeof plant.expected], [99, 'string']);

  // What uses a document counts: a mesh on an enemy on a map, a cue of a weapon, a weapon on a map.
  const crated = ['add', '/enemies/crawler/shapes/-', {op: 'mesh', part: JSON.parse(readFileSync('assets/enemies/crawler.json')).parts[0].id, mesh: 'crate', at: [0, 0, 1]}];
  const [mesh, enemy, cue, weapon, catalog, short] = await Promise.all([check([crated, ['remove', '/meshes/crate']]), check([['remove', '/enemies/crawler']]), check([['remove', '/sounds/cues/cues/0']]), check([['remove', '/weapons/launcher']]),
    check([['remove', '/weapons/catalog/modes/2'], ['remove', '/weapons/catalog/equipped/1']]), check([['replace', '/finishes/finishes/0/roughness', .5]])]);
  assert.equal(found(mesh).length, 1);
  assert.deepEqual([found(mesh)[0].slice(0, 2), /^\/enemies\/crawler\/shapes\/\d+\/mesh$/.test(found(mesh)[0][2])], [['unknown_reference', 0], true]);
  assert.ok(found(enemy).length && found(enemy).every(([code, , path]) => code === 'unknown_reference' && path.startsWith('/maps/')), JSON.stringify(enemy));
  assert.deepEqual(found(cue), [['unknown_reference', undefined, '/weapons/splitrail/cue']]);
  assert.deepEqual(found(weapon), [['unknown_reference', undefined, '/weapons/catalog/modes/2']]);
  assert.ok(found(catalog).length && found(catalog).every(([code, , path]) => code === 'unknown_reference' && path.startsWith('/maps/')), JSON.stringify(catalog));
  assert.deepEqual(found(short), [['unknown_document', 0, '/finishes/finishes/0/roughness']]);

  // A wrong number leads to the argument, and a wrong field of a template to it by way of its variants.
  const [slats, frame] = await Promise.all([check([['replace', '/maps/fixtures/vent-3/args/count', 1]]), check([['replace', '/maps/fixture-templates/vent/boxes/0/material', 'tin']])]);
  assert.deepEqual(found(slats)[0], ['invalid_value', 0, '/maps/fixtures/vent-3/args/count']);
  assert.deepEqual([found(frame)[0], frame.errors[0].via], [['unknown_reference', 0, '/maps/fixture-templates/vent/boxes/0/material'], ['/maps/fixtures/vent-5/template']]);
  const vents = await call('preview_map', {map: 'level', room: 'start/corridor', changes: [{op: 'replace', path: '/maps/fixture-templates/vent/boxes/3/size/0', value: 8}]});
  assert.match(vents.texts?.[0] ?? vents.error, /vertices/);

  // A bad change is a mistake of the recipes, and a bad argument one of the call.
  const [gone, late, stale, valid, listed, ...refused] = await Promise.all([check([['replace', '/plants/plants/plants/999/hang', 1]]), check([['replace', '/meshes/crate/rows/3/by', -20], ['remove', '/meshes/none']]),
    check([['replace', '/meshes/crate/rows/3/by', -20]], {baseHashes: {'meshes/crate': '0'.repeat(64)}}),
    check([['replace', '/meshes/crate/rows/3/by', -20], ['replace', '/meshes/crate/version', 1], ['add', '/maps/rooms/spare', JSON.parse(readFileSync('assets/maps/rooms/cell.json'))]]),
    check(undefined, {map: 'level', sections: ['rooms']}), call('check_recipes', {map: 'levle'}), call('check_recipes', {sections: ['rooms']}), call('check_recipes', {change: []})]);
  assert.deepEqual([gone, late, stale].map(found), [[['missing_target', 0, '/plants/plants/plants/999/hang']], [['unknown_document', 1, '/meshes/none']], [['stale_document', undefined, '/meshes/crate']]]);
  assert.deepEqual([valid.valid, valid.changed, valid.warnings.map(({code, index, path}) => [code, index, path])],
    [true, ['/maps/rooms/spare', '/meshes/crate'], [['no_change', 1, '/meshes/crate/version'], ['not_listed', undefined, '/maps/rooms/spare']]]);
  assert.deepEqual([listed.maps.map(({id}) => id), listed.maps[0].sections.map(({name}) => name)], [['level'], ['rooms']]);
  assert.deepEqual(refused.map(({error}) => error.split(':')[0]), ['map', 'sections', 'change']);

  // The mistake leads to the fix, and the same changes then go to the preview.
  const {hash, document} = (await call('get_recipe', {path: 'meshes/crate'})).data, baseHashes = {'meshes/crate': hash}, path = '/meshes/crate/rows/3/by';
  const first = await check([['replace', path, 900]], {baseHashes});
  assert.equal(first.errors[0].path, path);
  const changes = [{op: 'replace', path, value: document.rows[3].by * 2}];
  assert.equal((await call('check_recipes', {changes, baseHashes})).data.valid, true);
  const shown = await call('preview_mesh', {mesh: 'crate', changes, baseHashes, before: true});
  assert.deepEqual([shown.pictures.length, shown.pictures[0].equals(shown.pictures[1])], [2, false]);
  assert.match((await call('preview_mesh', {mesh: 'crate', changes, baseHashes: {'meshes/crate': '0'.repeat(64)}})).error, /^baseHashes: assets\/meshes\/crate\.json has changed since you read it/);
  // One that the files do not have has nothing before it.
  const lid = await call('preview_mesh', {mesh: 'lid', before: true, changes: [{op: 'add', path: '/meshes/lid', value: {...document, id: 'lid', rows: document.rows.slice(0, 1)}}]});
  assert.deepEqual([lid.pictures.length, lid.texts[1]], [1, 'lid is new: the files have none to show before the changes']);
  assert.deepEqual(snapshot('assets'), before);
});

test('an agent finds, reads and tries recipes with the server alone', async t => {
  const {ask, call} = connect(t, '.'), kinds = ['materials', 'weapons', 'enemies', 'meshes', 'plants', 'maps', 'sounds'];
  const {result: {tools}} = await ask('tools/list');
  assert.deepEqual(tools.find(({name}) => name === 'list_recipes').inputSchema.properties.kind.enum, kinds);
  // Each preview says where the format of its recipe is.
  for (const [name, kind] of Object.entries({preview_material: 'materials', preview_weapon: 'weapons', preview_enemy: 'enemies', preview_mesh: 'meshes', preview_plant: 'plants', preview_map: 'maps', check_maps: 'maps'}))
    assert.ok(tools.find(tool => tool.name === name).description.includes(`describe_recipe with kind "${kind}"`), name);
  const pathsOf = async kind => {
    const paths = [];
    for (let after; ;) {
      const {data} = await call('list_recipes', {kind, ...after && {after}});
      paths.push(...data.documents.map(({path}) => path));
      if (!(after = data.next)) return paths;
    }
  };
  const found = await Promise.all(kinds.map(pathsOf));
  found.forEach((paths, i) => assert.deepEqual(paths,
    readdirSync('assets/' + kinds[i], {recursive: true}).filter(file => file.endsWith('.json')).map(file => `${kinds[i]}/${file.slice(0, -5)}`).sort()));
  assert.deepEqual((await call('list_recipes', {})).data.kinds.map(({kind, documents}) => [kind, documents]), kinds.map((kind, i) => [kind, found[i].length]));

  // The documents go unchanged into the calls that try them.
  const get = async path => (await call('get_recipe', {path})).data;
  const [mesh, deck, cell, crawler, launcher] = await Promise.all(['meshes/crate', 'materials/deck', 'maps/rooms/cell', 'enemies/crawler', 'weapons/launcher'].map(get));
  assert.deepEqual([mesh, deck, cell, crawler, launcher].map(({shape}) => shape), ['mesh', 'material', 'template', 'enemy', 'mode']);
  const layer = (await get('materials/catalog')).document.layers.indexOf('deck');
  const pairs = [['preview_mesh', {mesh: 'crate'}, {source: mesh.document}], ['preview_material', {layer}, {rows: deck.document.rows}],
    ['preview_map', {map: 'level'}, {source: {'rooms/cell': cell.document}}], ['check_maps', {}, {source: {'rooms/cell': cell.document, 'enemies/crawler': crawler.document}}],
    ['preview_enemy', {enemy: 'crawler'}, {source: crawler.document}], ['preview_weapon', {weapon: 'launcher'}, {source: {launcher: launcher.document}}]];
  await Promise.all(pairs.map(async ([tool, args, more]) => {
    const [plain, tried] = await Promise.all([call(tool, args), call(tool, {...args, ...more})]);
    assert.equal(tried.error, undefined, tool);
    assert.deepEqual(tried.pictures, plain.pictures, tool);
    // Without rows, preview_material lists them too.
    assert.ok(plain.texts[0].startsWith(tried.texts[0]), tool);
  }));

  // What a description gives is enough to check a document, and its example compiles.
  const read = async (kind, name) => (await call('describe_recipe', {kind, ...name && {name}})).data;
  const meshes = await read('meshes');
  assert.ok(meshes.rules.length && !meshes.more, 'a small format comes whole');
  assert.deepEqual(mistakes(meshes.shapes.mesh.schema, mesh.document, meshes.$defs), []);
  assert.deepEqual(mistakes(meshes.shapes.mesh.schema, {...mesh.document, rows: [{op: 'inset', by: 0}]}, meshes.$defs).length, 1);
  const {example} = meshes.shapes.mesh;
  assert.equal((await call('preview_mesh', {mesh: example.id, source: example})).error, undefined);
  for (const kind of kinds) {
    const {texts: [words], data} = await call('describe_recipe', {kind}), all = [...Object.keys(data.shapes), ...Object.keys(data.$defs ?? {}), ...Object.keys(data.more ?? {})];
    assert.ok(Buffer.byteLength(words) <= 10_000 && Buffer.byteLength(JSON.stringify(data)) <= 13_000, kind);
    for (const name of all) assert.ok(words.includes(`- ${name}: `) || words.includes(`\n${name}: `) || words.includes(`- ${name}, in ${kind}/`), `${kind} ${name}`);
    // Each name leads to its fields, and what it refers to is there or named.
    await Promise.all(all.map(async name => {
      const {texts: [words], data} = await call('describe_recipe', {kind, name}), {schema} = data.shapes?.[name] ?? {schema: data.$defs?.[name]};
      assert.ok(schema && words.includes(`\n${name}: `), `${kind} ${name}`);
      for (const [, part] of JSON.stringify(data).matchAll(/"#\/\$defs\/([^"]+)"/g)) assert.ok(data.$defs?.[part] || data.more?.[part], `${kind} ${name}: ${part}`);
      assert.ok(Buffer.byteLength(JSON.stringify(data)) <= 15_000, `${kind} ${name}`);
    }));
  }
  assert.deepEqual(Object.keys((await read('maps', 'stairs')).$defs), ['operator.stairs']);
  assert.equal((await call('describe_recipe', {kind: 'meshes', name: 'bevel'})).error,
    'name: unknown "bevel", must be one of mesh, row, row.box, row.hull, row.select, row.inset, row.extrude, row.material');
  assert.equal((await call('describe_recipe', {})).error, 'kind: missing');
  assert.equal((await call('describe_recipe', {kind: 'music'})).error, `kind: is "music", must be one of ${kinds.join(', ')}`);
});

test('previews hold the texels and vertices that the page generates', async () => {
  const page = new WebAssembly.Instance(new WebAssembly.Module(readFileSync('dist/game.wasm'))).exports;
  const preview = createPreviewWasm(new WebAssembly.Instance(new WebAssembly.Module(previewWasm())));
  const pageBytes = (at, length) => Buffer.from(page.memory.buffer, at, length);
  for (const [layer, name] of LAYERS.entries()) {
    const material = shippedMaterial(layer);
    assert.equal(material === undefined, name === 'empty', name);
    if (!material) continue;
    const {bytes} = material;
    const length = page.generate_layer(512, layer), {albedo, normalMetalEmission} = preview.previewMaterial(bytes, layer);
    assert.ok(pageBytes(page.ptr(layout.PTR_ALBEDO), length).equals(albedo), name + ' albedo');
    assert.ok(pageBytes(page.ptr(layout.PTR_NORMALS), length).equals(normalMetalEmission), name + ' normals');
  }
  for (const weapon of catalog.modes) {
    const {bytes, omitted, slot} = await compileWeapon(weapon);
    const {vertices, count} = preview.previewWeapon(bytes, slot, omitted);
    assert.equal(page.weapon_generate(slot), count);
    assert.ok(pageBytes(page.weapon_ptr(), count * 28).equals(Buffer.from(vertices.buffer)), weapon);
  }
  // The crawler is the level's first enemy, so its vertices come first.
  const w = starter(new WebAssembly.Module(readFileSync('dist/game.wasm')))(256), {mesh} = previewEnemy({enemy: 'crawler', state: 'warning'});
  assert.equal(mesh.stride, layout.VERTEX_STRIDE);
  assert.ok(Buffer.from(w.memory.buffer, w.ptr(layout.PTR_PART_MESH), mesh.vertices.byteLength).equals(Buffer.from(mesh.vertices.buffer)), 'crawler');
  // It is drawn as the recipe says, at the first pulse: the lamp level and lit red.
  const lamp = mesh.rows.subarray(16, 32), {warning} = JSON.parse(readFileSync('assets/enemies/crawler.json')).poses;
  assert.ok(Math.abs(Math.asin(-lamp[7]) * 180 / Math.PI - warning.lamp) < .1);
  assert.deepEqual([...lamp.subarray(14)].map(v => Math.round(v * 100)), [100, warning.red]);
  assert.deepEqual(JSON.parse(/ STATES: \[&str; \d+\] = (\[[^\]]+\])/.exec(readFileSync('src/entity.rs', 'utf8'))[1]), STATES);
});

test('a plant alone is the model that the island grows', () => {
  const e = starter(new WebAssembly.Module(readFileSync('dist/game.wasm')))(64), module = new WebAssembly.Module(previewWasm());
  sealIn(e);
  const all = (kind, ptr, length) => new kind(e.memory.buffer, e.ptr(ptr), length);
  const corners = all(Float32Array, layout.PTR_MODELS, e.island_count(1) * 12), triangles = all(Uint16Array, layout.PTR_MODEL_INDICES, e.island_count(2));
  const {plants} = readPlants(JSON.parse(readFileSync('assets/plants/plants.json')));
  let nc = 0, ni = 0;
  plants.forEach((plant, i) => {
    const model = createPreviewWasm(new WebAssembly.Instance(module)).previewPlant(plant.words, i, layout), row = [...all(Float32Array, layout.PTR_MODEL_TABLE, plants.length * 8).subarray(i * 8 + 1, i * 8 + 7)];
    assert.deepEqual([...model.corners], [...corners.subarray(nc, nc += model.corners.length)], plant.id);
    assert.deepEqual([...model.triangles].map(n => n + (nc - model.corners.length) / 12), [...triangles.subarray(ni, ni += model.triangles.length)], plant.id);
    assert.deepEqual([model.triangles.length, model.height, model.ball, model.pulse, model.side, model.crown], row, plant.id);
    // Every view but the player's has all it is about in the picture.
    const cell = {points: grown(model, plant.height), size: plant.height, from: plant.from, roots: plant.roots};
    for (const view of ['side', 'above']) {
      const {rows} = camera(view, [cell], .87, layout), at = (row, [x, y, z]) => row[0] * x + row[1] * y + row[2] * z + row[3];
      assert.ok(cell.points.every(p => at(rows[3], p) > 0 && Math.abs(at(rows[0], p)) < at(rows[3], p) && Math.abs(at(rows[1], p)) < at(rows[3], p)), `${plant.id} ${view}`);
    }
  });
  // The rock is the rest.
  assert.deepEqual([corners.length - nc, triangles.length - ni], [117 * 12, 192 * 3]);
});

test('a plant recipe has pictures, next to the file if asked', async t => {
  const {call} = connect(t, '.'), show = args => call('preview_plant', args), replace = (path, value) => [{op: 'replace', path, value}];
  for (const [args, message] of [
    [{}, 'plant: missing'],
    [{plant: 'oak'}, /^plant: unknown "oak", must be one of emergent, canopy, /],
    [{plant: 'fern', before: true}, 'before: needs changes or source'],
    [{plant: 'fern', view: 'below'}, /^view: is "below", must be one of side, /],
    [{plant: 'fern', source: {trees: {}}}, 'source: unknown document "trees", must be plants'],
    [{plant: 'fern', changes: replace('/plants/plants/0/height', 99)}, 'assets/plants/plants.json: emergent.height: 99 is outside 0.2..=60'],
  ]) {
    const {error} = await show(args);
    typeof message === 'string' ? assert.equal(error, message) : assert.match(error ?? '', message);
  }
  const alone = await show({plant: 'fern'});
  try {
    createRequire(import.meta.url)('playwright');
  } catch {
    assert.match(alone.error, /Playwright is not installed/);
    return t.skip('Playwright is not installed');
  }
  assert.equal(alone.error, undefined);
  assert.match(alone.texts[0], /^fern: 212 corners, 264 triangles, [\d.]+ m to the top .*\n\/plants\/plants\/3: \{"id":"fern"/);
  const both = await show({plant: 'fern', views: ['side', 'crown'], before: true, changes: replace('/plants/plants/3/limbs', 4)});
  assert.match(both.texts?.[0] ?? both.error, /^fern: 212 → 137 \(-75\) corners/);
  assert.match(both.texts[0], /cells: fern side before, fern side after, fern crown before, fern crown after$/);
  assert.ok(alone.pictures[0].length > 1e5 && both.pictures[0].length > 1e5);
});

// The page adds what rooms.rs makes for it alone: the lift's slab, the door with
// its status lamp, and the pickups. Everything else is in the listing's records.
test('a map\'s picture holds the vertices of the page\'s own mesh', () => {
  const page = drive(new WebAssembly.Instance(new WebAssembly.Module(readFileSync('dist/game.wasm'))).exports);
  const count = page.init(64), stride = layout.VERTEX_STRIDE;
  const own = new Float32Array(page.memory.buffer, page.ptr(layout.PTR_VERTICES), count * stride).slice();
  const preview = createPreviewWasm(new WebAssembly.Instance(new WebAssembly.Module(previewWasm())));
  const listing = readFileSync(join(compileMaps().out_dir, 'level.txt'), 'utf8');
  const mesh = preview.previewMap(mapRecords(listing).flat());
  assert.equal(mesh.stride, stride);
  // The page adds the rooms that each triangle faces, numbers its lamps' diffusers
  // (layer 4) from 16, and the strips beside the airlock's locked door (9) are red (11).
  for (let i = stride - 1; i < own.length; i += stride) {
    own[i] %= layout.LAYER_SPAN;
    if (own[i] > 15 && own[i] < 80) own[i] = 4;
    if (own[i] == 11 && own[i - 6] < -74) own[i] = 9;
  }
  const triangles = ({buffer}) => Array.from({length: buffer.byteLength / stride / 12}, (_, i) => Buffer.from(buffer, i * stride * 12, stride * 12).toString('latin1'));
  const left = new Map();
  for (const t of triangles(own)) left.set(t, (left.get(t) ?? 0) + 1);
  for (const t of triangles(mesh.vertices)) {
    assert.ok(left.get(t) > 0, 'a triangle that the page does not draw');
    left.set(t, left.get(t) - 1);
  }
  const extra = [...left].flatMap(([t, n]) => Array(n).fill(Buffer.from(t, 'latin1').readFloatLE(stride * 4 - 4)));
  // Slabs of the airlock's locked door (2), the lifts (6) and the door (8), its status lamp (10), a boost (12) and health (13).
  assert.deepEqual([...new Set(extra)].sort((a, b) => a - b), [2, 6, 8, 10, 12, 13]);
  assert.equal(mesh.count + 3 * extra.length, count);

  // Refused records leave the next call working.
  for (const [records, status] of [[[], -1], [Array(16).fill(0), -1], [[8, ...Array(16).fill(0)], -3], [[7, ...Array(16).fill(0)], -5],
    [[0, 0, 0, 0, 0, 9, 9, 9, 9999, 0, 0, 9, 1, 1, 1, 0, -1], -8]]) assert.throws(() => preview.previewMap(records), {status});
  assert.equal(preview.previewMap(mapRecords(listing).flat()).count, mesh.count);

  // The start is marked where the page puts the player, and where a map that
  // extends the level moves it.
  page.draw();
  const eye = new Float32Array(page.memory.buffer, page.ptr(layout.PTR_FRAME) + layout.FRAME_EYE_START * 4, 3);
  const mark = (args, corner, size) => {
    const {width, height, pixel} = read(previewMap(args).picture), scale = Math.min(100, 1368 / Math.max(...size));
    const [x, y] = [args.at[0] - corner[0], corner[1] - args.at[1]].map(v => Math.round(v * scale + 16));
    assert.ok(x < width && y < height);
    return pixel(x, y);
  };
  assert.deepEqual(mark({map: 'level', room: 'start/corridor', at: [eye[0], -eye[2]]}, [-6.2, 12.4], [12.4, 24.6]), MARKS.start);
  assert.deepEqual(mark({map: 'walker', room: 'terminal/fork', at: [1.5, 32]}, [-3.2, 36.7], [6.4, 6.4]), MARKS.start);
});

test('the operator list has every operator and limit in Rust', () => {
  const source = readFileSync('src/modules/materials/materials.rs', 'utf8');
  const codes = [...source.matchAll(/^(?:pub\(super\) )?const ([A-Z]+): u8 = (\d+);/gm)].map(([, name, code]) => [name, +code]);
  const counts = JSON.parse(/PARAM_COUNT: \[u8; \d+\] = (\[[^\]]+\])/.exec(source)[1]);
  // A warp is a field of a row, and an instruction of its own in Rust.
  const all = Object.entries({...OPERATORS, warp: WARP}).sort(([, a], [, b]) => a.code - b.code);
  assert.deepEqual(codes.map(([, code]) => code), counts.map((_, code) => code));
  assert.deepEqual(all.map(([name, {code, operands}]) => [name.toUpperCase(), code, operands.length]),
    codes.slice(1).map(([name, code]) => [name, code, counts[code]]));

  // Rust refuses exactly the values outside the listed limits.
  const preview = createPreviewWasm(new WebAssembly.Instance(new WebAssembly.Module(previewWasm())));
  const status = bytes => {
    try {
      preview.previewMaterial(bytes);
      return 'accepted';
    } catch (error) {
      return error.status === -3 ? `refused ${error.instruction} ${error.operand}` : error.message;
    }
  };
  // The format that describe_recipe gives has the same fields and limits as that table.
  const described = describeMaterials().parts, limits = ({minimum, maximum, items}) => items ? limits(items) : [minimum, maximum];
  for (const [name, {inputs, params, result}] of Object.entries(OPERATORS)) {
    const {properties, required} = described['row.' + name].schema, optional = params.filter(({fallback}) => fallback !== undefined);
    assert.deepEqual(Object.keys(properties).filter(field => field !== 'warp'), [...result ? ['id'] : [], 'op', ...inputs, ...params.map(param => param.name)], name);
    assert.deepEqual(Object.keys(properties).filter(field => !required.includes(field)), [...optional.map(param => param.name), ...'warp' in properties ? ['warp'] : []], name);
    for (const {name: param, min, max, fallback} of params) assert.deepEqual([...limits(properties[param]), properties[param].default], [min, max, fallback], `${name} ${param}`);
  }
  for (const [name, {code, operands}] of all) {
    // All at their least, then all at their most.
    for (const end of ['min', 'max']) assert.equal(status([code, ...operands.map(o => o[end]), 0]), 'accepted', `${name} ${end}`);
    operands.forEach(({name: operand, min, max}, k) => {
      for (const value of [min - 1, max + 1]) if (value >= 0 && value <= 255)
        assert.equal(status([14, 0, code, ...operands.map((o, i) => i === k ? value : o.min), 0]), `refused 1 ${k}`, `${name} ${operand} ${value}`);
    });
  }

  // A program without NORMAL is flat, whatever the preview before it left.
  const flat = Uint8Array.of(OPERATORS.shade.code, 0, 0), before = materialPicture(preview.previewMaterial(flat));
  preview.previewMaterial(compileRows(EXAMPLE));
  assert.ok(materialPicture(preview.previewMaterial(flat)).equals(before));
});
