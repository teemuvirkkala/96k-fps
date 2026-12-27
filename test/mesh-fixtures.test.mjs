// Issue #272: maps place the meshes of assets/meshes, as fixtures and as cargo.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {load} from '../tools/preview/crate.mjs';
import {mapRecords, meshStreams} from '../tools/preview/maps.mjs';
import {previewMesh} from '../tools/preview/meshes.mjs';
import {frameOf, layout, place, starter} from './frame.mjs';

const {CONTACT_CHANGED, CONTACT_H, CONTACT_W, HIT_X, PTR_CONTACT, PTR_VERTICES, VERTEX_STRIDE, WORLD_CHANGES, WORLD_REBUILT} = layout;

// The corners of a mesh's triangles in centimetres, with its origin at a place in gameplay axes.
const corners = (id, [x, y, z]) => {
  const {corners} = previewMesh({mesh: id});
  return Array.from({length: corners.length / 3}, (_, i) => [corners[3 * i] + x, corners[3 * i + 1] + y, corners[3 * i + 2] + z].map(Math.round).join());
};

test('the level plays the same with a mesh as a crate and as a fixture', t => {
  const dir = mkdtempSync(resolve('target/fixtures-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  for (const name of ['maps', 'enemies', 'meshes']) cpSync(join('assets', name), join(dir, name), {recursive: true});
  const edit = (path, change) => {
    const file = join(dir, 'maps', path + '.json'), recipe = JSON.parse(readFileSync(file));
    change(recipe);
    writeFileSync(file, JSON.stringify(recipe));
  };
  // The crate beside the start, 120 cm wide, and the example of the issue high in the service bay.
  edit('assemblies/start', ({objects}) => {
    const crate = objects.find(({id}) => id === 'hall-crate');
    assert.deepEqual([crate.size, crate.breakable], [[120, 120, 120], true]);
    delete crate.size;
    delete crate.bevel;
    crate.mesh = 'crate';
  });
  writeFileSync(join(dir, 'maps/fixtures/crate-panel.json'), '{"version":1,"id":"crate-panel","mesh":"crate","solid":true}');
  edit('catalog', ({fixtures}) => fixtures.push('crate-panel'));
  edit('themes/service-bay', ({items}) => items.push({op: 'prefab', id: 'crate-panel', at: [200, 100, 230]}));
  const built = execFileSync('cargo', ['build', '--quiet', '--locked', '--release', '--target-dir', 'target/mesh-fixtures', '--message-format=json-render-diagnostics'],
    {env: {...process.env, MAPS_DIR: join(dir, 'maps')}, encoding: 'utf8'});
  const {out_dir} = built.trim().split('\n').map(line => JSON.parse(line)).findLast(({reason, out_dir}) => reason === 'build-script-executed' && out_dir);
  const games = ['dist/game.wasm', 'target/mesh-fixtures/wasm32-unknown-unknown/release/game.wasm'].map(file => starter(new WebAssembly.Module(readFileSync(file))));

  // Rust draws the triangles of the host's mesh in both places, and so does a map's picture.
  const [plain, sculpted] = games.map(game => game(256).mesh_count());
  const BOX = 66, MESH = 228;
  assert.equal(sculpted - plain, MESH - BOX + MESH);
  const listing = readFileSync(join(out_dir, 'level.txt'), 'utf8'), picture = load().previewMap(mapRecords(listing).flat(), meshStreams(listing));
  const w = games[1](256);
  for (const [what, vertices, count] of [['page', new Float32Array(w.memory.buffer, w.ptr(PTR_VERTICES)), sculpted], ['picture', picture.vertices, picture.count]]) {
    const drawn = new Set(Array.from({length: count}, (_, i) => {
      const [x, up, back] = vertices.subarray(i * VERTEX_STRIDE, i * VERTEX_STRIDE + 3);
      return [x, -back, up].map(v => Math.round(v * 100) + 0).join();
    }));
    for (const at of [[260, 640, 0], [200, 1760, 230]]) assert.ok(corners('crate', at).every(corner => drawn.has(corner)), `${what}: ${at}`);
  }

  // Stand west of the crate, walk into it, step back, and shoot it with a charged Splitrail.
  const play = (game, to) => {
    const w = game(256), F = frameOf(w), feet = [.4, 6.4, 0], log = [], count = w.mesh_count();
    const contact = () => Buffer.from(w.memory.buffer.slice(w.ptr(PTR_CONTACT)), 0, CONTACT_W * CONTACT_H * 4).toString('base64');
    const frame = () => { w.draw(w.now + 10); log.push([...F.subarray(0, 20), F[WORLD_CHANGES], w.projectile_count()]); };
    const start = contact();
    place(w, feet);
    w.look(Math.PI / 2, 0);
    w.walk(4, 0, 0);
    for (let i = 0; i < 80; i++) frame();
    w.walk(0, 0, 0);
    const blocked = F[layout.FRAME_EYE_START];
    place(w, feet);
    const d = [to[0] - feet[0], to[1] - feet[1], to[2] - 1.65];
    w.look(Math.atan2(d[0], d[1]) - Math.PI / 2, -Math.atan2(d[2], Math.hypot(d[0], d[1])));
    // Its normal bolts are too weak for the crate's armor. A full charge breaks it.
    w.weapon_event(1);
    w.weapon_event(0);
    for (let i = 0; i < 100; i++) frame();
    assert.equal(w.mesh_count(), count);
    w.weapon_event(3);
    for (let i = 0; i < 300; i++) frame();
    w.weapon_event(2);
    let broken;
    for (let i = 0; i < 100; i++) {
      frame();
      if (F[WORLD_CHANGES]) {
        assert.equal(broken, undefined, 'one rebuild');
        broken = {changes: F[WORLD_CHANGES], hit: [...F.subarray(HIT_X, HIT_X + 3)], left: w.mesh_count() - count, contact: contact()};
      }
    }
    // The way is free.
    w.look(Math.PI / 2 - Math.atan2(d[0], d[1]), Math.atan2(d[2], Math.hypot(d[0], d[1])));
    w.walk(4, 0, 0);
    for (let i = 0; i < 100; i++) frame();
    return {log, start, blocked, broken, end: F[layout.FRAME_EYE_START]};
  };
  for (const [name, to, depth] of [['rim', [2, 6.95, .6], 0], ['panel', [2, 6.4, .6], .04]]) {
    const [box, mesh] = games.map(game => play(game, to));
    assert.ok(Math.abs(box.blocked - 1.65) < .01 && box.end > 2.7, `${name}: ${box.blocked}, ${box.end}`);
    assert.equal(box.broken.changes, WORLD_REBUILT | CONTACT_CHANGED);
    assert.deepEqual([box.broken.left, mesh.broken.left], [-BOX, -MESH], name);
    assert.ok(Math.abs(mesh.broken.hit[0] - box.broken.hit[0] - depth) < 2e-3, `${name}: ${mesh.broken.hit} and ${box.broken.hit}`);
    // Every frame, the footprint before and after, and where the body ends are equal. A bolt
    // needs a frame more for the last 4 cm.
    assert.ok(mesh.start === box.start && mesh.broken.contact === box.broken.contact && box.start !== box.broken.contact, name);
    const same = ({log, blocked, end}) => ({blocked, end, log: depth ? log.map(row => row.slice(0, 20)) : log});
    assert.deepEqual(same(mesh), same(box), name);
    const at = ({log}) => log.findIndex(row => row[20]);
    assert.ok(at(mesh) - at(box) >= 0 && at(mesh) - at(box) <= (depth ? 1 : 0), name);
  }
});
