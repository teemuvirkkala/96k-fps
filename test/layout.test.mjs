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
    PTR_LAMPS: 8, PTR_FILL: 9, PTR_BLOCKS: 10, PTR_PARTS: 11, PTR_PART_MESH: 12,
    PTR_ISLAND: 13, PTR_ISLAND_COVER: 14, PTR_ISLAND_PLANTS: 15, PTR_HACK: 16,
    PTR_ISLAND_VIEW: 17, PTR_MODELS: 18, PTR_MODEL_INDICES: 19, PTR_MODEL_TABLE: 20, PTR_STALE: 21, PTR_BOUNDS: 22,
    PTR_FOUND: 23, PTR_LIGHT: 24, PTR_SUN: 25, PTR_LIT: 26, PTR_SUNLIT: 27, PTR_TEXTURE: 28, PTR_CONSTANTS: 29, PTR_SEEN: 30,
    PTR_SEA: 31, PTR_GROUND: 32, PTR_SHAPES: 33, PTR_STONES: 34, PTR_TUFTS: 35, PTR_LISTS: 36, PTR_KNOWN: 37, PTR_DRAPE: 38, PTR_CAST: 39, PTR_AIR: 40, PTR_SHOWN: 41, PTR_COUNTS: 42, PTR_DIAL: 43, PTR_LENS: 44, PTR_PIECES: 45, PTR_BOAT: 46, PTR_PRINT: 47, PTR_GLASS: 48,
  });
  assert.equal(new Set(pointers.map(([, value]) => value)).size, pointers.length);
  assert.equal(layout.FRAME_LEN, 50);
  assert.equal(layout.FRAME_VIEW_START, 0);
  assert.equal(layout.FRAME_ROW_STRIDE, 4);
  assert.equal(layout.FRAME_EYE_LEN, layout.FRAME_ROW_STRIDE);
  assert.equal(layout.FRAME_VIEW_START + layout.FRAME_VIEW_LEN, layout.FRAME_EYE_START);
  assert.equal(layout.FRAME_EYE_START + layout.FRAME_EYE_LEN, layout.DOOR_HEIGHT);
  assert.equal(layout.FRAME_ROW_STRIDE * 4, layout.FRAME_VIEW_LEN);
  assert.equal(layout.HIT_Z, layout.WORLD_CHANGES - 1);
  assert.equal(layout.DOOR_DAMAGE, layout.WORLD_CHANGES + 1);
  assert.equal(layout.DOOR_DAMAGE + 2, layout.DOOR_ORIGINS);
  assert.equal(layout.DOOR_ORIGINS + 4, layout.HEALTH);
  assert.deepEqual(['HEALTH', 'SHIELD', 'SUIT_EVENTS', 'HURT_RIGHT', 'HURT_AHEAD', 'DOWN', 'ENEMY_EVENTS', 'PLACE', 'HACK_EVENTS', 'INTENSITY', 'ROOM_START', 'ROOM', 'PART_COUNT'].map((k) => layout[k]),
    [32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 48, 49]);
  assert.equal(layout.PART_COUNT + 1, layout.FRAME_LEN);
  assert.deepEqual([layout.LIFT_MOVED, layout.WORLD_REBUILT, layout.PROBES_CHANGED, layout.CONTACT_CHANGED, layout.RESTARTED, layout.LAMPS_CHANGED, layout.ROOM_RELIT], [1, 2, 4, 8, 16, 32, 64]);
  // The page plays one cue per bit, in this order.
  assert.deepEqual([layout.SHIELD_BROKEN, layout.SHIELD_READY, layout.HEALTH_LOST, layout.HEALTH_RESTORED], [1, 2, 4, 8]);
  assert.deepEqual([layout.CRAWLER_WARNS, layout.CRAWLER_CHARGES, layout.CRAWLER_STOPS, layout.CRAWLER_DIES], [1, 2, 4, 8]);
  assert.deepEqual([layout.HACK_TOOK, layout.HACK_TRACED, layout.HACK_FAILED, layout.HACK_SOLVED], [1, 2, 4, 8]);
  assert.equal(layout.DOOR_HEIGHT + 1, layout.DOOR_ACTION);
  assert.equal(layout.DOOR_ACTION + 1, layout.HIT_X);
  assert.equal(layout.HIT_X + 1, layout.HIT_Y);
  assert.equal(layout.HIT_Y + 1, layout.HIT_Z);
  assert.equal(layout.DOOR_HEIGHT, 20);
  assert.equal(layout.DOOR_ACTION, 21);
  assert.equal(layout.VERTEX_STRIDE, 9);
  // Two rooms of 64 fit beside the layer in a float, and a lamp's diffuser is a layer of its own.
  assert.ok(layout.LAYER_SPAN * 64 * 64 <= 2 ** 24 && layout.LAYER_SPAN >= 16 + 64);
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
  assert.equal(fillLayout('vec3(i * PROBE_X, GUN_FOCAL, GUN_TURN) * PROBE_XY + PROBE_Z. - LAMP_COUNT', layout),
    'vec3(i * 9, 435., -0.983) * PROBE_XY + 13. - LAMP_COUNT');
});

test('layout parser rejects duplicate, malformed, missing, and unknown definitions', () => {
  const valid = source.trimEnd();
  assert.throws(() => readLayout(valid + '\npub const FRAME_LEN: usize = 65;'), /Duplicate/);
  assert.throws(() => readLayout(valid.replace('pub const FRAME_LEN: usize = 50;', 'pub const FRAME_LEN = 72;')), /Malformed/);
  assert.throws(() => readLayout(valid.replace('pub const FRAME_LEN: usize = 50;\n', '')), /Missing/);
  assert.throws(() => readLayout(valid + '\npub const EXTRA: usize = 1;'), /Unknown/);
  assert.throws(() => readLayout(valid + '\npub const FOCAL: f32 = 1.5;'), /Duplicate/);
  assert.throws(() => readLayout(valid.replace('pub const FOCAL: f32 = 1.43;\n', '')), /Missing.*FOCAL/);
  assert.throws(() => readLayout(valid + '\npub const EXTRA: f32 = 1.0;'), /Unknown/);
});

test('a page reads the values of its own layers and no others', () => {
  const [core, materials, lighting, level] = source.split(/^\/\/ The .+'s\.\n/m), names = (...page) => Object.keys(readLayout(...page));
  assert.ok(names(core, ['core']).includes('FOCAL') && !names(core, ['core']).includes('MAX_VERTICES'));
  assert.deepEqual(names(core + level, ['core', 'level']), [...names(core, ['core']), ...names(level, ['level'])]);
  // Movement has no shared values.
  assert.deepEqual(names(core + materials + lighting, ['core', 'movement', 'materials', 'lighting']).length,
      [['core', core], ['materials', materials], ['lighting', lighting]].reduce((n, [owner, text]) => n + names(text, [owner]).length, 0));
  assert.throws(() => readLayout(core, ['core', 'level']), /Missing.*MAX_VERTICES/);
  assert.throws(() => readLayout(core + level, ['core']), /Unknown layout definition: FRAME_LEN/);
  assert.throws(() => readLayout(core + level), /Missing.*CUE_RATE/);
  // The game's build has all but the interior page's.
  const [game, interior] = source.split("// The interior page's.\n");
  assert.ok(!('PTR_LIT' in readLayout(game)) && 'PTR_LIT' in readLayout(source));
  assert.throws(() => readLayout(game + interior), /Unknown layout definition: PTR_FOUND/);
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
