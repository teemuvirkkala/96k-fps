// What a change does to the generated content (#342): each part by name, and a reply
// that stays short. test/compare-builds.test.mjs runs the whole tool.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS, fit, reportBuilds} from '../tools/compare-builds.mjs';
import {compareCompiled, compareEnemies, compareIsland, compareMaterials, compareMusic, comparePage, comparePlants, compareSounds} from '../tools/compare-content.mjs';

const NAMES = ['old', 'new'];

// Four texels of a layer, all alike.
const layer = (id, texel = 100, change = () => {}) => {
  const made = {id, albedo: new Uint8Array(16).fill(texel), normals: new Uint8Array(16).fill(texel)};
  change(made);
  return made;
};
const materials = (...layers) => ({side: 2, layers});

test('a material says how many texels of which channel differ, whatever its layer', () => {
  const old = materials(layer('deck'), layer('pipe', 50), null, layer('lamp', 9));
  assert.deepEqual(compareMaterials(old, old, NAMES), {changed: false, names: [], left: [], text: 'materials: the same 3 as old'});
  const painted = materials(layer('deck', 100, ({albedo, normals}) => { albedo[1] += 6; albedo[2] -= 3; albedo[4] += 2; normals[7] = 0; }), layer('pipe', 50), null, layer('lamp', 9));
  assert.deepEqual(compareMaterials(old, painted, NAMES), {changed: true, names: ['material deck'], left: [],
    text: 'materials: 1 of 3 changed since old\n  deck: albedo 50% of the texels by 6 at most, 4 on average; emission 25% of the texels by 100 at most, 100 on average'});
  const swapped = compareMaterials(old, materials(layer('pipe', 50), layer('deck'), null, layer('lamp', 9)), NAMES);
  assert.deepEqual([swapped.changed, swapped.names, swapped.text], [true, ['order of the materials'], 'materials: the same 3 as old\n  another order: pipe, deck, none, lamp']);
  // Another one in a place leaves the order of the rest.
  const other = compareMaterials(old, materials(layer('deck'), layer('rust', 50), null, layer('lamp', 9)), NAMES);
  assert.deepEqual([other.names, other.text], [['material pipe', 'material rust'], 'materials: 2 of 4 changed since old\n  pipe: only in old\n  rust: only in new']);
});

test('a plant says how far its corners move, or how many it has', () => {
  const plant = (id, change = () => {}) => {
    const made = {id, corners: new Float32Array(36), triangles: Uint16Array.of(0, 1, 2), table: [20, 3, 1, 2, 1, 3]};
    change(made);
    return made;
  };
  const text = change => comparePlants([plant('palm'), plant('fern')], [plant('palm', change), plant('fern')], NAMES).text.split('\n')[1];
  assert.equal(comparePlants([plant('palm')], [plant('palm')], NAMES).text, 'plants: the same 1 as old');
  assert.equal(text(({corners}) => { corners[12] = .003; corners[13] = .004; corners[24] = .001; corners[8] = 1; }), '  palm: 3 corners, 1 triangle, 2 moved, 5 mm at most, 1 with other sway');
  assert.equal(text(({triangles}) => triangles.reverse()), '  palm: 3 corners, 1 triangle, triangles between other corners');
  assert.equal(text(plant => { plant.corners = new Float32Array(48); plant.table[0] = 21; }), '  palm: 3 → 4 (+1) corners, 1 triangle, height 20 → 21');
});

test('an enemy says what its mesh and its numbers do, and one that the page lacks is not compared', () => {
  const corner = (x, y, z) => [x, y, z, 0, 0, 1, 0, 0, 2];
  const enemy = (id, hp, x) => ({id, fields: {recipe: {hp}}, triangles: Float32Array.of(...corner(x, 0, 0), ...corner(x + .1, 0, 0), ...corner(x, .1, 0))});
  const side = (...placed) => ({placed, others: ['strider']});
  assert.deepEqual(compareEnemies(side(enemy('crawler', 45, 0)), side(enemy('crawler', 45, 0)), NAMES),
    {changed: false, names: [], left: ["the enemy strider, which the page's level does not place"], text: 'enemies: the same 1 as old'});
  const {names, text} = compareEnemies(side(enemy('crawler', 45, 0), enemy('mite', 5, 0)), side(enemy('crawler', 50, .02), enemy('mite', 5, 0)), NAMES);
  assert.deepEqual(names, ['enemy crawler']);
  assert.deepEqual(text.split('\n'), ['enemies: 1 of 2 changed since old, places in cm from the joint of each part',
    '  crawler: triangles 1 moved', '    moved x +2 cm, 1 piece, 1 dark metal: x 0..10, y 0, z 0..10', '  crawler: /recipe/hp 45 → 50']);
  // A walker has no rows of its own to compare.
  const walker = hp => ({id: 'strider', fields: {recipe: {hp}}});
  assert.deepEqual(compareEnemies({placed: [walker(1)], others: []}, {placed: [walker(1)], others: []}, NAMES).left, ['the mesh of strider']);
});

test('sounds give the largest difference and music the first bar', () => {
  const cues = (...samples) => ({rate: 1000, cues: [{id: 'open', samples: Float32Array.from(samples)}, {id: 'close', samples: Float32Array.of(0, 1)}]});
  const text = (...samples) => compareSounds(cues(0, .5, -.25), cues(...samples), NAMES).text.split('\n').slice(1);
  assert.deepEqual(text(0, .5, -.25), []);
  assert.deepEqual(text(0, .5, -.125), ['  open: 3 ms, 0.125 apart at most, 25% of its loudest sample']);
  assert.deepEqual(text(0, .5), ['  open: 3 → 2 (-1) ms, 0 apart at most, 0% of its loudest sample']);
  const style = (...bars) => [{id: 'shore', bars}];
  assert.equal(compareMusic(style(['a', 'b'], ['c', 'd']), style(['a', 'b'], ['c', 'e']), NAMES).text, 'music: 1 of 1 changed since old\n  shore: from bar 2 at intensity 1');
  assert.match(compareMusic(style(['a', 'b'], ['c', 'd']), style(['a', 'x'], ['c', 'y']), NAMES).text, /shore: from bar 2 at every intensity$/);
});

test('the island says where its ground and its plants differ', () => {
  const grid = {side: 2, row: 1, step: 5, seam: .1};
  const island = (change = () => {}) => {
    // Render x, height, z, then the kind and its height.
    const made = {seed: 42, own: 42, exit: 74.5, kinds: ['palm', 'rock'], span: 100, grid, ground: new Float32Array(16), cover: new Uint8Array(8), plants: Float32Array.of(3, 0, -84.5, 20, 4, 1, -94.5, 101)};
    change(made);
    return made;
  };
  const lines = change => compareIsland(island(), island(change), NAMES).text.split('\n');
  assert.deepEqual(lines(), ['island: the same ground and 2 plants for seed 42 as old']);
  assert.deepEqual(lines(({ground, cover}) => { ground[12] = 1.5; cover[1] = 9; }), ['island: changed since old, for seed 42, places in m from the exit',
    '  another height at 1 of 4 points, by 1.5 m at most: x 0, y 0', '  another shade of the trees at 1 of 4 points, by 9 of 255 at most: x -5, y -0.1']);
  assert.deepEqual(lines(({plants}) => { plants[4] = 6; }).slice(1), ['  1 rock only in old: x 4, y 20', '  1 rock only in new: x 6, y 20']);
  assert.deepEqual(lines(island => { island.own = 7; }).slice(1), ["  the map's own seed 42 → 7"]);
  // Kinds go by name, so another order in the recipes moves nothing.
  assert.equal(lines(island => { island.kinds.reverse(); island.plants[3] = 120; island.plants[7] = 1; }).length, 1);
});

test('compiled files and the page go by their bytes', () => {
  const file = (bytes, hash) => ({bytes, hash});
  assert.equal(compareCompiled({a: file(3, 'x'), b: file(3, 'x'), c: file(1, 'z')}, {a: file(3, 'y'), b: file(5, 'y'), c: file(1, 'z')}, NAMES).text,
    'compiled: 2 of 3 files changed since old\n  a: 3 bytes as before, but others\n  b: 3 → 5 (+2) bytes');
  const page = (bytes, hash, packed) => ({bytes, hash, sizes: {wasm: {raw: 2000, packed}}});
  assert.equal(comparePage(page(1000, 'x', 900), page(1000, 'x', 900), NAMES).text, 'page: byte for byte the same as old');
  assert.equal(comparePage(page(1000, 'x', 900), page(1000, 'y', 900), NAMES).text.split('\n')[0], 'page: 1,000 bytes as in old, but others, 1.0% of 98,304');
  assert.equal(comparePage(page(1000, 'x', 900), page(990, 'y', 890), NAMES).text.split('\n').at(-1), '| wasm | 2,000 | 890 | 0 | −10 |');
});

test('a reply names what a side cannot give, and what follows from another change', () => {
  const page = (bytes, hash) => ({value: {bytes, hash, sizes: {}}}), files = hash => ({value: {'materials.bin': {bytes: 1, hash}}});
  const side = (name, texel, parts) => ({name, parts: {materials: {value: materials(layer('deck', texel))}, music: {value: []}, compiled: files('x'), page: page(9, 'x'), ...parts}});
  const only = parts => ({parts});
  const missing = PARTS.filter(part => !['materials', 'music', 'compiled', 'page'].includes(part));
  const alike = reportBuilds([side('old', 1, {music: {error: 'it has no INTENSITY'}}), side('new', 1)]).split('\n');
  assert.deepEqual(alike.slice(0, 2), ['page: byte for byte the same as old', 'same: materials and compiled files']);
  assert.ok(alike.includes('not compared: music, which old does not give: it has no INTENSITY'));
  for (const part of missing) assert.ok(alike.some(line => line.startsWith(`not compared: ${part}, which old does not give: `)), part);
  assert.equal(alike.at(-1), 'Code and shaders are not compared, only the bytes of the page.');

  const first = (...args) => reportBuilds(...args).split('\n')[0];
  assert.equal(first([side('old', 1), side('new', 2, {compiled: files('y'), page: page(8, 'y')})]), 'changed since old: material deck');
  assert.equal(first([side('old', 1), side('new', 1, {compiled: files('y'), page: page(8, 'y')})]), 'changed since old: compiled files');
  assert.equal(first([side('old', 1), side('new', 1, {page: page(9, 'y')})]), 'changed since old: page');
  assert.equal(reportBuilds([side('old', 1), side('new', 1, {page: page(9, 'y')})], only(['materials'])), 'materials: the same 1 as old');
  const many = Array.from({length: 30}, (_, i) => 'm' + i), list = texel => ({materials: {value: materials(...many.map(id => layer(id, texel)))}});
  assert.match(first([side('old', 1, list(1)), side('new', 1, list(2))]), /: material m0, .*, material m7, 22 more of material$/);
  // Half a megabyte of names, but not in the reply.
  const long = Array.from({length: 9000}, (_, i) => `x${i}`.padEnd(60, '-')), wide = hash => ({compiled: {value: Object.fromEntries(long.map(id => [id, {bytes: 1, hash}]))}});
  const sides = [side('old', 1, wide('x')), side('new', 1, wide('y'))], reply = reportBuilds(sides, only(['compiled']));
  assert.ok(Buffer.byteLength(reply) < 10_000);
  assert.match(reply, /^\((\d+) of 9001 lines left out: npm run compare-builds -- old --parts compiled --all\)$/m);
  assert.ok(Buffer.byteLength(reportBuilds(sides)) < 2000, '8 lines of a list unless its part is named');
  assert.equal(reportBuilds(sides, {parts: ['compiled'], all: true}).match(/^ {2}x/gm).length, 9000);
});

test('the longest text gives way, and every byte is counted', () => {
  const texts = ['a\nb', Array(500).fill('0123456789').join('\n'), 'c'], kept = fit(texts, 300, i => ` from ${i}`);
  assert.deepEqual([kept[0], kept[2]], [texts[0], texts[2]]);
  assert.match(kept[1], /^(0123456789\n)+\(\d+ of 500 lines left out from 1\)$/);
  assert.equal(+/\((\d+) of/.exec(kept[1])[1] + kept[1].match(/^0/gm).length, 500);
  assert.ok(kept.reduce((sum, text) => sum + Buffer.byteLength(text) + 1, 0) <= 300);
  assert.deepEqual(fit(texts, 1e5, () => ''), texts);
});
