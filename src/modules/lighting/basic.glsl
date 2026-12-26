// Basic light, for a page without a level: what comes from around, and lamps without
// shadows. It reads no texture and no buffer.

// The light from around on a face that looks along n, from below to above.
vec3 ambient(vec3 n, vec3 albedo, vec3 below, vec3 above) {
  return albedo * mix(below, above, .5 + .5 * n.y);
}

// A small lamp of that colour at `at`, on a rough surface at P seen along v.
vec3 lit(vec3 P, vec3 n, vec3 v, vec3 albedo, vec3 at, vec3 colour) {
  vec3 l = at - P;
  float d = dot(l, l);
  l *= inversesqrt(d);
  vec3 h = normalize(l + v);
  return colour * max(dot(n, l), 0.) / (.3 + .4 * d) * (albedo + .12 * pow(max(dot(n, h), 0.), 40.));
}
