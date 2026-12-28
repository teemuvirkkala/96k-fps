// The interior's phone test page: its shader edits, its reading of the page, and the light that it finds once for all runs.
// `npm run test:frame-bench -- --interior` runs the page itself, and frame-bench.test.mjs checks the arithmetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {INTERIOR_RUNS, ROOM, WINDOW, rememberLight, standInside, unpackInterior} from '../bench/frame/interior-runs.js';
import {editShaders, schedule, switches} from '../bench/frame/runs.js';
import {readLayout} from '../tools/layout.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
const {plain, small} = JSON.parse(read('target/interior/shaders.json')), L = readLayout(read('src/layout.rs').toString());
const html = read('dist/interior/index.html'), page = await unpackInterior(html.buffer.slice(html.byteOffset, html.byteOffset + html.length));

test('every edit still fits the shaders, and every shader left out exists', () => {
  for (const {name, edits, skip = []} of INTERIOR_RUNS) {
    if (edits) {
      const edited = editShaders(plain, edits), touched = new Set(edits.flatMap(([files]) => files));
      for (const file in plain) assert.equal(edited[file] != plain[file], touched.has(file), `${name}: ${file}`);
    }
    for (const shader of [skip].flat()) assert.ok(shader.split(' ')[0] in plain, shader);
  }
});

test('the page draws each part of the outside with a program that the test can tell', () => {
  const text = small['outside.frag'], rocks = text.replace('PART 0', 'PART 4');
  assert.deepEqual(switches(text).names, ['PART 0']);
  assert.deepEqual(switches(rocks).names, ['PART 4']);
  // Every part that the page makes is known, also those of two digits.
  for (const [, part] of plain['outside.frag'].matchAll(/PART == (\d+)/g)) {
    const made = switches(text.replace('PART 0', 'PART ' + part));
    assert.deepEqual([made.built == text, made.names], [true, ['PART ' + part]]);
    assert.ok(made.set(plain['outside.frag']).includes(`#define PART ${part}\n`));
  }
  // What the sun sees of the rocks is drawn once, and no run may leave it out.
  const shade = rocks.replace('PASS 0', 'PASS 2');
  assert.deepEqual(switches(shade).names, ['PART 4 prepared']);
  assert.equal(switches(shade).built, text);
  assert.match(switches(shade).set(plain['outside.frag']), /#define PART 4\n#define PASS 2\n/);
  // The foam moves on in every other frame, and is told from the ripples.
  assert.deepEqual(switches(text.replace('PART 0', 'PART 5').replace('PASS 0', 'PASS 5')).names, ['PART 5 prepared']);
  assert.deepEqual(switches(small['interior.frag'].replace('PART 0', 'PART 3')).names, ['PART 3']);
});

test('the published page unpacks to its script and Wasm, which use what the test replaces', () => {
  assert.deepEqual([...page.wasm.slice(0, 4)], [0, 97, 115, 109]);
  assert.match(page.head, /<title>96k-fps interior [^<]+<\/title>.*<canvas><\/canvas><div id=h>/s);
  for (const name of ['localStorage.interior', 'location.hash', 'devicePixelRatio', 'requestAnimationFrame(', 'new Worker(', 'WebAssembly.instantiate(', 'WebAssembly.compile('])
    assert.ok(page.js.includes(name), name);
  assert.doesNotMatch(page.js, /(?:window|self|globalThis)\.(?:localStorage|location|devicePixelRatio|requestAnimationFrame|Worker|WebAssembly)/);
  for (const [file, text] of Object.entries(small)) assert.ok(page.js.includes(text.split('\n').at(-1).slice(0, 80)), file);
});

test('the player stands at the window in one place, and where the page starts in the other', () => {
  const names = JSON.parse(read('target/interior/exports.json')), {exports: raw} = new WebAssembly.Instance(new WebAssembly.Module(page.wasm));
  const e = Object.fromEntries(Object.entries(names).map(([name, short]) => [name, raw[short]]));
  const stand = (at) => {
    e.init();
    e.hang();
    const f = new Float32Array(e.memory.buffer, e.ptr(L.PTR_FRAME)), eye = () => [...f.slice(L.FRAME_EYE_START, L.FRAME_EYE_START + 3)];
    e.frame(-200000, 2);
    const from = eye();
    standInside(e, at);
    // The page's clock starts after all that, and the player stays.
    const there = eye();
    e.frame(700, 2);
    assert.deepEqual(eye(), there);
    return [from, there];
  };
  const [from, there] = stand(ROOM);
  assert.deepEqual(from, there);
  const [, [x, , z]] = stand(WINDOW);
  // The wall is at -2.5, and the player's middle stays 0.35 m from it.
  assert.ok(Math.abs(x) < .3 && z < -1.9, `${x}, ${z}`);
  // Each has normal runs of its own, first and last.
  const names_ = schedule(INTERIOR_RUNS).map(({name, at}) => `${at.name} ${name}`);
  assert.deepEqual([names_[0], names_.at(-1)], ['Window Normal', 'Room Normal']);
});

test('the light is found once, and then given again', async () => {
  let asked = 0, ended = 0;
  // A worker that answers with the number of the question.
  class Real {
    postMessage(data) { if (Array.isArray(data)) asked++, setTimeout(() => this.onmessage({data: [new Uint8Array([asked]).buffer]})); }
    terminate() { ended++; }
  }
  const workers = rememberLight(Real, 2);
  const go = async (jobs) => {
    const {Worker, stop} = workers(), worker = new Worker('blob:'), found = [];
    worker.postMessage({module: true});
    for (const job of jobs) found.push(await Promise.race([
      new Promise((done) => { worker.onmessage = ({data: [bytes]}) => done(new Uint8Array(bytes)[0]); worker.postMessage([[], job, []], []); }),
      new Promise((done) => setTimeout(done, 40, 'nothing'))]));
    stop();
    return found;
  };
  // A part of the sun, then three passes, each traced and added up.
  const jobs = [[1, 0, 9], [2, 1, 0, 9], [3, 0], [2, 2, 0, 9], [3, 0], [2, 3, 0, 9]];
  assert.deepEqual(await go(jobs.slice(0, 3)), [1, 2, 3]);
  // That run ended early, so the next one starts again.
  assert.deepEqual(await go(jobs), [4, 5, 6, 7, 8, 'nothing']);
  assert.deepEqual(await go(jobs), [4, 5, 6, 7, 8, 'nothing']);
  assert.deepEqual([asked, ended], [8, 2]);
});
