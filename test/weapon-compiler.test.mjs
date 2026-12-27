import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {catalog, resolveModes} from '../src/applications/game/weapon-catalog.js';
import {readCues} from '../src/modules/audio/cues.js';
import {baseNames, splitrail} from '../src/applications/game/splitrail.js';
import {compileWeapons, anchors, glassAxis} from '../tools/compile-weapons.mjs';
import {finishConstants} from '../tools/weapon-finishes.mjs';
import {warp} from '../src/applications/game/weapons.js';
import {compile} from '../tools/pack-weapons.mjs';
import {ring} from '../bench/weapon-mesh/a.mjs';
import {weaponMeshes} from '../bench/weapon-mesh/reference.mjs';

function checkBuild(source, files, wasm) {
  const modes = resolveModes(source);
  const e = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  const rows = JSON.parse(files['weapons.json']);
  const stream = files['weapons.bin'];
  assert.equal(Buffer.from(wasm).indexOf(stream) >= 0, true);
  assert.equal(rows.length, modes.length);
  const ptr = e.weapon_ptr();
  const expected = weaponMeshes(ring, modes, v => v), {report, rows: ranges} = compile({modes});
  // The stream folds copies and mirror images into one row, so the mesh has the shapes of a list
  // in another order, the same for each weapon. places: where each vertex of the reference is.
  const places = ranges.flat().flatMap(([from, to]) => Array.from({length: to - from}, (_, i) => from + i));
  assert.equal(new Set(places).size, report.vertices);
  for (const [k, mode] of modes.entries()) {
    const {name, speed, zoom, kick, cue, caliber, cost, energy, charge, cycle, equip,
      damage, piercing, charged, headshot, accessories} = mode;
    assert.deepEqual(rows[k], {name, speed, zoom, kick, cue, caliber});
    assert.ok(cue < e.cue_count());
    assert.deepEqual(Array.from({length: 14}, (_, i) => e.weapon_rule(k, i)),
      [source.capacity, cost, source.reload, charge, cycle, equip, energy, Math.floor(speed),
        damage, piercing, charged?.damage ?? 0, charged?.piercing ?? 0, headshot, accessories]);
    const n = e.weapon_generate(k);
    assert.equal(n, report.vertices);
    assert.equal(e.weapon_ptr(), ptr);
    const v = new Float32Array(e.memory.buffer, ptr, n * 7);
    assert.equal(v.length, expected[k].length);
    let error = 0;
    for (const [i, place] of places.entries()) for (let j = 0; j < 7; j++) {
      const [now, before] = [v[7 * place + j], expected[k][7 * i + j]];
      if (j === 6) assert.equal(now, before);
      // Normals on a smoothing threshold may round either way (#181).
      else if (j > 2 && expected[k].near.has(i)) continue;
      else error = Math.max(error, Math.abs(now - before));
    }
    assert.ok(error < .00006, name + ' maximum error ' + error);
    const snapshot = v.slice();
    assert.equal(e.weapon_generate(k), n);
    assert.ok(v.every((x, i) => x === snapshot[i]));
  }
  assert.equal(e.weapon_rule(modes.length, 0), 0);
  assert.equal(e.weapon_generate(modes.length), 0);
}

test('the production Wasm matches both reference meshes, slots and anchors', () => {
  const source = catalog(), files = compileWeapons(source);
  assert.deepEqual(compileWeapons(source), files);
  assert.ok(files['weapons.bin'].length < compileWeapons(source, false)['weapons.bin'].length);
  checkBuild(source, files, readFileSync('dist/game.wasm'));
  const [barrel, label, edge, plasma] = anchors(resolveModes(source));
  assert.deepEqual(barrel, [[2.78, .56, 0], [4.8, .18, 0], [4.4, .2, 0]]);
  assert.ok(Math.abs(label[1][0] + 1.85) < 1e-10);
  assert.equal(edge[1][0], -2.596);
  assert.ok(Math.abs(plasma[1][2] - .514596) < 1e-10);
});

test('gun.frag takes the screen\'s centre from the display and every mode leaves it there', () => {
  const read = change => id => {
    const doc = JSON.parse(readFileSync('assets/weapons/' + id + '.json'));
    if (id === 'assemblies') change(doc.assemblies.display.filter(row => row.material === 9));
    return doc;
  };
  let screen;
  assert.equal(finishConstants(read(blocks => [screen] = blocks)).REAR_SCREEN_Y, '0.61');
  const {at: [x, y], size: [length, height, width]} = screen;
  assert.equal(finishConstants(read(([rear]) => rear.at[1] = .5)).REAR_SCREEN_Y, '0.5');
  assert.throws(() => finishConstants(read(([rear]) => rear.at[2] = .1)), /assemblies.json: the display/);
  // The 0.70 x 0.30 image leaves room for a bezel.
  assert.ok(width > .72 && height > .32);
  for (const mode of resolveModes(catalog())) {
    // Warps may slide the screen along X, but gun.frag reads one height and width.
    for (const z of [-width / 2, width / 2])
      assert.deepEqual(warp(0, [x - length / 2, y, z], [mode]).slice(1), [y, z]);
  }
});

test('finishes and carvings become GLSL, and bad data names its file and field', () => {
  const read = id => JSON.parse(readFileSync('assets/weapons/' + id + '.json'));
  const built = (change = () => {}) => {
    const doc = read('finishes');
    change(doc);
    return finishConstants(id => id === 'finishes' ? doc : read(id));
  };
  assert.deepEqual(built(), finishConstants());
  assert.equal(built().FINISH_METALNESS, '(M==0.||M==2.?0.9:M==1.||M==4.?1.:0.)');
  assert.equal(built(s => Object.values(s.finishes).forEach((finish, i) => finish.wear = i ? .5 : 1)).FINISH_WEAR, '(M==0.?1.:0.5)');
  assert.equal(built(s => s.finishes[4].color = [1, .5, 0]).COPPER_COLOR, 'vec3(1.,0.5,0.)');
  assert.equal(built(s => s.carvings = []).CARVINGS, '');
  assert.equal(built(s => s.carvings = [{face: 'back', material: 2, y: [.88, null], z: [null, .5],
    grooves: [{center: [0, .965], half: [.262, .03], radius: .03, width: .012}],
    screws: [{center: [-.1, .958], offset: [.315, 0], radius: .03}]}]).CARVINGS,
  'if(back&&M==2.&&P.y>0.88&&abs(P.z)<0.5){cut(P.zy-vec2(0.,0.965),vec2(0.262,0.03),0.03,0.012);' +
    'screw(vec2(abs(P.z+0.1)-0.315,P.y-0.958),0.03);}');
  for (const [field, change] of [
    ['version', s => s.version = 2],
    ['extra', s => s.extra = 1],
    ['finishes.3', s => delete s.finishes[3]],
    ['finishes.6', s => s.finishes[6] = s.finishes[0]],
    ['finishes.1.color', s => s.finishes[1].color = [1, 1]],
    ['finishes.1.color', s => s.finishes[1].color[2] = 1.1],
    ['finishes.2.metalness', s => s.finishes[2].metalness = '1'],
    ['finishes.5.roughness', s => s.finishes[5].roughness = 0],
    ['finishes.3.wear', s => s.finishes[3].wear = 2],
    ['finishes.4.wear', s => delete s.finishes[4].wear],
    ['finishes.5.gloss', s => s.finishes[5].gloss = 1],
    ['carvings', s => delete s.carvings],
    ['carvings[1].face', s => s.carvings[1].face = 'constructor'],
    ['carvings[0].material', s => s.carvings[0].material = 10],
    ['carvings[2].x', s => s.carvings[2].x = [1, -1]],
    ['carvings[2].y', s => s.carvings[2].y = [null, null]],
    ['carvings[4].z', s => s.carvings[4].z = [-.5, null]],
    ['carvings[4]', s => delete s.carvings[4].grooves],
    ['carvings[0].grooves[0].center', s => s.carvings[0].grooves[0].center = [0, 9]],
    ['carvings[0].grooves[0].half', s => s.carvings[0].grooves[0].half[0] = 0],
    ['carvings[0].grooves[0].radius', s => s.carvings[0].grooves[0].radius = .05],
    ['carvings[0].grooves[0].width', s => delete s.carvings[0].grooves[0].width],
    ['carvings[3].screws[0].offset', s => s.carvings[3].screws[0].offset = [0, -.1]],
    ['carvings[3].screws[0].radius', s => s.carvings[3].screws[0].radius = NaN],
  ]) assert.throws(() => built(change), {message: 'Invalid weapon field finishes.json ' + field});
});

test('direct Cargo rebuilds from a catalog edit with zero and three carried attachments', t => {
  // No generated files, npm packages or local build artifacts enter this copy.
  const cwd = mkdtempSync(join(tmpdir(), 'splitrail-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['Cargo.toml', 'Cargo.lock', 'build.rs', 'rooms.rs', 'recipes', '.cargo', 'rust-toolchain.toml',
    'package.json', 'src', 'tools', 'assets']) cpSync(path, join(cwd, path), {recursive: true});
  const file = join(cwd, 'assets/weapons/catalog.json');
  const manifest = JSON.parse(readFileSync(file));
  const source = catalog();
  source.modes.push({id: 'short', extends: 'longrail', name: 'SHORT', cycle: 400, additions: [],
    base: baseNames.filter(name => name !== 'frame'), parts: [['tube', 2, 4, .18, 0, .1, .2]]},
    {id: 'light', extends: 'short', name: 'LIGHT', cost: 3, charge: 500, zoom: 1, energy: 1,
      charged: {damage: 40, piercing: 2}, accessories: [], headshot: 10,
      secondary: 'High Power', speed: 100, kick: ['standard', 90], cue: 'shot'});
  // The row of `short` as a file has it.
  const named = ({parts}) => parts && {parts: [{op: 'tube', material: 2, at: [4, .18, 0], radius: .1, length: .2}]};
  for (const mode of source.modes.slice(manifest.modes.length)) {
    manifest.modes.push(mode.id);
    writeFileSync(join(cwd, 'assets/weapons', mode.id + '.json'), JSON.stringify({version: 1, ...mode, ...named(mode)}));
  }
  for (const edit of ['bare', 'equipped', 'mode']) {
    if (edit === 'mode') {
      const mode = source.modes.find(m => m.id === 'short');
      mode.cycle = 450;
      writeFileSync(join(cwd, 'assets/weapons/short.json'), JSON.stringify({version: 1, ...mode, ...named(mode)}));
    } else {
      source.equipped = edit === 'bare' ? [] : ['short', 'longrail', 'light'];
      writeFileSync(file, JSON.stringify({...manifest, equipped: source.equipped}));
    }
    const messages = execFileSync('cargo', ['build', '--locked', '--release', '--target-dir', 'target',
      '--message-format=json-render-diagnostics'], {cwd, encoding: 'utf8'});
    const {out_dir} = messages.trim().split('\n').map(line => JSON.parse(line))
      .find(m => m.reason === 'build-script-executed');
    const files = compileWeapons(source);
    for (const [name, data] of Object.entries(files))
      assert.ok(readFileSync(join(out_dir, name)).equals(Buffer.from(data)), name);
    checkBuild(source, files, readFileSync(join(cwd, 'target/wasm32-unknown-unknown/release/game.wasm')));
  }
});

test('invalid authoring references, packed fields and geometry identify the bad path', () => {
  for (const [path, change] of [
    [/capacity/, s => s.capacity = 128],
    [/reload/, s => s.reload = 65536],
    [/equipped/, s => s.equipped = ['a', 'b', 'c', 'd']],
    [/equipped/, s => s.equipped = ['longrail', 'longrail']],
    [/equipped/, s => s.equipped = ['missing']],
    [/id/, s => s.modes[1].id = 'splitrail'],
    [/extends/, s => s.modes[1].extends = 'unknown'],
    [/cycle/, s => s.modes[1].extends = 'longrail'],
    [/assemblies/, s => s.modes[1].additions[1].assembly.repeat.count = Infinity],
    [/assemblies/, s => s.modes[1].base = ['receiver', 'absent']],
    [/cost/, s => s.modes[0].cost = 31],
    [/secondary/, s => s.modes[1].charge = 20],
    [/cue/, s => s.modes[1].cue = 'unknown'],
    [/kick/, s => s.modes[0].kick = ['unknown', 1]],
    [/speed/, s => s.modes[0].speed = Infinity],
    [/energy/, s => s.modes[2].energy = 0],
    [/energy/, s => s.modes[2].energy = 31],
    [/damage/, s => s.modes[2].damage = 0],
    [/damage/, s => delete s.modes[1].damage],
    [/piercing/, s => s.modes[2].piercing = 16],
    [/headshot/, s => s.modes[1].headshot = 5],
    [/charged/, s => delete s.modes[0].charged],
    [/charged/, s => s.modes[0].charged = {damage: 100}],
    [/charged/, s => s.modes[1].charged = {damage: 1, piercing: 0}],
    [/accessories/, s => s.modes[0].accessories = ['flashlight', 'laser']],
    [/accessories/, s => s.modes[0].accessories = ['flashlight', 'flashlight']],
    [/accessories/, s => s.modes[0].accessories = ['scope']],
    [/accessories/, s => s.modes[1].accessories = ['flashlight']],
    [/caliber/, s => s.modes[2].caliber = 0],
    [/warps/, s => s.modes[1].warps[0][1] = 3],
    [/warps/, s => s.modes[1].warps[0][4] = .4],
    [/warps/, s => s.modes[1].warps = Array(33).fill([0,0,0,1,2,1])],
    [/parts/, s => s.modes[0].parts = [['tube', 1, 0]]],
    [/parts/, s => s.modes[0].parts = [['tube', 10, 0,0,0,1,1]]],
    [/parts/, s => s.modes[0].parts = [['tube', 2, 0,0,0,1,1,256]]],
    [/parts/, s => s.modes[0].parts = [['tube', 2, 0,0,0,1,1,0,24,.1,.95]]],
    [/parts/, s => s.modes[0].parts = [['tube', 2, 0,0,0,1,1,0,24,0,0]]],
    [/vertices/, s => s.modes[0].parts = Array(40).fill(['tube', 2, 0,0,0,1,1])],
  ]) {
    const source = catalog();
    change(source);
    assert.throws(() => compileWeapons(source), path);
  }
});

test('a wrong sound names its cue and field', () => {
  const FILE = 'assets/sounds/cues.json', document = () => JSON.parse(readFileSync(FILE));
  const cueOf = (source, id = 'crash') => source.cues.find(cue => cue.id === id), layersOf = (source, id) => cueOf(source, id).layers;
  assert.deepEqual(Object.values(readCues(document(), FILE)), document().cues);
  for (const [message, change] of [
    ['version must be 1', s => s.version = 2],
    ['cues is missing', s => delete s.cues],
    ['cues must be a list of cues', s => s.cues = []],
    ['cues[1].id is "Shot", must be lowercase letters, digits, _ and -, starting with a letter', s => s.cues[1].id = 'Shot'],
    ['cues[1].id is "shot", which an earlier cue has', s => s.cues[1].id = 'shot'],
    ['shot: loop is unknown', s => s.cues[0].loop = true],
    ['crash: ms is missing', s => delete cueOf(s).ms],
    ['crash: ms is 6001, must be 20 to 6000', s => cueOf(s).ms = 6001],
    ['crash: gain is 1.1, must be 0.01 to 1', s => cueOf(s).gain = 1.1],
    ['crash: layers is missing', s => delete cueOf(s).layers],
    ['crash: layers must be a list of 1 to 12', s => layersOf(s).length = 0],
    ['crash: layers must be a list of 1 to 12', s => layersOf(s).push(...layersOf(s), ...layersOf(s))],
    ['crash: layers[0].kind is undefined, must be slide, noise, thump, ring', s => layersOf(s)[0] = [430]],
    ['crash: layers[0].kind is "bell", must be slide, noise, thump, ring', s => layersOf(s)[0].kind = 'bell'],
    ['crash: layers[0].decay is missing', s => delete layersOf(s)[0].decay],
    ['crash: layers[2].low is unknown', s => layersOf(s)[2].low = 100],
    ['crash: layers[3].count is 2.5, must be a whole number', s => layersOf(s)[3].count = 2.5],
    ['crash: layers[0].gain is "1", must be 0.01 to 4', s => layersOf(s)[0].gain = '1'],
    ['crash: layers[1].at is 1500, not before the cue\'s end at 1500 ms', s => layersOf(s)[1].at = 1500],
    ['breath: layers[0].ms is 2900, past the cue\'s end at 2800 ms', s => layersOf(s, 'breath')[0].ms = 2900],
    ['breath: layers[0].release is 2801, longer than its layer of 2800 ms', s => layersOf(s, 'breath')[0].release = 2801],
  ]) {
    const source = document();
    change(source);
    assert.throws(() => readCues(source, FILE), {message: `${FILE}: ${message}`});
  }
});

test('versioned recipes round-trip, reject invalid references and compile deterministically', () => {
  const read = id => JSON.parse(readFileSync(new URL('../assets/weapons/' + id + '.json', import.meta.url)));
  const docs = {catalog: read('catalog')};
  for (const id of docs.catalog.modes) docs[id] = read(id);
  const load = () => catalog(id => docs[id]);
  const saved = JSON.stringify(docs);
  assert.deepEqual(compileWeapons(load()), compileWeapons());
  assert.equal(JSON.stringify(docs), saved);
  const reopened = JSON.parse(saved);
  reopened.longrail.additions[0].parameters.length = 3;
  assert.notDeepEqual(compileWeapons(catalog(id => reopened[id]))['weapons.bin'], compileWeapons()['weapons.bin']);
  docs.longrail.additions[0].assembly = 'constructor';
  assert.throws(load, /longrail.additions\[0\].assembly/);
  docs.longrail.version = 2;
  assert.throws(load, /longrail.json version/);
  docs.catalog.modes[0] = '../invalid';
  assert.throws(load, /catalog.json modes\[0\]/);
  docs.catalog.version = 2;
  assert.throws(load, /catalog.json version/);
});

test('base assemblies expand bounded repeats in order and reject invalid profiles', () => {
  const part = {op: 'tube', material: 2, at: [1, 0, 0], radius: .1, length: .2};
  const row = {op: 'repeat', count: 3, step: [.5, 0, 0], rows: [part]};
  const source = {version: 1, order: ['grip'], assemblies: {grip: [row]}};
  const expand = rows => splitrail(ring, {...source, assemblies: {grip: rows}})[0];
  assert.deepEqual(expand([row]).map(p => p[2]), [1, 1.5, 2]);
  for (const [bad, message] of [
    [{...row, count: 33}, /Invalid assemblies.json grip\[0\].count$/],
    [{...row, rows: [{...part, radius: '1'}]}, /Invalid assemblies.json grip\[0\].rows\[0\].radius$/],
    [{op: 'ring', count: 0, radius: .1, row: part}, /grip\[0\].count$/],
    [{op: 'ring', count: 8, radius: .1, row: {...part, op: 'block'}}, /grip\[0\].row$/],
    [{...part, op: 'cone'}, /grip\[0\].op$/],
    [{...part, cut: 1}, /grip\[0\].cut$/],
    [{...part, length: undefined}, /grip\[0\].length$/],
    [['tube', 2, 1, 0, 0, .1, .2], /grip\[0\].op$/],
  ]) assert.throws(() => expand([bad]), message);
  // One row and a group of rows, on both sides of the middle.
  const side = {op: 'block', material: 1, at: [0, 0, .5], size: [1, 1, .1]}, plate = {op: 'plate', material: 2, z: .3, depth: .1, bevel: 0, points: [[0, 0], [1, 0], [0, 1]]};
  assert.deepEqual(expand([{...side, mirror: true}]).map(p => p[4]), [.5, -.5]);
  assert.deepEqual(expand([{op: 'mirror', rows: [side, plate]}]).map(p => [p[0], p[0] === 'plate' ? p[2] : p[4]]),
    [['block', .5], ['plate', .3], ['block', -.5], ['plate', -.3]]);
});

test('a screw row expands into its three tubes, facing away from the centre', () => {
  const expand = (at, radius) => splitrail(ring, {version: 1, order: ['grip'], assemblies: {grip: [{op: 'screw', at, radius}]}})[0];
  assert.deepEqual(expand([-.97, -.104, .467], .037), [
    ['tube', 3, -.97, -.104, .467, .037, .025, 2, 16],
    ['tube', 5, -.97, -.104, .481, .02886, .018, 2, 12],
    ['tube', 3, -.97, -.104, .491, .01517, .012, 2, 6],
  ]);
  assert.deepEqual(expand([0, 0, -.311], .054).map(row => row[4]), [-.311, -.325, -.335]);
  for (const [bad, field] of [[[[0, 0, .3]], 'radius'], [[[0, 0, 0], .1], 'at'], [[[0, 0, .3], 0], 'radius'], [[[0, 0, .3], '.1'], 'radius'], [[[0, 0], .1], 'at']])
    assert.throws(() => expand(...bad), new RegExp(`grip\\[0\\].${field}$`));
});

test('optical glass shares one axis that the build gives gun.frag', () => {
  assert.equal(glassAxis(resolveModes(catalog())), 'vec2(1.25,0.)');
  assert.equal(glassAxis([{parts: [['tube', 2, 0, 0, 0, 1, 1]]}]), 'vec2(0)');
  assert.throws(() => glassAxis([{parts: [['tube', 8, 0, 1, 0, .2, .01], ['tube', 8, 3, 1.1, 0, .2, .01]]}]), /one axis/);
  assert.throws(() => glassAxis([{parts: [['tube', 8, 0, 1, 0, .2, .01, 1]]}]), /along X/);
});
