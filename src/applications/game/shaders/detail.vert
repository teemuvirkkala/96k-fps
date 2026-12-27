#version 300 es
// The heights of the detail tile, as Materials::detail_tile makes them. Vertices 0 to 2
// are a triangle for the ground. Each later one is a texel of a pit or of a scored
// line: 48 lines of up to 56, then 592 pits. The depth test keeps the deepest.
#include detail.glsl
flat out highp uint H; // the bits of a pit's height, or 0 for the ground

float sn(float x) {
  x = mul(x, .159154937);
  x -= floor(x + .5);
  float y = 8. * x - mul(16. * x, abs(x));
  return y + mul(.225, mul(y, abs(y)) - y);
}
void main() {
  int k = gl_VertexID - 3, n = k < 2688 ? k % 56 : 0;
  uint i = uint(k < 2688 ? k / 56 : k - 2640);
  H = 0u;
  gl_PointSize = 1.;
  if (k < 0) gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., .5, 1);
  else if (n > 0 && n >= 8 + int(48. * rnd(i, 5u))) gl_Position = vec4(2, 2, 2, 1); // past the line's end
  else {
    float r = rnd(i, 4u), a = mul(6.28318548, rnd(i, 3u));
    vec2 p = 256. * vec2(rnd(i, 1u), rnd(i, 2u)), d = vec2(sn(a + 1.57079637), sn(a));
    // Step by step, as the sums round in Rust.
    for (int j = 0; j < n; j++) p += d;
    H = floatBitsToUint(.5 - (.12 + mul(.3, r)));
    gl_Position = vec4((vec2(ivec2(floor(p)) & 255) + .5) / 128. - 1., -r, 1);
  }
}
