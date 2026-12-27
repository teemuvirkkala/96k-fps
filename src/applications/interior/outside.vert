#version 300 es
// What is outside the window. The page compiles this and outside.frag once for each PART: 0 the
// sky, 1 the sea, 2 the shore, 3 the pier, 4 the pier's shadow, and 5 the ripples of the sea.
#define PART 0
precision highp float;
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=3) in float m;
uniform mat4 V;  // view-projection
#include outside.glsl
out vec3 P, N;
out vec2 U;  // where the sea would be if it were calm
flat out int mat;
// Rows of the grid go around the window, each a little further out than the last.
vec2 ring(float first, float grow) {
  float turn = (float(gl_VertexID % GRID_ACROSS) / float(GRID_ACROSS - 1) - .5) * 3.3;
  return vec2(sin(turn), -cos(turn)) * first * pow(grow, float(gl_VertexID / GRID_ACROSS)) - vec2(0, 2.6);
}
void main() {
  P = p;
  N = n;
  mat = int(m + .5);
  U = p.xz;
  if (PART == 1) {
    U = ring(8., 1.0208);
    P = vec3(U.x, SEA_LEVEL, U.y);
    // A wave that the grid is too coarse for lies flat, and outside.frag still shades it.
    float cell = distance(U, vec2(0, -2.6)) * .0208;
    vec2 q = bent(U);
    for (int i = 0; i < SWELLS; i++) {
      float k = length(B[i].xy), a = dot(B[i].xy, q) + B[i].w, high = B[i].z * smoothstep(2.2, 1.1, cell * k);
      P += high * vec3(SHARP * B[i].x / k * cos(a), sin(a), SHARP * B[i].y / k * cos(a));
    }
  }
  if (PART == 2) {
    U = ring(1.2, 1.0152);
    P = vec3(U.x, shore(U).x, U.y);
  }
  if (PART == 4) {
    gl_Position = vec4(sunward(P) * 2. - 1., 1);
    return;
  }
  gl_Position = V * vec4(P, 1);
  // The window is nearer than any of this, and there is no end to it.
  gl_Position.z = gl_Position.w - 2.;
  if (PART == 0 || PART == 5) {
    U = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.;
    vec2 at = U * 2. - 1.;
    gl_Position = vec4(at, .999999, 1);
    // The rows of V hold the camera's right, up and forward, scaled.
    vec3 r = vec3(V[0].x, V[1].x, V[2].x), u = vec3(V[0].y, V[1].y, V[2].y), f = vec3(V[0].w, V[1].w, V[2].w);
    P = f + r / dot(r, r) * at.x + u / dot(u, u) * at.y;
  }
}
