import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {benchmark, copySources, format, measure} from '../tools/asset-size.mjs';
import {compileMaterials} from '../tools/compile-materials.mjs';

test('adjacent page differences preserve zero and negative costs across isolated runs', () => {
  const paths = new Set();
  const theme = 'assets/maps/themes/echo-corridor.json';
  const original = readFileSync(theme);
  const page = readFileSync('dist/index.html');
  function sample() {
    const sizes = [100, 100, 120, 115, 116];
    return benchmark('wall-panel', cwd => {
      paths.add(cwd);
      const source = readFileSync(join(cwd, theme), 'utf8');
      assert.equal(source.match(/"id":"vent-/g)?.length ?? 0, 5 - sizes.length);
      return {config: {flags: ['--locked']}, htmlBytes: sizes.shift()};
    });
  }
  const result = sample();
  assert.deepEqual(result, sample());
  assert.equal(paths.size, 2);
  for (const path of paths) assert.ok(!existsSync(path));
  assert.deepEqual(result.rows.map(row => row.delta), [null, 0, 20, -5, 1]);
  assert.match(format({revision: 'test', fixtures: [result]}), /100 B \(0 B\).*120 B \(\+20 B\).*115 B \(-5 B\)/s);
  assert.deepEqual(readFileSync(theme), original);
  assert.deepEqual(readFileSync('dist/index.html'), page);
});

test('reject missing fixtures and clean up after settings drift', () => {
  assert.throws(() => benchmark('missing'), /Unknown fixture/);
  let directory;
  let version = 0;
  assert.throws(() => benchmark('striped-metal', cwd => {
    directory = cwd;
    return {config: {version: version++}, htmlBytes: 100};
  }), /Mismatched build settings/);
  assert.ok(!existsSync(directory));
});

test('the striped finishes still fit the materials', () => {
  const {rows} = benchmark('striped-metal', cwd => ({config: {}, htmlBytes: compileMaterials(cwd).length}));
  // A stripe takes 4 bytes and a paint 9.
  assert.deepEqual(rows.map(row => row.delta), [null, 0, 13, 13, 0]);
});

test('a temporary copy holds everything the production build reads', t => {
  const cwd = mkdtempSync(join(tmpdir(), '96k-asset-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  copySources(cwd);
  assert.equal(measure(cwd).htmlBytes, readFileSync('dist/index.html').length);
});
