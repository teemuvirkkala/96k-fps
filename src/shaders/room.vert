#version 300 es
// Vertex: position, normal, uv, material layer (see cuboid() in lib.rs).
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in vec2 u;
layout(location=3) in float m;
uniform float H;
uniform vec3 G[LAMP_COUNT];  // each lamp's glow: tint and live power, 0 when dark
uniform mat4 V;  // view-projection
uniform mat4x3 K;  // a moving part's transform (enemy.rs), identity for the level
uniform vec2 Q;  // its lamp's glow, and from 0 for amber to 1 for red
out vec3 P, N;
out vec2 U;
flat out float M;
flat out vec3 glow;
invariant gl_Position;  // the depth pass must match
void main() {
  P = K * vec4(p, 1); N = mat3(K) * n; U = u; M = m; glow = vec3(1);
  // Diffusers carry their lamp's index above the material layers.
  if (m > 15.) M = 4., glow = G[int(m) - 16];
  if (m == 14.) glow = Q.x * Q.x * mix(vec3(1.5, 1.1, .6), vec3(2, .05, .01), Q.y);
  if (m == 6.) P.y += H;
  gl_Position = V * vec4(P, 1);
}
