// The definitions src/layout.rs must hold, by Rust type.
const TYPES = {
  usize: ['FRAME_LEN', 'FRAME_VIEW_START', 'FRAME_VIEW_LEN', 'FRAME_EYE_START',
    'FRAME_EYE_LEN', 'FRAME_ROW_STRIDE',
    'DOOR_HEIGHT', 'DOOR_ACTION', 'HIT_X', 'HIT_Y', 'HIT_Z',
    'WORLD_CHANGES', 'DOOR_DAMAGE', 'DOOR_ORIGINS', 'HEALTH', 'SHIELD', 'SUIT_EVENTS', 'HURT_RIGHT', 'HURT_AHEAD', 'DOWN', 'ENEMY_EVENTS', 'PLACE', 'HACK_EVENTS', 'INTENSITY', 'ROOM_START', 'ROOM', 'PART_COUNT', 'LIFT_MOVED', 'WORLD_REBUILT', 'PROBES_CHANGED', 'CONTACT_CHANGED',
    'RESTARTED', 'LAMPS_CHANGED', 'ROOM_RELIT', 'SHIELD_BROKEN', 'SHIELD_READY', 'HEALTH_LOST', 'HEALTH_RESTORED', 'CRAWLER_WARNS', 'CRAWLER_CHARGES', 'CRAWLER_STOPS', 'CRAWLER_DIES',
    'PLACE_LEVEL', 'PLACE_SEALED', 'PLACE_GROWN', 'PLACE_OPEN', 'HACK_TOOK', 'HACK_TRACED', 'HACK_FAILED', 'HACK_SOLVED', 'HACK_COLS', 'HACK_ROWS', 'HACK_RIGHT', 'HACK_DOWN', 'HACK_HELD',
    'PTR_ALBEDO', 'PTR_NORMALS', 'PTR_VERTICES', 'PTR_FRAME', 'PTR_PROBES',
    'PTR_DETAIL', 'PTR_CONTACT', 'PTR_HEIGHT', 'PTR_LAMPS', 'PTR_FILL', 'PTR_BLOCKS', 'PTR_PARTS', 'PTR_PART_MESH', 'PTR_ISLAND', 'PTR_ISLAND_COVER', 'PTR_ISLAND_PLANTS', 'PTR_HACK', 'PTR_ISLAND_VIEW',
    'PTR_MODELS', 'PTR_MODEL_INDICES', 'PTR_MODEL_TABLE', 'PTR_STALE', 'ISLAND_SIDE', 'ISLAND_ROW', 'ISLAND_BLOCK', 'MODEL_CORNERS', 'MODEL_INDICES',
    'VIEW_DRAWN', 'VIEW_ROWS', 'VIEW_LOAD', 'VIEW_COUNTS', 'VIEW_SUN', 'VIEW_NEXT', 'VIEW_LIGHT', 'VIEW_DRAWS', 'VIEW_DRAW', 'VIEW_FIRST_ROW', 'MESH_PATCH', 'MESH_MODELS', 'MESH_PICTURE', 'MESH_NONE',
    'LOAD_START', 'LOAD_CHECK', 'LOAD_GROUND', 'LOAD_COVER', 'LOAD_PAINT', 'LOAD_MIPS', 'LOAD_PICTURE', 'LOAD_OUTLINES', 'LOAD_SHADOW', 'LOAD_SHOW', 'GROUND_BANDS', 'PAINT_LAYERS', 'PATCH_CELLS',
    'VERTEX_STRIDE', 'LAYER_SPAN', 'MAX_VERTICES', 'PART_VERTICES', 'CUE_RATE', 'MUSIC_RATE', 'MUSIC_STEP', 'MUSIC_STEPS',
    'PROBE_X', 'PROBE_Y', 'PROBE_Z', 'CONTACT_W', 'CONTACT_H',
    'EVENT_PRESS', 'EVENT_SECONDARY', 'EVENT_CANCEL', 'EVENT_RESET', 'EVENT_RELOAD', 'EVENT_SCOPE', 'EVENT_INSPECT', 'EVENT_AIM',
    'ANSWER_IGNORED', 'ANSWER_ACCEPTED', 'ANSWER_CHARGING', 'ANSWER_CANCELLED', 'ANSWER_INSUFFICIENT',
    'STATE_RELOADING', 'STATE_POWER', 'STATE_SHOT', 'STATE_ENERGY', 'STATE_SLOT', 'STATE_FRACTION_MASK', 'STATE_FRACTION_ONE'],
  f32: ['FOCAL', 'ISLAND_STEP', 'ISLAND_SEAM', 'ISLAND_SEA', 'ISLAND_PEAK', 'PLANT_KIND', 'THIN_LOW', 'THIN_HALF', 'THIN_MOST', 'JOLT', 'SUN_X', 'SUN_Y', 'SUN_Z', 'WIND_X', 'WIND_Z',
    'GUN_TURN', 'GUN_TILT', 'GUN_DEPTH', 'GUN_FOCAL', 'GUN_RIGHT', 'GUN_RIGHT_NARROW', 'GUN_DOWN',
    'GUN_SCOPE_DROP', 'GUN_LIFT', 'GUN_LIFT_MAX'],
};
const REQUIRED = Object.values(TYPES).flat();

// Keep this intentionally narrower than a Rust parser: the source of truth is
// a list of simple decimal usize and f32 declarations that cargo can compile
// directly.
export function readLayout(source) {
  const found = Object.create(null);
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    const match = /^pub const ([A-Z][A-Z0-9_]*): (?:usize = ([0-9]+)|f32 = (-?[0-9]+\.[0-9]+));$/.exec(line);
    if (!match) throw Error(`Malformed layout definition on line ${index + 1}: ${raw.trim()}`);
    const [, name, integer, float] = match;
    if (!REQUIRED.includes(name)) throw Error(`Unknown layout definition: ${name}`);
    if (Object.hasOwn(found, name)) throw Error(`Duplicate layout definition: ${name}`);
    const type = float ? 'f32' : 'usize';
    if (!TYPES[type].includes(name)) throw Error(`Layout definition has the wrong type, ${type}: ${name}`);
    const value = Number(float ?? integer);
    if (!float && !Number.isSafeInteger(value)) throw Error(`Layout value is not a safe integer: ${name}`);
    if (float && !Number.isFinite(Math.fround(value))) throw Error(`Layout value does not fit an f32: ${name}`);
    found[name] = value;
  }
  const missing = REQUIRED.filter((name) => !Object.hasOwn(found, name));
  if (missing.length) throw Error(`Missing layout definitions: ${missing.join(', ')}`);
  return found;
}

export const glslFloat = (v) => Number.isInteger(v) ? v + '.' : String(v);

// Replaces the names in GLSL: a usize becomes an int literal, an f32 a float.
export const fillLayout = (text, layout) => text.replace(/\b[A-Z][A-Z0-9_]*\b/g, (name) =>
  !Object.hasOwn(layout, name) ? name : TYPES.f32.includes(name) ? glslFloat(layout[name]) : String(layout[name]));
