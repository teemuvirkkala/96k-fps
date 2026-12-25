// Exposure, ACES fit (Narkowicz) and gamma. post.frag applies them once to the
// world and the weapon; the scene shaders do so only without float targets.
vec3 display(vec3 c) {
  c *= 1.8;
  // Light too bright for the picture spills into the neighbouring colours, as
  // on film: a lamp turns pale instead of staying pure red or cyan.
  vec3 over = max(c - 2., 0.);
  c += vec3(.35 * over.g, .1 * (over.r + over.b), .3 * over.g);
  return pow(clamp(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), 0., 1.), vec3(1. / 2.2));
}
