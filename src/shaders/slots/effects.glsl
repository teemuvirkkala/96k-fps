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

  // Shallow observation bays in the service bay and cargo hall. Project
  // the bench onto a plane behind the glazing so it moves with the eye.
  if (!METAL && M == 15.) {
    c = vec3(.005);
    vec2 p = (U - .5) * vec2(3., 1.08);
    if (abs(N.x) > .99 && abs(p.x) < 1.48 && abs(p.y) < .52 && abs(p.x) > .035) {
      vec2 ray = v.zy / max(abs(v.x), .15);
      vec2 r = p - .48 * ray, back = p - 1.6 * ray;
      // Lit cabinets and a fluorescent rail beyond the near worktop.
      float x = abs(fract(back.x) - .5);
      float light = .12 / (1. + 2. * abs(back.y - .45));
      if (x > .47 || abs(back.y - .2) < .02) light *= .28;
      if (x < .36 && abs(back.y - .55) < .045) light = 1.;
      // Alternate monitor stands and racks of sample tubes.
      x = abs(mod(r.x, 1.7) - .85);
      if (r.y < -.24 || x < .035) light = .012;
      if (x < .23 && abs(r.y) < .16)
        light = x < .2 && abs(r.y) < .13 ? .17 + .14 * step(.6, fract(r.y * 22.)) : .006;
      if (x > .42 && x < .76 && r.y < -.05 && fract(x * 14.) > .4)
        light = r.y < -.16 ? .31 : .04;
      if (abs(r.y + .24) < .02) light = .28;
      c += vec3(.48,.84,1.) * (light + .035 * abs(v.z) + .008 * sin(p.x * 9. + p.y * 4.));
    }
  }
