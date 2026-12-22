// Exposure, ACES fit (Narkowicz) and gamma. post.frag applies them once to the
// world and the weapon; the scene shaders do so only without float targets.
vec3 display(vec3 c) {
  c *= 1.8;
  return pow(clamp(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), 0., 1.), vec3(1. / 2.2));
}
