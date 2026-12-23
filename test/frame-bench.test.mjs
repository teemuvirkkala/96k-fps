// The phone test page's shader edits, its reading of the game's page and its
// arithmetic. `npm run test:frame-bench` runs the page itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {RUNS, compare, editShaders, report, schedule, summarise, switches, unpackPage} from '../bench/frame/runs.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
const {plain, small} = JSON.parse(read('target/shaders.json'));

test('every shader edit still fits the shaders', () => {
  for (const {name, edits} of RUNS.filter((run) => run.edits)) {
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
  for (const {skip} of RUNS) if (skip) assert.ok(skip in plain, skip);
});

test('the published page unpacks to its script and Wasm', async () => {
  const html = read('dist/index.html');
  const page = await unpackPage(html.buffer.slice(html.byteOffset, html.byteOffset + html.length));
  assert.equal(page.size, html.length);
  assert.deepEqual([...page.wasm.slice(0, 4)], [0, 97, 115, 109]);
  assert.match(page.head, /<canvas><\/canvas>.*id=h.*id=d/);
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
  assert.match(report([{name: 'Normal', error: 'x'}, run('a', 1)], 'about').text, /^about\nSwitched off .*\na \| failed/);
});
