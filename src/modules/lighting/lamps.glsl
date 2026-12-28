// Every lamp of the level and which of them shine in each room, as Rust keeps
// them (light_pack.rs, ADR-0106). A lamp has LAMP_ROWS rows: its place and
// radius; its colour and live power; and for each of the CLIP_BOXES boxes it may
// shine in, the scale and offset of the weight inside each side, then (floor,
// layer in S or -1 without shadows, lamp broken, 0).
layout(std140) uniform Lamps {
  highp vec4 L[LAMP_ROWS * LAMP_COUNT];
  highp uvec4 O[HOST_COUNT];  // per room, a bit for each lamp in x and y, and its floor as a float's bits in z
};
