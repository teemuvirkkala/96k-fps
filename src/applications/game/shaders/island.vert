#version 300 es
// The island (src/applications/game/island.rs). The page compiles this and island.frag once for each
// PART: 0 ground, 1 plants close by, 2 sea, 3 sky, 4 pictures of trees far off,
// 5 the sun's shadows, 6 taking those pictures, 7 the textures.
#define PART 0
precision highp float;
precision highp sampler2D;
layout(location=0) in vec4 a;  // a plant's foot, and its height and kind; or a patch's first cell and the cells per step
layout(location=1) in vec4 b;  // a model's corner and its packed normal (src/applications/game/plant.rs)
layout(location=2) in vec4 c;  // u, v, layer and light
layout(location=3) in vec4 d;  // sway and pulse of its limb, sway of its trunk, phase
uniform highp sampler2D T;  // the ground: height, slope east and north, sun
uniform sampler2D G;        // the same, blended by the hardware
uniform sampler2D C;        // how much sky and sun the trees leave the ground
uniform mat4 V;
uniform vec4 E;  // eye and time
uniform vec4 S;  // of the model: height, radius of the ball around it, the trunk's pulse, and how
                 // much of its size the crown follows (src/applications/game/plant.rs).
                 // Of pictures: the number of the first in the list of plants, the numbers
                 // from one to the next, and whether they are low plants
uniform vec3 U[OUTLINE_ROWS];  // the outline of each picture: six lines from below up, their left and right end and height
uniform vec4 R[PICTURES];  // of every model with a picture: height, radius of its ball, reach to the side and S.w
uniform vec4 Y;  // middle of the sun's shadow map, and its layer
out vec3 P, N;
out vec4 W;  // u, v, layer and light
out vec4 K;  // sun past the mountains, open sky, own tone, and cover from 0 to 1
out vec4 H;  // air.glsl, for plants
#include sun.glsl
#include air.glsl
// Where a point lies on the ground's grid, from 0 to 1.
vec2 grid(vec3 p) {
  float row = (EXIT_Z - p.z) / ISLAND_STEP;
  return (vec2((p.x - EXIT_X) / ISLAND_STEP + .5 * float(ISLAND_SIDE), (row < 0. ? row - 1. : row) + float(ISLAND_ROW)) + .5) / float(ISLAND_SIDE);
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// From 0 to 1 on the way to the distance by which plants have gone.
float thin(float by, float off) { return smoothstep(by * .7, by, off); }
// Every number here comes from the plant's own wood: the wind holds a limb where
// its springs balance, and its gusts swing it around that.
vec3 blown(vec4 d, float tone) {
  float t = E.w, own = tone * 6.28;
  return vec3(WIND_X, 0, WIND_Z) * (d.z * (1. + .5 * sin(S.z * t + own)) + d.x * (.7 + .5 * sin(d.y * t + d.w + own) * (1. + sin(t * .4 + own + a.x * .05))));
}
void main() {
  int i = gl_VertexID;
  vec2 p = vec2(i == 1 ? 3 : -1, i == 2 ? 3 : -1);
  P = N = vec3(0);
  W = K = H = vec4(1);
  if (PART == 0) {
    // 16 x 16 cells, and a skirt around them that hides the gap to coarser ones.
    ivec2 at = ivec2(i % 19, i / 19) - 1, on = clamp(at, 0, 16);
    ivec2 cell = min(ivec2(a.xy) + on * int(a.z), ISLAND_SIDE - 1);
    float row = float(cell.y - ISLAND_ROW);
    P = vec3(EXIT_X + float(cell.x - ISLAND_SIDE / 2) * ISLAND_STEP, texelFetch(T, cell, 0).x - (at == on ? 0. : a.z * 3.),
        EXIT_Z - row * ISLAND_STEP - (row < 0. ? ISLAND_STEP - ISLAND_SEAM : 0.));
  }
  if (PART == 1 || PART == 5 || PART == 6) {
    float size = mod(a.w, PLANT_KIND), scale = size / S.x, thick = mix(1., scale, S.w);
    float tone = PART == 6 ? 0. : hash(a.xz), turn = tone * 40.;
    mat2 spin = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
    // Models have z up.
    P = b.xzy * vec3(1, 1, -1);
    N = floor(mod(vec3(b.w, floor(b.w / 65536.), floor(b.w / 256.)), 256.)) - 128.;
    N.z = -N.z;
    P.xz = spin * P.xz;
    N.xz = spin * N.xz;
    if (PART != 6) P += blown(d, tone) * vec3(1, 0, 1);
    // The stem takes the height, and the crown over it keeps more of its size.
    P = vec3(P.x * thick, min(P.y, S.x) * scale + max(P.y - S.x, 0.) * thick, P.z * thick) + a.xyz;
    W = vec4(c.xy, floor(c.z), fract(c.z) * 2.);
    float reach = max(22., size * 1.6);
    K = vec4(1, 1, tone, PART == 1 && S.x > 1. ? smoothstep(1., .94, distance(a.xz, E.xz) / reach) : 1.);
    if (PART == 1) {
      vec2 on = grid(P);
      vec4 g = textureLod(G, on, 0.);
      K.x = g.w;
      K.y = mix(textureLod(C, on, 0.).x, 1., smoothstep(5., 27., P.y - g.x));
    }
    if (PART == 5) gl_Position = vec4(sunward(P), 1);
    if (PART == 6) {
      // From E.w over the horizon, as in the pictures' use below.
      float e = E.w;
      P -= vec3(0, S.x * .5, 0);
      gl_Position = vec4(P.x, P.y * cos(e) - P.z * sin(e), -P.y * sin(e) - P.z * cos(e), S.y);
      N = vec3(N.x, N.y * cos(e) - N.z * sin(e), N.y * sin(e) + N.z * cos(e));
      return;
    }
    if (PART == 5) return;
  }
  if (PART == 4) {
    // A picture stands in the middle of the tree and turns to the eye. Each tree
    // changes from one to the next at an angle of its own.
    // What grows on the floor has no picture, so the rock is the next after the trees.
    float kind = min(floor(a.w / PLANT_KIND), float(PICTURES - 1)), size = mod(a.w, PLANT_KIND), off = distance(a.xz, E.xz), far = off / max(22., size * 1.6), tone = hash(a.xz);
    // Far off, a half and then a quarter of the tall trees, drawn larger, are as dense
    // as all of them. Each of the others shrinks into the ground by its own distance,
    // before Rust leaves it out with its whole row.
    int n = int(S.x) + int(S.y) * gl_InstanceID;
    float fewer = thin(THIN_HALF, off), least = thin(THIN_MOST, off), grown = S.z > 0. ? 1. - thin(THIN_LOW, off)
      : n % 2 > 0 ? 1. - fewer : mix(mix(1., 1.2746, fewer), n % 4 > 0 ? 0. : 1.6245, least);
    vec4 model = R[int(kind)];
    vec3 mid = a.xyz + vec3(0, size * .5 * grown, 0);
    vec3 v = normalize(E.xyz - mid), x = normalize(vec3(v.z, 0, -v.x)), y = cross(v, x);
    float up = clamp(floor(asin(v.y) * 2. + .5 + tone), 0., 3.);
    // Two corners on each line of the outline, which half of the trees mirror. Most of
    // a picture is empty, and a phone pays for each pixel it looks at.
    float side = tone > .5 ? 1. : -1.;
    vec3 line = U[(int(kind) * 4 + int(up)) * 6 + (i >> 1)];
    vec2 q = vec2((i & 1) == 0 == tone > .5 ? line.x : line.y, line.z);
    // If the crown keeps its size, a line parts it from the stem, as in the model.
    float scale = size / model.x, thick = mix(1., scale, model.w), rim = model.x * .5 * cos(up * .5 - .25) / model.y;
    P = mid + (x * q.x * side * thick + y * (min(q.y, rim) * scale + max(q.y - rim, 0.) * thick)) * model.y * grown;
    W = vec4((vec2(kind, up) + .5 + q * .5) / vec2(PICTURES, 4), size, side);
    N = v;
    vec2 on = grid(a.xyz);
    vec4 g = textureLod(G, on, 0.);
    float open = smoothstep(5., 27., P.y - a.y);
    K = vec4(g.w * mix(textureLod(C, on, 0.).y, 1., open), mix(textureLod(C, on, 0.).x, 1., open), tone, smoothstep(.86, .93, far));
    if (K.w <= 0.) {
      gl_Position = vec4(2, 2, 2, 1);
      return;
    }
  }
  if (PART == 1 || PART == 4) H = air(P);
  // The sea is one triangle that reaches into the haze, the sky one over the screen.
  if (PART == 2) P = vec3(E.x + p.x * 4900., ISLAND_SEA, E.z + p.y * 4900.);
  gl_Position = V * vec4(P, 1);
  if (PART == 3 || PART == 7) {
    gl_Position = vec4(p, 1, 1);
    W.xy = p * .5 + .5;
    // The rows of V hold the camera's right, up and forward, scaled.
    vec3 r = vec3(V[0].x, V[1].x, V[2].x), u = vec3(V[0].y, V[1].y, V[2].y), f = vec3(V[0].w, V[1].w, V[2].w);
    P = f + r / dot(r, r) * (p.x - dot(r, f)) + u / dot(u, u) * (p.y - dot(u, f));
  }
}
