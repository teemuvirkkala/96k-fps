import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createAudio} from '../src/applications/game/audio.js';
import {cues} from '../src/applications/game/sound-cues.js';
import {compile, createSynth, spectrum} from '../tools/fit/sound.mjs';
import {join} from '../tools/music.mjs';
import {drive, frameOf, layout} from './frame.mjs';

const wasm = new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)));
const instance = () => drive(new WebAssembly.Instance(wasm).exports);

test('mono cues are deterministic, bounded and silent at both ends', () => {
  const e = instance();
  const pcm = id => new Float32Array(e.memory.buffer, e.synth(id), e.cue_len(id)).slice();
  assert.equal(e.cue_count(), Object.keys(cues).length);
  for (const [id, {ms, gain}] of Object.values(cues).entries()) {
    const data = pcm(id);
    assert.equal(data.length, ms * CUE_RATE / 1000);
    assert.ok(data[0] == 0 && data.at(-1) == 0);
    assert.ok(data.every(x => Number.isFinite(x)));
    // The loudest sample is the cue's gain, which the build keeps within 1.
    assert.ok(Math.abs(data.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0) - gain) < 1e-6);
    pcm((id+1)%3);
    assert.deepEqual(data, pcm(id));
  }
});

test('layers start on time, rings have their pitch and echoes outlast the sound', () => {
  const play = createSynth(instance()), hear = cue => play(compile(cue));
  const power = (data, from, to) => data.subarray(from * 32, to * 32).reduce((sum, v) => sum + v * v, 0);
  const noise = {kind: 'noise', from: 5000, to: 500, drop: 50, decay: 50, gain: 1};
  const late = hear({ms: 800, gain: .5, layers: [{...noise, at: 100}]});
  assert.ok(power(late, 0, 100) === 0 && power(late, 100, 110) > 0);
  // Without an echo the noise is over after 1.25 times its decay.
  assert.equal(power(late, 170, 800), 0);
  assert.ok(power(hear({ms: 800, gain: .5, echo: .4, tail: 600, layers: [{...noise, at: 100}]}), 300, 400) > 0);
  const ring = hear({ms: 500, gain: .5, layers: [{kind: 'ring', hz: 500, count: 1, decay: 400, bright: 1, gain: 1}]});
  const crossings = ring.subarray(320, 6720).filter((v, i, part) => i && v > 0 && part[i - 1] <= 0).length;
  assert.ok(Math.abs(crossings - 100) <= 1, crossings + ' cycles in 200 ms');
  // Drive makes a sound denser, not louder at its peak.
  const thump = {kind: 'thump', from: 200, to: 50, drop: 80, decay: 200, gain: 1}, [clean, driven] = [0, 4].map(drive => hear({ms: 300, gain: .5, drive, layers: [thump]}));
  assert.ok(power(driven, 0, 300) > 1.3 * power(clean, 0, 300));
});

test('a struck sound starts bright and its high tones die first', () => {
  const play = createSynth(instance());
  // The share of the power in the upper half of the bands, above about 900 Hz.
  const bright = data => { const all = spectrum(data, 2048); return all.reduce((sum, v, i) => sum + (i % 24 >= 12 ? v : 0), 0) / all.reduce((sum, v) => sum + v, 0); };
  for (const id of ['shot', 'charged', 'sniper', 'impact', 'crash']) {
    const data = play(compile(cues[id])), start = bright(data.subarray(0, 3200)), later = bright(data.subarray(9600, 16000));
    assert.ok(start > .02 && start > 3 * later, `${id}: ${start} to ${later}`);
  }
});

test('sound effects play at the rate of the synth and the music at its own', t => {
  const rates = [], audio = createAudio(instance());
  t.after(() => delete globalThis.AudioContext);
  globalThis.AudioContext = class {
    state = 'running';
    createBuffer(_, n, rate) { rates.push(rate); return {copyToChannel() {}}; }
  };
  audio.unlock();
  assert.deepEqual(rates, [...Object.keys(cues).map(() => 32000), 16000, 16000]);
});

test('the cues that the page plays by number keep their places', () => {
  // src/applications/game/audio.js and src/applications/game/game.js: the charge, the lift and the breath, and the
  // suit's, the crawler's and the lock's events by the order of their bits in src/layout.rs.
  assert.deepEqual(Object.keys(cues), ['shot', 'charge', 'charged', 'open', 'close', 'sniper', 'launch',
    'crack', 'hum', 'impact', 'restore', 'breath', 'warning', 'rush', 'crash', 'wreck', 'blip']);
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
  assert.deepEqual(starts, [96000,96000,96000,96000,41600]);
  for (let ms = 4000; ms < 4030; ms++) {
    edge(1,ms); frame(ms); frame(ms);
  }
  assert.equal(starts.length, 25);
  assert.equal(peak, 4);
  assert.equal(copies, e.cue_count(), 'every cue once');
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

// A frame's PLACE and INTENSITY are what the music follows.
const hear = (e, place, intensity) => Object.assign(frameOf(e), {[layout.PLACE]: place, [layout.INTENSITY]: intensity});
const bars = (e, from, count) => join((bar, step) => {
  const at = e.music(from + bar, step);
  return new Float32Array(e.memory.buffer, at, e.music_len());
}, count);
const loudest = data => data.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0);

test('the same bars have the same samples, in range and without a click', () => {
  const e = instance();
  for (const [place, rate] of [[layout.PLACE_LEVEL, 3000], [layout.PLACE_OPEN, 3750]]) {
    hear(e, place, 2);
    const data = bars(e, 0, 16);
    assert.equal(e.music_len(), rate);
    assert.equal(data.length, (16 * 16 + 1) * rate);
    assert.ok(data.every(Number.isFinite) && loudest(data) < .4 && loudest(data) > .1, `${loudest(data)}`);
    assert.ok(data[0] === 0 && Math.abs(data.at(-1)) < 1e-3);
    // A click is a jump: none is as high as a fifth of the loudest sample.
    assert.ok(data.every((v, i) => !i || Math.abs(v - data[i - 1]) < .08));
    e.synth(2);
    hear(e, place, 2);
    assert.deepEqual(bars(e, 0, 16), data);
    hear(e, place, 0);
    assert.notDeepEqual(bars(e, 0, 16), data);
  }
});

test('a bar keeps the style and the intensity that it began with', () => {
  const e = instance(), alone = (place, intensity) => (hear(e, place, intensity), bars(e, 4, 1));
  const calm = alone(layout.PLACE_LEVEL, 0), tense = alone(layout.PLACE_LEVEL, 2), shore = alone(layout.PLACE_OPEN, 0);
  assert.equal(shore.length, 17 * 3750);
  // The airlock still sounds like the inside.
  for (const place of [layout.PLACE_SEALED, layout.PLACE_GROWN]) assert.deepEqual(alone(place, 0), calm);
  hear(e, layout.PLACE_LEVEL, 0);
  let made = 0;
  const changed = join((bar, step) => {
    if (made++ == 5) hear(e, layout.PLACE_OPEN, 2);
    const at = e.music(4, step);
    return new Float32Array(e.memory.buffer, at, e.music_len());
  }, 1);
  assert.deepEqual(changed, calm);
  assert.notDeepEqual(tense, calm);
});

// An audio clock that the test moves, and every bar of music that was put on it.
function clock(t) {
  const played = [], sources = [];
  const world = {played, sources, copies: 0, context: null};
  t.after(() => { delete globalThis.AudioContext; delete globalThis.document; });
  globalThis.document = {hasFocus: () => true};
  globalThis.AudioContext = class {
    constructor() { world.context = this; }
    state = 'running';
    currentTime = 0;
    resume() { return Promise.resolve(); }
    createBuffer(_, n, rate) {
      const data = new Float32Array(n);
      return {n, rate, data, copyToChannel: (from, _, at = 0) => { data.set(from, at); world.copies++; }};
    }
    createGain() {
      return {connect() {}, gain: {setValueAtTime() {}, linearRampToValueAtTime() {}}};
    }
    createBufferSource() {
      return {
        connect(g) { return g; },
        start(at, offset, length) {
          sources.push(this);
          if (this.buffer.rate != MUSIC_RATE) return;
          assert.ok(at > world.context.currentTime && offset === 0 && !this.loop);
          // Nothing may still play from this buffer when it was filled again.
          assert.ok(played.every(p => p.buffer != this.buffer || p.at + p.length < world.context.currentTime || p.source.stopped));
          played.push({at, length, buffer: this.buffer, source: this, data: this.buffer.data.slice(0, Math.round(length * MUSIC_RATE))});
        },
        stop(at) { this.stopped = true; if (!at) this.onended(); },
      };
    }
  };
  return world;
}

test('bars follow each other on the audio clock without gaps, a slice per frame', t => {
  const e = instance(), audio = createAudio(e), world = clock(t), {played} = world;
  audio.unlock();
  let most = 0;
  const run = (seconds, fps) => {
    for (let i = 0; i < seconds * fps; i++) {
      const before = world.copies;
      audio.frame(0);
      most = Math.max(most, world.copies - before);
      world.context.currentTime += 1 / fps;
    }
  };
  run(30, 60);
  assert.equal(most, 1, 'at most one sixteenth in a frame');
  // A frame of half a second, a slow device, then a fast one.
  world.context.currentTime += .5;
  run(20, 8);
  run(20, 120);
  assert.ok(played.length >= 22, `${played.length} bars`);
  // Heard together they are the bars of one long piece, to the sample.
  const from = played[0].at, whole = new Float32Array((played.length * 16 + 1) * 3000);
  for (const [i, {at, length, data}] of played.entries()) {
    const start = (at - from) * MUSIC_RATE;
    assert.ok(Math.abs(start - i * 16 * 3000) < 1e-3, `bar ${i} starts at ${start}`);
    assert.equal(length * MUSIC_RATE, 17 * 3000);
    data.forEach((v, k) => { whole[i * 16 * 3000 + k] += v; });
  }
  assert.deepEqual(whole, bars(e, 0, played.length));
});

test('going out to the island and back changes the style at a bar', t => {
  const e = instance(), audio = createAudio(e), world = clock(t), {played} = world;
  audio.unlock();
  const until = seconds => { for (; world.context.currentTime < seconds; world.context.currentTime += 1 / 60) audio.frame(0); };
  until(10);
  hear(e, layout.PLACE_OPEN, 0);
  until(30);
  hear(e, layout.PLACE_LEVEL, 0);
  until(45);
  const lengths = played.map(p => Math.round(p.length * MUSIC_RATE / 17));
  assert.match(lengths.join(' '), /^(3000 )+(3750 )+(3000 ?)+$/);
  // Each bar starts sixteen sixteenths after the one before it, whatever its style.
  for (let i = 1; i < played.length; i++) assert.ok(Math.abs(played[i].at - played[i - 1].at - lengths[i - 1] / 1000) < 1e-6);
  // The change is heard within two bars.
  assert.ok(played.find(p => p.length > 3.5).at < 10 + 2 * 3);
});

test('music survives shot bursts, stops on pause and waits for unlock', t => {
  const e = instance(), audio = createAudio(e), world = clock(t), {played, sources} = world;
  const until = seconds => { for (; world.context.currentTime < seconds; world.context.currentTime += 1 / 60) audio.frame(0); };
  audio.frame(0);
  audio.unlock();
  world.context.state = 'suspended';
  audio.frame(0);
  assert.equal(sources.length, 0);
  world.context.state = 'running';
  until(10);
  const live = () => played.filter(p => !p.source.stopped);
  const before = played.length;
  assert.ok(before > 2);
  // The lift going up and down is two cues.
  for (const y of [1, 2, 3, 3, 2, 1, 0]) audio.frame(y);
  assert.equal(sources.length - played.length, 2);
  for (let i = 0; i < 20; i++) audio.shot(i % 2 ? 2 : 0);
  assert.equal(live().length, played.length, 'no shot cuts the music off');
  // Low health breathes beside the music and the voices; the lift jumping back
  // at a restart is silent.
  const count = sources.length;
  audio.frame(0, true);
  audio.frame(3, true, true);
  assert.equal(sources.length, count + 1);
  const breath = sources.at(-1);
  assert.ok(breath.loop && !breath.stopped);
  audio.frame(3);
  assert.ok(breath.stopped);
  audio.frame(0, false, true);
  // Pause, mute and a suspended context silence what plays and what is still to come.
  const quiet = (name, stop, resume) => {
    until(world.context.currentTime + 7);
    const now = world.context.currentTime, playing = played.filter(p => p.at + p.length > now);
    assert.ok(playing.length && playing.every(p => !p.source.stopped), name);
    stop();
    assert.ok(playing.every(p => p.source.stopped), name);
    // Ended, as the browser reports it later.
    playing.forEach(p => p.source.onended());
    const count = played.length;
    resume(() => { until(world.context.currentTime + 5); assert.equal(played.length, count, name); });
    until(world.context.currentTime + 2);
    assert.ok(played.length > count, name + ', then resumed');
    assert.ok(played[count].at > now);
  };
  quiet('pause', () => audio.trigger(EVENT_RESET), () => audio.unlock());
  quiet('mute', () => audio.toggle(), still => { still(); audio.toggle(); });
  quiet('suspended', () => { world.context.state = 'suspended'; world.context.onstatechange(); },
    still => { still(); world.context.state = 'running'; });
  quiet('without focus', () => { audio.trigger(EVENT_RESET); document.hasFocus = () => false; },
    still => { still(); document.hasFocus = () => true; });
});
