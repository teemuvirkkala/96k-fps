// What outside.vert and outside.frag share: the sea, the shore and the pier's own axes. Places are in
// render space: x to the right, y up and -z out to sea.
#include sky.glsl
uniform vec4 B[SWELLS];  // the waves (outside.rs): phase per metre right and towards the house, half the height, phase
uniform vec4 E;          // eye, and the sea's seconds
uniform float F;         // the night's share of the light
uniform vec3 RAIN;       // how much of the sky is overcast, how hard it rains and how wet all is, each from 0 to 1 (weather.rs)
uniform vec3 STRIKE;       // lightning (lightning.rs): how bright it is, how far to the right it stands, as a sine, and which one it is
uniform vec4 BO[BOAT_FLOATS / 4];  // the boat (boat.rs): its middle and whether it is there, where its bow points, and its way up
uniform highp sampler2D T; // the sky as the sea mirrors it (mirrored() below)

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

// Where the wind on the water blows to, to the right and towards the house.
const vec2 BLOWS = vec2(.21, .978);
// How bright all is against the day. The moon stands where the sun was and its light scatters the same way, so the night is
// a dim day (outside.frag), and only what shines by itself is divided by this. Clouds that hang low throw back what light there is on the coast.
vec3 dim() { return mix(vec3(1), vec3(.014, .0165, .021) * (1. + RAIN.x), F); }
// The way to the lightning along the horizon, and what light it adds to the sky and the clouds along d: most around it.
vec2 struck() { return vec2(STRIKE.y, -sqrt(max(1. - STRIKE.y * STRIKE.y, 0.))); }
vec3 flashed(vec3 d) {
  if (STRIKE.x == 0.) return vec3(0);
  return STRIKE.x * vec3(.42, .46, .6) * (.3 + 1.1 * pow(max(dot(d, normalize(vec3(struck(), .22).xzy)), 0.), 14.)) / dim();
}
// The sky as outside.js keeps it for the sea: seen from below it, with the horizon as the edge of half a disc. lod: how blurred.
vec3 mirrored(vec3 d, float lod) { return textureLod(T, vec2(.5 + .5 * d.x / (1. + d.y), -d.z / (1. + d.y)), lod).rgb + flashed(d); }

// From the pier's start: to its right, and out along it.
vec2 along(vec2 p) {
  p -= vec2(PIER_X, PIER_Z);
  return vec2(p.x * PIER_COS + p.y * PIER_SIN, p.x * PIER_SIN - p.y * PIER_COS);
}
// The ground (shore.rs): height, how rocky it is, and how it falls to the right and to the house.
uniform sampler2D G;
vec4 ground(vec2 p) {
  return texture(G, (vec2(p.x, -p.y) / GROUND_STEP + vec2(.5 * float(GROUND_ACROSS), 0) + .5) / vec2(GROUND_ACROSS, GROUND_OUT));
}

// Three pictures that outside.js takes once, as nothing on land moves. In the first two the sun sees the pier
// and the shore: where p is in each, and how deep, all from 0 to 1.
uniform highp sampler2DShadow Z, S;
vec3 sunward(vec3 p, vec3 middle, vec3 wide) {
  p -= middle;
  vec3 x = normalize(vec3(-SUN.z, 0, SUN.x)), y = cross(SUN, x);
  return vec3(dot(p, x), dot(p, y), -dot(p, SUN)) / wide + .5;
}
vec3 on_pier(vec3 p) { return sunward(p, vec3(PIER_X + .5 * PIER_LONG * PIER_SIN, PIER_DECK, PIER_Z - .5 * PIER_LONG * PIER_COS), vec3(40, 72, 160)); }
vec3 on_shore(vec3 p) { return sunward(p, vec3(0, -5., -13.), vec3(72, 24, 72)); }
// The third looks straight down on rocks and ground, and holds how high they are over the sea. Its mipmaps hold
// what is around a place.
uniform highp sampler2D H;
vec2 above(vec2 p) { return vec2(p.x / 64. + .5, (-p.y - 1.) / 24.); }
// 1 inside that picture, and 0 at its edge.
float within(vec2 at) {
  vec2 d = min(at, 1. - at);
  return smoothstep(0., .04, min(d.x, d.y));
}
// How much of the sky a place sees between the rocks around it, worked out. outside.js keeps it for all places in a volume, which airy() reads.
float open(vec3 p, vec3 n) {
  vec2 at = above(p.xz);
  float known = within(at), hidden = 0.;
  if (known <= 0.) return .8;
  p += n * .06;
  for (int i = 0; i < 12; i++) {
    // Six ways, near and far.
    float turn = float(i) * 1.047 + .4, r = i < 6 ? .22 : .8;
    float up = (textureLod(H, above(p.xz + r * vec2(cos(turn), sin(turn))), i < 6 ? 1. : 3.).x + SEA_LEVEL - p.y) / r;
    hidden += max(up, 0.) * inversesqrt(1. + up * up) / 12.;
  }
  // Under a rock that leans over it, hardly any.
  hidden = mix(hidden, 1., .75 * smoothstep(.08, .5, textureLod(H, at, 0.).x + SEA_LEVEL - p.y));
  return mix(.8, (1. - hidden) * (1. - .4 * hidden), known);
}
// The water before the window, a square of STIRRED metres, which outside.js keeps in pictures: where a place is in them.
vec2 spread(vec2 p) { return vec2(p.x + 40., -p.y - 8.) / STIRRED; }
// From the nearest of the pier's piles (outside.rs) to a place, both in the pier's own axes.
vec2 piled(vec2 p) {
  if (p.y > PIER_LONG) {
    const float APART = PIER_HEAD - .5;
    vec2 q = p - vec2(0, PIER_LONG + PIER_HEAD);
    return q - APART * clamp(floor(q / APART + .5), -1., 1.);
  }
  return p - vec2(sign(p.x) * PIER_PILE, PIER_BENT * clamp(floor(p.y / PIER_BENT + .5), 1., PIER_LONG / PIER_BENT));
}
// The volume: its lowest corner and its size, with the way up in its layers. A place just off the surface p that looks along n
// is asked for, as those inside of a rock see nothing.
const vec3 AIRY = vec3(-32, -25, -10.6), AIRY_WIDE = vec3(64, 24, 9.6);
uniform highp sampler3D O;
float airy(vec3 p, vec3 n) { return texture(O, ((p + n * .12).xzy - AIRY) / AIRY_WIDE).r; }
