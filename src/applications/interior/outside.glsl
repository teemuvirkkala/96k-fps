// What outside.vert and outside.frag share: the sea, the shore and the pier's own axes. Places are in
// render space: x to the right, y up and -z out to sea.
uniform vec4 B[SWELLS];  // the waves (outside.rs): phase per metre right and towards the house, half the height, phase
uniform vec4 E;          // eye, and the sea's seconds
const vec3 SUN = vec3(.328, .4695, -.8197);
// How much sharper than round the crests are.
const float SHARP = 2.3;

float hash(vec2 p) {
  p = fract(p * vec2(.1031, .1973) + .37);
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f *= f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
const mat2 SPIN = mat2(1.6, 1.2, -1.2, 1.6);
float cloudy(vec2 p, int octaves) {
  float c = 0., a = .5;
  for (int i = 0; i < octaves; i++) c += a * noise(p), p = SPIN * p + 7.3, a *= .5;
  return c;
}
// Crests are never quite straight. This only shifts the phase, so the waves keep their heights.
vec2 bent(vec2 q) { return q + 11. * vec2(sin(q.y * .011 + 1.), sin(q.x * .014 + q.y * .005)); }

// From the pier's start: to its right, and out along it.
vec2 along(vec2 p) {
  p -= vec2(PIER_X, PIER_Z);
  return vec2(p.x * PIER_COS + p.y * PIER_SIN, p.x * PIER_SIN - p.y * PIER_COS);
}
// The shore of a wide bay: grass on a level bank, then rocks down into the sea. x: its height, y: how rocky.
vec2 shore(vec2 p) {
  float off = -p.y - (5. + min(.0035 * p.x * p.x, 20.) + 2.4 * noise(vec2(p.x * .13 + 4., 2.)));
  float fall = smoothstep(0., 13., off), rocky = smoothstep(-.4, .7, off + 1.8 * noise(p * .9) - .9);
  float high = mix(PIER_DECK - .28 + .3 * noise(p * .35), SEA_LEVEL - 4.5, fall);
  // Boulders: tilted planes, each broken off where the next is higher. Large ones, then small ones between them.
  vec2 bend = p + .3 * vec2(noise(p * 1.9), noise(p * 1.9 + 8.));
  float rock = -.4;
  for (int k = 0; k < 2; k++) {
    float size = k > 0 ? .9 : 2.2;
    vec2 at = bend / size + float(k) * 3.7, cell = floor(at);
    for (int i = 0; i < 9; i++) {
      vec2 c = cell + vec2(i % 3, i / 3) - 1., own = vec2(hash(c * 1.7 + 3.), hash(c.yx + 11.)), d = at - c - own;
      float edge = max(abs(d.x * .8 + d.y * .6) * (1. + own.x), max(abs(d.y * .8 - d.x * .6), abs(d.x * .96 - d.y * .28)) * (1.6 - .6 * own.y));
      rock = max(rock, size * (.5 + .35 * own.y + dot(d, own - .5) * .9 - .2 * edge - 2.4 * max(edge - .36, 0.)));
    }
  }
  return vec2(high + rocky * (rock * (.4 + .55 * smoothstep(0., .3, fall)) - .1), rocky);
}

// A place in the picture of the pier that the sun sees (outside.js takes it once), and how
// deep in it, all from 0 to 1.
vec3 sunward(vec3 p) {
  p -= vec3(PIER_X + .5 * PIER_LONG * PIER_SIN, PIER_DECK, PIER_Z - .5 * PIER_LONG * PIER_COS);
  vec3 x = normalize(vec3(-SUN.z, 0, SUN.x)), y = cross(SUN, x);
  return vec3(dot(p, x) / 40., dot(p, y) / 72., -dot(p, SUN) / 160.) + .5;
}
