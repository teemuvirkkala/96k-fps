#version 300 es
// The island (src/island.rs). The page compiles this and island.frag once for each
// PART: 0 ground, 1 plants, 2 sea, 3 sky.
#define PART 0
layout(location=0) in vec4 a;  // a plant's foot, and its size and kind
uniform highp sampler2D T;  // the ground: height, slope east and north, sun
uniform mat4 V;
uniform vec4 E;  // eye and time
out vec3 P;
out vec3 N;  // of a plant: how high up, its own tone, and 0 leaf, 1 bark or 2 rock
// Six pieces per kind: radius and height of the ring, those of the tips, how
// much of the ring its corners span and whether it is bark. In parts of the
// plant's size.
const mat3x2 SHAPES[24] = mat3x2[24](
  // The giant: trunk, buttress roots, two crowns, the fringe of the lower one and vines.
  mat3x2(.04, 0, 0, .95, 1, 1), mat3x2(.02, .2, .12, -.02, .5, 1),
  mat3x2(.4, .64, 0, .82, 1, 0), mat3x2(.25, .8, 0, 1, 1, 0),
  mat3x2(.36, .67, .52, .56, .8, 0), mat3x2(.3, .7, .31, .15, .035, 0),
  // The palm: trunk, dead leaves, then two rounds of leaves in two halves each.
  mat3x2(.03, 0, 0, .9, 1, 1), mat3x2(.05, .84, .12, .62, .4, 1),
  mat3x2(.24, .95, 0, .86, .3, 0), mat3x2(.24, .95, .46, .74, .3, 0),
  mat3x2(.17, 1, 0, .86, .3, 0), mat3x2(.17, 1, .36, .93, .3, 0),
  // The tiered tree: trunk, then rounds of broad leaves.
  mat3x2(.025, 0, 0, 1, 1, 1), mat3x2(.2, .52, 0, .5, .7, 0),
  mat3x2(.2, .52, .34, .44, .7, 0), mat3x2(.17, .74, 0, .7, .7, 0),
  mat3x2(.17, .74, .28, .66, .7, 0), mat3x2(.13, .93, .04, 1.1, .8, 0),
  // The rock: above ground and below.
  mat3x2(1, .1, 0, .7, 1, 0), mat3x2(1, .1, 0, -.5, 1, 0),
  mat3x2(0), mat3x2(0), mat3x2(0), mat3x2(0));
void main() {
  int i = gl_VertexID;
  N = vec3(0);
  if (PART == 0) {
    ivec2 c = ivec2(i % ISLAND_SIDE, i / ISLAND_SIDE);
    float row = float(c.y - ISLAND_ROW);
    P = vec3(EXIT_X + float(c.x - ISLAND_SIDE / 2) * ISLAND_STEP, texelFetch(T, c, 0).x,
        EXIT_Z - row * ISLAND_STEP - (row < 0. ? ISLAND_STEP - ISLAND_SEAM : 0.));
  }
  if (PART == 1) {
    // Pieces of six triangles. Each has two corners on a ring and one at a tip.
    // A full ring with its tips in the middle is a cone: a trunk or a crown.
    // A narrow one with its tips far out or down is six leaves, roots or vines.
    int side = i % 18 / 3, corner = i % 3;
    float kind = floor(a.w / 100.), size = a.w - kind * 100., tone = fract(a.x * 7.31 + a.z * 3.17);
    mat3x2 k = SHAPES[int(kind) * 6 + i / 18];
    // Small ones shrink away before island.js leaves them out.
    if (size < 7.) size *= 1. - smoothstep(55., 75., distance(a.xyz, E.xyz));
    vec2 at = corner < 2 ? k[0] : k[1];
    float turn = float(side) + .5 + (corner < 2 ? float(corner) - .5 : 0.) * k[2].x + tone * 6. + float(i / 18) * .37;
    // Uneven, but the same where two triangles of a full ring meet.
    float uneven = fract(sin(float(k[2].x < 1. ? side : (side + corner) % 6) * 4.1 + tone * 9. + float(i / 18)) * 43.);
    at.x *= .75 + .5 * uneven;
    at.y -= k[2].x < .2 ? .3 * uneven * at.y : 0.;
    P = vec3(at.x * cos(turn * 1.0472), at.y, at.x * sin(turn * 1.0472));
    // Trunks lean, and all but rocks sway.
    if (kind < 3.) P.xz += at.y * at.y * (.12 * vec2(sin(tone * 40.), cos(tone * 40.)) * kind + .008 * sin(E.w * 1.3 + a.xz * .2 + float(i / 18)));
    P = P * size + a.xyz;
    N = vec3(at.y, tone, kind < 3. ? k[2].y : 2.);
  }
  // The sea is one triangle that reaches into the haze, the sky one over the screen.
  vec2 p = vec2(i == 1 ? 3 : -1, i == 2 ? 3 : -1);
  if (PART == 2) P = vec3(E.x + p.x * 4000., ISLAND_SEA, E.z + p.y * 4000.);
  gl_Position = V * vec4(P, 1);
  if (PART == 3) {
    gl_Position = vec4(p, 1, 1);
    // The rows of V hold the camera's right, up and forward, scaled.
    vec3 r = vec3(V[0].x, V[1].x, V[2].x), u = vec3(V[0].y, V[1].y, V[2].y), f = vec3(V[0].w, V[1].w, V[2].w);
    P = f + r / dot(r, r) * (p.x - dot(r, f)) + u / dot(u, u) * (p.y - dot(u, f));
  }
}
