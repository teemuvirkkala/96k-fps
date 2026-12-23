#version 300 es
#define PART 0
precision highp float;
precision highp sampler2D;
in vec3 P, N;
uniform sampler2D T;
uniform vec4 E;
uniform float X;  // 1: write linear colour for bloom, as in room.frag
out vec4 o;
#include tone.glsl
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = p - i, e = vec2(1, 0);
  f *= f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + e), f.x), mix(hash(i + e.yx), hash(i + 1.), f.x), f.y);
}
float cloudy(vec2 p) {
  return noise(p) * .5 + noise(p * 2.1 + 3.) * .27 + noise(p * 4.3 + 7.) * .15 + noise(p * 9.1) * .08;
}
// The sky without clouds, which is also what lies in the haze.
vec3 sky(vec3 d) {
  float s = max(dot(d, vec3(SUN_X, SUN_Y, SUN_Z)), 0.);
  return mix(vec3(.42, .47, .5), vec3(.05, .13, .27), sqrt(max(d.y, 0.))) + vec3(.55, .3, .12) * (.35 * pow(s, 5.) + pow(s, 60.));
}
// The ground around a point: height, slope and sun.
vec4 ground(vec3 p) {
  float row = (EXIT_Z - p.z) / ISLAND_STEP;
  return texture(T, (vec2((p.x - EXIT_X) / ISLAND_STEP + .5 * float(ISLAND_SIDE), (row < 0. ? row - 1. : row) + float(ISLAND_ROW)) + .5) / float(ISLAND_SIDE));
}
void main() {
  const vec3 sun = vec3(SUN_X, SUN_Y, SUN_Z), warm = SUN_LIGHT;
  vec3 v = normalize(PART < 3 ? P - E.xyz : P), c;
  float cover = 1.;
  if (PART == 3) {
    vec2 q = v.xz / (max(v.y, 0.) + .15) + E.w * .004;
    float cloud = smoothstep(.45, .8, cloudy(q * 1.3)) * smoothstep(.0, .25, v.y), s = max(dot(v, sun), 0.);
    c = mix(sky(v), vec3(.62, .6, .58) + vec3(.7, .45, .2) * pow(s, 8.), cloud * .75) + vec3(14, 10, 6) * smoothstep(.9994, .9997, s) * (1. - cloud);
  } else if (PART == 2) {
    float depth = P.y - ground(P).x;
    // Two sets of waves, flatter with distance.
    vec2 w = P.xz * .35, wave = vec2(noise(w + E.w * .5), noise(w.yx * 1.3 - E.w * .4)) + vec2(noise(w * 3.1 - E.w), noise(w.yx * 2.7 + E.w)) * .6 - .8;
    vec3 n = normalize(vec3(wave.x, 4. + length(P - E.xyz) * .03, wave.y)), r = reflect(v, n);
    float mirror = .02 + .98 * pow(1. - max(dot(n, -v), 0.), 5.);
    c = mix(mix(vec3(.05, .2, .19), vec3(.006, .04, .06), smoothstep(0., 7., depth)), sky(vec3(r.x, abs(r.y), r.z)), mirror);
    c += warm * 2. * pow(max(dot(r, sun), 0.), 250.);
    // Foam runs up the beach and breaks up away from it.
    float foam = (1. - smoothstep(.1, .9, depth + .5 * sin(E.w * .7 + noise(P.xz * .06) * 9.))) * smoothstep(.05, .45, noise(P.xz * 1.7 + wave));
    c = mix(c, vec3(.75), foam);
    cover = max(foam, smoothstep(-.1, 4., depth) * .7 + .3);
  } else {
    vec4 g = ground(P);
    vec3 n = normalize(vec3(-g.y, 1, g.z)), base;
    float leaf = 0.;
    float spots = noise(P.xz * .11) * .6 + noise(P.xz * .9 + P.y) * .4, grain = noise(P.xz * 7. + P.y * 5.);
    if (PART == 0) {
      float steep = smoothstep(.55, .85, length(g.yz) + spots * .35 - .15);
      // Grass, and litter in the shade of the giants.
      base = mix(vec3(.03, .065, .014), vec3(.1, .11, .03), spots);
      base = mix(base, vec3(.07, .05, .025), (1. - smoothstep(.3, .9, g.w)) * .7);
      base = mix(base, vec3(.36, .29, .19), 1. - smoothstep(1.5, 3.5, P.y - (ISLAND_SEA) + spots * 2.));
      base = mix(base, vec3(.15, .145, .14) * (.6 + spots), max(steep, smoothstep(55., 80., P.y + spots * 20.)));
      base *= P.y < ISLAND_SEA + .4 ? .45 : 1.;  // wet
      // Bumps too small for the grid.
      n = normalize(n + (vec3(noise(P.xz * 3.), .5, noise(P.zx * 3. + 9.)) - .5) * (.35 + steep));
    } else {
      n = normalize(cross(dFdx(P), dFdy(P)));
      base = N.z > 1. ? vec3(.17, .165, .16) * (.6 + spots) : N.z > 0. ? vec3(.1, .075, .05) : mix(vec3(.014, .05, .012), vec3(.07, .12, .018), N.y * .7 + spots * .3) * (.25 + 1.1 * N.x * N.x);
      // The shade on the ground is of the crowns, so it ends below them. Leaves
      // let some light through.
      if (N.z < 2.) g.w = mix(g.w, smoothstep(0., .3, g.w), N.x);
      if (N.z < 1.) leaf = .35;
    }
    base *= .75 + .5 * grain;
    c = base * (warm * max(mix(dot(n, sun), 1., leaf), 0.) * g.w + SKY_LIGHT * (.6 + .4 * n.y));
  }
  if (PART < 3) c = mix(c, sky(normalize(vec3(v.x, max(v.y, 0.), v.z))), 1. - exp(-.0012 * length(P - E.xyz)));
  if (X < .5) c = display(c);
  o = vec4(c, PART > 1 ? cover : 1. - X);
}
