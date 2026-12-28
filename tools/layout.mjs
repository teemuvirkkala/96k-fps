// The definitions src/layout.rs must hold, by owner (ADR-0111) and Rust type. A module that
// shares no value is not here.
const OWNERS = {
  core: {
    usize: ['PTR_VERTICES', 'PTR_FRAME', 'FRAME_VIEW_START', 'FRAME_VIEW_LEN', 'FRAME_EYE_START',
      'FRAME_EYE_LEN', 'VERTEX_STRIDE'],
    f32: ['FOCAL'],
  },
  materials: {
    usize: ['PTR_ALBEDO', 'PTR_NORMALS', 'PTR_DETAIL', 'PTR_HEIGHT', 'PTR_BLOCKS'],
    f32: [],
  },
  lighting: {
    usize: ['PTR_PROBES', 'PTR_CONTACT', 'PTR_LAMPS', 'PTR_FILL', 'PTR_STALE', 'LAYER_SPAN', 'PROBE_X', 'PROBE_Y',
      'PROBE_Z', 'CONTACT_W', 'CONTACT_H'],
    f32: ['SHADOW_REACH'],
  },
  level: {
    usize: ['FRAME_LEN', 'FRAME_ROW_STRIDE', 'DOOR_HEIGHT', 'WORLD_CHANGES', 'ROOM_START', 'ROOM', 'LIFT_MOVED',
      'WORLD_REBUILT', 'PROBES_CHANGED', 'CONTACT_CHANGED', 'RESTARTED', 'LAMPS_CHANGED', 'ROOM_RELIT', 'MAX_VERTICES',
      'PTR_BOUNDS', 'PTR_SEEN', 'GROUP_VERTICES', 'GLASS'],
    f32: [],
  },
  audio: {
    usize: ['CUE_RATE'],
    f32: [],
  },
  game: {
    usize: ['BUILD_STEPS', 'DOOR_ACTION', 'HIT_X', 'HIT_Y', 'HIT_Z', 'DOOR_DAMAGE', 'DOOR_ORIGINS', 'HEALTH', 'SHIELD', 'SUIT_EVENTS',
      'HURT_RIGHT', 'HURT_AHEAD', 'DOWN', 'ENEMY_EVENTS', 'PLACE', 'HACK_EVENTS', 'INTENSITY', 'PART_COUNT',
      'SHIELD_BROKEN', 'SHIELD_READY', 'HEALTH_LOST', 'HEALTH_RESTORED', 'CRAWLER_WARNS', 'CRAWLER_CHARGES',
      'CRAWLER_STOPS', 'CRAWLER_DIES', 'PLACE_LEVEL', 'PLACE_SEALED', 'PLACE_GROWN', 'PLACE_OPEN', 'HACK_TOOK',
      'HACK_TRACED', 'HACK_FAILED', 'HACK_SOLVED', 'HACK_COLS', 'HACK_ROWS', 'HACK_RIGHT', 'HACK_DOWN', 'HACK_HELD',
      'PTR_PARTS', 'PTR_PART_MESH', 'PTR_ISLAND', 'PTR_ISLAND_COVER', 'PTR_ISLAND_PLANTS', 'PTR_HACK',
      'PTR_ISLAND_VIEW', 'PTR_MODELS', 'PTR_MODEL_INDICES', 'PTR_MODEL_TABLE', 'PART_VERTICES', 'MUSIC_RATE',
      'MUSIC_STEP', 'MUSIC_STEPS', 'ISLAND_SIDE', 'ISLAND_ROW', 'ISLAND_BLOCK', 'MODEL_CORNERS', 'MODEL_INDICES',
      'VIEW_DRAWN', 'VIEW_ROWS', 'VIEW_LOAD', 'VIEW_COUNTS', 'VIEW_SUN', 'VIEW_NEXT', 'VIEW_LIGHT', 'VIEW_DRAWS',
      'VIEW_DRAW', 'VIEW_FIRST_ROW', 'MESH_PATCH', 'MESH_MODELS', 'MESH_PICTURE', 'MESH_NONE',
      'LOAD_CHECK', 'LOAD_GROUND', 'LOAD_COVER', 'LOAD_PAINT', 'LOAD_MIPS', 'LOAD_PICTURE', 'LOAD_OUTLINES',
      'LOAD_SHADOW', 'LOAD_SHOW', 'GROUND_BANDS', 'PAINT_LAYERS', 'PATCH_CELLS', 'EVENT_PRESS', 'EVENT_SECONDARY',
      'EVENT_CANCEL', 'EVENT_RESET', 'EVENT_RELOAD', 'EVENT_SCOPE', 'EVENT_INSPECT', 'EVENT_AIM', 'ANSWER_IGNORED',
      'ANSWER_ACCEPTED', 'ANSWER_CHARGING', 'ANSWER_CANCELLED', 'ANSWER_INSUFFICIENT', 'STATE_RELOADING',
      'STATE_POWER', 'STATE_SHOT', 'STATE_ENERGY', 'STATE_SLOT', 'STATE_FRACTION_MASK', 'STATE_FRACTION_ONE'],
    f32: ['ISLAND_STEP', 'ISLAND_SEAM', 'ISLAND_SEA', 'ISLAND_PEAK', 'PLANT_KIND', 'THIN_MOST', 'THIN_HALF', 'THIN_LOW',
      'JOLT', 'SUN_X', 'SUN_Y', 'SUN_Z', 'WIND_X', 'WIND_Z', 'GUN_TURN', 'GUN_TILT', 'GUN_DEPTH', 'GUN_FOCAL',
      'GUN_RIGHT', 'GUN_RIGHT_NARROW', 'GUN_DOWN', 'GUN_SCOPE_DROP', 'GUN_LIFT', 'GUN_LIFT_MAX'],
  },
  interior: {
    usize: ['PTR_FOUND', 'PTR_LIGHT', 'PTR_SUN', 'PTR_LIT', 'PTR_SUNLIT', 'PTR_TEXTURE', 'PTR_CONSTANTS', 'PTR_SEA', 'PTR_GROUND', 'PTR_SHAPES',
      'PTR_STONES', 'PTR_TUFTS', 'PTR_LISTS', 'PTR_KNOWN', 'PTR_DRAPE', 'PTR_CAST', 'PTR_AIR', 'PTR_SHOWN', 'PTR_COUNTS', 'PTR_DIAL', 'PTR_LENS', 'PTR_PIECES', 'PTR_BOAT', 'PTR_PRINT', 'BOAT_FLOATS', 'PTR_GLASS', 'GLASS_DROPS', 'LIGHTS', 'DIAL_FLOATS', 'AIR_SIDE', 'AIR_ROWS', 'DRAPE_WIDE', 'DRAPE_HIGH', 'DRAPE_FOLD', 'DRAPE_EDGES', 'DRAPE_FLOATS', 'LIGHT_FOUND',
      'LIGHT_SIDE', 'LIGHT_FINE', 'LIGHT_CONSTANTS', 'WOOD_LONG', 'WOOD_MOST', 'WOOD_LANES', 'PAINT_ROWS', 'MAT_WALL',
      'MAT_CEILING', 'MAT_FLOOR', 'MAT_TABLE', 'MAT_TABLE_UP', 'MAT_TABLE_ACROSS', 'MAT_TRIM', 'MAT_CURTAIN',
      'MAT_BRASS', 'MAT_ENAMEL', 'MAT_BULB', 'MAT_CABLE', 'MAT_OUTSIDE',
      'MAT_DECK', 'MAT_TIMBER', 'MAT_PILE', 'MAT_IRON', 'MAT_LANTERN', 'MAT_RING', 'MAT_PANE', 'MAT_SPACER', 'MAT_STAR', 'MAT_ROCKER', 'MAT_PANEL', 'MAT_NICHE', 'MAT_PIECE', 'MAT_LIFTED', 'MAT_HULL', 'MAT_BARE', 'MAT_ROPE', 'MAT_BALL', 'MAT_SPOT', 'PUZZLE_ACROSS', 'PUZZLE_UP', 'PIECES', 'BOAT_LIDS', 'CAST_SIDE', 'SOFT_SIDE', 'SWELLS', 'GRID_ACROSS',
      'GRID_OUT', 'GRID_STRIP', 'GRID_STRIPS', 'STIRRED_SIDE', 'GROUND_ACROSS', 'GROUND_OUT', 'STONE_SHAPES', 'STONE_LOGS', 'STONE_CELLS', 'STONE_DETAILS'],
    f32: ['SEA_LEVEL', 'PIER_X', 'PIER_Z', 'PIER_SIN', 'PIER_COS', 'PIER_DECK', 'PIER_HALF', 'PIER_LONG', 'PIER_HEAD',
      'PIER_BENT', 'PIER_PILE', 'PIER_BOARD', 'GRID_TURN', 'GRID_BACK', 'LAND_FIRST', 'LAND_GROW', 'SEA_FIRST', 'SEA_GROW', 'SEA_SHARP', 'STIRRED', 'GROUND_STEP', 'STAR_X', 'STAR_Y', 'STAR_LONG', 'STAR_WIDE', 'STAR_RIM', 'STAR_HIGH', 'CAST_Y', 'CAST_WIDE', 'SOFT_WIDE',
      'NICHE_X', 'NICHE_Y', 'NICHE_Z', 'NICHE_WIDE', 'NICHE_TALL', 'NICHE_DEEP', 'BALL_X', 'BALL_Y', 'BALL_Z', 'BALL_R', 'BALL_UP', 'PLATE_DEEP', 'GLASS_Y', 'PUZZLE_X', 'PUZZLE_Y', 'PIECE_WIDE', 'PIECE_TALL', 'PIECE_THICK', 'PIECES_HIGH', 'BOAT_LONG', 'BOAT_HALF'],
  },
};
const names = (type, owners = Object.keys(OWNERS)) => owners.flatMap((owner) => OWNERS[owner]?.[type] ?? []);
const FLOATS = new Set(names('f32'));

// Keep this intentionally narrower than a Rust parser: the source of truth is
// a list of simple decimal usize and f32 declarations that cargo can compile
// directly.
// owners: whose values `source` must hold, and no others, as build.rs writes them for a page.
// Without them it is all of src/layout.rs or what the game has of it: all but the interior page's.
export function readLayout(source, owners = Object.keys(OWNERS).filter((owner) => owner != 'interior' || source.includes("// The interior page's."))) {
  const types = {usize: names('usize', owners), f32: names('f32', owners)}, required = Object.values(types).flat();
  const found = Object.create(null);
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    const match = /^pub const ([A-Z][A-Z0-9_]*): (?:usize = ([0-9]+)|f32 = (-?[0-9]+\.[0-9]+));$/.exec(line);
    if (!match) throw Error(`Malformed layout definition on line ${index + 1}: ${raw.trim()}`);
    const [, name, integer, float] = match;
    if (!required.includes(name)) throw Error(`Unknown layout definition: ${name}`);
    if (Object.hasOwn(found, name)) throw Error(`Duplicate layout definition: ${name}`);
    const type = float ? 'f32' : 'usize';
    if (!types[type].includes(name)) throw Error(`Layout definition has the wrong type, ${type}: ${name}`);
    const value = Number(float ?? integer);
    if (!float && !Number.isSafeInteger(value)) throw Error(`Layout value is not a safe integer: ${name}`);
    if (float && !Number.isFinite(Math.fround(value))) throw Error(`Layout value does not fit an f32: ${name}`);
    found[name] = value;
  }
  const missing = required.filter((name) => !Object.hasOwn(found, name));
  if (missing.length) throw Error(`Missing layout definitions: ${missing.join(', ')}`);
  return found;
}

export const glslFloat = (v) => Number.isInteger(v) ? v + '.' : String(v);

// Replaces the names in GLSL: a usize becomes an int literal, an f32 a float.
export const fillLayout = (text, layout) => text.replace(/\b[A-Z][A-Z0-9_]*\b/g, (name) =>
  !Object.hasOwn(layout, name) ? name : FLOATS.has(name) ? glslFloat(layout[name]) : String(layout[name]));
