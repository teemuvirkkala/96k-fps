import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, statSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {CORE_BUDGET} from '../tools/budget.mjs';
import {readLayout} from '../tools/layout.mjs';
import {withNeeds} from '../tools/modules.mjs';

// The core page, dist/core/index.html (#339, `npm run build:core`): one room to
// walk around, with nothing of the game. `npm run test:page` builds it first.
const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
const json = (path) => JSON.parse(read(path));
const html = read('dist/core/index.html'), names = json('target/core/exports.json');
const mark = '<plaintext style=display:none>', payload = html.subarray(html.indexOf(mark) + mark.length);
const raw = inflateRawSync(payload), length = raw.readUIntLE(0, 3);
const js = raw.toString('utf8', 3, 3 + length), wasm = raw.subarray(3 + length);
const {PTR_FRAME, FRAME_EYE_START} = readLayout(read('src/layout.rs').toString());
const FORWARD = 1 << 2, BACK = 1 << 3;

function start() {
  const page = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  const e = Object.fromEntries(Object.entries(names).map(([name, short]) => [name, page[short]]));
  assert.ok(e.init(16, 0) > 0, 'a room to draw');
  let now = 0;
  return {
    e,
    // x and y on the floor and the height of the eye, in metres.
    eye() {
      const [x, y, z] = new Float32Array(e.memory.buffer, e.ptr(PTR_FRAME) + 4 * FRAME_EYE_START, 3);
      return [x, -z, y];
    },
    // Holds the directions for some seconds, a frame every 50 ms as the page would.
    walk(keys, seconds) {
      e.walk(keys, 0, 0, now);
      for (let n = seconds * 20; n; n--) e.frame(now += 50, 16 / 9);
      return this.eye();
    },
  };
}
const gone = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

test('the core page starts, the player walks and the walls stop them', () => {
  const game = start(), from = game.walk(0, .5);
  assert.ok(gone(from, game.walk(0, .5)) < 1e-6, 'nobody moves without a key');
  const near = game.walk(FORWARD, 1);
  assert.ok(gone(from, near) > 2, `walked ${gone(from, near)} m in a second`);
  assert.ok(Math.abs(near[2] - from[2]) < .01, 'the floor is level');
  // The room is 10 by 16 metres and the eye stays inside, whichever way they go.
  for (let i = 0; i < 4; i++) {
    const wall = game.walk(FORWARD, 5), pushed = game.walk(FORWARD, 1);
    assert.ok(gone(wall, pushed) < .01, `the wall gave way by ${gone(wall, pushed)} m`);
    assert.ok(Math.abs(wall[0]) < 5 && Math.abs(wall[1]) < 8, `outside at ${wall}`);
    assert.ok(Math.max(Math.abs(wall[0]) - 3, Math.abs(wall[1]) - 6) > 0, `nothing is there at ${wall}`);
    game.walk(BACK, .5);
    game.e.look(Math.PI / 2, 0, i);
  }
});

test('the core page holds nothing of the weapons, enemies, music or island', () => {
  const {small} = json('target/core/shaders.json'), game = json('target/shaders.json').small;
  assert.deepEqual(Object.keys(small).sort(), ['depth.frag', 'post.frag', 'post.vert', 'room.frag', 'room.vert', 'shadow.vert']);
  for (const [file, text] of Object.entries(game))
    if (/^(gun|bolt|island)/.test(file)) assert.ok(!js.includes(text.split('\n').at(-1)), file);
  assert.equal(js.match(/#version 300 es/g).length, 6);
  assert.doesNotMatch(js, /AudioContext|SPLITRAIL|createIsland|Resume|cube|blendFunc/);
  assert.deepEqual(Object.keys(names).sort(),
    ['encode_layer', 'frame', 'generate_layer', 'init', 'look', 'memory', 'pause', 'ptr', 'resume', 'walk']);
  // The size report knows whose each function and module is.
  const {systems, parts, owners, bytes} = json('target/core/system-size.json');
  const found = systems.flatMap(({details}) => Object.entries(details)).filter(([, size]) => size).map(([part]) => part);
  const modules = withNeeds(['level', 'shadows', 'post', 'input']);
  assert.deepEqual(found.filter((part) => !['core', 'mixed', ...modules].includes(parts[part])), []);
  assert.deepEqual([owners.audio, owners.module, owners.game], [0, 0, 0]);
  assert.equal(['core', ...modules].reduce((sum, name) => sum + owners[name], 0), bytes);
  assert.ok(owners.core > 1000);
  // It walks with the game's own movement controls, without the weapon's around them.
  assert.ok(found.includes('Movement controls') && !found.includes('Input and menus'));
});

test('the core page has no shader code for what the game puts into the slots', () => {
  const [ours, games] = ['target/core/', 'target/'].map((path) => json(path + 'shaders.json').plain);
  for (const [file, parts] of Object.entries({
    // Daylight, reflections and the damp floor, the vapor of removed objects and the light of a hit.
    'room.frag': ['SKY', 'REFLECT', 'outside', 'open', 'day', 'cube', 'seen', 'film', 'uniform vec4 Z', 'discard', 'uniform vec4 J', 'hit'],
    // The suit's ripple and the restart, and the weapon's contact shade.
    'post.frag': ['uniform vec4 R', 'field', 'wave', 'ao'],
  })) for (const part of parts) {
    const word = new RegExp(`\\b${part}\\b`);
    assert.match(games[file], word);
    assert.doesNotMatch(ours[file], word);
  }
  // Where the game's lines replace the module's own, the core page keeps those.
  assert.match(ours['room.frag'], /haze=1\.-exp\(-\.012\*/);
  assert.match(ours['post.frag'], /float r=length\(e\);.*c\+=\.08\*texture\(B,U\)\.rgb;/);
});

test('a core page over its budget stops the build, which leaves the game alone', () => {
  assert.ok(html.length <= CORE_BUDGET);
  const files = ['dist/index.html', 'dist/game.wasm', 'dist/size.json', 'target/exports.json', 'target/lamps.json', 'target/shaders.js', 'target/shaders.json'];
  const state = () => files.map((path) => [path, statSync(new URL('../' + path, import.meta.url)).mtimeMs]);
  const before = state();
  const build = (limit) => spawnSync(process.execPath, ['tools/build.mjs'],
    {cwd: new URL('..', import.meta.url), env: {...process.env, CORE: '1', PAGE_LIMIT: limit}, encoding: 'utf8'});
  const over = build(html.length - 1), within = build(html.length);
  assert.equal(over.status, 1, over.stderr);
  assert.match(over.stderr, /dist\/core\/index\.html is 1 bytes over budget/);
  assert.equal(within.status, 0, within.stderr);
  assert.match(within.stdout, new RegExp(`^core page +${html.length} +${html.length} +budget ${html.length}$`, 'm'));
  assert.deepEqual(state(), before);
  assert.deepEqual(read('dist/core/index.html'), html);
});
