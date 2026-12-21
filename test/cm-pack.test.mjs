// The context-mixing packer experiment (ADR-0062) restores exact bytes and stays out of the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BUDGET, packerNotice} from '../tools/budget.mjs';
import {estimate, pack, readPage, readSettings, unpacker} from '../tools/cm/pack.mjs';

const {js, wasm} = readPage(readFileSync(new URL('../dist/index.html', import.meta.url)));
const settings = readSettings();
// The minified source a page would ship, not the module.
const unpack = Function('return ' + unpacker())();
const same = (data, s) => {
  const packed = pack(data, s);
  assert.ok(Buffer.from(unpack(packed, 0, data.length, ...s)).equals(Buffer.from(data)));
  // Streams sit back to back in the page: what follows must not matter.
  for (const after of [0, 255])
    assert.ok(Buffer.from(unpack(Uint8Array.from([7, ...packed, after, after, after, after]), 1, data.length, ...s)).equals(Buffer.from(data)));
  return packed.length;
};

test('small and awkward inputs survive packing', () => {
  let x = 1;
  const noise = Uint8Array.from({length: 3000}, () => (x = Math.imul(x, 0x2c1b3c6d) + 1 | 0) >>> 24);
  for (const data of [[], [0], [255], [0, 0, 0], Array(5000).fill(255), Array(5000).fill(0), noise])
    same(Uint8Array.from(data), settings[8].js);
});

for (const [section, data] of Object.entries({js, wasm})) {
  test(section + ' unpacks to exact bytes near the estimated size', () => {
    const size = same(data, settings[8][section]);
    const expected = estimate(data, settings[8][section]);
    assert.ok(Math.abs(size - expected) < 20, `${size} bytes, estimated ${expected}`);
  });
}

test('the unpacker uses only arithmetic that every engine rounds alike', () => {
  const calls = new Set(unpacker().match(/Math\.\w+/g));
  assert.deepEqual([...calls].sort(), ['Math.floor', 'Math.imul']);
  assert.ok(!unpacker().includes('**'));
});

test('the build asks for this packer from 90% of the budget', () => {
  assert.equal(packerNotice(Math.floor(BUDGET * .9)), null);
  assert.match(packerNotice(Math.ceil(BUDGET * .9)), /90\.0%.*tools\/cm\/README\.md/);
  assert.match(packerNotice(BUDGET + 1), /tools\/cm\/README\.md/);
  assert.match(readFileSync(new URL('../tools/build.mjs', import.meta.url), 'utf8'), /packerNotice\(html\.length\)/);
});

test('the game page does not contain the experiment', () => {
  assert.ok(!js.toString().includes('262143'));
});
