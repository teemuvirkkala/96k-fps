import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

test('the page carries map records but no map JSON or source names', () => {
  const page = readFileSync('dist/index.html', 'utf8');
  const wasm = readFileSync('dist/game.wasm').toString('latin1');
  for (const text of ['stepHeight', '"template"', 'catalog.json', 'service/a'])
    assert.ok(!page.includes(text) && !wasm.includes(text), text);
});

test('direct Cargo rebuilds maps after a template edit and names a bad field', t => {
  // No generated files, npm packages or local build artifacts enter this copy.
  const cwd = mkdtempSync(join(tmpdir(), 'maps-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['Cargo.toml', 'Cargo.lock', 'build.rs', 'rooms.rs', '.cargo', 'rust-toolchain.toml',
    'package.json', 'src', 'tools', 'assets']) cpSync(path, join(cwd, path), {recursive: true});
  const build = () => {
    const r = spawnSync('cargo', ['build', '--locked', '--release', '--target-dir', 'target',
      '--message-format=json-render-diagnostics'], {cwd, encoding: 'utf8'});
    if (r.status !== 0) return {error: r.stderr};
    const {out_dir} = r.stdout.trim().split('\n').map(line => JSON.parse(line))
      .find(m => m.reason === 'build-script-executed');
    const read = name => readFileSync(join(out_dir, name), 'utf8');
    return {freight: read('freight.txt'), depot: read('depot.txt'), graph: readFileSync(join(out_dir, 'freight.graph'))};
  };
  const hall = join(cwd, 'assets/maps/rooms/hall.json');
  const source = readFileSync(hall, 'utf8');
  const before = build();
  assert.match(before.freight, /id=cargo {2}template=hall {2}at=\(0,1200,0\) {2}turn=0 {2}size=\(1000,1200,600\)/);

  writeFileSync(hall, source.replace('[1000,1200,600]', '[1000,1200,500]'));
  const after = build();
  assert.match(after.freight, /id=cargo {2}template=hall {2}at=\(0,1200,0\) {2}turn=0 {2}size=\(1000,1200,500\)/);
  assert.ok(!after.graph.equals(before.graph));
  // The depot's hall variant sets its own size.
  assert.equal(after.depot, before.depot);

  writeFileSync(hall, source.replace('"extends":"junction"', '"extends":"bend"'));
  const failed = build();
  assert.match(failed.error ?? '', /assets\/maps\/rooms\/hall\.json: extends: unknown template `bend`/);
});
