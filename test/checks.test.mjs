// Which browser checks CI leaves out (.github/checks.mjs). A check left out by mistake would pass unseen.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {CHECKS, counts, files, isSource, markerOf} from '../.github/checks.mjs';

const root = new URL('../', import.meta.url).pathname;
// Each file is read once, and the imports of each script are found once.
const once = (f) => { const known = new Map(); return (key) => known.has(key) ? known.get(key) : known.set(key, f(key)).get(key); };
const real = {read: once(files.read), imports: once(files.imports), sources: once(files.sources)};

// The checks that run again once `file` holds what `change` makes of its text.
const again = async (file, change = (text) => text + ' ') => {
  const changed = {...real, read: (path) => {
    if (path != file) return real.read(path);
    const text = change(real.read(path));
    assert.notEqual(text, real.read(path), file);
    return text;
  }};
  const runs = await Promise.all(CHECKS.map(async (check) => await markerOf(check, real) != await markerOf(check, changed)));
  return CHECKS.filter((_, i) => runs[i]).map(({check}) => check).sort();
};
const all = CHECKS.map(({check}) => check).sort(), but = (...names) => all.filter((name) => !names.includes(name));
const INTERIOR = ['frame-test-interior', 'interior-desktop', 'interior-phone'], BUILDING = ['tool-pictures', 'weapon-light'];
const SHOT = ['lamps', 'shot-desktop', 'shot-phone', 'weapon-light'], PAGES = ['core', 'interior-desktop', 'interior-phone', 'minimal', 'walkable'];

test('a page runs its own checks again and no others', async () => {
  assert.deepEqual(await again('dist/interior/index.html'), INTERIOR);
  assert.deepEqual(await again('dist/index.html'), but(...INTERIOR, 'core', 'minimal', 'walkable'));
  for (const name of ['core', 'minimal', 'walkable']) assert.deepEqual(await again(`dist/${name}/index.html`), [name]);
  assert.deepEqual(await again('dist/bench/index.html'), ['frame-test']);
  assert.deepEqual(await again('dist/interior/bench/index.html'), ['frame-test-interior']);
});

test('a new version alone runs nothing again', async () => {
  for (const page of ['index.html', 'core/index.html', 'minimal/index.html', 'walkable/index.html', 'interior/index.html'])
    assert.deepEqual(await again('dist/' + page, (html) => html.replace(/(<title>96k-fps[^<]*?)\d+\.\d+\.\d+/, '$1999.0.0')), []);
  assert.deepEqual(await again('package.json', (text) => text.replace(/"version": "[^"]+"/, '"version": "999.0.0"')), []);
});

test('a check runs again when its tools or how CI calls it change', async () => {
  assert.deepEqual(await again('tools/shot.mjs'), SHOT);
  assert.deepEqual(await again('tools/shot-pages.mjs'), PAGES);
  assert.deepEqual(await again('tools/shot-browser.mjs'), [...SHOT, ...PAGES].sort());
  assert.deepEqual(await again('tools/worker-faults.mjs'), ['worker']);
  assert.deepEqual(await again('tools/frame-shaders.mjs'), ['frame-test', 'frame-test-interior']);
  // Files that a script imports, and those that one of them does.
  assert.deepEqual(await again('tools/serve.mjs'), all);
  assert.deepEqual(await again('tools/drive.mjs').then((names) => SHOT.every((name) => names.includes(name))), true);
  assert.deepEqual(await again('test/view-level.test.mjs'), ['tool-pictures']);
  assert.deepEqual(await again('.github/workflows/ci.yml'), all);
  assert.deepEqual(await again('package.json', (text) => text.replace('node tools/worker-faults.mjs', 'node tools/worker-faults.mjs --all')), ['worker']);
  const [first] = CHECKS;
  assert.notEqual(await markerOf(first, real), await markerOf({...first, run: first.run + ' --more'}, real));
});

test('a check that builds runs again when a source of the game changes', async () => {
  for (const file of ['src/applications/game/lib.rs', 'src/modules/materials/materials.rs', 'assets/plants/plants.json', 'build.rs', 'tools/build.mjs', '.mcp.json'])
    assert.ok(BUILDING.every((name) => isSource(file) && real.sources().includes(file)), file);
  assert.deepEqual(await again('src/applications/game/lib.rs'), BUILDING);
  for (const file of ['src/applications/interior/page.js', 'src/tests/maps.rs', 'assets/maps/README.md']) {
    assert.ok(real.sources().includes(file), file);
    assert.ok(!isSource(file), file);
  }
  // The values that all pages share. One of the game's that changes is in its page.
  for (const file of ['src/layout.rs', 'tools/layout.mjs']) assert.deepEqual(await again(file), [], file);
});

test('each check has a name of its own, and scripts and files that exist', () => {
  const {scripts} = JSON.parse(readFileSync(root + 'package.json', 'utf8'));
  assert.equal(new Set(all).size, CHECKS.length);
  for (const {check, page, tools, run} of CHECKS) {
    for (const [, name] of run.matchAll(/npm run ([\w:-]+)/g)) assert.ok(Object.hasOwn(scripts, name), `${check}: ${name}`);
    for (const file of [...page.map((file) => 'dist/' + file), ...tools]) assert.ok(existsSync(root + file), `${check}: ${file}`);
  }
});

test('only a marker of the repository itself that is still there counts', () => {
  const own = {repository_id: 1, head_repository_id: 1}, list = (...artifacts) => counts({artifacts});
  assert.equal(list(), false);
  assert.equal(list({expired: false, workflow_run: own}), true);
  assert.equal(list({expired: true, workflow_run: own}), false);
  assert.equal(list({expired: false, workflow_run: {...own, head_repository_id: 2}}, {expired: false, workflow_run: null}), false);
  assert.equal(list({expired: false, workflow_run: {...own, head_repository_id: 2}}, {expired: false, workflow_run: own}), true);
});
