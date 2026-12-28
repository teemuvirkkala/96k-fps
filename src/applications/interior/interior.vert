#version 300 es
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in vec2 uv;
layout(location=3) in float m;
uniform mat4 V;  // view-projection
uniform vec4 K[LIGHT_CONSTANTS];  // as in interior.frag
uniform vec4 J;  // how the star is turned, as a cosine and a sine, and how far the panel is in the wall and to the side
uniform vec4 Z[PIECES + 1];  // the puzzle: src/applications/interior/puzzle.rs
uniform highp sampler2D H;  // how the curtains hang: src/applications/interior/drape.rs
out vec3 P;
// At the edge of a thin triangle these must not leave it.
centroid out vec2 U;  // in the atlas of light. On a piece of the puzzle: in its picture
centroid out vec3 N;
flat out int mat;
centroid out float G;  // on a curtain: how much sun falls on its back if nothing but the cloth is in the way. On a piece: 0 at its rim
void main() {
  P = p;
  U = uv;
  N = n;
  G = 0.;
  mat = int(m + .5);
  if (mat == MAT_CURTAIN) {
    // Of these p has only the place on the cloth.
    ivec2 at = ivec2(p.x * float(DRAPE_WIDE - 1) + .5, p.y * float(DRAPE_HIGH - 1) + .5 + p.z * float(DRAPE_HIGH));
    at.x *= 2;
    vec4 a = texelFetch(H, at, 0);
    vec3 b = texelFetch(H, at + ivec2(1, 0), 0).xyz;
    P = vec3(a.x, a.z, -a.y);
    N = vec3(b.x, b.z, -b.y);
    U += step(.5, p.z) * 2.;  // the right one
    G = a.w;
  } else if (mat == MAT_RING) {
    P.x = texelFetch(H, ivec2(uv.x * float(2 * DRAPE_FOLD) + .5, uv.y * float(DRAPE_HIGH) + float(DRAPE_HIGH) - .5), 0).x;
    mat = MAT_BRASS;
  } else if (mat == MAT_STAR) {
    P.xz = mat2(J.x, -J.y, J.y, J.x) * (p.xz - vec2(STAR_X, -STAR_Y)) + vec2(STAR_X, -STAR_Y);
  } else if (mat == MAT_PIECE) {
    // Its vertices are where it is in the picture, and Z has where it lies.
    int i = int(uv.x + .5);
    vec2 size = vec2(PIECE_WIDE, PIECE_TALL), place = vec2(p.x, -p.z);
    vec4 pose = Z[i];
    mat2 turn = mat2(cos(pose.w), sin(pose.w), -sin(pose.w), cos(pose.w));
    vec2 at = pose.xy + turn * (place - size * (vec2(i % PUZZLE_ACROSS, i / PUZZLE_ACROSS) + .5)), way = turn * vec2(n.x, -n.z);
    P = vec3(at.x, p.y + pose.z, -at.y);
    N = vec3(way.x, n.y, -way.y);
    U = place / size / vec2(PUZZLE_ACROSS, PUZZLE_UP);
    G = uv.y;
    if (uv.x == Z[PIECES].y) mat = MAT_LIFTED;
  } else if (mat == MAT_BALL) {
    P.y += K[14].z;
  } else if (mat == MAT_PANEL) {
    P.xz += vec2(J.z, -J.w);
  } else if (mat == MAT_ROCKER) {
    // Tilted around its middle: how far up from that a point is, and how far behind the plate.
    bool niche = p.x > NICHE_X;
    vec4 lean = K[10];
    if (niche) {
      float leans = K[12][clamp(int((p.z + NICHE_Y + NICHE_WIDE) / NICHE_WIDE * 4.), 0, 3)];
      lean = vec4(leans, sqrt(1. - leans * leans), NICHE_Z + .5 * NICHE_TALL, NICHE_X + NICHE_DEEP - PLATE_DEEP);
    }
    mat2 turn = mat2(lean.y, lean.x, -lean.x, lean.y);
    vec2 at = lean.zw + turn * ((niche ? p.yx : p.yz) - lean.zw), to = turn * (niche ? n.yx : n.yz);
    P = niche ? vec3(at.yx, p.z) : vec3(p.x, at);
    N = niche ? vec3(to.yx, n.z) : vec3(n.x, to);
    if (uv.y == 0.) mat = MAT_BRASS;
  }
  // What is behind the panel would shine through its joints while it is shut.
  if (J.z == 0. && (mat == MAT_NICHE || mat == MAT_PANEL && n.x > -.5 || p.x > NICHE_X + .03)) P = vec3(0);
  gl_Position = V * vec4(P, 1);
}
