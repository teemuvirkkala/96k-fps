#version 300 es
// What is outside the window. The page compiles this and outside.frag once for each PART: 0 the
// sky, 1 the sea, 2 the ground, 3 the pier, 4 the rocks, 5 the ripples of the sea, 6 the grass,
// 7 the surface of stone, 8 how open the air over the shore is, 9 what the sea threw between the rocks, and 10 the boat. Of the rain,
// 11 is the drops in the air, 12 what splashes where they land, and 13 the drops on the window. PASS is 0 for
// the picture, 1 and 2 for what the sun sees of the pier alone and of the shore with the pier, and 3 for the shore from above.
// In pass 4 the sky (0) is what the sea mirrors and the ground (2) a chart for the sea, and in pass 5 the sea (5) moves its foam.
#define PART 0
#define PASS 0
precision highp float;
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in vec2 c;  // how open a rock is there. On the boat: up its planks and along them
layout(location=3) in float m;
layout(location=4) in vec4 a;   // a rock's middle and size, or a tuft's foot and a number of its own. A drop on the window: its middle to the right and up, its radius and its speed
layout(location=5) in vec4 b;   // a rock's turn, or a tuft's: fall to the right and to the house, height, dryness
uniform mat4 V;  // view-projection
uniform float K; // 1 for the tufts far off, which have fewer and wider blades. For the sea and the rain: how wide a pixel is, a metre away
#include outside.glsl
#include clouds.glsl
uniform highp sampler3D W;   // smooth noise in a (clouds.frag)
out vec3 P, N;  // the sea: how its waves fall to the right and to the house, and how steep those are that a pixel is too coarse for
out vec4 U;  // where the sea would be if it were calm, and that shifted here and there, so that no repeat shows
out vec4 L;  // a rock: a number of its own and how open it is. Grass: along the blade, tone, dryness and sunlight. The sea: how steep it
             // is towards a crest, how steep it was, how high, and how much of the sun the clouds let through
out vec4 D;  // the haze before what is far away, and the gusts of the wind. Driftwood: which way it lies
flat out int mat;
// Rows of the grid go around the window, each a little further out than the last.
vec2 ring(float first, float grow) {
  float turn = (float(gl_VertexID % GRID_ACROSS) / float(GRID_ACROSS - 1) - .5) * GRID_TURN;
  return vec2(sin(turn), -cos(turn)) * first * pow(grow, float(gl_VertexID / GRID_ACROSS)) - vec2(0, GRID_BACK);
}
// One blade of a tuft: a strip that bends over by its weight and with the wind from the sea.
void blade() {
  int each = K < .5 ? 7 : 3, own = gl_VertexID / each, i = gl_VertexID % each;
  float seed = a.w * 91. + float(own) * 1.37, t = float(i / 2) / float(each / 2), side = i == each - 1 ? 0. : float(i % 2) * 2. - 1.;
  float turn = hash(vec2(seed, 1.)) * 6.283, lean = .15 + .75 * hash(vec2(seed, 2.)), tall = b.z * (.55 + .7 * hash(vec2(seed, 3.)));
  float around = hash(vec2(seed, 4.)) * 6.283;
  vec2 way = vec2(cos(turn), sin(turn)), off = vec2(cos(around), sin(around)) * sqrt(hash(vec2(seed, 5.))) * (K < .5 ? .13 : .27), foot = a.xz + off;
  float gust = noise(foot * .35 + E.w * vec2(-.3, -1.5)), swing = sin(E.w * (4. + 3. * hash(vec2(seed, 6.))) + seed);
  vec2 bend = way * lean + vec2(.12, .55) * (.25 + 1.1 * gust * gust) + way.yx * .05 * swing * (.3 + gust);
  float down = dot(bend, bend) * .32;
  P = vec3(foot.x, a.y + dot(off, b.xy) - .015, foot.y) + tall * vec3(bend.x * t * t, t - down * t * t, bend.y * t * t);
  vec3 along_ = normalize(vec3(2. * bend.x * t, 1. - 2. * down * t, 2. * bend.y * t)), across = vec3(-way.y, 0, way.x);
  // Never much narrower than a pixel, or it would flicker.
  P += across * side * max((K < .5 ? .0045 : .009) * (1. - .55 * t * t), distance(P, E.xyz) * .0005);
  N = normalize(cross(across, along_) + across * side * .7);
  float near_ = textureLod(H, above(foot), 4.).x + SEA_LEVEL - a.y;
  vec3 s = on_shore(P + vec3(0, .03, 0));
  L = vec4(t, hash(vec2(seed, 7.)), clamp(b.w + .5 * (hash(vec2(seed, 8.)) - .5), 0., 1.), texture(S, vec3(s.xy, s.z - .001)));
  U.xy = vec2(side, 1. - .8 * smoothstep(-.1, .5, near_) * within(above(foot)));
}
// How much of the sun the clouds let down to a place on the sea.
float shade(vec3 p) {
  float top = heap(p.xz + SUN.xz / SUN.y * (BASE + .3 * THICK), 1.);
  return mix(1., .12, smoothstep(.12, .42, top));
}
// The sea at a place, where it is calm. What the waves do to it goes to the pixels, as they are all finer than the grid.
void wave(vec2 calm, float cell) {
  vec3 to = vec3(calm.x, SEA_LEVEL, calm.y) - E.xyz;
  float far = length(to), across = far * K, out_ = across * far / max(-to.y, 1.);
  vec2 q = bent(calm), way = normalize(to.xz);
  U.xy = calm;
  P = vec3(calm.x, SEA_LEVEL, calm.y);
  N = vec3(0, 0, PASS == 5 ? 0. : .0035);
  for (int i = 0; i < SWELLS; i++) {
    vec2 k = B[i].xy;
    float size = length(k), a = dot(k, q) + B[i].w, high = B[i].z, s = sin(a), c = cos(a), runs = sqrt(9.81 * size);
    if (PASS == 5) {
      // How fast the water moves, in place of how steep it is.
      N += high * runs * vec3(SEA_SHARP * k.x / size * s, -c, SEA_SHARP * k.y / size * s);
      P += high * vec3(SEA_SHARP * k.x / size * c, s, SEA_SHARP * k.y / size * c);
      L += size * high * vec4(s, sin(a + 1.5 * runs), 0, 0);
      continue;
    }
    // A wave that the grid is too coarse for lies flat, and one smaller than a pixel too: it only makes the sea rougher.
    float bends = high * smoothstep(2.2, 1.1, cell * size);
    P += bends * vec3(SEA_SHARP * k.x / size * c, s, SEA_SHARP * k.y / size * c);
    float keep = smoothstep(2.6, .9, abs(dot(k, way)) * out_ + abs(k.x * way.y - k.y * way.x) * across) * smoothstep(2.2, 1.4, cell * size);
    N += vec3(k * high * c * keep, .5 * size * size * high * high * (1. - keep));
    // The last is what the crest was here a little while ago.
    L += keep * high * vec4(size * s, size * sin(a + 1.5 * runs), s, 0);
  }
}
// How fast the wind takes the rain along, in metres a second.
const float BLOWN = 3.6;
// A drop in the air, which is a streak by the time that a picture takes. They fall in four boxes before the window, each larger than the last, and come in
// again at the top. Whatever its size, a drop falls as fast as the air lets it (after Atlas).
void falling() {
  float n = float(gl_InstanceID), wide = 3. * pow(2.3, float(gl_InstanceID % 4)), size = 1. + 2.6 * pow(hash(vec2(n, 3.3)), 2.);
  vec3 way = vec3(BLOWS.x * BLOWN, 10.3 * exp(-.6 * size) - 9.65, BLOWS.y * BLOWN), box = wide * vec3(2.6, 1.8, 1), low = vec3(E.x, E.y, -2.95) - box * vec3(.5, .55, 1);
  P = low + mod(vec3(hash(vec2(n, 1.7)), hash(vec2(n, 5.1)), hash(vec2(n, 9.3))) * box + way * E.w - low, box);
  float far = distance(P, E.xyz), half_ = .0005 * size, least = .55 * far * K;
  // One thinner than a pixel is fainter instead.
  L = vec4(.62 * half_ / max(half_, least), n, 0, 0);
  P += way / 75. * (U.y * .5 + .5) + normalize(cross(way, P - E.xyz)) * U.x * max(half_, least);
}
// Where a drop lands, water is thrown up for a moment: on the pier's deck, on rocks and on the bank.
void splash() {
  float n = float(gl_InstanceID), t = E.w / .2 + 7. * hash(vec2(n, 2.1)), turn = mod(floor(t), 977.);
  vec2 own = vec2(hash(vec2(n + .5, turn)), hash(vec2(turn + .5, n)));
  float size = .035 + .05 * hash(vec2(n, turn + 3.));
  vec3 foot;
  if (gl_InstanceID % 3 == 0) {
    vec2 at = vec2((own.x * 2. - 1.) * PIER_HALF, 26. * own.y * own.y);
    foot = vec3(PIER_X + at.x * PIER_COS + at.y * PIER_SIN, PIER_DECK, PIER_Z + at.x * PIER_SIN - at.y * PIER_COS);
  } else {
    vec2 at = vec2((own.x * 2. - 1.) * 11., -3.6 - 14. * own.y);
    foot = vec3(at.x, textureLod(H, above(at), 0.).x + SEA_LEVEL, at.y);
    // None on the waves, where rings.
    if (foot.y < SEA_LEVEL + 2.) size = 0.;
  }
  P = foot + size * (vec3(0, U.y * .5 + .5, 0) + normalize(cross(vec3(0, 1, 0), E.xyz - foot)) * U.x);
  L = vec4(fract(t), n + turn, min(1., size / (distance(foot, E.xyz) * K * 3.)), 0);
}
// A drop on the outer pane, and above one that runs the film of water that it has just left.
void beaded() {
  float runs = smoothstep(.01, .08, a.w), tail = 1.25 + 9. * runs;
  L = vec4(a.z, hash(floor(a.xz * vec2(400, 0) + a.z * 3e4)), runs, hash(a.zx * 97.));
  U.y = U.y > 0. ? tail : -1.25;
  U.x *= 1.25;
  P = vec3(a.x + U.x * a.z, a.y + U.y * a.z, -(GLASS_Y));
}
void main() {
  P = p;
  L = D = vec4(0);
  N = n;
  mat = int(m + .5);
  U = p.xzxz;
  if (PART == 1) {
    vec2 calm = ring(SEA_FIRST, SEA_GROW);
    wave(calm, distance(calm, vec2(0, -GRID_BACK)) * (SEA_GROW - 1.));
    N.xy /= max(1. - SEA_SHARP * L.x, .35);
    L.w = shade(P);
    // The wind blows in gusts, which darken the sea in patches that move with it, over some that hardly change.
    float gust = texture(W, vec3((calm - BLOWS * 3. * E.w) * vec2(.0021, .0013), .13)).a, large = texture(W, vec3(calm * vec2(.0005, .0004), .61)).a;
    U.zw = calm + 5.2 * vec2(noise(calm * .11), noise(calm * .11 + 5.)) + 9. * vec2(noise(calm * .031 + 2.), noise(calm * .031 + 9.));
    D.a = clamp(.5 + 2.6 * (gust - .5) + 1.6 * (large - .5), 0., 1.);
  }
  if (PART == 5 && PASS == 5) {
    // A net over the water that is kept, in strips.
    vec2 at = vec2(gl_VertexID >> 1, gl_InstanceID + 1 - (gl_VertexID & 1)) / 64.;
    wave(vec2(at.x * STIRRED - 40., -at.y * STIRRED - 8.), 0.);
    gl_Position = vec4(at * 2. - 1., 0, 1);
    return;
  }
  if (PART == 2) {
    U.xy = ring(LAND_FIRST, LAND_GROW);
    vec4 g = ground(U.xy);
    P = vec3(U.x, g.x, U.y);
    N = vec3(-g.z, 1, -g.w);
  }
  if (PART == 4 || PART == 9) {
    // Turned by its quaternion.
    P = a.xyz + a.w * (p + 2. * cross(b.xyz, cross(b.xyz, p) + b.w * p));
    N = n + 2. * cross(b.xyz, cross(b.xyz, n) + b.w * n);
    L = vec4(hash(a.xz), hash(a.zx + 3.), c.x, a.w);
    U = vec4(p * a.w, 0);
    // Which way driftwood lies.
    if (PART == 9) D.xyz = vec3(1, 0, 0) + 2. * cross(b.xyz, cross(b.xyz, vec3(1, 0, 0)) + b.w * vec3(1, 0, 0));
  }
  if (PART == 6) blade();
  if (PART == 10) {
    vec3 ahead = BO[1].xyz, up = BO[2].xyz, right = cross(ahead, up);
    // Of a rope, n is the place on the boat that it goes to, and p the one at the pile. The slack hangs down.
    bool rope = mat == MAT_ROPE;
    vec3 at = rope ? n.xzy * vec3(1, 1, -1) : p;
    P = BO[0].xyz + right * at.x + up * at.y - ahead * at.z;
    U = vec4(at, 0);
    L.xy = c;
    N = right * n.x + up * n.y - ahead * n.z;
    if (rope) {
      vec3 way = P - p;
      float slack = max(7.6 - length(way), 0.);
      P = p + way * c.x;
      P.y -= min(1.1 * sqrt(slack), 2.2) * 4. * c.x * (1. - c.x);
      // Never much narrower than a pixel.
      N = normalize(E.xyz - P);
      P += normalize(cross(way, N)) * c.y * max(.016, distance(P, E.xyz) * .0007);
    }
  }
  if (PASS > 0 && PASS < 4) {
    gl_Position = vec4((PASS == 1 ? on_pier(P) : PASS == 2 ? on_shore(P) : vec3(above(P.xz), (2. - P.y) / 20.)) * 2. - 1., 1);
    return;
  }
  if (PART > 10) {
    U = vec4(gl_VertexID & 1, gl_VertexID >> 1, 0, 0) * 2. - 1.;
    if (PART == 11) falling();
    else if (PART == 12) splash();
    else beaded();
    N = vec3(0, 0, 1);
  }
  gl_Position = V * vec4(P, 1);
  // The drops on it stand among the window's frames.
  if (PART == 13) return;
  // A drop in the air may be closer than all else outside.
  if (PART == 11) {
    gl_Position.z = max(gl_Position.w - 2., -.999 * gl_Position.w);
    return;
  }
  // The window is nearer than any of this, and there is no end to it.
  gl_Position.z = gl_Position.w - 2.;
  // Far off, everything fades into the light of the air there.
  if ((PART > 0 && PART < 4 || PART == 10) && PASS == 0) D.rgb = mirrored(normalize(vec3(P.x - E.x, .035 * length(P.xz - E.xz), P.z - E.z)), 3.);
  if (PART == 0 || PART == 5 || PART == 7 || PART == 8 || PASS > 3) {
    U.xy = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.;
    vec2 at = U.xy * 2. - 1.;
    gl_Position = vec4(at, .999999, 1);
    // The rows of V hold the camera's right, up and forward, scaled.
    vec3 r = vec3(V[0].x, V[1].x, V[2].x), u = vec3(V[0].y, V[1].y, V[2].y), f = vec3(V[0].w, V[1].w, V[2].w);
    P = f + r / dot(r, r) * at.x + u / dot(u, u) * at.y;
  }
}
