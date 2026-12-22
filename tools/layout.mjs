const REQUIRED = [
  'FRAME_LEN', 'FRAME_VIEW_START', 'FRAME_VIEW_LEN', 'FRAME_EYE_START',
  'FRAME_EYE_LEN', 'FRAME_LIGHTS_START', 'FRAME_LIGHTS_LEN', 'FRAME_ROW_STRIDE',
  'DOOR_HEIGHT', 'DOOR_ACTION', 'HIT_X', 'HIT_Y', 'HIT_Z',
  'WORLD_CHANGES', 'DOOR_DAMAGE', 'DOOR_ORIGINS', 'FRAME_CLIP_START', 'FRAME_CLIP_LEN', 'LIFT_MOVED', 'WORLD_REBUILT', 'PROBES_CHANGED', 'CONTACT_CHANGED',
  'PTR_ALBEDO', 'PTR_NORMALS', 'PTR_VERTICES', 'PTR_FRAME', 'PTR_PROBES',
  'PTR_DETAIL', 'PTR_CONTACT', 'PTR_HEIGHT', 'PTR_LAMPS', 'PTR_FILL', 'PTR_BLOCKS', 'VERTEX_STRIDE',
];

// Keep this intentionally narrower than a Rust parser: the source of truth is
// a list of simple decimal usize declarations that cargo can compile directly.
export function readLayout(source) {
  const found = Object.create(null);
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    const match = /^pub const ([A-Z][A-Z0-9_]*): usize = ([0-9]+);$/.exec(line);
    if (!match) throw Error(`Malformed layout definition on line ${index + 1}: ${raw.trim()}`);
    const [, name, digits] = match;
    if (!REQUIRED.includes(name)) throw Error(`Unknown layout definition: ${name}`);
    if (Object.hasOwn(found, name)) throw Error(`Duplicate layout definition: ${name}`);
    const value = Number(digits);
    if (!Number.isSafeInteger(value)) throw Error(`Layout value is not a safe integer: ${name}`);
    found[name] = value;
  }
  const missing = REQUIRED.filter((name) => !Object.hasOwn(found, name));
  if (missing.length) throw Error(`Missing layout definitions: ${missing.join(', ')}`);
  return found;
}
