#version 300 es
// The bits of each texel's height: a pit's, or the ground's noise.
precision highp float;
#include detail.glsl
flat in highp uint H;
out highp uint o;
void main() {
  uvec2 p = uvec2(gl_FragCoord.xy);
  o = H > 0u ? H : floatBitsToUint(.45 + mul(.1, rnd(p.x + p.y * 256u, 0u)));
}
