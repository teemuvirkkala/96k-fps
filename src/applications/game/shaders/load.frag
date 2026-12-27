#version 300 es
// The loading screen: the level as a simulation that comes up. A scan draws its wires, then
// each material fills its surfaces once Rust has made it, in blocks that get finer. At the
// end it is drawn over the finished picture and gives way to it, from the player outwards.
precision highp float;
precision mediump sampler2DArray;
in vec3 P, N, C;
in vec2 U;
flat in int K;
uniform vec3 E;  // the eye
uniform vec3 u;  // metres that the scan has reached, and the real picture, and 1 on the canvas itself
uniform float A[10];  // seconds since each material was made, negative before
uniform sampler2DArray S;  // the materials' colours
out vec4 o;
void main() {
  float d = distance(P, E), h = fract(sin(dot(floor(P * 6. + .01), vec3(13, 71, 29))) * 43758.5);
  float edge = d + h * 2. - u.y;
  if (edge < 0. || d > u.x) discard;
  // The triangles, and a grid of half metres on the axes that lie in the surface.
  vec3 w = C / fwidth(C), g = abs(fract(P * 2. - .5) - .5) / max(fwidth(P * 2.), 1e-4) + 99. * step(.7, abs(N));
  float wire = max(1. - smoothstep(.5, 1.5, min(w.x, min(w.y, w.z))), .3 * (1. - smoothstep(.0, 1.2, min(g.x, min(g.y, g.z)))));
  vec3 teal = vec3(.03, .75, .62), c = vec3(.001, .008, .01) + teal * wire * .8 * exp(-.06 * d);
  float a = A[K] * 2. - h, size = exp2(min(2. + floor(a * 4.), 8.));
  if (a > 0.) {
    vec2 q = (floor(U * size) + .5) / size, t = fwidth(U) * 256.;
    vec3 s = textureLod(S, vec3(q, K), max(8. - log2(size), log2(max(max(t.x, t.y), 1.)))).rgb;
    c = mix(c, s * (.5 + .4 * N.y * N.y) * exp(-.07 * d) + .1 * c, min(a * 2., 1.)) + teal * exp(-7. * a) * .7;
  }
  // The front of the scan, and the seam where the real picture begins.
  c += teal * (exp(-2. * (u.x - d)) + step(.01, u.y) * 2.5 * exp(-2.5 * edge));
  // The game's exposure comes after its own picture, so the same colours are darker there.
  o = vec4(mix(c * .45, pow(c, vec3(.4545)), u.z), u.z);
}
