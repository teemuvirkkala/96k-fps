#version 300 es
// Vertex: position, normal, uv, and the material layer with the rooms the
// triangle faces (lighting.rs).
#include ../lighting/lamps.glsl
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in vec2 u;
layout(location=3) in float m;
uniform float H;
uniform float G;  // 1 where lamps show their glow, 0 where they are dark
uniform mat4 V;  // view-projection
uniform mat4x3 K;  // a moving part's transform, identity for the level
uniform vec2 Q;  // its lamp's glow (PART_GLOW, tools/detail.mjs), and from 0 for amber to 1 for red plus 2 x its room
uniform float F;  // draws only the metal finish's surfaces at 1, the others at -1, all at 0
out vec3 P, N;
out vec2 U;
flat out float M;
flat out vec3 glow;
flat out highp uvec2 list;
flat out vec2 foot;  // the floor of the room, and how far up in U its wall panels start
invariant gl_Position;  // the depth pass must match
void main() {
  P = K * vec4(p, 1); N = mat3(K) * n; U = u; glow = vec3(1);
  int k = int(m), room = int(Q.y) / 2;
  // A triangle in a doorway faces two rooms: it takes the lamps of both.
  uvec4 near = O[k / LAYER_SPAN % 64 + room], next = O[k / LAYER_SPAN / 64 + room];
  list = near.xy | next.xy;
  // Of two floors it stands on the higher one: the slopes run down from there.
  foot = vec2(max(uintBitsToFloat(near.z), uintBitsToFloat(next.z)), 0);
  // A flat wall takes its UV from its place in the world. That of a vault starts at its foot.
  if (n.y == 0. && u.y * 2. == p.y) foot.y = foot.x * .5;
  k %= LAYER_SPAN;
  float l = float(k);
  M = l;
  // Diffusers carry their lamp's index above the material layers.
  // Each glows with its own tint, squared to keep its hue through ACES, at its
  // live power over the standard lamp's (OUTPUT in lights.rs).
  if (k > 15 && k < 80) {
    vec4 c = L[(k - 16) * LAMP_ROWS + 1];
    M = 4., glow = c.rgb * c.rgb * (c.w * G / 12.);
  }
  if (l == 14.) glow = PART_GLOW * PART_GLOW * mix(vec3(1.5, 1.1, .6), vec3(2, .05, .01), mod(Q.y, 2.));
  if (l == 6.) P.y += H;
  gl_Position = V * vec4(P, 1);
  // Dark steel, pipes and slabs. A triangle's corners share one m, so this
  // moves whole ones out of view.
  if (F * (l == 2. || l == 3. || l == 6. || l == 8. ? 1. : -1.) < 0.) gl_Position = vec4(2, 2, 2, 1);
}
