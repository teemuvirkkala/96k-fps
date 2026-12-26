// The level against a git revision (#264): what the comparison sees in
// a mesh and in lists of items, then the whole tool in a clone of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {compareGrid, compareItems, compareTriangles, reportLevels} from '../tools/compare-level.mjs';
import {readDebug} from '../tools/two-builds.mjs';
import {layout} from './frame.mjs';

const wasm = new WebAssembly.Instance(new WebAssembly.Module(readFileSync('dist/game.wasm'))).exports;
const vertices = wasm.init();
const mesh = new Float32Array(wasm.memory.buffer, wasm.ptr(layout.PTR_VERTICES), 9 * vertices).slice();
// Without the rooms that each triangle faces, which the comparison leaves out.
for (let i = 8; i < mesh.length; i += 9) mesh[i] %= layout.LAYER_SPAN;
const level = (triangles, more = {}) => ({page: 1, budget: {}, items: {}, grids: {}, triangles, ...more});
const report = (now, more) => reportLevels(level(mesh), level(now, more), ['old', 'new']);
const same = 'level: same mesh as old';
// The level with some vertices changed. where and change take [position, normal, UV, layer] as 9 floats.
function edited(where, change) {
  const copy = mesh.slice();
  let count = 0;
  for (let i = 0; i < copy.length; i += 9) if (where(copy.subarray(i, i + 9))) change(copy.subarray(i, i + 9)), count++;
  assert.ok(count > 0 && count % 3 === 0);
  return [copy, count / 3];
}
// The breakable crate in the starting corridor, in render metres.
const crate = v => v[8] === 5 && v[0] > 1.9 && v[0] < 3.3 && v[2] > -7.1 && v[2] < -5.7;

test('the order of triangles and corners, and rounding, change nothing', () => {
  const size = 27, count = mesh.length / size, shuffled = new Float32Array(mesh.length);
  for (let i = 0; i < count; i++) {
    // 7919 is a prime that does not divide the count, so every triangle gets a place.
    const from = mesh.subarray(size * i, size * i + size), to = size * (i * 7919 % count), turn = 9 * (i % 3);
    shuffled.set(from.subarray(turn), to);
    shuffled.set(from.subarray(0, turn), to + size - turn);
  }
  assert.notEqual(count % 7919, 0);
  assert.equal(report(shuffled), same);
  assert.equal(report(edited(v => v[8] === 16 || v[8] === 17, v => { v[8] = 33 - v[8]; })[0]), same, 'lamps in another order');
  assert.equal(report(edited(() => true, v => { v[0] += 2e-5; v[1] -= 2e-5; })[0]), same);
});

test('another texture mapping is reported though no triangle moves', () => {
  const [turned] = edited(v => v[8] === 0 && v[2] > -12, v => v.set([v[7], v[6]], 6));
  const {moved, changed, removed, added} = compareTriangles(level(mesh), level(turned));
  assert.deepEqual([moved, removed, added], [[], [], []]);
  assert.ok(changed.length > 0 && changed.every(({layer, what}) => layer === 0 && what === 'mapping'));
  assert.match(report(turned), /^mesh: triangles \d+ in place with another mapping\n  another mapping, \d+ deck: x /m);
});

test('a moved, a repainted, a missing and a new piece each say so', () => {
  const [moved, count] = edited(crate, v => { v[0] += .5; });
  assert.match(report(moved), new RegExp(`^mesh: triangles ${count} moved\n  moved x \\+50 cm, 1 piece, ${count} cargo container: x 200\\.\\.320, y 580\\.\\.700, z 0\\.\\.120$`, 'm'));
  assert.match(report(edited(crate, v => { v[8] = 3; })[0]), new RegExp(`^mesh: triangles ${count} in place with another material$`, 'm'));
  const [gone] = edited(crate, v => v.fill(NaN)), without = gone.filter(v => !Number.isNaN(v));
  assert.match(report(without), new RegExp(`^mesh: triangles ${count} only in old\n  only in old, ${count} cargo container: x 200`, 'm'));
  assert.match(reportLevels(level(without), level(mesh), ['old', 'new']), new RegExp(`^mesh: triangles ${count} only in new$`, 'm'));
  // Twice as wide is not a move.
  const wide = compareTriangles(level(mesh), level(edited(crate, v => { v[0] = 2 * v[0] - 2; })[0]));
  assert.equal(wide.moved.length, 0);
  assert.equal(wide.removed.length, 1);
});

test('items pair up by place, then by the nearest equal one', () => {
  const item = (x, hp = 100, around) => ({name: 'cargo', at: [x, 0, 0], fields: {hp}, around});
  const {moved, changed, removed, added} = compareItems([item(0), item(100), item(200), item(900, 7)], [item(210), item(0, 50), item(100)]);
  assert.deepEqual(moved, [{item: item(200), by: [10, 0, 0]}]);
  assert.deepEqual(changed, [{item: item(0), fields: [{name: 'hp', from: 100, to: 50}]}]);
  assert.deepEqual([removed, added], [[item(900, 7)], []]);
  // What only follows from the place counts there, but not in a move.
  assert.equal(compareItems([item(0, 1, {reach: 1})], [item(0, 1, {reach: 2})]).changed.length, 1);
  assert.equal(compareItems([item(0, 1, {reach: 1})], [item(5, 1, {reach: 2})]).moved.length, 1);
});

test('grids compare the points they share and give the largest difference', () => {
  const grid = (xs, values) => ({size: [xs.length, 1, 1], axes: [xs, [0], [0]], values: Float32Array.from(values)});
  const {count, shared, resized, most, at} = compareGrid(grid([0, 10, 20], [1, 2, 3]), grid([10, 20, 30], [2, 3.5, 9]));
  assert.deepEqual({count, shared, resized, most, at}, {count: 1, shared: 2, resized: [[3, 1, 1], [3, 1, 1]], most: .5, at: [20, 0, 0]});
  // An older revision that does not give the place had the same one.
  assert.equal(compareGrid({...grid([0, 10], [1, 2]), axes: undefined}, grid([0, 10], [1, 2])).count, 0);
  assert.equal(compareGrid({...grid([0, 10], [1, 2]), axes: undefined}, grid([0], [1])), undefined);
});

test('what an older revision does not give is left out by name, and sizes show the change', () => {
  const now = {page: 1200, budget: {solids: 3}, items: {solids: [], entities: []}};
  assert.equal(reportLevels(level(mesh, {page: 1000, budget: {solids: 1}, items: {entities: []}}), level(mesh, now), ['old', 'new']),
    'level: same mesh and entities as old\nleft out, since old does not give them: solids\nbudget: solids 1 → 3 (+2)\npage: 1,000 → 1,200 (+200) bytes');
});

test('values printed by Rust are read back', () => {
  assert.deepEqual(readDebug('[Spawn { kind: Cargo, at: [-265, 0, 1.5], on: -1 }, Walker { route: &[[0.0, 1e-5]], pair: (1, 2) }];\nconst B'),
    [{kind: 'Cargo', at: [-265, 0, 1.5], on: -1}, {route: [[0, 1e-5]], pair: [1, 2]}]);
  assert.deepEqual(readDebug('[];'), []);
});

test('the tool builds both sides, reports a moved crate alone and leaves the clone as it is', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'compare-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['.mcp.json', '.gitignore', 'Cargo.toml', 'Cargo.lock', 'build.rs', 'rooms.rs', 'recipes', '.cargo', 'rust-toolchain.toml',
    'package.json', 'package-lock.json', 'src', 'tools', 'assets', 'bench/frame']) cpSync(path, join(cwd, path), {recursive: true});
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'));
  // As if npm test ran in a git hook, whose variables must not reach the clone.
  const {GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE, ...env} = process.env;
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], {cwd, env, encoding: 'utf8'}).trim();
  const compare = (...args) => new Promise(done => execFile('node', ['tools/compare-level.mjs', ...args], {cwd, env},
    (error, stdout, stderr) => done({code: error?.code ?? 0, stdout: stdout.trim(), stderr: stderr.trim()})));
  git('init', '-q', '-b', 'main');
  writeFileSync(join(cwd, '.git/info/exclude'), 'node_modules\n');
  git('add', '-A');
  git('commit', '-qm', 'base');

  // Two branches: a crate 50 cm east, and a map that does not build.
  const file = join(cwd, 'assets/maps/assemblies/start.json'), source = readFileSync(file, 'utf8');
  const branch = (name, change) => {
    const start = JSON.parse(source);
    change(start);
    git('switch', '-qc', name, 'main');
    writeFileSync(file, JSON.stringify(start));
    git('commit', '-qam', name);
  };
  branch('moved', start => { start.objects.find(({id}) => id === 'hall-crate').at[0] += 50; });
  branch('broken', start => { start.objects[0].room = 'nowhere'; });
  git('switch', '-q', 'main');

  // The same records in another order, and staged, changed and new files.
  const start = JSON.parse(source);
  start.objects.reverse();
  writeFileSync(file, JSON.stringify(start));
  writeFileSync(join(cwd, 'staged.txt'), 'staged');
  git('add', 'staged.txt');
  writeFileSync(join(cwd, 'staged.txt'), 'changed');
  writeFileSync(join(cwd, 'new.txt'), 'new');
  const state = () => [
    git('rev-parse', 'HEAD', 'refs/heads/main'), git('symbolic-ref', 'HEAD'), git('--no-optional-locks', 'status', '--porcelain'), git('worktree', 'list'),
    ...readdirSync(cwd, {recursive: true}).filter(name => !/^(target|node_modules)(\/|$)/.test(name) && statSync(join(cwd, name)).isFile()).sort()
      .map(name => name + createHash('sha256').update(readFileSync(join(cwd, name))).digest('hex')),
  ];
  const before = state(), base = git('rev-parse', '--short', 'main');

  // Both sides are built. The crates' order may change how well the page packs.
  const reordered = await compare();
  assert.deepEqual([reordered.code, reordered.stderr], [0, '']);
  assert.match(reordered.stdout, new RegExp(`^level: same mesh, solids, entities, lights and probes as ${base}(\npage: .*)?$`));

  const [moved, broken, unknown, option] = await Promise.all([compare('moved'), compare('broken'), compare('no-such-branch'), compare('--upload-pack=x')]);

  // From the branch to the working tree, so the crate goes back west.
  assert.equal(moved.stderr, '');
  const lines = moved.stdout.split('\n');
  assert.match(lines[0], /^level: changed since [0-9a-f]+, places in cm as in assets\/maps$/);
  assert.deepEqual(lines.filter(line => /^\S/.test(line)).slice(1).map(line => line.split(':')[0]), ['mesh', 'solids', 'entities', 'contact map', 'same', ...lines.at(-1).startsWith('page: ') ? ['page'] : []]);
  assert.match(moved.stdout, /^mesh: triangles (\d+) moved\n  moved x -50 cm, 1 piece, \1 cargo container: x 250\.\.370, y 580\.\.700, z 0\.\.120$/m);
  assert.match(moved.stdout, /^solids: 1 moved\n  moved x -50 cm: 120×120×120 solid at \(310, 640, 0\)$/m);
  assert.match(moved.stdout, /^entities: 1 moved\n  moved x -50 cm: cargo at \(310, 640, 0\)$/m);
  // The map darkens up to 32 cm around both places.
  const [, x0, x1, y0, y1] = /^contact map: .*\n  at most \d+ of 255, at .*; changed in x (\S+)\.\.(\S+), y (\S+)\.\.(\S+)$/m.exec(moved.stdout);
  assert.ok(+x0 >= 165 && +x1 <= 405 && +y0 >= 545 && +y1 <= 735, moved.stdout);
  assert.match(moved.stdout, /^same: supports, player start, lights, bounce light in the baked room and bounce light in the other rooms/m);

  assert.deepEqual([broken.code, broken.stdout], [1, '']);
  assert.match(broken.stderr, new RegExp(`^${git('rev-parse', '--short', 'broken')} does not build:\nassets/maps/level\\.json: .*unknown room \`start/nowhere\`$`));
  assert.deepEqual([unknown, option].map(({code, stderr}) => [code, stderr]), [[1, 'revision: unknown "no-such-branch"'], [1, 'Usage: npm run compare-level -- [revision] [--all]']]);
  assert.deepEqual(state(), before);

  // A failure in the working tree says so, and nothing is left behind.
  const weapon = join(cwd, 'assets/weapons/launcher.json');
  writeFileSync(weapon, JSON.stringify({...JSON.parse(readFileSync(weapon, 'utf8')), damage: 0}));
  const changed = state(), failed = await compare('main');
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /^the working tree does not build:\n.*Invalid weapon field launcher\.damage/);
  assert.deepEqual(state(), changed);
  assert.deepEqual(readdirSync(join(cwd, 'target/compare')).filter(name => !name.endsWith('.kept')), []);

  // A revision against itself, through the server. Both sides are kept by now.
  git('reset', '-q', '--hard');
  rmSync(join(cwd, 'new.txt'));
  const ask = {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'compare_level', arguments: {revision: 'main'}}};
  const answer = execFileSync('node', ['tools/mcp.mjs'], {cwd, env, input: JSON.stringify(ask) + '\n', encoding: 'utf8'});
  assert.deepEqual(JSON.parse(answer).result, {content: [{type: 'text', text: `level: same mesh, solids, entities, lights and probes as ${base}`}]});
});
