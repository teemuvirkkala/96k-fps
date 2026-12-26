// The Reflections setting: the room Rust names, and when the page draws it.
// How it looks is for `npm run view -- --mirror`.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {frameOf, layout, place, starter} from './frame.mjs';
import {createReflections} from '../src/applications/game/reflections.js';

const newGame = starter(new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url))));

test('Rust names the room the player is in, in render axes', () => {
  const rooms = new Set();
  // The corridor, the passage, the hall and the upper floor.
  for (const feet of [[0, -7, 0], [0, 18.5, 0], [2.5, 45, 0], [-17.6, 57, 4]]) {
    const e = newGame();
    place(e, feet);
    e.step(.05, 0, 0, 0, 0, 0);
    const f = frameOf(e), eye = f.slice(layout.FRAME_EYE_START, layout.FRAME_EYE_START + 3), room = f.slice(layout.ROOM_START, layout.ROOM_START + 6);
    eye.forEach((v, k) => assert.ok(room[k] < v && v < room[k + 3], `${feet}: the eye ${eye} is not in ${room}`));
    rooms.add(room.join());
  }
  assert.equal(rooms.size, 4);
});

function setup(t) {
  for (const [key, value] of Object.entries({DIAGNOSTICS: false, location: {hash: ''}, VS: '', FS: '', GV: '', GF: ''})) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const shots = [], sent = {}, faces = [];
  const gl = new Proxy({
    TEXTURE_CUBE_MAP_POSITIVE_X: 100, TEXTURE0: 0, COLOR_ATTACHMENT0: 1, COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2,
    getUniformLocation: (_, name) => name,
    getProgramParameter: () => true,
    framebufferTexture2D: (...args) => faces.push(args[2] - 100),
    uniform4fv: (name, v) => sent[name] = [...v],
    uniform1i: (name, v) => sent[name] = v,
  }, {get: (o, k) => k in o ? o[k] : /^[A-Z]/.test(k) ? k : () => ({})});
  const F = new Float32Array(layout.FRAME_LEN), step = createReflections(gl, (p) => p, (p) => p);
  const enter = (...room) => {
    F.set(room, layout.ROOM_START);
    F[layout.ROOM]++;
  };
  enter(-4, 0, -12, 4, 5, 12);
  return {F, shots, sent, faces, enter, frame: (on = true) => step(F, on, (view, eye) => shots.push({view: [...view], eye: [...eye]}))};
}

test('a map takes six frames, and none while nothing changes', (t) => {
  const {shots, sent, faces, F, frame} = setup(t);
  for (let i = 0; i < 5; i++) assert.equal(frame(), undefined, 'no programs before the map is whole');
  const fitted = frame();
  assert.deepEqual([fitted.rooms.length, !!fitted.gun], [2, true]);
  assert.deepEqual(faces, [0, 1, 2, 3, 4, 5]);
  // From the middle of the room, at eye height. It then fades in.
  assert.deepEqual(shots[0].eye.map((v) => +v.toFixed(3)), [0, 1.7, 0]);
  assert.equal(sent.room[3], 0);
  assert.equal(sent.room[2], -12);
  for (let i = 0; i < 20; i++) frame();
  assert.equal(shots.length, 6);
  assert.deepEqual(sent.room.map((v) => +v.toFixed(3)), [-4, 0, -12, 1, 4, 5, 12, 0, 0, 1.7, 0, 0]);
  // A lamp breaks: drawn once more and swapped without a fade.
  const before = sent.cube;
  F[layout.WORLD_CHANGES] = layout.LAMPS_CHANGED | layout.ROOM_RELIT;
  for (let i = 0; i < 20; i++) {
    frame();
    F[layout.WORLD_CHANGES] = 0;
    assert.equal(sent.room[3], 1);
  }
  assert.equal(shots.length, 12);
  assert.notEqual(sent.cube, before);
  // One that lights only other rooms changes nothing here.
  F[layout.WORLD_CHANGES] = layout.LAMPS_CHANGED;
  frame();
  F[layout.WORLD_CHANGES] = 0;
  for (let i = 0; i < 20; i++) frame();
  assert.equal(shots.length, 12);
  // A crate vanishes while the map is being drawn: drawn again after it.
  F[layout.WORLD_CHANGES] = layout.WORLD_REBUILT;
  frame();
  frame();
  F[layout.WORLD_CHANGES] = 0;
  for (let i = 0; i < 20; i++) frame();
  assert.equal(shots.length, 24);
});

test('each face looks along its own axis, as WebGL lays out a cube map', (t) => {
  const {shots, frame} = setup(t);
  for (let i = 0; i < 6; i++) frame();
  const at = (view, p) => [0, 1, 2, 3].map((row) => p.reduce((sum, v, k) => sum + v * view[k * 4 + row], view[12 + row]));
  // The direction a face shows at its middle, right and top, from the GLES table.
  const FACES = [[[1, 0, 0], [1, 0, -1], [1, -1, 0]], [[-1, 0, 0], [-1, 0, 1], [-1, -1, 0]], [[0, 1, 0], [1, 1, 0], [0, 1, 1]],
    [[0, -1, 0], [1, -1, 0], [0, -1, -1]], [[0, 0, 1], [1, 0, 1], [0, -1, 1]], [[0, 0, -1], [-1, 0, -1], [0, -1, -1]]];
  shots.forEach(({view, eye}, i) => {
    const seen = FACES[i].map((d) => {
      const [x, y, z, w] = at(view, d.map((v, k) => v * 2 + eye[k]));
      assert.ok(w > 0 && Math.abs(z) < w, `face ${i} does not see ${d}`);
      return [x / w, y / w].map((v) => Math.round(v * 1e4) / 1e4 + 0);
    });
    assert.deepEqual(seen, [[0, 0], [1, 0], [0, 1]], `face ${i}`);
  });
});

test('another room fades out before its map comes in', (t) => {
  const {sent, enter, frame} = setup(t);
  for (let i = 0; i < 20; i++) frame();
  enter(-2, 0, -20, 2, 3, -12);
  const strengths = [];
  for (let i = 0; i < 40; i++) {
    frame();
    strengths.push([sent.room[2], +sent.room[3].toFixed(2)]);
  }
  const swap = strengths.findIndex(([z]) => z == -20);
  assert.ok(swap > 6 && strengths[swap - 1][1] < .01 && strengths[swap][1] < .2, String(strengths));
  assert.deepEqual(strengths.at(-1), [-20, 1]);
});

test('switched off, it draws nothing, and starts over when it comes back', (t) => {
  const {shots, frame} = setup(t);
  for (let i = 0; i < 20; i++) frame();
  for (let i = 0; i < 5; i++) assert.equal(frame(false), undefined);
  assert.equal(shots.length, 6);
  assert.ok(frame());
  for (let i = 0; i < 20; i++) frame();
  assert.equal(shots.length, 12);
});
