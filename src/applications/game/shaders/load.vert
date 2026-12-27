#version 300 es
// The level as the loading screen draws it (load.frag), from the same vertices as room.vert.
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in vec2 u;
layout(location=3) in float m;
uniform mat4 V;  // view-projection
out vec3 P, N, C;
out vec2 U;
flat out int K;
void main() {
  P = p; N = n; U = u;
  // The windows' glass is left out, so what is behind it shows.
  int k = int(m) % LAYER_SPAN;
  gl_Position = k == GLASS ? vec4(0) : V * vec4(p, 1);
  // The material layer, as room.vert and room.frag pick it in the end. What is fitted takes a
  // region of layer 6.
  K = k > 79 ? 6 : k > 15 ? 4 : k > 8 ? 7 : k == 6 || k == 8 ? 2 : k;
  if (k > 79) U = k > 82 ? vec2(.5, .5 + .25 * float(k - 83)) + u * vec2(.5, .25) : .5 * (vec2(k % 2, k / 82) + (k > 80 ? u : fract(u)));
  // Where in its triangle a pixel is, which finds the edges.
  k = gl_VertexID % 3;
  C = vec3(k == 0, k == 1, k == 2);
}
