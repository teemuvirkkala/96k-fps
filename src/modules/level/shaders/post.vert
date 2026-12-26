#version 300 es
// One triangle that covers the screen; U runs 0..1 across it.
out vec2 U;
void main() {
  U = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.;
  gl_Position = vec4(U * 2. - 1., 0, 1);
}
