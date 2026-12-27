// Issue #271: meshes from select, inset and extrude, built by src/modules/level/mesh.rs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {previewMesh} from '../tools/preview/meshes.mjs';
import {frameOf, layout, place, starter} from './frame.mjs';

const {VERTEX_STRIDE, PTR_PARTS, PTR_PART_MESH, ENEMY_EVENTS, CRAWLER_DIES} = layout;

test('host and Wasm agree on every vertex of a mesh', () => {
  for (const [id, vertices] of [['crate', 228], ['cover', 228]]) {
    const {mesh, corners} = previewMesh({mesh: id});
    assert.deepEqual([mesh.count, mesh.stride, corners.length], [vertices, VERTEX_STRIDE, vertices * 3], id);
    for (let i = 0; i < vertices; i++) {
      // Centimetres right, ahead and up to metres right, up and back.
      const [x, y, z] = corners.subarray(3 * i, 3 * i + 3), at = mesh.vertices.subarray(i * VERTEX_STRIDE, i * VERTEX_STRIDE + 3);
      assert.deepEqual([...at].map(v => v + 0), [...Float32Array.of(x / 100, z / 100, -y / 100)].map(v => v + 0), `${id} ${i}`);
    }
  }
});

test('an enemy with a sculpted part needs nothing but JSON, and shots meet it as before', t => {
  const dir = mkdtempSync(resolve('target/meshes-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  for (const name of ['maps', 'enemies', 'meshes']) cpSync(join('assets', name), join(dir, name), {recursive: true});
  const file = join(dir, 'enemies/crawler.json'), crawler = JSON.parse(readFileSync(file)), shell = 4;
  assert.deepEqual(crawler.shapes[shell].bottom, [-25, 25, -62, 62, 24]);
  crawler.shapes[shell] = {op: 'mesh', part: 'chassis', mesh: 'cover', at: [0, 0, 24]};
  writeFileSync(file, JSON.stringify(crawler));
  execFileSync('cargo', ['build', '--quiet', '--locked', '--release', '--target-dir', 'target/meshes'],
    {env: {...process.env, MAPS_DIR: join(dir, 'maps')}, stdio: 'inherit'});
  const games = ['dist/game.wasm', 'target/meshes/wasm32-unknown-unknown/release/game.wasm'].map(file => starter(new WebAssembly.Module(readFileSync(file))));
  const parts = w => Array.from({length: 4}, (_, i) => [...new Float32Array(w.memory.buffer, w.ptr(PTR_PARTS) + 64 * i, 16)]);

  // The page's crawler with the mesh in place of its shell, and every other vertex
  // the same to the bit.
  const [plain, sculpted] = games.map(game => {
    const w = game(256);
    w.draw(w.now + 20);
    const count = parts(w).at(-1)[12] + parts(w).at(-1)[13];
    return {ranges: parts(w).map(row => row.slice(12, 14)), bytes: Buffer.from(w.memory.buffer.slice(w.ptr(PTR_PART_MESH)), 0, count * VERTEX_STRIDE * 4)};
  });
  assert.deepEqual(plain.ranges, [[0, 1188], [1188, 180], [1368, 72], [1440, 216]]);
  assert.deepEqual(sculpted.ranges, [[0, 1380], [1380, 180], [1560, 72], [1632, 216]]);
  const size = VERTEX_STRIDE * 4, before = (3 * 72 + 36) * size, hull = 36 * size, cover = 228 * size;
  assert.ok(sculpted.bytes.subarray(0, before).equals(plain.bytes.subarray(0, before)));
  assert.ok(sculpted.bytes.subarray(before + cover).equals(plain.bytes.subarray(before + hull)));
  const {mesh} = previewMesh({mesh: 'cover'});
  for (let i = 0; i < mesh.count; i++) for (const [k, lift] of [[0, 0], [1, .24], [2, 0]])
    assert.ok(Math.abs(sculpted.bytes.readFloatLE(before + i * size + 4 * k) - mesh.vertices[i * VERTEX_STRIDE + k] - lift) < 1e-6);

  // The same shots from the front: at its sensor, its chassis, just over it, and
  // beside it. Everything about it but its vertices stays equal.
  const fight = (game, to) => {
    const w = game(256), F = frameOf(w), feet = [2.5, 43, 0], log = [];
    place(w, feet);
    const d = [to[0] - feet[0], to[1] - feet[1], to[2] - 1.65];
    w.look(Math.atan2(d[0], d[1]), -Math.atan2(d[2], Math.hypot(d[0], d[1])));
    w.weapon_select(1);
    let events = 0, hit = false;
    for (let i = 0; i < 180; i++) {
      if (i === 72) w.weapon_event(1);
      if (i === 73) w.weapon_event(0);
      w.draw(w.now + 10);
      events |= F[ENEMY_EVENTS];
      log.push(parts(w).map(row => row.toSpliced(12, 2)), F[ENEMY_EVENTS], F[layout.HEALTH]);
    }
    return {log, died: !!(events & CRAWLER_DIES)};
  };
  for (const [name, to, dies] of [['sensor', [2.5, 48.25, .55], true], ['chassis', [2.7, 48.3, .2], false], ['cover', [2.8, 48.6, .43], false],
    ['over it', [2.8, 49, .75], false], ['beside it', [3.1, 48.3, .3], false]]) {
    const [a, b] = games.map(game => fight(game, to));
    assert.equal(a.died, dies, name);
    assert.deepEqual(b, a, name);
  }
});
