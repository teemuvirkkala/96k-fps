import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {benchmark, format} from '../tools/asset-size.mjs';

test('adjacent page differences preserve zero and negative costs across isolated runs', () => {
  const paths = new Set();
  const original = readFileSync('rooms.rs');
  const page = readFileSync('dist/index.html');
  function sample() {
    const sizes = [100, 100, 120, 115, 116];
    return benchmark('wall-panel', cwd => {
      paths.add(cwd);
      const source = readFileSync(join(cwd, 'rooms.rs'), 'utf8');
      assert.equal(source.match(/Panel \{ side:/g)?.length ?? 0, 5 - sizes.length);
      return {config: {flags: ['--locked']}, htmlBytes: sizes.shift()};
    });
  }
  const result = sample();
  assert.deepEqual(result, sample());
  assert.equal(paths.size, 2);
  for (const path of paths) assert.ok(!existsSync(path));
  assert.deepEqual(result.rows.map(row => row.delta), [null, 0, 20, -5, 1]);
  assert.match(format({revision: 'test', fixtures: [result]}), /100 B \(0 B\).*120 B \(\+20 B\).*115 B \(-5 B\)/s);
  assert.deepEqual(readFileSync('rooms.rs'), original);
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
