#version 300 es
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in vec2 uv;
layout(location=3) in float m;
uniform mat4 V;  // view-projection
uniform vec4 K[LIGHT_CONSTANTS];  // as in interior.frag
uniform highp sampler2D H;  // how the curtains hang: src/applications/interior/drape.rs
out vec3 P;
// At the edge of a thin triangle these must not leave it.
centroid out vec2 U;  // in the atlas of light
centroid out vec3 N;
flat out int mat;
centroid out float G;  // on a curtain: how much sun falls on its back if nothing but the cloth is in the way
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
  } else if (mat == MAT_ROCKER) {
    // Tilted around its middle.
    vec4 lean = K[10];
    mat2 turn = mat2(lean.y, lean.x, -lean.x, lean.y);
    P.yz = lean.zw + turn * (p.yz - lean.zw);
    N.yz = turn * n.yz;
    if (uv.y == 0.) mat = MAT_BRASS;
  }
  gl_Position = V * vec4(P, 1);
}
