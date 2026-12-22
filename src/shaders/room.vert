#version 300 es
// Vertex: position, normal, uv, material layer (see cuboid() in lib.rs).
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in vec2 u;
layout(location=3) in float m;
uniform float H;
uniform vec3 G[LAMP_COUNT];  // each lamp's glow: tint and live power, 0 when dark
uniform mat4 V;  // view-projection
out vec3 P, N;
out vec2 U;
flat out float M;
flat out vec3 glow;
void main() {
  P = p; N = n; U = u; M = m; glow = vec3(1);
  // Diffusers carry their lamp's index above the material layers.
  if (m > 15.) M = 4., glow = G[int(m) - 16];
  if (m == 6.) P.y += H;
  gl_Position = V * vec4(P, 1);
}
