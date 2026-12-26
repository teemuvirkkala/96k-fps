// The weapons against a git revision (#300): the comparison of rows and the report.
// test/compare-builds.test.mjs runs the whole tool.
import test from 'node:test';
import assert from 'node:assert/strict';
import {compareRows, reportWeapons} from '../tools/compare-weapons.mjs';

test('rows pair up in order, and one of the same operator in the same place has changed', () => {
  const [a, b, c, d] = [['block', 1], ['tube', 2], ['block', 3], ['plate', 4]];
  assert.deepEqual(compareRows([a, b, c], [a, b, c]), {removed: [], added: [], changed: []});
  assert.deepEqual(compareRows([a, b, c], [a, c]), {removed: [1], added: [], changed: []});
  assert.deepEqual(compareRows([a, c], [d, a, c, b]), {removed: [], added: [0, 3], changed: []});
  assert.deepEqual(compareRows([a, b, c], [a, ['tube', 5], c]), {removed: [], added: [], changed: [[1, 1]]});
  assert.deepEqual(compareRows([a, b, c], [a, d, c]), {removed: [1], added: [1], changed: []});
  assert.deepEqual(compareRows([a, a, b], [a, b, a]), {removed: [1], added: [2], changed: []});
  assert.deepEqual(compareRows([], [a]), {removed: [], added: [0], changed: []});
});

const row = (op, material, x) => ({op, material, x});
// Two weapons of one triangle for each row, side by side, and the rows' documents.
function side(change = () => {}) {
  const documents = {
    catalog: {base: 'gun', equipped: ['long'], modes: ['gun', 'long']},
    assemblies: {order: ['body', 'rail'], assemblies: {body: [row('block', 1, 0), {op: 'mirror', rows: [row('tube', 2, 1)]}], rail: [row('block', 3, 2)]}},
    finishes: {finishes: {0: {color: [0, 0, 0]}}},
    gun: {damage: 3}, long: {base: ['body'], parts: [row('plate', 4, 3)]},
  };
  change(documents);
  const mesh = rows => Float32Array.from(rows.flatMap(row => row.rows ?? [row]).flatMap(({material, x}) => [[x, 0, 0], [x + .5, 0, 0], [x, .5, 0]].flatMap(p => [...p, 0, 0, 1, material])));
  const {body, rail} = documents.assemblies.assemblies, all = [...body, ...rail, ...documents.long.parts];
  return {documents, recipe: Buffer.from(JSON.stringify(all)), meshes: {gun: mesh([...body, ...rail]), long: mesh([...body, ...documents.long.parts])},
    recorded: {'test/a.test.mjs': {count: all.length}}};
}
const report = (change, options) => reportWeapons(side(), side(change), ['old', 'new'], options).text.split('\n');

test('the report names the rows, the weapons that draw them and the fields', () => {
  assert.deepEqual(report(), ['weapons: same meshes, rows, recipe, other fields and recorded values as old']);
  assert.deepEqual(report(({assemblies}) => assemblies.assemblies.rail.pop(), {test: () => 'assert.equal(count, 4)'}).filter(line => !line.startsWith('recipe')), [
    'weapons: changed since old', 'gun: 9 → 6 (-3) vertices, triangles 1 only in old',
    'rows: 1 removed', '  removed /assemblies/assemblies/rail/0  {"op":"block","material":3,"x":2}  (gun)',
    'recorded in tests:', '  test/a.test.mjs, count: 4 → 3, not there yet', 'same: other fields']);
  // Moved by half a unit, with the test up to date.
  const moved = report(({long}) => { long.parts[0].x = 3.5; }, {test: () => ''});
  assert.ok(moved.includes('long: 9 vertices, triangles 1 moved'));
  assert.ok(moved.includes('  changed /long/parts/0  /x 3 → 3.5  (long)'));
  assert.ok(moved.at(-1) === 'same: other fields and recorded values');
  // What the mesh does not show.
  assert.deepEqual(report(({gun, finishes, scout, ...documents}) => { gun.damage = 4; finishes.finishes[0].color[1] = .5; }),
    ['weapons: changed since old', 'other fields: 2 changed', '  /finishes/finishes/0/color/1 0 → 0.5', '  /gun/damage 3 → 4', 'same: meshes, rows, recipe and recorded values']);
  assert.ok(report(documents => { documents.scout = {parts: [row('block', 1, 1)]}; }).includes('  added /scout/parts/0  {"op":"block","material":1,"x":1}  (in no equipped weapon)'));
  // A row in a mirror group is the same as one that says "mirror": true.
  assert.ok(report(({assemblies}) => { assemblies.assemblies.body[1].rows[0].x = 1.5; }).includes('  changed /assemblies/assemblies/body/1/rows/0  /x 1 → 1.5'));
  const alone = report(({assemblies}) => { assemblies.assemblies.body[1] = {...row('tube', 2, 1), mirror: true}; });
  assert.ok(alone.at(-1).includes('rows'), alone.join('\n'));
  // Rows that are arrays, as before #292, are not compared with these.
  const arrays = side(({assemblies}) => { assemblies.assemblies.rail = [['block', 3, 2]]; });
  const other = reportWeapons({...side(), documents: arrays.documents}, side(), ['old', 'new']).text.split('\n');
  assert.deepEqual(other, ['weapons: same meshes, recipe, other fields and recorded values as old', 'not compared: the rows, which are written in another form']);
  // Long lists are cut, and older revisions may not compute a value.
  const long = report(({assemblies}) => assemblies.assemblies.body.push(...Array(5).fill(row('tube', 1, 7))), {limit: 2, more: ': all'});
  assert.equal(long.find(line => line.startsWith('  and')), '  and 3 lines more: all');
  assert.deepEqual(reportWeapons({...side(), recorded: {}}, side(), ['old', 'new']).text.split('\n'),
    ['weapons: same meshes, rows, recipe and other fields as old', 'left out, since old does not give them: the values in test/a.test.mjs']);
});

test('the weapons that changed are named, and shared recipes by their file', () => {
  const names = change => reportWeapons(side(), side(change), ['old', 'new']).names;
  assert.deepEqual(names(), []);
  assert.deepEqual(names(({long}) => { long.parts[0].x = 3.5; }), ['weapon long']);
  assert.deepEqual(names(({gun}) => { gun.damage = 4; }), ['weapon gun']);
  assert.deepEqual(names(({finishes}) => { finishes.finishes[0].color[1] = .5; }), ['weapon finishes']);
  assert.deepEqual(names(documents => { documents.assemblies.assemblies.spare = [row('block', 1, 0)]; }), ['weapons']);
});
