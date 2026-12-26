    // Contact shade within the weapon (ADR-0063). T's alpha is 0 on the world and
    // the weapon's view depth on the weapon, in .115 per model unit (gun.frag).
    // K.xy is the contact radius in screen fractions.
    if (a.a > .036) {
      float ao = 0.;
      vec2 dir = vec2(1, 0);
      // Spiral samples around the fragment, skipping distant surfaces.
      // They only darken: so few would repeat the digits of the display as light.
      for (int j = 0; j < 24; j++) {
        dir = mat2(-.737, .675, -.675, -.737) * dir;
        float t = (float(j) + 1.) / 24.;
        vec4 b = texture(T, U + K.xy * dir * t);
        float diff = b.a - a.a;
        ao += smoothstep(.0034 + .0067 * t, .0151 + .0185 * t, diff) * (1. - smoothstep(.0453, .109, diff));
      }
      c = c * (1. - min(.59, ao * .059));
    }
