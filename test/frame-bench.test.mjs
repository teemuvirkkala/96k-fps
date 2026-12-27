// The phone test page's shader edits, its reading of the game's page and its
// arithmetic. `npm run test:frame-bench` runs the page itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CRAWLER_RUNS, DOORWAY, DOOR_RUNS, FIGHT, FORK, ISLAND_RUNS, LIFT, RUNS, compare, editShaders, report, schedule, stand, summarise, switches, unpackPage} from '../bench/frame/runs.js';
import {layout} from './frame.mjs';
import {lampSizes, readLamps} from '../tools/lamps.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
const {plain, small} = JSON.parse(read('target/shaders.json'));

test('every shader edit still fits the shaders', () => {
  for (const {name, edits} of [...RUNS, ...CRAWLER_RUNS, ...ISLAND_RUNS].filter((run) => run.edits)) {
    const edited = editShaders(plain, edits), touched = new Set(edits.flatMap(([files]) => files));
    for (const file in plain) assert.equal(edited[file] != plain[file], touched.has(file), `${name}: ${file}`);
  }
  assert.throws(() => editShaders(plain, [[['room.frag'], 'no such text', '']]), /room\.frag has no/);
});

test('an edited shader keeps the switches the page set', () => {
  const metal = small['room.frag'], rest = metal.replace('METAL true', 'METAL false').replace('CUBIC 1', 'CUBIC 0');
  assert.notEqual(rest, metal);
  assert.equal(switches(metal).built, metal);
  assert.equal(switches(metal).set(plain['room.frag']), plain['room.frag']);
  assert.equal(switches(rest).built, metal);
  assert.match(switches(rest).set(plain['room.frag']), /CUBIC 0\.\n#define METAL false\n/);
});

test('a run left out by its shader names one that exists', () => {
  for (const {skip} of [...RUNS, ...CRAWLER_RUNS, ...ISLAND_RUNS]) if (skip) assert.ok(skip in plain, skip);
});

test('the published page unpacks to its script and Wasm', async () => {
  const html = read('dist/index.html');
  const page = await unpackPage(html.buffer.slice(html.byteOffset, html.byteOffset + html.length));
  assert.equal(page.size, html.length);
  assert.deepEqual([...page.wasm.slice(0, 4)], [0, 97, 115, 109]);
  assert.match(page.head, /<canvas><\/canvas>.*id=h.*id=l.*id=d/s);
  // The names that page.js replaces must stay plain names in the game.
  for (const name of ['localStorage.maps', 'localStorage.trigger', 'location.hash', 'devicePixelRatio', 'requestAnimationFrame('])
    assert.ok(page.js.includes(name), name);
  assert.doesNotMatch(page.js, /(?:window|self|globalThis)\.(?:localStorage|location|devicePixelRatio|requestAnimationFrame)/);
  // page.js knows the game's shaders by their text.
  for (const [file, text] of Object.entries(small)) assert.ok(page.js.includes(text.split('\n').at(-1).slice(0, 80)), file);
});

test('normal runs come first, last and after every fourth run', () => {
  const names = schedule(['a', 'b', 'c', 'd', 'e'].map((name) => ({name}))).map(({name}) => name);
  assert.deepEqual(names, ['Normal', 'a', 'b', 'c', 'd', 'Normal', 'e', 'Normal']);
  assert.deepEqual(schedule([1, 2, 3, 4].map((name) => ({name}))).map(({name}) => name), ['Normal', 1, 2, 3, 4, 'Normal']);
});

test('each place has its own normal runs', () => {
  const at = {name: 'There'};
  assert.deepEqual(schedule([{name: 'a'}, {name: 'b', at}, {name: 'c', at}]), [
    {name: 'Normal'}, {name: 'a'}, {name: 'Normal'}, {name: 'Normal', at}, {name: 'b', at}, {name: 'c', at}, {name: 'Normal', at},
  ]);
});

test('the second place has the most lamps in its list, and they stay as they are', () => {
  const {exports: e} = new WebAssembly.Instance(new WebAssembly.Module(read('dist/game.wasm')));
  const count = e.init(256), f = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME)), sizes = lampSizes();
  stand(e, FORK);
  const {lists} = readLamps(new Uint32Array(e.memory.buffer, e.ptr(layout.PTR_LAMPS), sizes.words), sizes);
  assert.equal(lists[f[layout.ROOM]].length, Math.max(...lists.map((list) => list.length)));
  // The page's clock starts after all that, and ten seconds change nothing.
  for (let now = 700; now < 10700; now += 21) {
    e.frame(now, 2);
    assert.ok(!(f[layout.WORLD_CHANGES] & layout.ROOM_RELIT));
  }
  const [x, y, z] = f.slice(layout.FRAME_EYE_START), [px, py, pz] = FORK.feet;
  assert.ok(Math.hypot(x - px, z + py, y - 1.65 - pz) < .01, `the eye is at ${x}, ${y}, ${z}`);
  assert.deepEqual([f[layout.HEALTH], e.mesh_count()], [100, count]);
  // It looks ahead into the hall, down render -z.
  assert.ok(f[layout.FRAME_VIEW_START + 11] < -.99);
});

test('the crawler works on in front of the doorway, and charges once a step inside is measured', () => {
  const {PTR_FRAME, ENEMY_EVENTS, HEALTH, CRAWLER_CHARGES, CRAWLER_STOPS} = layout;
  const module = new WebAssembly.Module(read('dist/game.wasm'));
  // Every event from `from` to `to` ms, in frames of `every` ms. The key goes down at 60 s, however long the textures load.
  const events = (at, every, from, to) => {
    const {exports: e} = new WebAssembly.Instance(module);
    e.init(0);
    const f = new Float32Array(e.memory.buffer, e.ptr(PTR_FRAME));
    stand(e, at);
    let seen = 0;
    for (let now = every; now < to; now += every) {
      if (at.enter && now >= 60000) e.walk(now < 60000 + at.enter ? 4 : 0, 0, 0, now);
      e.frame(now, 2);
      if (now >= from) seen |= f[ENEMY_EVENTS];
    }
    return [seen, f[HEALTH]];
  };
  assert.deepEqual(events(DOORWAY, 16.6, 0, 90000), [0, 100]);
  // The page warms up for 1 s and measures for 2.5.
  const from = 60000 + FIGHT.enter + 1000;
  for (const every of [8.3, 16.6, 50]) {
    const [seen, health] = events(FIGHT, every, from, from + 2500);
    assert.ok(seen & CRAWLER_CHARGES && seen & CRAWLER_STOPS, `${every} ms: ${seen}`);
    assert.equal(health, 100, 'the shield takes the one hit');
  }
});

test('the player at the lift can work it, and it moves for as long as the key asks', () => {
  assert.ok(DOOR_RUNS.every(({at, door}) => at == LIFT && door));
  const {exports: e} = new WebAssembly.Instance(new WebAssembly.Module(read('dist/game.wasm')));
  e.init(0);
  const f = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME)), heights = [];
  stand(e, LIFT);
  for (let now = 20; now < 3000; now += 20) {
    if (now % 800 == 20) e.interact(now);
    e.frame(now, 2);
    heights.push(f[layout.DOOR_HEIGHT]);
  }
  assert.ok(Math.max(...heights) > 3.9 && heights.filter((h, i) => h != heights[i - 1]).length > 100);
});

test('long frames are counted and traced to an upload', () => {
  // Six frames of 10 ms, but the third and the sixth take 30.
  const at = [0, 10, 20, 50, 60, 70, 100], frames = at.map((at, i) => ({at, js: i == 4 ? 8 : 1, upload: i == 2}));
  const s = summarise(frames);
  assert.deepEqual([s.median, s.worst, s.long, s.blamed, s.every, s.uploads, s.frames, s.js, s.longestJs], [10, 30, 2, 1, 50, 1, 6, 2, 8]);
  assert.ok(Math.abs(s.ms - 100 / 6) < 1e-9);
});

test('a frame one refresh late counts the same whichever way its time is rounded', () => {
  // 120 Hz, two refreshes a frame: three is not long, four is.
  const long = (last) => summarise([0, 16.7, 33.3, 50, 50 + last].map((at) => ({at, js: 1}))).long;
  assert.deepEqual([24.9, 25, 25.1, 33.3].map(long), [0, 0, 0, 1]);
});

const run = (name, ms) => ({name, ms, js: 1, longestJs: 4, frames: 50, long: 3, blamed: 0, every: 0, uploads: 0, time: 1000, worst: ms});

test('a run is compared with the normal runs around it', () => {
  // The phone slows from 20 to 24 ms: b took nothing off, a did.
  const {rows, noise} = compare([run('Normal', 20), run('a', 12), run('Normal', 22), run('b', 23), run('Normal', 24), {name: 'c', error: 'Start'}, run('Normal', 24)]);
  assert.equal(noise, 4);
  assert.deepEqual(rows.map((r) => [r.name, r.change, r.clear, r.error]), [
    ['a', -9, true, undefined], ['b', 0, false, undefined], ['c', undefined, undefined, 'Start'],
  ]);
});

test('the report marks noise and failures, and survives a test where nothing worked', () => {
  const {table, clear, head, text} = report([run('Normal', 20), run('a', 12), run('b', 20.2), {name: 'c', error: 'Start'}, run('Normal', 20)], 'about');
  assert.deepEqual(table, [['a', '12.0', '-8.0', '3 of 50', '12.0', '4.0'], ['b', '20.2', '+0.2 (noise)', '3 of 50', '20.2', '4.0'], ['c', 'failed', 'Start']]);
  assert.deepEqual(clear, [true, false, false]);
  assert.match(head[1], /longest 4\.0 ms$/);
  assert.match(head[2], /^Long frames: 6 of 100 in 2\.0 s, worst 20\.0 ms/);
  assert.match(text, /\nSwitched off \| ms per frame \| change \| long frames \| worst ms \| longest JS ms\na \| 12\.0/);
  const at = {name: 'There'}, there = (name, ms) => ({...run(name, ms), at});
  const both = report([run('Normal', 20), run('a', 12), run('Normal', 20), there('Normal', 30), there('Lamps', 29), there('Normal', 30)], 'about');
  assert.deepEqual(both.table.map(([name, , change]) => [name, change]), [['a', '-8.0'], ['There: lamps', '-1.0']]);
  assert.equal(both.head[3], 'There: normal 30.0 ms (30.0, 30.0); long frames: 6 of 100 in 2.0 s, worst 30.0 ms');
  assert.match(report([{name: 'Normal', error: 'x'}, run('a', 1)], 'about').text, /^about\nSwitched off .*\na \| failed/);
});
