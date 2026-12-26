// The core's playback (#359) without the game: cues of its own, no Wasm and none of
// the game's rules. test/audio.test.mjs drives it with the game's around it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createVoices} from '../src/core/voices.js';

// Two cues of 3 and 5 samples, whose samples are their number plus one.
function setup(t, ...hooks) {
  const memory = {buffer: new ArrayBuffer(64)}, made = [], started = [];
  const engine = {memory, cue_count: () => 2, cue_len: (id) => 3 + 2 * id, synth(id) { made.push(id); new Float32Array(memory.buffer, 0, 8).fill(id + 1); return 0; }};
  const world = {made, started, fades: 0};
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
  return {voices: createVoices(engine, ...hooks), world};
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
