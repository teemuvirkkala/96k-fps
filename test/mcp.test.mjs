// The recipe server (#93, ADR-0084): its protocol, each tool, and that a preview
// shows what the game generates.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {createInterface} from 'node:readline';
import {inflateSync} from 'node:zlib';
import {layout, starter} from './frame.mjs';
import {MITE} from './mite.mjs';
import {compileRows, shippedMaterial} from '../tools/compile-materials.mjs';
import {SECTIONS} from '../tools/maps.mjs';
import {LAYERS, OPERATORS} from '../tools/operators.mjs';
import {STATES, VIEWS, materialPicture} from '../tools/picture.mjs';
import {createPreviewWasm} from '../tools/preview-wasm.mjs';
import {compileWeapon, previewEnemy, previewWasm} from '../tools/preview.mjs';

const PLATE = {id: 'plate', op: 'brick', columns: 2, rows: 2, inset: 3, bevel: 2}, NORMAL = {op: 'normal', in: 'plate', strength: 12};
const EXAMPLE = [PLATE, {op: 'color', in: 'plate', from: [84, 98, 116], to: [132, 148, 166]}, NORMAL];
const catalog = JSON.parse(readFileSync('assets/weapons/catalog.json'));

// Starts the server as .mcp.json says. Every line on stdout must be an answer.
function connect(t, cwd, env = process.env) {
  const {command, args} = JSON.parse(readFileSync(join(cwd, '.mcp.json'))).mcpServers.recipes;
  const server = spawn(command, args, {cwd, env, stdio: ['pipe', 'pipe', 'pipe']}), waiting = new Map();
  t.after(() => server.kill());
  let last = 0, errors = '';
  server.stderr.on('data', data => errors += data);
  createInterface({input: server.stdout}).on('line', line => {
    const message = JSON.parse(line);
    assert.equal(message.jsonrpc, '2.0');
    assert.ok(waiting.has(message.id), line.slice(0, 200));
    waiting.get(message.id)(message);
    waiting.delete(message.id);
  });
  server.on('exit', () => waiting.forEach(done => done({error: {message: 'exited: ' + errors}})));
  const write = text => server.stdin.write(text + '\n');
  const ask = (method, params, id = ++last) => new Promise(done => {
    waiting.set(id, done);
    write(JSON.stringify({jsonrpc: '2.0', id, method, params}));
  });
  return {server, write, ask, waiting, async call(name, args) {
    const {result, error} = await ask('tools/call', {name, arguments: args});
    assert.equal(error, undefined);
    const texts = result.content.filter(c => c.type === 'text').map(c => c.text);
    if (result.isError) return {error: texts.join('\n')};
    const pictures = result.content.filter(c => c.type === 'image').map(c => {
      assert.equal(c.mimeType, 'image/png');
      return Buffer.from(c.data, 'base64');
    });
    return {texts, pictures};
  }};
}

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

// The size and pixels of a PNG from tools/picture.mjs.
function read(picture) {
  assert.equal(picture.toString('latin1', 0, 8), '\x89PNG\r\n\x1a\n');
  const chunks = {};
  for (let at = 8; at < picture.length;) {
    const length = picture.readUInt32BE(at);
    chunks[picture.toString('latin1', at + 4, at + 8)] = picture.subarray(at + 8, at + 8 + length);
    at += length + 12;
  }
  assert.ok(chunks.IEND);
  const width = chunks.IHDR.readUInt32BE(0), height = chunks.IHDR.readUInt32BE(4), rows = inflateSync(chunks.IDAT);
  assert.equal(rows.length, (width * 3 + 1) * height);
  const pixel = (x, y) => [0, 1, 2].map(k => {
    let sum = 0;
    for (let i = 0; i <= x; i++) sum += rows[y * (width * 3 + 1) + 1 + i * 3 + k];
    return sum & 255;
  });
  return {width, height, pixel};
}

// Every file of a folder outside target/ with its contents.
function snapshot(dir) {
  return Object.fromEntries(readdirSync(dir, {recursive: true}).filter(file => !/^target(\/|$)/.test(file) && statSync(join(dir, file)).isFile())
    .sort().map(file => [file, createHash('sha256').update(readFileSync(join(dir, file))).digest('hex')]));
}

test('a fresh clone without npm packages serves every tool over stdio', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'mcp-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['.mcp.json', 'Cargo.toml', 'Cargo.lock', 'build.rs', 'rooms.rs', '.cargo', 'rust-toolchain.toml',
    'package.json', 'src', 'tools', 'assets']) cpSync(path, join(cwd, path), {recursive: true});
  const before = snapshot(cwd);
  const {ask, call, write, waiting} = connect(t, cwd, freshCargo(t));

  const {result: hello} = await ask('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '1'}});
  assert.equal(hello.protocolVersion, '2025-06-18');
  assert.ok(hello.capabilities.tools);
  assert.equal((await ask('initialize', {protocolVersion: '1999-01-01'})).result.protocolVersion, '2025-11-25');
  write('{"jsonrpc":"2.0","method":"notifications/initialized"}');
  const {result: {tools}} = await ask('tools/list');
  assert.deepEqual(tools.map(tool => tool.name), ['list_operators', 'preview_material', 'preview_weapon', 'preview_enemy', 'check_maps']);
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
  for (const line of listing.split('\n')) assert.match(line, /^\w+: solids \d+\/256, supports \d\/8, lights \d+\/32, vertices [\d,]+\/32,000$/);

  // Mistakes name the row and the field, and the next call works.
  for (const [args, message] of [
    [{layer: 0, rows: [{...PLATE, columns: 0}, NORMAL]}, 'rows[0] brick: columns is 0, must be a whole number 1 to 128'],
    [{layer: 0, rows: [PLATE, {op: 'shade', in: 'plat'}, NORMAL]}, 'rows[1] shade: in is "plat", which no row makes'],
    [{layer: 0, rows: []}, /^rows: must be a list of rows/],
    [{layer: 0, program: EXAMPLE}, 'program: unknown argument, must be one of layer, rows, channels'],
    [{layer: 6}, 'layer 6 (empty) has no material: pass rows'],
    [{layer: 10}, 'layer: is 10, must be 0 to 9'],
    [{layer: '0'}, 'layer: must be an integer'],
    [{}, 'layer: missing'],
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
  assert.match(shipped[8].texts[0], /\nassets\/materials\/wall-panels\.json, for layer 9, full wall plate:\n/);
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
  finishes.finishes[0].roughness = 2;
  for (const [args, message] of [
    [{weapon: 'pistol'}, 'weapon: unknown "pistol", must be one of splitrail, longrail, launcher'],
    [{weapon: 'launcher', view: 'below'}, `view: is "below", must be one of ${Object.keys(VIEWS).join(', ')}`],
    [{weapon: 'launcher', source: {launcher: {...document('launcher'), damage: 0}}}, 'Invalid weapon field launcher.damage'],
    [{weapon: 'launcher', source: {luncher: {}}}, /^source: unknown document "luncher"/],
    [{weapon: 'launcher', source: {finishes}}, 'Invalid weapon field finishes.json finishes.0.roughness'],
  ]) {
    const {error} = await call('preview_weapon', args);
    typeof message === 'string' ? assert.equal(error, message) : assert.match(error ?? '', message);
  }

  // One map, with parts of its listing. The longest replies are cut and say so.
  const sections = Object.keys(SECTIONS), line = id => listing.split('\n').find(text => text.startsWith(id + ':'));
  assert.equal((await call('check_maps', {map: 'level'})).texts[0], line('level'));
  for (const map of mapIds) for (const chosen of [sections, ...sections.map(name => [name])]) {
    const [reply] = (await call('check_maps', {map, sections: chosen})).texts;
    assert.ok(reply.startsWith(line(map) + '\n'), map);
    assert.deepEqual([...reply.matchAll(/^(\w+):$/gm)].map(([, name]) => name), chosen);
    assert.ok(Buffer.byteLength(reply) <= 10_000, `${map} ${chosen}: ${Buffer.byteLength(reply)} bytes`);
    const left = reply.match(/^\((\d+) of (\d+) left out: /m);
    // The walker's map is the level with one more enemy.
    assert.equal(!!left, ['level', 'walker'].includes(map) && chosen === sections, `${map} ${chosen}`);
    if (left) assert.equal(reply.match(/^LIGHT /gm).length, left[2] - left[1]);
  }

  // Maps that are not saved: the service bay 50 cm north, behind a longer corridor.
  const mapDocument = path => JSON.parse(readFileSync(join(cwd, `assets/maps/${path}.json`)));
  const wasm = () => createHash('sha256').update(readFileSync(join(cwd, 'target/wasm32-unknown-unknown/release/game.wasm'))).digest('hex');
  const build = () => execFileSync('node', ['tools/maps.mjs'], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
  const shippedMaps = [build(), wasm()];
  const start = mapDocument('assemblies/start'), level = mapDocument('level'), corridor = mapDocument('rooms/start-corridor');
  corridor.size[1] += 50;
  start.rooms.forEach((room, i) => room.at[1] += i ? 50 : 25);
  level.assemblies.find(({id}) => id === 'terminal').at[1] += 50;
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
  for (const [args, message] of [
    [{map: 'levle'}, `map: unknown "levle", must be one of ${mapIds.join(', ')}`],
    [{sections: ['rooms']}, 'sections: needs map'],
    [{map: 'level', sections: ['parts']}, `sections[0]: is "parts", must be one of ${sections.join(', ')}`],
    [{source: {'rooms/spare': spare}}, /^source: unknown document "rooms\/spare", must be one of assemblies\/gantry, .*, themes\/service-lamp, walker$/],
    [{source: {catalog: {...more, templates: ['../../../src/x']}, 'rooms/../../../src/x': {}}}, /^source: unknown document/],
  ]) {
    const {error} = await call('check_maps', args);
    typeof message === 'string' ? assert.equal(error, message) : assert.match(error ?? '', message);
  }
  assert.deepEqual([build(), wasm()], shippedMaps, 'a tried map reaches no build');
  assert.deepEqual(readdirSync(join(cwd, 'target')).filter(name => name.startsWith('map-source')), [], 'no tried source is kept');
  assert.deepEqual(snapshot(cwd), before, 'no tool writes outside target/');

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
  assert.ok(Buffer.from(w.memory.buffer, w.ptr(layout.PTR_ENEMY_MESH), mesh.vertices.byteLength).equals(Buffer.from(mesh.vertices.buffer)), 'crawler');
  // It is drawn as the recipe says, at the first pulse: the lamp level and lit red.
  const lamp = mesh.rows.subarray(16, 32), {warning} = JSON.parse(readFileSync('assets/enemies/crawler.json')).poses;
  assert.ok(Math.abs(Math.asin(-lamp[7]) * 180 / Math.PI - warning.lamp) < .1);
  assert.deepEqual([...lamp.subarray(14)].map(v => Math.round(v * 100)), [100, warning.red]);
  assert.deepEqual(JSON.parse(/ STATES: \[&str; \d+\] = (\[[^\]]+\])/.exec(readFileSync('src/entity.rs', 'utf8'))[1]), STATES);
});

test('the operator list has every operator and limit in Rust', () => {
  const source = readFileSync('src/materials.rs', 'utf8');
  const codes = [...source.matchAll(/^(?:pub\(super\) )?const ([A-Z]+): u8 = (\d+);/gm)].map(([, name, code]) => [name, +code]);
  const counts = JSON.parse(/PARAM_COUNT: \[u8; \d+\] = (\[[^\]]+\])/.exec(source)[1]);
  // Rust's other u8 constants are panel widths, listed after the operators.
  const operators = codes.slice(0, counts.length);
  assert.deepEqual(operators.map(([, code]) => code), counts.map((_, code) => code));
  assert.deepEqual(Object.entries(OPERATORS).map(([name, {code, operands}]) => [name.toUpperCase(), code, operands.length]),
    operators.slice(1).map(([name, code]) => [name, code, counts[code]]));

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
  for (const [name, {code, operands}] of Object.entries(OPERATORS)) {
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
