// The detail maps that recipes name (`detail.source`), and the GLSL that lets a moving part keep
// only some of one. A name stands for reads that room.frag makes anyway, so it costs no
// texture, upload, sampler or read of its own. See assets/enemies/README.md.

// By name: the module that generates it, and the value in room.frag that holds its reads.
export const DETAILS = {'room-detail': {module: 'materials', value: 'micro'}};

// Placeholders of room.vert and room.frag. names: the maps that the level's parts name, from
// DETAIL_MAPS of rooms.rs, and modules: those of the page. Without a name the shaders stay as
// they are without this. With one, Q.x is the glow, 0 to 1, plus twice the percent that the
// part lacks (PART_DETAIL in rooms.rs). It is 0 for all that is no part.
export function detailConstants(names, modules) {
  for (const name of names) {
    if (!Object.hasOwn(DETAILS, name)) throw Error(`Unknown detail map ${name}, must be one of ${Object.keys(DETAILS).join(', ')}`);
    const {module} = DETAILS[name];
    if (!modules.includes(module)) throw Error(`The detail map ${name} needs the module ${module}, which this page leaves out`);
  }
  if (!names.length) return {PART_GLOW: 'Q.x', PART_DETAIL_INPUT: '', PART_DETAIL: ''};
  return {
    PART_GLOW: 'mod(Q.x, 2.)',
    // main() has a Q of its own.
    PART_DETAIL_INPUT: 'uniform vec2 Q;\nfloat kept() { return 1. - floor(Q.x * .5) * .01; }',
    PART_DETAIL: names.map((name) => `${DETAILS[name].value} *= kept();`).join(' '),
  };
}
