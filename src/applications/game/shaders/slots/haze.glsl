  // The level's haze as room.frag has it, and from outside the island's.
  mediump float day = SKY ? outside(E.z) : 0., haze = 1. - exp(mix(-.012, -.0012, day) * length(E.xyz - P));
  c = mix(c, mix(vec3(.004, .025, .032), vec3(.35, .4, .43), day), haze);
