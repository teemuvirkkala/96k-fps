// A place in the island's shadow map: 48 m each way around Y, and 160 m of depth.
vec3 sunward(vec3 p) {
  const vec3 l = vec3(SUN_X, SUN_Y, SUN_Z);
  vec3 x = normalize(vec3(l.z, 0, -l.x));
  p -= Y.xyz;
  return vec3(dot(p, x) / 48., dot(p, cross(l, x)) / 48., -dot(p, l) / 160.);
}
