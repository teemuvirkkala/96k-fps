#version 300 es
// The camera, in the four modes in which lens.js draws: a quarter-size picture of
// the scene T, two blurs, their spread over its mips, and the finished picture with the
// glow B. Every lens scatters a little of all light, so nothing has to be bright to glow.
precision highp float;
precision highp sampler2D;
in vec2 U;
uniform sampler2D T, B;
uniform vec3 K;
out vec4 o;

// interior.frag and outside.frag squeeze their light below 1, and what they write is the root of that.
vec3 loose(vec3 c) {
  c *= c;
  return c / max(1. - max(c.r, max(c.g, c.b)), .004);
}

// AgX, the tone curve of Troy Sobotka in the polynomial fit of Benjamin Wrensch: bright colours
// turn pale as on film, and keep their hue.
vec3 film(vec3 c) {
  c = mat3(.842479062253094, .0423282422610123, .0423756549057051,
           .0784335999999992, .878468636469772, .0784336,
           .0792237451477643, .0791661274605434, .879142973793104) * c;
  c = clamp((log2(max(c, 1e-6)) + 12.47393) / 16.5, 0., 1.);
  vec3 x2 = c * c, x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + .4298 * x2 + .1191 * c - .00232;
  // A print has more contrast and colour than the negative.
  c = pow(max(c, 0.), vec3(1.36));
  c = mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, 1.28);
  c = mat3(1.19687900512017, -.0528968517574562, -.0529716355144438,
           -.0980208811401368, 1.15190312990417, -.0980434501171241,
           -.0990297440797205, -.0989611768448433, 1.15107367264116) * c;
  return clamp(c, 0., 1.);
}

void main() {
  vec3 c = vec3(0);
  float soft = 0.;  // how blurred it is there, from 0 to 1
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (K.z < .5) {
    for (int i = 0; i < 16; i++) {
      vec4 s = texelFetch(T, p * 4 + ivec2(i & 3, i >> 2), 0);
      c += min(loose(s.rgb), 24.) / 16.;
      soft += (1. - s.a) / 16.;
    }
  } else if (K.z < 1.5) {
    vec2 e = 1.2 * K.xy / vec2(textureSize(T, 0));
    vec4 s = texture(T, U) * .375 + (texture(T, U - e) + texture(T, U + e)) * .3125;
    c = s.rgb;
    soft = s.a;
  } else if (K.z > 2.5) {
    vec4 s = texture(T, U);
    c = s.rgb * .3;
    soft = s.a;
    // Four taps a mip, half a texel out, hide the squares of its texels.
    for (int i = 4; i < 24; i++) {
      float l = float(i >> 2);
      c += textureLod(T, U + (vec2(i & 1, i >> 1 & 1) - .5) * exp2(l) / vec2(textureSize(T, 0)), l).rgb * .035;
    }
  } else {
    vec2 e = U * 2. - 1.;
    vec4 glow = texture(B, U);
    c = loose(texelFetch(T, p, 0).rgb);
    float dice = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + K.z * 99.) * 43758.5);
    if (glow.a > .04) {
      // Close to something blurred: each point around spreads as far as it is out of focus, and all that reach here add up.
      vec2 wide = float(textureSize(T, 0).y) * .0085 / vec2(textureSize(T, 0));
      float all = 1.;
      for (int i = 0; i < 12; i++) {
        float turn = float(i) * 2.4 + dice * 6.28, r = sqrt((float(i) + .5) / 12.);
        vec4 s = texture(T, U + r * wide * vec2(cos(turn), sin(turn)));
        float reaches = smoothstep(r - .3, r + .1, max(1. - s.a, glow.a));
        c += reaches * min(loose(s.rgb), 30.);
        all += reaches;
      }
      c /= all;
    }
    // Light that comes in aslant has a longer way to the corners, and the lens itself is in its way.
    float aside = 1. + .1 * dot(e, e);
    c = mix(c, glow.rgb, .06) / (aside * aside);
    c = film(c) + (dice - .5) * .014;
  }
  o = vec4(c, K.z > 1.5 && K.z < 2.5 ? 1. : soft);
}
