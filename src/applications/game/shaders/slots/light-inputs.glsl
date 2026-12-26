// What light.glsl needs for sky.glsl and mirror.glsl. A shader that includes it
// defines SKY and REFLECT, false for the level. SKY is true for the second set of
// programs that takes over at the island (render.js), so that no pixel of the
// level pays for daylight. REFLECT is true for a third set, used while the
// Reflections setting is on (reflections.js).
uniform mediump samplerCube cube;  // the player's room without its lamps, whose highlights panels() adds
uniform vec4 room[3];  // the box it fills: (low corner, strength), high corner, where the cube was drawn from
uniform mediump vec2 open;  // of the sun and the sky, the share at the eye (island.js)
// Whether render z is past the exit, from 0 to 1 over a step through it.
mediump float outside(float z) { return smoothstep(-(EXIT_Z) - .1, -(EXIT_Z) + .1, -z); }
