// The whole comparison with a git revision (#342), in a clone of its own: what one
// change of each kind is called, and that the clone stays as it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {PARTS} from '../tools/compare-builds.mjs';

// The paragraphs of a reply by the word before their first colon, and its last lines.
const paragraphs = reply => Object.fromEntries(reply.split('\n\n').map(text => [text.split(':')[0], text]));

test('the tool builds both sides, names every change and leaves the clone as it is', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'compare-')), tests = ['attachments', 'build', 'weapon-recipe-c'].map(name => `test/${name}.test.mjs`);
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['.mcp.json', '.gitignore', 'Cargo.toml', 'Cargo.lock', 'build.rs', 'rooms.rs', 'recipes', '.cargo', 'rust-toolchain.toml', 'package.json', 'package-lock.json',
    'src', 'tools', 'assets', 'bench/frame', 'bench/weapon-mesh', ...tests]) cpSync(path, join(cwd, path), {recursive: true});
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'));
  // As if npm test ran in a git hook, whose variables must not reach the clone.
  const {GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE, ...env} = process.env;
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], {cwd, env, encoding: 'utf8'}).trim();
  const compare = (...args) => new Promise(done => execFile('node', ['tools/compare-builds.mjs', ...args], {cwd, env},
    (error, stdout, stderr) => done({code: error?.code ?? 0, stdout: stdout.trim(), stderr: stderr.trim()})));
  // The reply of a comparison that works.
  const reply = async (...args) => {
    const {code, stdout, stderr} = await compare(...args);
    assert.deepEqual([code, stderr], [0, '']);
    assert.ok(Buffer.byteLength(stdout) < 10_000);
    return stdout;
  };
  const edit = (file, change) => {
    const path = join(cwd, 'assets', file), document = JSON.parse(readFileSync(path, 'utf8'));
    change(document);
    writeFileSync(path, JSON.stringify(document));
  };
  const state = () => [
    git('rev-parse', 'HEAD', 'refs/heads/main'), git('symbolic-ref', 'HEAD'), git('--no-optional-locks', 'status', '--porcelain'), git('worktree', 'list'),
    ...readdirSync(cwd, {recursive: true}).filter(name => !/^(target|node_modules)(\/|$)/.test(name) && statSync(join(cwd, name)).isFile()).sort()
      .map(name => name + createHash('sha256').update(readFileSync(join(cwd, name))).digest('hex')),
  ];
  const clean = () => { git('reset', '-q', '--hard'); git('clean', '-qfd'); };
  git('init', '-q', '-b', 'main');
  writeFileSync(join(cwd, '.git/info/exclude'), 'node_modules\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', '--short', 'main');

  // A branch that a map error keeps from building, and one whose own compiler takes two
  // screens, as before #299, and whose own tools do not know the way to the island.
  git('switch', '-qc', 'broken');
  edit('maps/assemblies/start.json', start => { start.objects[0].room = 'nowhere'; });
  git('commit', '-qam', 'broken');
  git('switch', '-qc', 'two-screens', 'main');
  const replace = (file, from, to) => {
    const path = join(cwd, file), source = readFileSync(path, 'utf8');
    assert.ok(source.includes(from));
    writeFileSync(path, source.replace(from, to));
  };
  replace('tools/weapon-finishes.mjs', 'blocks.length !== 1', 'blocks.length < 1');
  replace('tools/drive.mjs', 'export function sealIn(e) {', "export function sealIn(e) {\n  if (e) throw new Error('no way out');");
  const second = {op: 'block', material: 9, at: [-.47, .075, .505], size: [.84, .39, .014], bevel: 0};
  edit('weapons/assemblies.json', ({assemblies}) => { assemblies.display.splice(1, 0, second); });
  git('commit', '-qam', 'two screens');
  git('switch', '-q', 'main');

  // Two layers and the records of a map in another order, and staged, changed and new files.
  edit('materials/catalog.json', ({layers}) => { [layers[0], layers[1]] = [layers[1], layers[0]]; });
  edit('maps/assemblies/start.json', ({objects}) => { objects.reverse(); });
  writeFileSync(join(cwd, 'staged.txt'), 'staged');
  git('add', 'staged.txt');
  writeFileSync(join(cwd, 'staged.txt'), 'changed');
  writeFileSync(join(cwd, 'new.txt'), 'new');
  let before = state();
  const reordered = await reply();
  assert.equal(reordered.split('\n')[0], `changed since ${base}: order of the materials`);
  assert.match(paragraphs(reordered).materials, /^materials: the same 9 as \w+\n {2}another order: wall-panels, deck, dark-metal, pipe, light-panel, cargo-container, none, /);
  // The light that the two throw back is another, but nothing moved.
  assert.match(paragraphs(reordered).level, /^same: mesh, solids, supports, entities, player start, lights, bounce light in the other rooms and contact map$/m);
  assert.match(reordered, /^same: plants, enemies, sounds, music, island and weapons$/m);
  assert.deepEqual(state(), before);

  // One change of each kind.
  clean();
  edit('materials/deck.json', ({rows}) => { rows.find(({op}) => op === 'dots').count /= 2; });
  edit('plants/plants.json', ({plants}) => { plants.find(({id}) => id === 'huasai').limbs = 9; });
  edit('sounds/cues.json', ({cues}) => { cues.find(({id}) => id === 'open').gain *= .9; });
  edit('music/shore.json', shore => { shore.seed++; });
  edit('enemies/crawler.json', crawler => { crawler.hp++; crawler.shapes.find(({op}) => op === 'drum').radius--; });
  edit('maps/level.json', ({island}) => { island.seed++; });
  edit('maps/assemblies/start.json', ({objects}) => { objects.find(({id}) => id === 'hall-crate').at[0] += 50; });
  edit('weapons/longrail.json', ({parts, additions}) => { (parts ?? additions).find(({assembly}) => assembly === 'brake').parameters.rings--; });
  before = state();
  const changed = await reply('main'), texts = paragraphs(changed);
  assert.equal(texts[`changed since ${base}`], `changed since ${base}: material deck, plant huasai, enemy crawler, sound open, music shore, island, room start/corridor, weapon longrail`);
  assert.match(texts.materials, /^materials: 1 of 9 .*\n {2}deck: albedo [\d.]+% of the texels by \d+ at most, [\d.]+ on average; [^\n]*$/);
  assert.match(texts.plants, /^plants: 1 of 6 .*\n {2}huasai: [\d,]+ → [\d,]+ \(-\d+\) corners, [\d,]+ → [\d,]+ \(-\d+\) triangles, [^\n]*$/);
  assert.match(texts.enemies, /^enemies: 1 of 1 .*\n {2}crawler: triangles \d+ [^]*\n {2}crawler: \/recipe\/hp 45 → 46$/);
  assert.match(texts.sounds, /^sounds: 1 of 17 .*\n {2}open: 670 ms, 0\.0111 apart at most, 10% of its loudest sample$/);
  // The seed picks the lead, which the first four bars leave out.
  assert.match(texts.music, /^music: 1 of 2 .*\n {2}shore: from bar 5 at every intensity$/);
  assert.match(texts.island, /^island: .*\n {2}the map's own seed 42 → 43$/);
  assert.match(texts.level, /^level: changed since \w+, places in cm as in assets\/maps$/m);
  assert.match(texts.level, /^mesh: triangles (\d+) moved\n {2}moved x \+50 cm, 1 piece, \1 cargo container: x 200\.\.320, y 580\.\.700, z 0\.\.120$/m);
  assert.match(texts.level, /^solids: 1 moved\n {2}moved x \+50 cm: 120×120×120 solid at \(260, 640, 0\)$/m);
  assert.match(texts.level, /^entities: 1 moved, 1 changed\n {2}moved x \+50 cm: cargo at \(260, 640, 0\)\n {2}enemy at \(250, 4900, 0\): hp 45 → 46$/m);
  // The map darkens up to 32 cm around both places.
  const [, x0, x1, y0, y1] = /^contact map: .*\n {2}at most \d+ of 255, at .*; changed in x (\S+)\.\.(\S+), y (\S+)\.\.(\S+)$/m.exec(texts.level);
  assert.ok(+x0 >= 165 && +x1 <= 405 && +y0 >= 545 && +y1 <= 735, texts.level);
  assert.match(texts.level, /^same: supports, player start, lights/m);
  assert.match(texts.weapons, /^weapons: changed since \w+\nlongrail: [\d,]+ → [\d,]+ \(-\d+\) vertices, triangles /);
  assert.match(texts.weapons, /^rows: 1 changed\n {2}changed \/longrail\/\w+\/\d+ {2}\/parameters\/rings 3 → 2 {2}\(longrail\)$/m);
  assert.match(texts.weapons, /^ {2}test\/attachments\.test\.mjs, mesh of longrail: \w+ → \w+, not there yet$/m);
  assert.match(texts.compiled, /\n {2}and \d+ lines more: npm run compare-builds -- \w+ --parts compiled --all$/);
  assert.match(texts.page, /^page: [\d,]+ (→|bytes as in)/);
  assert.match(changed, /^\| index\.html \| [\d,]+ \| [\d,]+ \| \S+ \| \S+ \|$/m);
  assert.match(changed, /^not compared: the enemy strider, which the page's level does not place\nCode and shaders are not compared, only the bytes of the page\.$/m);
  // Both sides are kept by now. One part has all of its lines.
  const compiled = await reply('main', '--parts', 'compiled');
  assert.equal(compiled.split('\n').length, 3 + +/^compiled: (\d+) of /m.exec(compiled)[1]);
  for (const file of ['cues.rs', 'materials.bin', 'plants.bin']) assert.ok(compiled.includes(`\n  ${file}: `), compiled);
  assert.doesNotMatch(compiled, /^(page|same|materials)/m);
  assert.deepEqual(state(), before);

  // From the branches to main, whose compiler refuses both.
  clean();
  before = state();
  const [two, broken, unknown, option, part] = await Promise.all([reply('two-screens'), compare('broken'), compare('no-such-branch'), compare('--upload-pack=x'), compare('--parts', 'level,shaders')]);
  const weapons = JSON.parse(readFileSync(join(cwd, 'assets/weapons/catalog.json'))).modes, lines = paragraphs(two).weapons.split('\n');
  assert.match(two.split('\n')[0], new RegExp(`: ${weapons.map(id => 'weapon ' + id).join(', ')}$`));
  lines.slice(1, 1 + weapons.length).forEach((line, i) => assert.match(line, new RegExp(`^${weapons[i]}: [\\d,]+ → [\\d,]+ \\(-36\\) vertices, triangles 12 only in \\w+$`)));
  assert.deepEqual(lines.slice(4, 6), ['rows: 1 removed', `  removed /assemblies/assemblies/display/1  ${JSON.stringify(second)}`]);
  assert.match(lines[6], /^recipe of all together: .* bytes.*, [\d,]+ → [\d,]+ \(-36\) vertices$/);
  assert.equal(lines[7], 'recorded in tests:');
  assert.equal(lines.at(-1), 'same: other fields');
  // The new values are the ones in the tests, so this fails if a test records another.
  const recorded = lines.slice(8, -1).map(line => /^ {2}(\S+), (.*): (\w+) → (\w+)$/.exec(line).slice(1));
  assert.deepEqual(recorded.map(([test, name]) => [test, name]), [[tests[0], 'mesh of splitrail'], [tests[0], 'mesh of longrail'], [tests[1], 'BASE_VERTICES'], [tests[2], 'base vertices'], [tests[2], 'full vertices']]);
  for (const [test, , , now] of recorded) assert.ok(readFileSync(test, 'utf8').includes(now), `${test} ${now}`);
  for (const part of ['plants', 'island']) assert.match(two, new RegExp(`^not compared: ${part}, which \\w+ does not give: no way out$`, 'm'));
  assert.match(two, /^same: materials, enemies, sounds, music and level$/m);

  assert.deepEqual([broken.code, broken.stdout], [1, '']);
  assert.match(broken.stderr, new RegExp(`^${git('rev-parse', '--short', 'broken')} does not build:\nassets/maps/level\\.json: .*unknown room \`start/nowhere\`$`));
  assert.deepEqual([unknown, option, part].map(({code, stderr}) => [code, stderr]), [[1, 'revision: unknown "no-such-branch"'],
    [1, 'Usage: npm run compare-builds -- [revision] [--parts <part>,...] [--all]'], [1, `--parts: unknown "shaders", must be some of ${PARTS.join(', ')}`]]);
  assert.deepEqual(state(), before);

  // A revision against itself, through the server.
  const ask = args => {
    const message = {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'compare_builds', arguments: {revision: 'main', ...args}}};
    return JSON.parse(execFileSync('node', ['tools/mcp.mjs'], {cwd, env, input: JSON.stringify(message) + '\n', encoding: 'utf8'})).result.content[0].text.split('\n');
  };
  assert.deepEqual(ask(), [`page: byte for byte the same as ${base}`, 'same: materials, plants, enemies, sounds, music, island, level, weapons and compiled files',
    "not compared: the enemy strider, which the page's level does not place", 'Code and shaders are not compared, only the bytes of the page.']);
  // As the two tools said that this one replaces.
  assert.deepEqual(ask({parts: ['level', 'weapons']}).sort(), [`level: same mesh, solids, entities, lights and probes as ${base}`,
    `weapons: same meshes, rows, recipe, other fields and recorded values as ${base}`]);

  // A failure in the working tree says so, and nothing is left behind.
  edit('weapons/launcher.json', launcher => { launcher.damage = 0; });
  before = state();
  const failed = await compare('main');
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /^the working tree does not build:\n.*Invalid weapon field launcher\.damage/);
  assert.deepEqual(state(), before);
  assert.deepEqual(readdirSync(join(cwd, 'target/compare')).filter(name => !name.endsWith('.kept')), []);
});
