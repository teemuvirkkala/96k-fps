#version 300 es
// Bloom (ADR-0012), three modes picked by K.z:
//   0 extract: one quarter-size pixel per 4 x 4 block of the linear scene T,
//     keeping only the light above the threshold, pixel by pixel so narrow
//     strips survive;
//   1 blur: five taps [1 4 6 4 1] / 16 along K.xy, edges clamped;
//   2 composite: contact shade and glow within the weapon (ADR-0063), scene T
//     plus the glow B, then exposure, ACES and gamma once. K.xy is the
//     contact radius in screen fractions. T's alpha is 0 on the world and the
//     weapon's view depth on the weapon, in .115 per model unit (gun.frag).
precision highp float;
in vec2 U;
uniform sampler2D T, B;
uniform vec3 K;
out vec4 o;
#include tone.glsl
void main() {
  vec3 c = vec3(0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (K.z < .5) {
    for (int i = 0; i < 16; i++) {
      vec3 s = texelFetch(T, p * 4 + ivec2(i & 3, i >> 2), 0).rgb;
      float m = max(s.r, max(s.g, s.b));
      c += s * max(m - 1.2, 0.) / max(m, 1e-4) / 16.;
    }
  } else if (K.z < 1.5) {
    for (int i = -2; i < 3; i++)
      c += texture(T, U + float(i) * K.xy / vec2(textureSize(T, 0))).rgb * float[](1., 4., 6., 4., 1.)[i + 2] / 16.;
  } else {
    vec4 a = texelFetch(T, p, 0);
    c = a.rgb;
    if (a.a > .036) {
      float ao = 0.;
      vec3 glow = vec3(0);
      vec2 dir = vec2(1, 0);
      // Spiral samples around the fragment, skipping distant surfaces.
      for (int j = 0; j < 24; j++) {
        dir = mat2(-.737, .675, -.675, -.737) * dir;
        float t = (float(j) + 1.) / 24.;
        vec4 b = texture(T, U + K.xy * dir * t);
        float diff = b.a - a.a;
        ao += smoothstep(.0034 + .0067 * t, .0151 + .0185 * t, diff) * (1. - smoothstep(.0453, .109, diff));
        // Red light, such as the charge rails, spills onto its surroundings
        // on the weapon. The amber display does not: its digits would repeat.
        if (b.a > .036) glow += b.rgb * smoothstep(.2, 1., b.r) * (1. - smoothstep(.02, .1, b.g));
      }
      c = c * (1. - min(.59, ao * .059)) + glow * .022;
    }
    c = display(c + .08 * texture(B, U).rgb);
  }
  o = vec4(c, 1);
}
