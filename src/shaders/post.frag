#version 300 es
// Bloom (ADR-0012, ADR-0104), four modes picked by K.z:
//   0 extract: one quarter-size pixel per 4 x 4 block of the linear scene T,
//     keeping only the light above the threshold, pixel by pixel so narrow
//     strips survive;
//   1 blur: [1 4 6 4 1] / 16 along K.xy, edges clamped. The outer pairs are one
//     filtered tap each, at 4 : 1 between their texels;
//   2 to 2.5, by the grain's seed, composite: contact shade and glow within the weapon (ADR-0063), scene T
//     plus the glow B, then exposure, ACES and gamma once. K.xy is the
//     contact radius in screen fractions. T's alpha is 0 on the world and the
//     weapon's view depth on the weapon, in .115 per model unit (gun.frag).
//     The suit's broken shield ripples at the edge of the view (ADR-0089): R.xy
//     is the side of the hit, right and up, and R.z the strength, negative for
//     a steady tint. R.w is the progress from 0 HP to the restart;
//   3 spread, before the composite: the blurred glow plus its mips, each
//     twice as wide, so that a lamp lights the air around it.
precision highp float;
// The scene is brighter than the 2 that lowp, a sampler2D's default, must hold.
precision highp sampler2D;
in vec2 U;
uniform sampler2D T, B;
uniform vec3 K;
uniform vec4 R;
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
    vec2 e = 1.2 * K.xy / vec2(textureSize(T, 0));
    c = texture(T, U).rgb * .375 + (texture(T, U - e).rgb + texture(T, U + e).rgb) * .3125;
  } else if (K.z > 2.5) {
    c = texture(T, U).rgb;
    // Four taps a mip, half a texel out, hide the squares of its texels.
    for (int i = 4; i < 24; i++) {
      float l = float(i >> 2);
      c += textureLod(T, U + (vec2(i & 1, i >> 1 & 1) - .5) * exp2(l) / vec2(textureSize(T, 0)), l).rgb * .25;
    }
  } else {
    vec2 e = U * 2. - 1., size = vec2(textureSize(T, 0));
    float r = length(e), field = R.z == 0. ? 0. : abs(R.z) * smoothstep(.7, 1.5, r) * (.2 + .8 * max(dot(e / max(r, .01), R.xy), 0.));
    float wave = R.z > 0. ? sin(r * 24. + R.z * 26.) : 0.;
    p = ivec2(clamp(gl_FragCoord.xy + e * wave * field * .03 * size, vec2(0), size - 1.));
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
    c += .08 * texture(B, U).rgb + field * (.6 + .4 * wave) * vec3(.01, .11, .16);
    // The lens darkens the corners. Grain moves with K.z and hides the steps of
    // dark gradients.
    c = display(c * (1. - .14 * r * r)) + .025 * (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + K.z * 99.) * 43758.5) - .5);
    c *= 1. - smoothstep(.6, 1., R.w);
  }
  o = vec4(c, 1);
}
