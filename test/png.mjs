// The size and pixels of a PNG from tools/picture.mjs.
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';

export function read(picture) {
  assert.equal(picture.toString('latin1', 0, 8), '\x89PNG\r\n\x1a\n');
  const chunks = {};
  for (let at = 8; at < picture.length;) {
    const length = picture.readUInt32BE(at);
    chunks[picture.toString('latin1', at + 4, at + 8)] = picture.subarray(at + 8, at + 8 + length);
    at += length + 12;
  }
  assert.ok(chunks.IEND);
  const width = chunks.IHDR.readUInt32BE(0), height = chunks.IHDR.readUInt32BE(4), rows = inflateSync(chunks.IDAT), stride = width * 3 + 1;
  assert.equal(rows.length, stride * height);
  // Each byte is the difference from the pixel to its left.
  for (let y = 0; y < height; y++) for (let i = 4; i < stride; i++) rows[y * stride + i] += rows[y * stride + i - 3];
  return {width, height, pixel: (x, y, at = y * stride + 1 + x * 3) => [rows[at], rows[at + 1], rows[at + 2]]};
}
