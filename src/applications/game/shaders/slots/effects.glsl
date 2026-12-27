  // An object that was shot away dissolves from the point of the hit, and a hit
  // lights what is around it.
  if (Z.w > 0.) {
    vec3 cell = floor(P * 36.);
    float grain = fract(sin(dot(cell, vec3(13., 71., 29.))) * 43758.);
    float edge = length(P - Z.xyz) + .28 * grain - Z.w;
    if (edge < 0.) discard;
    c += vec3(4., 1.1, .07) * (1. - smoothstep(0., .22, edge));
  }
  vec3 hit = P - J.xyz;
  c += PLASMA_IDLE * J.w / (1. + 55. * dot(hit, hit));
