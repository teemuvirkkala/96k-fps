  // With reflections: the player's room, from its cube map.
  if (REFLECT) {
    // Where the reflected ray leaves the room's box, seen from the cube's middle.
    vec3 low = room[0].xyz - P, high = room[1].xyz - P, t = max(low / R, high / R), in3 = min(-low, high);
    // A mip whose texels are as wide as the highlight. Outside the box the probes stay.
    mediump vec3 seen = textureLod(cube, P + R * min(t.x, min(t.y, t.z)) - room[2].xyz, log2(1. + 98. * ar)).rgb;
    mirror = mix(mirror, seen, room[0].w * smoothstep(-.4, -.1, min(in3.x, min(in3.y, in3.z))));
  }
