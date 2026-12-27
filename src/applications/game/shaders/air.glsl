// The sky without clouds, which is also what lies in the haze.
vec3 sky(vec3 d) {
  const vec3 l = vec3(SUN_X, SUN_Y, SUN_Z);
  float s = max(dot(d, l), 0.);
  return mix(vec3(.44, .53, .6), vec3(.045, .13, .33), pow(max(d.y, 0.), .55)) + vec3(.5, .34, .18) * (.3 * pow(s, 6.) + .8 * pow(s, 90.));
}
// Air between the eye and p, thick and damp by the sea and thin at the mountain's
// top: its light, and the share of p's own that passes.
vec4 air(vec3 p) {
  vec3 v = p - E.xyz;
  float far = length(v), low = (E.y - (ISLAND_SEA)) / 260., high = (p.y - (ISLAND_SEA)) / 260., d = high - low;
  float pass = exp(-far * .00062 * (abs(d) < .01 ? exp(-low) : (exp(-low) - exp(-high)) / d));
  return vec4(sky(normalize(vec3(v.x, max(v.y, 0.) * .4, v.z))) * vec3(.85, .95, 1) * (1. - pow(vec3(pass), vec3(.8, 1, 1.25))), pass);
}
