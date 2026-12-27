// The parts of tools/view.mjs that need no browser. `npm run test:view` checks the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {USAGE, lampsOf, parseArgs, parsePose} from '../tools/view.mjs';
import {drive, frameOf, layout, place} from './frame.mjs';
import {lampSizes} from '../tools/lamps.mjs';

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

test('the lamps of a real frame are those of the room, on either side of the lift door', () => {
  const wasm = new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url))), sizes = lampSizes();
  const lamps = (z) => {
    const e = drive(new WebAssembly.Instance(wasm).exports);
    e.init(256);
    place(e, [0, -z, 0]);
    for (let i = 0; i < 2; i++) e.step(.1, 0, 0, 0);
    return lampsOf(frameOf(e), new Uint32Array(e.memory.buffer, e.ptr(layout.PTR_LAMPS), sizes.words), sizes, layout);
  };
  const [corridor, bay] = [lamps(-11.5), lamps(-13.3)];
  // The corridor's four, the bay's, the passage's that fades past the bay's end, and
  // behind the window the lab's, which does not reach the corridor.
  assert.deepEqual(corridor.map(({light}) => light), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(bay.map(({light}) => light), [0, 1, 4, 5, 6, 25]);
  assert.deepEqual(bay[2].at.map((v) => +v.toFixed(2)), [0, 4.38, -17]);
  assert.ok(corridor.every(({light, power}) => light == 3 || power > 0));
});
