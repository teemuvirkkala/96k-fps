import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createAudio} from '../src/audio.js';
import {cues} from '../src/sound-cues.js';
import {compile, createSynth} from '../tools/fit/sound.mjs';
import {drive} from './frame.mjs';

const wasm = new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)));
const instance = () => drive(new WebAssembly.Instance(wasm).exports);

test('mono cues are deterministic, bounded and silent at both ends', () => {
  const e = instance();
  const pcm = id => new Float32Array(e.memory.buffer, e.synth(id), e.cue_len(id)).slice();
  assert.equal(e.cue_count(), Object.keys(cues).length);
  for (const [id, layers] of Object.values(cues).entries()) {
    const data = pcm(id);
    assert.equal(data.length, Math.max(...layers.map(({ms}) => ms)) * 16);
    assert.ok(data[0] == 0 && data.at(-1) == 0);
    assert.ok(data.every(x => Number.isFinite(x) && Math.abs(x) <= 1));
    assert.ok(data.some(x => Math.abs(x) > .05));
    pcm((id+1)%3);
    assert.deepEqual(data, pcm(id));
  }
});

test('a cue is the sum of its layers, which start together', () => {
  const e = instance(), play = createSynth(e), all = Object.values(cues), [one, two, three] = cues.crash;
  assert.ok(all.filter(({length}) => length > 1).length > 1);
  const same = (layers, data) => {
    const sum = new Float32Array(data.length);
    for (const layer of layers) play(compile([layer])).forEach((v, i) => sum[i] += v);
    assert.equal(data.findIndex((v, i) => v !== sum[i]), -1, JSON.stringify(layers));
  };
  for (const [id, layers] of all.entries())
    same(layers, new Float32Array(e.memory.buffer, e.synth(id), e.cue_len(id)).slice());
  // The most layers, and the longest neither first nor last.
  const four = [three, two, one, {...one, gain: .1}];
  same(four, play(compile(four)));
});

test('the cues that the page plays by number keep their places', () => {
  // src/audio.js and src/game.js: the charge, the lift and the breath, and the
  // suit's and the crawler's events by the order of their bits in src/layout.rs.
  assert.deepEqual(Object.keys(cues), ['shot', 'charge', 'charged', 'open', 'close', 'sniper', 'launch',
    'crack', 'hum', 'impact', 'restore', 'breath', 'warning', 'rush', 'crash', 'wreck']);
});

test('accepted edges play once, fade on interruption and cap overlap', t => {
  const e = instance(), audio = createAudio(e), starts = [];
  let active = 0, peak = 0, copies = 0, fades = 0;
  t.after(() => delete globalThis.AudioContext);
  globalThis.AudioContext = class {
    state = 'running';
    currentTime = 0;
    createBuffer(_, n) { return {n, copyToChannel() { copies++; }}; }
    createGain() {
      return {connect() {}, gain: {setValueAtTime() {}, linearRampToValueAtTime() { fades++; }}};
    }
    createBufferSource() {
      return {
        connect(g) { return g; },
        start() { starts.push(this.buffer.n); peak = Math.max(peak, ++active); },
        stop(at) { if (!at) active--; },
      };
    }
  };
  const edge = (kind, ms) => audio.trigger(kind, e.weapon_event(kind, ms) == 2);
  const frame = ms => {
    const w = e.draw(ms);
    if (w & 1 << 21) audio.shot(w >>> 11 & 1023 ? 2 : 0);
  };
  edge(3,0); edge(3,1); edge(2,100);
  edge(3,200); edge(6,250);
  edge(3,300); edge(8,400);
  assert.equal(fades, 3);
  edge(3,500); frame(3500); frame(3600); edge(2,3700); frame(3700); frame(3800);
  assert.deepEqual(starts, [48000,48000,48000,48000,8640]);
  for (let ms = 4000; ms < 4030; ms++) {
    edge(1,ms); frame(ms); frame(ms);
  }
  assert.equal(starts.length, 25);
  assert.equal(peak, 4);
  assert.equal(copies, e.cue_count() + 1, 'every cue and the music loop');
  audio.toggle(); frame(8000); edge(1,8001); frame(8001); audio.toggle();
  assert.equal(starts.length, 25);
});

test('rapid fire takes the oldest shot, never the crawler\'s warning', t => {
  const cut = [], audio = createAudio(instance());
  t.after(() => delete globalThis.AudioContext);
  globalThis.AudioContext = class {
    state = 'running';
    currentTime = 0;
    createBuffer(_, n) { return {n, copyToChannel() {}}; }
    createGain() { return {connect() {}, gain: {}}; }
    createBufferSource() {
      return {connect(g) { return g; }, start() {}, stop() { cut.push(this.cue); }};
    }
  };
  audio.unlock();
  audio.shot(12);
  for (let i = 0; i < 30; i++) audio.shot(0);
  assert.deepEqual(cut, Array(27).fill(0));
  // Four events at once: the oldest gives way as before.
  for (const cue of [13, 14, 9, 7]) audio.shot(cue);
  assert.deepEqual(cut.slice(27), [0, 0, 0, 12]);
});

test('unavailable or blocked audio drops cues', t => {
  t.after(() => delete globalThis.AudioContext);
  const a = createAudio(instance());
  a.trigger(3,true);
  let sources = 0;
  globalThis.AudioContext = class {
    state = 'suspended';
    resume() { return Promise.reject(); }
    createBuffer() { return {copyToChannel() {}}; }
    createBufferSource() { sources++; }
  };
  a.trigger(3,true); a.shot(2); a.trigger(8);
  assert.equal(sources, 0);
});

test('music repeats deterministically with a continuous seam and headroom', () => {
  const e = instance();
  const loop = () => new Float32Array(e.memory.buffer, e.synth(e.cue_count()), e.cue_len(e.cue_count())).slice();
  const x = loop();
  assert.equal(x.length, 12 * 16000);
  assert.ok(x.every(v => Number.isFinite(v) && Math.abs(v) < .3));
  assert.ok(x.some(v => Math.abs(v) > .1));
  assert.ok(Math.abs(x[0] - x.at(-1)) < .005);
  assert.ok(Math.abs(x[1] - 2*x[0] + x.at(-1)) < .001);
  e.synth(2);
  assert.deepEqual(loop(), x);
});

test('one loop survives shot bursts, fades on pause and waits for unlock', t => {
  const audio = createAudio(instance()), nodes = [];
  let context;
  t.after(() => { delete globalThis.AudioContext; delete globalThis.document; });
  globalThis.document = {hasFocus: () => true};
  globalThis.AudioContext = class {
    constructor() { context = this; }
    state = 'suspended';
    currentTime = 0;
    resume() { return Promise.resolve(); }
    createBuffer() { return {copyToChannel() {}}; }
    createGain() {
      return {connect() {}, gain: {setValueAtTime() {}, linearRampToValueAtTime() {}}};
    }
    createBufferSource() {
      return {
        connect(g) { return g; },
        start() { nodes.push(this); },
        stop(at) { this.stopped = true; if (!at) this.onended(); },
      };
    }
  };
  audio.unlock();
  audio.frame(0);
  assert.equal(nodes.length, 0);
  context.state = 'running';
  for (const y of [0,1,2,3,3,2,1,0]) audio.frame(y);
  assert.equal(nodes.length, 3);
  assert.notEqual(nodes[1].buffer, nodes[2].buffer);
  for (let i = 0; i < 20; i++) audio.shot(i % 2 ? 2 : 0);
  assert.equal(nodes.filter(n => !n.stopped).length, 5);
  assert.ok(nodes[0].loop && !nodes[0].stopped);
  // Low health breathes beside the music and the voices; the lift jumping back
  // at a restart is silent.
  audio.frame(0, true);
  audio.frame(3, true, true);
  assert.equal(nodes.length, 24);
  assert.ok(nodes[23].loop && !nodes[23].stopped);
  audio.frame(3);
  assert.ok(nodes[23].stopped && !nodes[0].stopped);
  nodes.pop();
  audio.frame(0, false, true);
  audio.trigger(8);
  assert.ok(nodes.every(n => n.stopped));
  audio.unlock();
  audio.frame(0);
  assert.equal(nodes.length, 23);
  nodes[0].onended();
  audio.frame(0);
  assert.ok(nodes[23].loop);
  audio.toggle();
  nodes[23].onended();
  audio.frame(0);
  assert.equal(nodes.length, 24);
  audio.toggle();
  audio.frame(0);
  assert.ok(nodes[24].loop);
  context.state = 'suspended';
  context.onstatechange();
  assert.ok(nodes[24].stopped);
});
