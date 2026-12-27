// The context-mixing packer (ADR-0117) restores exact bytes, and the page is packed with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MODELS, buildPage, estimate, pack, readPage, readSettings, unpackWorker, unpacker} from '../tools/cm/pack.mjs';

const html = readFileSync(new URL('../dist/index.html', import.meta.url));
const {head, js, wasm} = readPage(html);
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
    same(Uint8Array.from(data), settings[MODELS].js);
});

for (const [section, data] of Object.entries({js, wasm})) {
  test(section + ' unpacks to exact bytes near the estimated size', () => {
    const size = same(data, settings[MODELS][section]);
    const expected = estimate(data, settings[MODELS][section]);
    assert.ok(Math.abs(size - expected) < 20, `${size} bytes, estimated ${expected}`);
  });
}

test('the worker unpacks the same bytes and says how far it is', () => {
  const s = settings[MODELS].js, packed = pack(js, s), posts = [];
  const run = Function('postMessage', `let onmessage;${unpackWorker()};return onmessage`)(m => posts.push(m));
  run({data: [Uint8Array.from([9, ...packed]), 1, js.length, ...s]});
  assert.ok(Buffer.from(posts.pop()).equals(js));
  assert.ok(posts.length >= packed.length >> 10, 'about every kilobyte');
  assert.deepEqual(posts, [...posts].sort((a, b) => a - b));
  assert.ok(posts.at(-1) <= packed.length + 1);
});

test('the unpacker uses only arithmetic that every engine rounds alike', () => {
  const calls = new Set(unpacker().match(/Math\.\w+/g));
  assert.deepEqual([...calls].sort(), ['Math.floor', 'Math.imul']);
  assert.ok(!unpacker().includes('**'));
});

test('the page is packed with the saved settings', () => {
  assert.deepEqual(buildPage({head, js, wasm}, settings[MODELS]).page, html);
});

test('a page in another format is refused', () => {
  const other = Buffer.from('<!doctype html><script>b.slice(-12)</script>');
  assert.throws(() => readPage(other), /Unknown page format/);
});
