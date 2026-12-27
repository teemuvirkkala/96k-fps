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
  // A window's glass: smooth and black, so that only its reflections are added to what
  // is behind it (passes.js). Dust dulls it in patches and shows in the lamps' light.
  if (!METAL && M == GLASS.) {
    vec2 g = vec2(.61, .23);
    mediump float dust = smoothstep(.42, .75, textureGrad(D, U * g, t1 * g, t2 * g).z);
    a = vec4(vec3(.02 + .09 * dust), .97 - .35 * dust);
    b = vec4(.5, .5, 0, 0);
    h = micro.xy = vec2(0);
  }
