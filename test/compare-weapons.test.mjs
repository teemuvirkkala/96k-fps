// The weapons against a git revision (#300): the comparison of rows and the report,
// then the whole tool in a clone of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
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
const report = (change, options) => reportWeapons(side(), side(change), ['old', 'new'], options).split('\n');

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
  const other = reportWeapons({...side(), documents: arrays.documents}, side(), ['old', 'new']).split('\n');
  assert.deepEqual(other, ['weapons: same meshes, recipe, other fields and recorded values as old', 'not compared: the rows, which are written in another form']);
  // Long lists are cut, and older revisions may not compute a value.
  const long = report(({assemblies}) => assemblies.assemblies.body.push(...Array(5).fill(row('tube', 1, 7))), {limit: 2, more: ': all'});
  assert.equal(long.find(line => line.startsWith('  and')), '  and 3 lines more: all');
  assert.deepEqual(reportWeapons({...side(), recorded: {}}, side(), ['old', 'new']).split('\n'),
    ['weapons: same meshes, rows, recipe and other fields as old', 'left out, since old does not give them: the values in test/a.test.mjs']);
});

test('the tool compares a removed block, and a side that this compiler refuses', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'compare-weapons-')), tests = ['attachments', 'build', 'weapon-recipe-c'].map(name => `test/${name}.test.mjs`);
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['.mcp.json', '.gitignore', 'Cargo.toml', 'Cargo.lock', 'build.rs', 'rooms.rs', 'recipes', '.cargo', 'rust-toolchain.toml', 'package.json', 'package-lock.json',
    'src', 'tools', 'assets', 'bench/frame', 'bench/weapon-mesh', ...tests]) cpSync(path, join(cwd, path), {recursive: true});
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'));
  const {GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE, ...env} = process.env;
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], {cwd, env, encoding: 'utf8'}).trim();
  const compare = (...args) => new Promise(done => execFile('node', ['tools/compare-weapons.mjs', ...args], {cwd, env},
    (error, stdout, stderr) => done({code: error?.code ?? 0, stdout: stdout.trim(), stderr: stderr.trim()})));
  git('init', '-q', '-b', 'main');
  writeFileSync(join(cwd, '.git/info/exclude'), 'node_modules\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  const file = join(cwd, 'assets/weapons/assemblies.json'), source = readFileSync(file, 'utf8');
  const write = change => {
    const document = JSON.parse(source);
    change(document.assemblies.display);
    writeFileSync(file, JSON.stringify(document));
  };

  // A branch whose own compiler takes two screens, as before #299.
  git('switch', '-qc', 'two-screens');
  const check = join(cwd, 'tools/weapon-finishes.mjs'), strict = readFileSync(check, 'utf8');
  writeFileSync(check, strict.replace('blocks.length !== 1', 'blocks.length < 1'));
  assert.notEqual(readFileSync(check, 'utf8'), strict);
  const second = {op: 'block', material: 9, at: [-.47, .075, .505], size: [.84, .39, .014], bevel: 0};
  write(display => display.splice(1, 0, second));
  git('commit', '-qam', 'two screens');
  git('switch', '-q', 'main');

  // The working tree without the block at the front of the display's roof.
  const block = JSON.parse(source).assemblies.display[3];
  write(display => display.splice(3, 1));
  const status = git('status', '--porcelain'), base = git('rev-parse', '--short', 'main');
  const removed = await compare('main');
  assert.deepEqual([removed.code, removed.stderr], [0, '']);
  const [head, ...lines] = removed.stdout.split('\n'), weapons = JSON.parse(readFileSync(join(cwd, 'assets/weapons/catalog.json'))).modes;
  assert.equal(head, `weapons: changed since ${base}`);
  lines.slice(0, weapons.length).forEach((line, i) => assert.match(line, new RegExp(`^${weapons[i]}: [\\d,]+ → [\\d,]+ \\(-84\\) vertices, triangles 28 only in ${base}$`)));
  assert.deepEqual(lines.slice(3, 5), ['rows: 1 removed', `  removed /assemblies/assemblies/display/3  ${JSON.stringify(block)}`]);
  assert.match(lines[5], /^recipe of all together: .* bytes.*, [\d,]+ → [\d,]+ \(-84\) vertices$/);
  assert.equal(lines[6], 'recorded in tests:');
  assert.equal(lines.at(-1), 'same: other fields');
  // The old values are the ones in the tests, so this fails if a test records another.
  const recorded = lines.slice(7, -1).map(line => /^  (\S+), (.*): (\w+) → (\w+), not there yet$/.exec(line).slice(1));
  assert.deepEqual(recorded.map(([test, name]) => [test, name]), [[tests[0], 'mesh of splitrail'], [tests[0], 'mesh of longrail'], [tests[1], 'BASE_VERTICES'], [tests[2], 'base vertices'], [tests[2], 'full vertices']]);
  for (const [test, , old] of recorded) assert.ok(readFileSync(test, 'utf8').includes(old), `${test} ${old}`);

  // Its own compiler builds the other side, though the one here refuses it.
  git('checkout', '-q', '--', '.');
  const two = await compare('two-screens');
  assert.deepEqual([two.code, two.stderr], [0, '']);
  assert.equal(two.stdout.match(/ \(-36\) vertices, triangles 12 only in /g).length, weapons.length);
  assert.ok(two.stdout.includes(`rows: 1 removed\n  removed /assemblies/assemblies/display/1  ${JSON.stringify(second)}\n`));

  // A revision against itself, through the server. Both sides are kept by now.
  const ask = {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'compare_weapons', arguments: {revision: 'main'}}};
  const answer = execFileSync('node', ['tools/mcp.mjs'], {cwd, env, input: JSON.stringify(ask) + '\n', encoding: 'utf8'});
  assert.deepEqual(JSON.parse(answer).result, {content: [{type: 'text', text: `weapons: same meshes, rows, recipe, other fields and recorded values as ${base}`}]});
  assert.equal(status, 'M assets/weapons/assemblies.json');
  assert.equal(git('status', '--porcelain'), '');
  assert.deepEqual(readdirSync(join(cwd, 'target/compare')).filter(name => !name.endsWith('.kept')), []);
  assert.equal((await compare('--upload-pack=x')).stderr, 'Usage: npm run compare-weapons -- [revision] [--all]');
});
