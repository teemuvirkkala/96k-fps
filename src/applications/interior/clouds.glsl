// The clouds, for the shader that takes their picture (clouds.frag) and the one that shows it (outside.frag).
// sky.glsl comes before it.
uniform highp sampler2D X;  // the heaps of cloud from above: how high each reaches, .5 for not at all
uniform vec4 A;       // seconds since each of the two pictures on show was taken, how much the second one counts, and the clouds' own time
// Metres: how high the clouds' flat undersides are, how much higher the highest top, and what X covers before it repeats.
const float BASE = 1150., THICK = 1250., FIELD = 17000.;
// Metres a second, to the right and to the house.
const vec2 WIND = vec2(-3.6, 2.2);
const float HALF_PI = 1.57079633;

// How high the heap over a place reaches, from 0 to 1 of THICK, and below 0 how far away the next one is. None
// passes in front of the sun as the house sees it: the light in the room is that of a clear one (light.rs).
float heap(vec2 p, float lod) {
  vec2 to = normalize(SUN.xz), q = vec2(dot(p, to), dot(p, vec2(-to.y, to.x))) - vec2(1.875 * (BASE + .45 * THICK), 0);
  float clear = smoothstep(1.35, .55, length(q / vec2(1900., 640.)));
  return 2. * textureLod(X, (p - WIND * A.w) / FIELD, lod).r - 1. - 1.3 * clear;
}
// Where a direction is in a picture: the half of the sky before the window, with more of it near the horizon.
vec2 spot(vec3 d) {
  float up = asin(clamp(d.y, 0., 1.)) / HALF_PI;
  return vec2(atan(d.x, max(-d.z, 1e-4)) / (2. * HALF_PI) + .5, .5 * (sqrt(1. + 8. * up) - 1.));
}
vec3 toward(vec2 at) {
  float turn = (at.x - .5) * 2. * HALF_PI, up = .5 * at.y * (1. + at.y) * HALF_PI;
  return vec3(sin(turn) * cos(up), sin(up), -cos(turn) * cos(up));
}
