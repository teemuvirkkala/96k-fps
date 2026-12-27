// Issue #277: an enemy's shapes, parts, poses and physics come from its recipe.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {readLayout} from '../tools/layout.mjs';
import {starter} from './frame.mjs';
import {MITE} from './mite.mjs';

const {VERTEX_STRIDE, PTR_PARTS, PTR_PART_MESH} = readLayout(readFileSync('src/layout.rs', 'utf8'));
const module = file => new WebAssembly.Module(readFileSync(file));
const floats = (w, pointer, length) => new Float32Array(w.memory.buffer, w.ptr(pointer), length).slice();
// The rows of `count` drawn parts from part `first` on.
const rows = (w, first, count) => Array.from({length: count}, (_, i) => [...floats(w, PTR_PARTS, 16 * (first + count)).subarray(16 * (first + i), 16 * (first + i + 1))]);
const range = row => row.slice(12, 14);
const mesh = (w, [first, count]) => floats(w, PTR_PART_MESH, (first + count) * VERTEX_STRIDE).subarray(first * VERTEX_STRIDE);
const CRAWLER = [[0, 1188], [1188, 180], [1368, 72], [1440, 216]];

test('the crawler is the one that Rust constants described before', () => {
  const w = starter(module('dist/game.wasm'))(256);
  w.draw(w.now + 20);
  assert.deepEqual(rows(w, 0, 4).map(range), CRAWLER);
  // Update this when the crawler's shapes change on purpose.
  assert.equal(createHash('sha256').update(mesh(w, [0, 1656])).digest('hex'), 'd597bb0b3b40153936de5a255e22915fc1845a1091500c107778a6bdeb251e68');
});

test('a second kind of enemy needs nothing but JSON', t => {
  // The level with a mite beside the crawler, in place of the walker's map.
  const dir = mkdtempSync(resolve('target/enemies-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  for (const name of ['maps', 'enemies']) cpSync(join('assets', name), join(dir, name), {recursive: true});
  writeFileSync(join(dir, 'enemies/mite.json'), JSON.stringify(MITE));
  writeFileSync(join(dir, 'maps/walker.json'), JSON.stringify({version: 1, id: 'walker', extends: 'level', spawn: 'terminal/fork', objects: [
    {id: 'mite', kind: 'enemy', enemy: 'mite', room: 'terminal/cargo', at: [50, 350, 0]},
    {id: 'twin', kind: 'enemy', enemy: 'mite', room: 'terminal/cargo', at: [-100, 350, 0]},
  ]}));
  execFileSync('cargo', ['build', '--quiet', '--locked', '--release', '--target-dir', 'target/enemies'],
    {env: {...process.env, WALKER: '1', MAPS_DIR: join(dir, 'maps')}, stdio: 'inherit'});
  const w = starter(module('target/enemies/wasm32-unknown-unknown/release/game.wasm'))(256);
  w.draw(w.now + 20);
  const all = rows(w, 0, 10);
  // Its body: a mirrored hull and a drum. On it an eye, and on that a rotor of four blades.
  const mite = [[1656, 180], [1836, 36], [1872, 144]];
  assert.deepEqual(all.map(range), [...CRAWLER, ...mite, ...mite]);
  assert.deepEqual([all[0], all[4], all[7]].map(row => [row[9], -row[11]]), [[2.5, 49], [.5, 49], [-1, 49]]);
  const page = starter(module('dist/game.wasm'))(256);
  assert.deepEqual(mesh(w, [0, 1656]), mesh(page, [0, 1656]), 'the crawler stays as it is');

  // In metres right, up and back, about the origin of each part.
  const box = ([first, count]) => [0, 1, 2].map(k => {
    const v = [...mesh(w, [first, count])].filter((_, i) => i % VERTEX_STRIDE === k);
    return [Math.min(...v), Math.max(...v)].map(m => Math.round(m * 1000) / 1000);
  });
  assert.deepEqual(box(mite[0]), [[-.2, .2], [0, .3], [-.3, .3]]);
  assert.deepEqual(box(mite[1]), [[-.1, .1], [0, .1], [-.05, .05]]);
  assert.deepEqual(box(mite[2]), [[-.01, .01], [-.25, .25], [-.25, .25]]);
  assert.deepEqual(new Set([...mesh(w, mite[2])].filter((_, i) => i % VERTEX_STRIDE === 8)), new Set([2]));
  // The eye looks up by its pose and carries the rotor.
  const angle = row => Math.asin(-row[7]) * 180 / Math.PI;
  assert.ok(Math.abs(angle(all[5]) - 20) < .5, `${angle(all[5])}°`);
  const [eye, rotor] = [all[5], all[6]], joint = [0, 1, 2].map(k => eye[9 + k] + .1 * eye[3 + k]);
  joint.forEach((v, k) => assert.ok(Math.abs(v - rotor[9 + k]) < 1e-5));
  // Above the glow is twice the percent that a part lacks of the detail map (tools/detail.mjs).
  assert.equal(all[5][14], 130.75, 'and glows by it');
  assert.deepEqual([0, 1, 2, 3, 4, 6, 7, 8, 9].map(i => Math.floor(all[i][14] / 2)), [0, 0, 0, 0, 100, 0, 100, 65, 0]);
  const uv = w => [...floats(w, PTR_PART_MESH, 2016 * VERTEX_STRIDE)].filter((_, i) => i % VERTEX_STRIDE === 6 || i % VERTEX_STRIDE === 7), before = uv(w);

  // Each fights as the crawler does: the player walks north into their hall.
  const seen = [0, 0, 0];
  w.walk(0, 0, 1);
  for (let i = 0; i < 180; i++) {
    w.draw(w.now + 1000 / 60);
    const now = rows(w, 0, 10);
    [0, 4, 7].forEach((row, k) => seen[k] = Math.max(seen[k], now[row][15]));
  }
  assert.deepEqual(seen, [1, 1, 1], 'all three warn in red');
  const late = rows(w, 0, 10);
  assert.notDeepEqual(late[5].slice(0, 12), all[5].slice(0, 12));
  assert.deepEqual(uv(w), before, 'the detail stays where it is on a part that moves');
  assert.deepEqual(late.map(row => Math.floor(row[14] / 2)), all.map(row => Math.floor(row[14] / 2)), 'and as strong');
});
