#version 300 es
// Bloom (ADR-0012, ADR-0104), four modes picked by K.z:
//   0 extract: one quarter-size pixel per 4 x 4 block of the linear scene T,
//     keeping only the light above the threshold, pixel by pixel so narrow
//     strips survive. It counts as 4 at most, about as bright as a lamp: a
//     lamp's highlight on metal can be 20 times that, and would glow more
//     than the lamp, in the square shape of the widest mips;
//   1 blur: [1 4 6 4 1] / 16 along K.xy, edges clamped. The outer pairs are one
//     filtered tap each, at 4 : 1 between their texels;
//   2 to 2.5, by the grain's seed, composite: scene T plus the glow B, then
//     exposure, ACES and gamma once. Before all of that, FXAA smooths the steps
//     that multisampling leaves: bright lamps against dark walls, and seams and
//     highlights inside a surface. K.xy is free for a slot here;
//   3 spread, before the composite: the blurred glow plus its mips, each
//     twice as wide and weaker, so that a lamp lights the air around it.
precision highp float;
// The scene is brighter than the 2 that lowp, a sampler2D's default, must hold.
precision highp sampler2D;
in vec2 U;
uniform sampler2D T, B;
uniform vec3 K;
#slot post-inputs
out vec4 o;
#include ../lighting/tone.glsl
// Light squeezed below 1, so that the bright side of an edge does not outweigh
// the dark one.
vec3 squeeze(vec3 c) { return c / (1. + max(c.r, max(c.g, c.b))); }
vec3 squeezed(vec2 at) { return squeeze(texture(T, at).rgb); }
float luma(vec3 c) { return sqrt(dot(c, vec3(.3, .59, .11))); }
// FXAA (Lottes) of the scene's pixel c in the middle at: where its corners
// differ, the average along the edge.
vec3 fxaa(vec2 at, vec3 c, vec2 size) {
  vec2 h = .5 / size;
  float nw = luma(squeezed(at - h)), ne = luma(squeezed(at + vec2(h.x, -h.y))), sw = luma(squeezed(at + vec2(-h.x, h.y))), se = luma(squeezed(at + h)), m = luma(squeeze(c));
  float low = min(m, min(min(nw, ne), min(sw, se))), high = max(m, max(max(nw, ne), max(sw, se)));
  if (high - low <= max(.03, high * .125)) return c;
  vec2 d = vec2(sw + se - nw - ne, nw + sw - ne - se);
  d = clamp(d / (min(abs(d.x), abs(d.y)) + max((nw + ne + sw + se) * .03, .008)), -8., 8.) / size;
  vec3 near = .5 * (squeezed(at - d / 6.) + squeezed(at + d / 6.)), wide = .5 * near + .25 * (squeezed(at - d * .5) + squeezed(at + d * .5));
  // The wide average may reach past the edge into something else.
  float l = luma(wide);
  c = l < low || l > high ? near : wide;
  return c / (1. - max(c.r, max(c.g, c.b)));
}
void main() {
  vec3 c = vec3(0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (K.z < .5) {
    for (int i = 0; i < 16; i++) {
      vec3 s = texelFetch(T, p * 4 + ivec2(i & 3, i >> 2), 0).rgb;
      float m = max(s.r, max(s.g, s.b));
      c += s * max(min(m, 4.) - 1.2, 0.) / max(m, 1e-4) / 16.;
    }
  } else if (K.z < 1.5) {
    vec2 e = 1.2 * K.xy / vec2(textureSize(T, 0));
    c = texture(T, U).rgb * .375 + (texture(T, U - e).rgb + texture(T, U + e).rgb) * .3125;
  } else if (K.z > 2.5) {
    c = texture(T, U).rgb;
    // Four taps a mip, half a texel out, hide the squares of its texels.
    for (int i = 4; i < 24; i++) {
      float l = float(i >> 2);
      c += textureLod(T, U + (vec2(i & 1, i >> 1 & 1) - .5) * exp2(l) / vec2(textureSize(T, 0)), l).rgb * .3 / l;
    }
  } else {
    vec2 e = U * 2. - 1., size = vec2(textureSize(T, 0));
#slot warp else
    float r = length(e);
#end
    vec4 a = texelFetch(T, p, 0);
    c = fxaa((vec2(p) + .5) / size, a.rgb, size);
#slot shade
#slot glow else
    c += .08 * texture(B, U).rgb;
#end
    // The lens darkens the corners. Grain moves with K.z and hides the steps of
    // dark gradients.
    c = display(c * (1. - .14 * r * r)) + .025 * (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + K.z * 99.) * 43758.5) - .5);
#slot fade
  }
  o = vec4(c, 1);
}
