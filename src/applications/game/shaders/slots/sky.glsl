  // Outside, the sun and the sky of island.frag, as much of them as the trees
  // leave where the eye is, and what the ground throws back. Both
  // faces of the exit's wall lie in one plane: tell them apart by the normal.
  mediump float day = SKY ? outside(P.z + .5 * n.z) : 0.;
  if (SKY && day > 0.) for (int i = 0; i < 3; i++)
    sh[i] = mix(sh[i], open.x * SUN_LIGHT[i] * vec4(.33, .5 * SUN_X, .32, .5 * SUN_Z) + mix(vec3(.17, .21, .08), SKY_LIGHT, open.y)[i] * vec4(.7, 0, .3, 0), day);
