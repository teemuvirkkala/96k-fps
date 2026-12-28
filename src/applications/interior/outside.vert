#version 300 es
// What is outside the window. The page compiles this and outside.frag once for each PART: 0 the
// sky, 1 the sea, 2 the ground, 3 the pier, 4 the rocks, 5 the ripples of the sea, 6 the grass,
// 7 the surface of stone and 8 how open the air over the shore is. PASS is 0 for
// the picture, 1 and 2 for what the sun sees of the pier alone and of the shore with the pier, and 3 for the shore from above.
#define PART 0
#define PASS 0
precision highp float;
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in float c;  // how open a rock is there
layout(location=3) in float m;
layout(location=4) in vec4 a;   // a rock's middle and size, or a tuft's foot and a number of its own
layout(location=5) in vec4 b;   // a rock's turn, or a tuft's: fall to the right and to the house, height, dryness
uniform mat4 V;  // view-projection
uniform float K; // 1 for the tufts far off, which have fewer and wider blades
#include outside.glsl
out vec3 P, N;
out vec2 U;  // where the sea would be if it were calm
out vec4 L;  // a rock: a number of its own and how open it is. Grass: along the blade, tone, dryness and sunlight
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
  U = vec2(side, 1. - .8 * smoothstep(-.1, .5, near_) * within(above(foot)));
}
void main() {
  P = p;
  L = vec4(0);
  N = n;
  mat = int(m + .5);
  U = p.xz;
  if (PART == 1) {
    U = ring(SEA_FIRST, SEA_GROW);
    P = vec3(U.x, SEA_LEVEL, U.y);
    // A wave that the grid is too coarse for lies flat, and outside.frag still shades it.
    float cell = distance(U, vec2(0, -GRID_BACK)) * (SEA_GROW - 1.);
    vec2 q = bent(U);
    for (int i = 0; i < SWELLS; i++) {
      float k = length(B[i].xy), a = dot(B[i].xy, q) + B[i].w, high = B[i].z * smoothstep(2.2, 1.1, cell * k);
      P += high * vec3(SEA_SHARP * B[i].x / k * cos(a), sin(a), SEA_SHARP * B[i].y / k * cos(a));
    }
  }
  if (PART == 2) {
    U = ring(LAND_FIRST, LAND_GROW);
    vec4 g = ground(U);
    P = vec3(U.x, g.x, U.y);
    N = vec3(-g.z, 1, -g.w);
  }
  if (PART == 4) {
    // Turned by its quaternion.
    P = a.xyz + a.w * (p + 2. * cross(b.xyz, cross(b.xyz, p) + b.w * p));
    N = n + 2. * cross(b.xyz, cross(b.xyz, n) + b.w * n);
    L = vec4(hash(a.xz), hash(a.zx + 3.), c, a.w);
  }
  if (PART == 6) blade();
  if (PASS > 0) {
    gl_Position = vec4((PASS == 1 ? on_pier(P) : PASS == 2 ? on_shore(P) : vec3(above(P.xz), (2. - P.y) / 20.)) * 2. - 1., 1);
    return;
  }
  gl_Position = V * vec4(P, 1);
  // The window is nearer than any of this, and there is no end to it.
  gl_Position.z = gl_Position.w - 2.;
  if (PART == 0 || PART == 5 || PART > 6) {
    U = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.;
    vec2 at = U * 2. - 1.;
    gl_Position = vec4(at, .999999, 1);
    // The rows of V hold the camera's right, up and forward, scaled.
    vec3 r = vec3(V[0].x, V[1].x, V[2].x), u = vec3(V[0].y, V[1].y, V[2].y), f = vec3(V[0].w, V[1].w, V[2].w);
    P = f + r / dot(r, r) * at.x + u / dot(u, u) * at.y;
  }
}
