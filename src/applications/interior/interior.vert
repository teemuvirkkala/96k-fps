#version 300 es
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in vec2 uv;
layout(location=3) in float m;
uniform mat4 V;  // view-projection
out vec3 P;
// At the edge of a thin triangle these must not leave it.
centroid out vec2 U;  // in the atlas of light
centroid out vec3 N;
flat out int mat;
void main() {
  gl_Position = V * vec4(p, 1);
  P = p;
  U = uv;
  N = n;
  mat = int(m + .5);
}
