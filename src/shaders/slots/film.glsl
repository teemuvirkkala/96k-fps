  // With reflections the deck is damp. Dry paint would hardly show them. The film
  // lies in patches, darkens what it soaks and levels the fine relief.
  if (REFLECT && !METAL && M == 0. && N.y > .9) {
    vec2 p = P.xz + .5 * sin(P.zx * 1.9);
    mediump float film = smoothstep(-.6, .1, sin(p.x * 1.1 + 1.3) * sin(p.y * .8) + .4 * sin(p.x * 2.7 - p.y * 2.1) + micro.z);
    a.a = mix(a.a, .98, film);
    a.rgb *= 1. - .35 * film;
    b.z *= 1. - film;
    h *= 1. - .9 * film;
    micro.xy *= 1. - .97 * film;
  }
