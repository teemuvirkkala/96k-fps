import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {readLayout} from '../tools/layout.mjs';

const source = readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8');

test('shared layout declarations cover the frame, pointers, and vertex stride', () => {
  const layout = readLayout(source);
  // Pin the external ABI independently of the declarations used by the build.
  const pointers = Object.entries(layout).filter(([key]) => key.startsWith('PTR_'));
  assert.deepEqual(Object.fromEntries(pointers), {
    PTR_ALBEDO: 0, PTR_NORMALS: 1, PTR_VERTICES: 2, PTR_FRAME: 3,
    PTR_PROBES: 4, PTR_DETAIL: 5, PTR_CONTACT: 6, PTR_HEIGHT: 7,
    PTR_LAMPS: 8, PTR_FILL: 9, PTR_BLOCKS: 10,
  });
  assert.equal(new Set(pointers.map(([, value]) => value)).size, pointers.length);
  assert.equal(layout.FRAME_LEN, 152);
  assert.equal(layout.FRAME_VIEW_START, 0);
  assert.equal(layout.FRAME_ROW_STRIDE, 4);
  assert.equal(layout.FRAME_EYE_LEN, layout.FRAME_ROW_STRIDE);
  assert.equal(layout.FRAME_LIGHTS_LEN, 2 * 6 * layout.FRAME_ROW_STRIDE);
  assert.equal(layout.FRAME_VIEW_START + layout.FRAME_VIEW_LEN, layout.FRAME_EYE_START);
  assert.equal(layout.FRAME_EYE_START + layout.FRAME_EYE_LEN, layout.FRAME_LIGHTS_START);
  assert.equal(layout.FRAME_LIGHTS_START + layout.FRAME_LIGHTS_LEN, layout.DOOR_HEIGHT);
  assert.equal(layout.FRAME_ROW_STRIDE * 4, layout.FRAME_VIEW_LEN);
  assert.equal(layout.HIT_Z, layout.WORLD_CHANGES - 1);
  assert.equal(layout.DOOR_DAMAGE, layout.WORLD_CHANGES + 1);
  assert.equal(layout.DOOR_DAMAGE + 2, layout.DOOR_ORIGINS);
  assert.equal(layout.DOOR_ORIGINS + 4, layout.FRAME_CLIP_START);
  // Three rows per light slot and clip box end the frame, so build.rs can grow it.
  assert.equal(layout.FRAME_CLIP_LEN, 3 * 6 * layout.FRAME_ROW_STRIDE);
  assert.equal(layout.FRAME_CLIP_START + layout.FRAME_CLIP_LEN, layout.FRAME_LEN);
  assert.deepEqual([layout.LIFT_MOVED, layout.WORLD_REBUILT, layout.PROBES_CHANGED, layout.CONTACT_CHANGED], [1, 2, 4, 8]);
  assert.equal(layout.DOOR_HEIGHT + 1, layout.DOOR_ACTION);
  assert.equal(layout.DOOR_ACTION + 1, layout.HIT_X);
  assert.equal(layout.HIT_X + 1, layout.HIT_Y);
  assert.equal(layout.HIT_Y + 1, layout.HIT_Z);
  assert.equal(layout.DOOR_HEIGHT, 68);
  assert.equal(layout.DOOR_ACTION, 69);
  assert.equal(layout.VERTEX_STRIDE, 9);
});

test('layout parser rejects duplicate, malformed, missing, and unknown definitions', () => {
  const valid = source.trimEnd();
  assert.throws(() => readLayout(valid + '\npub const FRAME_LEN: usize = 65;'), /Duplicate/);
  assert.throws(() => readLayout(valid.replace('pub const FRAME_LEN: usize = 152;', 'pub const FRAME_LEN = 72;')), /Malformed/);
  assert.throws(() => readLayout(valid.replace('pub const FRAME_LEN: usize = 152;\n', '')), /Missing/);
  assert.throws(() => readLayout(valid + '\npub const EXTRA: usize = 1;'), /Unknown/);
});
