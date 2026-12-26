// The audio module (src/modules/audio/, ADR-0111) without the game: cues of its own and
// none of the game's rules. The playback runs without Wasm first, and then the whole module
// alone. test/audio.test.mjs drives it with the game's around it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createVoices} from '../src/modules/audio/voices.js';

// A browser's audio that notes what is asked of it.
function fakeAudio(t) {
  const started = [], world = {started, fades: 0};
  const old = Object.getOwnPropertyDescriptor(globalThis, 'CUE_RATE');
  Object.defineProperty(globalThis, 'CUE_RATE', {configurable: true, value: 32000});
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'CUE_RATE', old);
    else delete globalThis.CUE_RATE;
    delete globalThis.AudioContext;
  });
  globalThis.AudioContext = class {
    constructor() { world.context = this; }
    state = 'running';
    currentTime = 0;
    createBuffer(_, n, rate) { const data = new Float32Array(n); return {rate, data, copyToChannel: (from) => data.set(from)}; }
    createGain() { return {connect() {}, gain: {setValueAtTime() {}, linearRampToValueAtTime() { world.fades++; }}}; }
    createBufferSource() {
      return {connect: (node) => node, start(...when) { this.when = when; started.push(this); }, stop(at) { this.stopped = at ?? 'now'; }};
    }
  };
  return world;
}

// Two cues of 3 and 5 samples, whose samples are their number plus one.
function setup(t, ...hooks) {
  const memory = {buffer: new ArrayBuffer(64)}, made = [];
  const engine = {memory, cue_count: () => 2, cue_len: (id) => 3 + 2 * id, synth(id) { made.push(id); new Float32Array(memory.buffer, 0, 8).fill(id + 1); return 0; }};
  return {voices: createVoices(engine, ...hooks), world: Object.assign(fakeAudio(t), {made})};
}

test('the first unlock makes every cue once, then the buffers of the page', (t) => {
  const own = {}, {voices, world} = setup(t, undefined, () => [own]);
  assert.equal(voices.now, undefined);
  assert.equal(voices.play(0), undefined, 'nothing plays before a touch');
  voices.unlock();
  voices.unlock();
  assert.deepEqual(world.made, [0, 1]);
  assert.equal(voices.now, 0);
  assert.deepEqual([...voices.play(1).buffer.data], [2, 2, 2, 2, 2]);
  assert.equal(voices.play(0).buffer.rate, 32000);
  assert.equal(voices.play(-1).buffer, own);
});

test('a fifth sound takes the place of the oldest, or of one that is spare', (t) => {
  for (const [spare, taken] of [[undefined, 0], [(v) => v.cue == 1, 2]]) {
    const {voices, world} = setup(t, spare);
    voices.unlock();
    // Held ones do not count, however old they are.
    const held = voices.play(1, true), four = [0, 0, 1, 1].map((cue) => voices.play(cue));
    assert.ok(four.every((v) => !v.stopped));
    const fifth = voices.play(0);
    assert.deepEqual(four.map((v) => v.stopped), four.map((_, i) => i == taken ? 'now' : undefined));
    assert.deepEqual([held, fifth, four[taken]].map(voices.has), [true, true, false]);
    assert.equal(world.started.length, 6);
  }
});

test('held sounds loop, or play for a while from a time', (t) => {
  const {voices} = setup(t);
  voices.unlock();
  const loop = voices.play(0, true), timed = voices.play(0, true, 2, 1.5), once = voices.play(0);
  assert.deepEqual([loop, timed, once].map((v) => !!v.loop), [true, false, false]);
  assert.deepEqual(timed.when, [2, 0, 1.5]);
});

test('a stopped sound fades once, and is gone when it has ended', (t) => {
  const {voices, world} = setup(t);
  voices.unlock();
  world.context.currentTime = 1;
  const source = voices.play(0);
  voices.stop(source);
  voices.stop(source);
  voices.stop(undefined);
  assert.equal(world.fades, 1);
  assert.ok(source.stopped > 1 && source.stopped < 1.1 && voices.has(source));
  source.onended();
  voices.stop(source);
  assert.ok(!voices.has(source));
  assert.equal(world.fades, 1);
});

test('mute, silence and a suspended context stop everything and tell the page', (t) => {
  let told = 0;
  const {voices, world} = setup(t, undefined, undefined, () => told++);
  voices.unlock();
  const both = () => [voices.play(0), voices.play(1, true)];
  let playing = both();
  voices.silence();
  assert.ok(playing.every((v) => v.stopped) && told == 1);
  playing = both();
  assert.equal(voices.toggle(), true);
  assert.ok(playing.every((v) => v.stopped) && told == 2);
  assert.equal(voices.play(0), undefined, 'muted');
  assert.equal(voices.toggle(), false);
  playing = both();
  world.context.state = 'suspended';
  world.context.onstatechange();
  assert.ok(playing.every((v) => v.stopped == 'now') && told == 4);
  assert.equal(voices.play(0), undefined, 'suspended');
});

test('the module makes and plays the cues of any page, with nothing of the game', async (t) => {
  const root = new URL('..', import.meta.url).pathname, dir = mkdtempSync(join(tmpdir(), 'audio-'));
  t.after(() => rmSync(dir, {recursive: true}));
  // All there is: the module, the two files of the core that it uses, the shared values
  // of the core and its own, and this page.
  cpSync(root + 'src/modules/audio', dir + '/modules/audio', {recursive: true});
  mkdirSync(dir + '/core');
  for (const file of ['math.rs', 'layout.rs']) cpSync(root + 'src/core/' + file, dir + '/core/' + file);
  writeFileSync(dir + '/layout.rs', readFileSync(root + 'src/layout.rs', 'utf8').replace(/^\/\/ The level module's\.\n[^]*?(?=^\/\/ The audio)/m, '').split("// The game's.\n")[0]);
  writeFileSync(dir + '/package.json', '{"type":"module"}');
  writeFileSync(dir + '/page.rs', `#![no_std]
#![allow(dead_code)]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { core::arch::wasm32::unreachable() }
#[path = "core/layout.rs"]
mod layout;
#[path = "core/math.rs"]
mod math;
#[path = "modules/audio/synth.rs"]
mod synth;
#[unsafe(no_mangle)] pub extern "C" fn cue_count() -> usize { synth::count() }
#[unsafe(no_mangle)] pub extern "C" fn cue_len(id: usize) -> usize { synth::length(id) }
#[unsafe(no_mangle)] pub extern "C" fn synth(id: usize) -> *const f32 { synth::samples(id) }
`);
  const load = (file) => import(pathToFileURL(join(dir, 'modules/audio', file)));
  const {readCues, compileCues} = await load('cues.js'), alone = await load('voices.js');
  const cues = readCues({version: 1, cues: [
    {id: 'tick', ms: 40, gain: .5, layers: [{kind: 'thump', from: 400, to: 200, drop: 20, decay: 20, gain: 1}]},
    {id: 'puff', ms: 60, gain: .25, layers: [{kind: 'noise', from: 5000, to: 500, drop: 30, decay: 30, gain: 1}]},
  ]}, 'tiny.json');
  writeFileSync(dir + '/cues.rs', compileCues(cues));
  // rustc runs in the repository, which pins its version.
  execFileSync('rustc', ['--crate-name=page', '--crate-type=cdylib', '--edition=2024', '--target=wasm32-unknown-unknown',
    '-Copt-level=1', '-Cpanic=abort', '-o', dir + '/page.wasm', dir + '/page.rs'], {cwd: root, env: {...process.env, OUT_DIR: dir}, stdio: 'pipe'});
  const wasm = new WebAssembly.Module(readFileSync(dir + '/page.wasm'));
  assert.deepEqual(WebAssembly.Module.imports(wasm), []);

  const world = fakeAudio(t), voices = alone.createVoices(new WebAssembly.Instance(wasm).exports);
  assert.equal(voices.play(0), undefined, 'nothing plays before a touch');
  voices.unlock();
  for (const [id, {ms, gain}] of Object.values(cues).entries()) {
    const {data, rate} = voices.play(id).buffer;
    assert.equal(rate, 32000);
    assert.equal(data.length, ms * 32);
    assert.ok(data[0] == 0 && data.at(-1) == 0, 'silent at both ends');
    assert.ok(Math.abs(data.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0) - gain) < 1e-6, 'as loud as its gain');
  }
  assert.deepEqual(world.started.map(({cue}) => cue), [0, 1]);
});
