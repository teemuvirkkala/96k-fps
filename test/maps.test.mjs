import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {drive, layout} from './frame.mjs';

test('the page carries map records but no map JSON or source names', () => {
  const page = readFileSync('dist/index.html', 'utf8');
  const wasm = readFileSync('dist/game.wasm').toString('latin1');
  for (const text of ['stepHeight', '"template"', 'catalog.json', 'service/a', 'service-sign', '"fixture"', 'maintenance'])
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
    return {freight: read('freight.txt'), depot: read('depot.txt'), graph: readFileSync(join(out_dir, 'freight.graph')),
      decor: readFileSync(join(out_dir, 'depot.decor'))};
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
  writeFileSync(hall, source);
});

// Each light in the first frame, by its index: its row of colour and power.
// `glow` has every lamp's diffuser, three floats each.
function lights(wasm) {
  const e = drive(new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports);
  e.init(256);
  e.draw();
  const start = e.ptr(layout.PTR_FRAME), floats = (at, n) => Array.from(new Float32Array(e.memory.buffer, at, n));
  const colours = floats(start + 4 * (layout.FRAME_LIGHTS_START + layout.FRAME_LIGHTS_LEN / 2), layout.FRAME_LIGHTS_LEN / 2);
  return {rows: Array.from({length: layout.FRAME_LIGHTS_LEN / 8}, (_, i) => colours.slice(i * 4, i * 4 + 4)),
    glow: floats(e.ptr(layout.PTR_LAMPS), 5 * 3)};
}

test('direct Cargo rebuilds themed maps after a theme edit and names a blocked doorway', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'themes-'));
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['Cargo.toml', 'Cargo.lock', 'build.rs', 'rooms.rs', '.cargo', 'rust-toolchain.toml',
    'package.json', 'src', 'tools', 'assets']) cpSync(path, join(cwd, path), {recursive: true});
  const build = () => {
    const r = spawnSync('cargo', ['build', '--locked', '--release', '--target-dir', 'target',
      '--message-format=json-render-diagnostics'], {cwd, encoding: 'utf8'});
    if (r.status !== 0) return {error: r.stderr};
    const {out_dir} = r.stdout.trim().split('\n').map(line => JSON.parse(line))
      .find(m => m.reason === 'build-script-executed');
    const read = name => readFileSync(join(out_dir, name));
    return {freight: read('freight.decor'), depot: read('depot.decor'), listing: read('depot.txt').toString(),
      wasm: readFileSync(join(cwd, 'target/wasm32-unknown-unknown/release/game.wasm'))};
  };
  const theme = join(cwd, 'assets/maps/themes/maintenance.json');
  const source = readFileSync(theme, 'utf8');
  const before = build();
  assert.match(before.listing, /THEME {3}service\/a\.n>service\/b\.s {2}theme=maintenance/);
  assert.match(before.listing, /rgb=\(100,180,255\)/);

  // A new strip colour reaches the depot's tunnel and leaves freight alone.
  // The corridor's rust-red lamp turns white (#227).
  const start = join(cwd, 'assets/maps/themes/echo-corridor.json');
  writeFileSync(start, readFileSync(start, 'utf8').replace('[0.705,0.12,0.045]', '[1,1,1]'));
  writeFileSync(theme, source.replace('"fixture":"strip",', '"fixture":"strip","rgb":[80,255,120],'));
  const after = build();
  assert.match(after.listing, /rgb=\(80,255,120\)/);
  assert.ok(!after.depot.equals(before.depot));
  assert.ok(after.freight.equals(before.freight));
  // That lamp's light and glow change and no other's.
  const [old, now] = [before, after].map(b => lights(b.wasm));
  const changed = old.rows.flatMap((row, i) => row.every((v, k) => v === now.rows[i][k]) ? [] : [[row, now.rows[i]]]);
  assert.deepEqual(changed, [[[...Float32Array.of(.705, .12, .045), 9], [1, 1, 1, 9]]]);
  assert.deepEqual(now.glow.slice(3, 6), [.75, .75, .75]);
  assert.deepEqual(now.glow.toSpliced(3, 3), old.glow.toSpliced(3, 3));

  // Ribs fill the hall's walls around the doorways, supports and panels, and
  // the listing names each one left out.
  const cargo = join(cwd, 'assets/maps/themes/cargo.json');
  const hall = readFileSync(cargo, 'utf8');
  const fill = skip => hall.replace(/\n {2}\]\n\}\s*$/, `,
    {"op":"fill","along":"walls","every":400,${skip}"item":{"op":"prefab","id":"rib"}}
  ]
}`);
  writeFileSync(cargo, fill('"skip":"blocked",'));
  const {listing} = build();
  const south = /^SKIPPED cargo {2}assets\/maps\/themes\/cargo\.json: items\[4\]: `rib` at \[0, -600, 0\] blocks the doorway `s`$/m;
  assert.match(listing, south);
  const lines = pattern => listing.match(pattern)?.length ?? 0;
  assert.equal(lines(/^DETAIL {2}cargo {2}fixture=rib /gm) + lines(/^SKIPPED cargo /gm), 12);
  writeFileSync(cargo, fill(''));
  assert.match(build().error ?? '', /assets\/maps\/themes\/cargo\.json: items\[4\]\.item: `rib` at .* in room `cargo`/);
  writeFileSync(cargo, hall);

  // A sign moved into the tunnel's end is named with its theme item.
  writeFileSync(theme, source.replace('"at":[20,0,230]', '"at":[20,-800,230]'));
  const failed = build();
  assert.match(failed.error ?? '', /assets\/maps\/themes\/maintenance\.json: items\[1\]: `service-sign` at \[-130, -800, 230\] blocks the corridor's end/);
});
