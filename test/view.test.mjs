// The parts of tools/view.mjs that need no browser. `npm run test:view` checks the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {USAGE, lampsOf, parseArgs, parsePose} from '../tools/view.mjs';
import {drive, layout, place} from './frame.mjs';
import {names} from './page.mjs';

test('a pose is four or five plain numbers', () => {
  assert.deepEqual(parsePose('0,-12.2,0,-.33'), [0, -12.2, 0, -.33]);
  assert.deepEqual(parsePose('-18,-35,0,.05,4'), [-18, -35, 0, .05, 4]);
  for (const bad of [undefined, '', '--count', '1,2,3', '1,2,3,4,5,6', '1,,3,4', '1,2,3,x', '1,2,3,4m', '1,2,3,NaN', '1, 2,3,4'])
    assert.throws(() => parsePose(bad), /^Error: Bad pose/, String(bad));
});

test('options repeat places and refuse what they do not know', () => {
  assert.deepEqual(parseArgs(['--at', '0,1,2,3', '--count', '--at', '-4,5,6,7,8', '--time', '--hash', 'nodepth']),
    {at: [[0, 1, 2, 3], [-4, 5, 6, 7, 8]], count: true, time: true, mirror: false, hash: 'nodepth'});
  assert.deepEqual(parseArgs(['--at', '0,1,2,3']), {at: [[0, 1, 2, 3]], count: false, time: false, mirror: false, hash: ''});
  assert.throws(() => parseArgs([]), /No place given/);
  assert.throws(() => parseArgs(['--at']), /Bad pose/);
  assert.throws(() => parseArgs(['--at', '0,1,2,3', '--cuont']), /Unknown option "--cuont"/);
  assert.throws(() => parseArgs(['--at', '0,1,2,3', '--hash']), /Unknown switch/);
  assert.throws(() => parseArgs(['--at', '0,1,2,3', '--hash', 'nodpeth']), /Unknown switch "nodpeth"/);
});

test('a mistake shows the usage and fails', () => {
  for (const args of [['--at', '1,2'], ['--at', '0,1,2,3', '--nope']]) {
    const {status, stderr} = spawnSync(process.execPath, [new URL('../tools/view.mjs', import.meta.url).pathname, ...args], {encoding: 'utf8'});
    assert.equal(status, 1);
    assert.ok(stderr.includes(USAGE), stderr);
  }
});

test('lamps are read from the frame at any number of boxes per lamp', () => {
  for (const boxes of [1, 2, 3]) {
    const slots = layout.FRAME_LIGHTS_LEN / 8, FRAME_CLIP_LEN = slots * boxes * 12;
    const frame = new Float32Array(layout.FRAME_CLIP_START + FRAME_CLIP_LEN);
    [[7, 12], [-1, 0], [2, 0], [0, 6.5]].forEach(([light, power], i) => {
      frame.set([i, 4, -i], layout.FRAME_LIGHTS_START + i * 4);
      frame[layout.FRAME_LIGHTS_START + layout.FRAME_LIGHTS_LEN / 2 + i * 4 + 3] = power;
      frame[layout.FRAME_CLIP_START + i * boxes * 12 + 11] = light;
    });
    for (let i = 4; i < slots; i++) frame[layout.FRAME_CLIP_START + i * boxes * 12 + 11] = -1;
    assert.deepEqual(lampsOf(frame, {...layout, FRAME_CLIP_LEN}), [
      {light: 0, power: 6.5, at: [3, 4, -3]}, {light: 2, power: 0, at: [2, 4, -2]}, {light: 7, power: 12, at: [0, 4, -0]},
    ]);
  }
});

// The shipped build pushes the player out of the closed door, where one of the
// places of `npm run test:view` lies, so this stands on either side of it.
test('the lamps of a real frame change past the lift door', () => {
  // The frame's length as built: it grows with the boxes per lamp.
  const html = readFileSync(new URL('../dist/index.html', import.meta.url));
  const payload = inflateRawSync(html.subarray(html.length - Number(/slice\(-(\d+)\)/.exec(html.toString('latin1'))[1])));
  const source = payload.subarray(3, 3 + payload.readUIntLE(0, 3)).toString();
  const length = Number(new RegExp(`new Float32Array\\([\\w$]+,[\\w$]+\\.${names.ptr}\\(${layout.PTR_FRAME}\\),(\\d+)\\)`).exec(source)[1]);
  const wasm = new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)));
  const lit = (z) => {
    const e = drive(new WebAssembly.Instance(wasm).exports);
    e.init(256);
    place(e, [0, -z, 0]);
    e.look(0, .33);
    for (let i = 0; i < 20; i++) e.step(.1, 0, 0, 0);
    const frame = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), length);
    return lampsOf(frame, {...layout, FRAME_CLIP_LEN: length - layout.FRAME_CLIP_START}).filter(({power}) => power > 0).map(({light}) => light);
  };
  // Lamp 6 has the slot of lamp 3, 15 m behind the player.
  assert.deepEqual(lit(-11.5), [0, 1, 2, 4, 5, 6]);
  assert.deepEqual(lit(-13.3), [0, 1, 4, 5, 6, 7]);
});
