// The clear sky, for every shader that sees or mirrors it. Places are in render space, as in outside.glsl.
uniform highp sampler2D Y;  // air.rs: by height above the horizon, what air and what haze scatter once, and all that is scattered more often
// Where the sun stands, and by night the moon, so that all shadows stay.
const vec3 SUN = vec3(.328, .4695, -.8197);
// The sun's light at the shore on what faces it, as DAY in air.rs.
const vec3 SUNLIGHT = vec3(5.6, 4.9, 4.);
// The sky while it rains, brightest straight up as the CIE has it, but without its ragged undersides (pall() in outside.frag). For the room it is overcast() in scene.rs.
const vec3 GREY = vec3(.318, .336, .354);
vec3 overcast(vec3 d) { return GREY * (1. + 2. * max(d.y, 0.)) / 3.; }
// The phase of haze after Henyey and Greenstein: how much of the light it turns by an angle with this cosine.
float turning(float c, float g) {
  float lobe = 1. + g * g - 2. * g * c;
  return (1. - g * g) / (4. * 3.14159265 * lobe * sqrt(lobe));
}
vec3 air(vec3 d) {
  float c = dot(d, SUN), at = (sqrt(max(d.y, 0.)) * float(AIR_SIDE - 1) + .5) / float(AIR_SIDE);
  return texture(Y, vec2(at, .5 / 3.)).rgb * (.0596831 * (1. + c * c)) + texture(Y, vec2(at, .5)).rgb * turning(c, .78) + texture(Y, vec2(at, 2.5 / 3.)).rgb;
}
