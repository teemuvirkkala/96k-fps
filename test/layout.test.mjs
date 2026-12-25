import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import test from 'node:test';
import {fillLayout, readLayout} from '../tools/layout.mjs';

const source = readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8');

test('shared layout declarations cover the frame, pointers, and vertex stride', () => {
  const layout = readLayout(source);
  // Pin the external ABI independently of the declarations used by the build.
  const pointers = Object.entries(layout).filter(([key]) => key.startsWith('PTR_'));
  assert.deepEqual(Object.fromEntries(pointers), {
    PTR_ALBEDO: 0, PTR_NORMALS: 1, PTR_VERTICES: 2, PTR_FRAME: 3,
    PTR_PROBES: 4, PTR_DETAIL: 5, PTR_CONTACT: 6, PTR_HEIGHT: 7,
    PTR_LAMPS: 8, PTR_FILL: 9, PTR_BLOCKS: 10, PTR_ENEMIES: 11, PTR_ENEMY_MESH: 12,
    PTR_ISLAND: 13, PTR_ISLAND_COVER: 14, PTR_ISLAND_PLANTS: 15, PTR_HACK: 16,
    PTR_ISLAND_BLOCKS: 17, PTR_MODELS: 18, PTR_MODEL_INDICES: 19, PTR_MODEL_TABLE: 20,
  });
  assert.equal(new Set(pointers.map(([, value]) => value)).size, pointers.length);
  assert.equal(layout.FRAME_LEN, 168);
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
  assert.equal(layout.DOOR_ORIGINS + 4, layout.HEALTH);
  assert.deepEqual(['HEALTH', 'SHIELD', 'SUIT_EVENTS', 'HURT_RIGHT', 'HURT_AHEAD', 'DOWN', 'ENEMY_EVENTS', 'PLACE', 'HACK_EVENTS', 'INTENSITY', 'ROOM_START', 'FRAME_CLIP_START'].map((k) => layout[k]),
    [80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 96]);
  // Three rows per light slot and clip box end the frame, so build.rs can grow it.
  assert.equal(layout.FRAME_CLIP_LEN, 3 * 6 * layout.FRAME_ROW_STRIDE);
  assert.equal(layout.FRAME_CLIP_START + layout.FRAME_CLIP_LEN, layout.FRAME_LEN);
  assert.deepEqual([layout.LIFT_MOVED, layout.WORLD_REBUILT, layout.PROBES_CHANGED, layout.CONTACT_CHANGED, layout.RESTARTED], [1, 2, 4, 8, 16]);
  // The page plays one cue per bit, in this order.
  assert.deepEqual([layout.SHIELD_BROKEN, layout.SHIELD_READY, layout.HEALTH_LOST, layout.HEALTH_RESTORED], [1, 2, 4, 8]);
  assert.deepEqual([layout.CRAWLER_WARNS, layout.CRAWLER_CHARGES, layout.CRAWLER_STOPS, layout.CRAWLER_DIES], [1, 2, 4, 8]);
  assert.deepEqual([layout.HACK_TOOK, layout.HACK_TRACED, layout.HACK_FAILED, layout.HACK_SOLVED], [1, 2, 4, 8]);
  assert.equal(layout.DOOR_HEIGHT + 1, layout.DOOR_ACTION);
  assert.equal(layout.DOOR_ACTION + 1, layout.HIT_X);
  assert.equal(layout.HIT_X + 1, layout.HIT_Y);
  assert.equal(layout.HIT_Y + 1, layout.HIT_Z);
  assert.equal(layout.DOOR_HEIGHT, 68);
  assert.equal(layout.DOOR_ACTION, 69);
  assert.equal(layout.VERTEX_STRIDE, 9);
});

// Input, audio and the page depend on the meaning of these numbers, for
// example that a secondary press is the secondary bit with the press bit.
test('weapon event codes, answers and packed state keep their values', () => {
  const layout = readLayout(source);
  const values = (prefix) => Object.fromEntries(Object.entries(layout).filter(([name]) => name.startsWith(prefix)));
  assert.deepEqual(values('EVENT_'), {EVENT_PRESS: 1, EVENT_SECONDARY: 2, EVENT_CANCEL: 4, EVENT_RESET: 8,
    EVENT_RELOAD: 16, EVENT_SCOPE: 128, EVENT_INSPECT: 256, EVENT_AIM: 512});
  assert.deepEqual(values('ANSWER_'), {ANSWER_IGNORED: 0, ANSWER_ACCEPTED: 1, ANSWER_CHARGING: 2,
    ANSWER_CANCELLED: 3, ANSWER_INSUFFICIENT: 4});
  assert.deepEqual(values('STATE_'), {STATE_RELOADING: 10, STATE_POWER: 11, STATE_SHOT: 21, STATE_ENERGY: 22,
    STATE_SLOT: 29, STATE_FRACTION_MASK: 1023, STATE_FRACTION_ONE: 1000});
  // Both fractions fit the bits below the next field.
  assert.equal(layout.STATE_FRACTION_MASK, 2 ** layout.STATE_RELOADING - 1);
  assert.equal(layout.STATE_SHOT - layout.STATE_POWER, layout.STATE_RELOADING);
  assert.ok(layout.STATE_FRACTION_ONE <= layout.STATE_FRACTION_MASK);
});

test('f32 values are read exactly, signs and whole numbers included', () => {
  const layout = readLayout(source);
  assert.equal(layout.FOCAL, 1.43);
  assert.equal(layout.GUN_TURN, -.983);
  assert.equal(layout.GUN_FOCAL, 435);
});

test('GLSL takes counts as ints and measures as floats, and other names stay', () => {
  const layout = readLayout(source);
  assert.equal(fillLayout('vec3(i * PROBE_X, GUN_FOCAL, GUN_TURN) * PROBE_XY + PROBE_Z. - LIGHT_COUNT', layout),
    'vec3(i * 9, 435., -0.983) * PROBE_XY + 13. - LIGHT_COUNT');
});

test('layout parser rejects duplicate, malformed, missing, and unknown definitions', () => {
  const valid = source.trimEnd();
  assert.throws(() => readLayout(valid + '\npub const FRAME_LEN: usize = 65;'), /Duplicate/);
  assert.throws(() => readLayout(valid.replace('pub const FRAME_LEN: usize = 168;', 'pub const FRAME_LEN = 72;')), /Malformed/);
  assert.throws(() => readLayout(valid.replace('pub const FRAME_LEN: usize = 168;\n', '')), /Missing/);
  assert.throws(() => readLayout(valid + '\npub const EXTRA: usize = 1;'), /Unknown/);
  assert.throws(() => readLayout(valid + '\npub const FOCAL: f32 = 1.5;'), /Duplicate/);
  assert.throws(() => readLayout(valid.replace('pub const FOCAL: f32 = 1.43;\n', '')), /Missing.*FOCAL/);
  assert.throws(() => readLayout(valid + '\npub const EXTRA: f32 = 1.0;'), /Unknown/);
});

test('layout parser takes only literals of the expected type', () => {
  const focal = (declaration) => () => readLayout(source.replace('pub const FOCAL: f32 = 1.43;', declaration));
  for (const value of ['1', '.43', '1.', '1.43e0', '1.43f32', '1_0.0', '+1.43', '- 1.43', '--1.43', '2.0 / 3.0', 'GUN_TILT', 'f32::MAX', ''])
    assert.throws(focal(`pub const FOCAL: f32 = ${value};`), /Malformed/, value);
  for (const line of ['const FOCAL: f32 = 1.43;', 'pub const FOCAL: f64 = 1.43;', 'pub const FOCAL: f32 = 1.43',
    'pub const FOCAL: usize = 1.43;', 'pub static FOCAL: f32 = 1.43;', 'pub const FOCAL: f32 = 1.43; pub const GUN_TILT: f32 = 1.0;'])
    assert.throws(focal(line), /Malformed/, line);
  assert.throws(focal('pub const FOCAL: usize = 1;'), /wrong type/);
  assert.throws(() => readLayout(source.replace('PROBE_X: usize = 9;', 'PROBE_X: f32 = 9.0;')), /wrong type/);
  assert.throws(focal(`pub const FOCAL: f32 = 1${'0'.repeat(39)}.0;`), /does not fit/);
  assert.equal(focal('pub const FOCAL: f32 = -0.5; // a comment')().FOCAL, -.5);
});

test('no test reads the frame with a literal pointer or length', () => {
  const folder = new URL('.', import.meta.url);
  for (const file of readdirSync(folder).filter((f) => f.endsWith('.mjs')))
    assert.doesNotMatch(readFileSync(new URL(file, folder), 'utf8'), /\.ptr\(3\)/, file);
});
