#version 300 es
// The walkable page's room: one material, painted concrete in panels of a metre, under the
// basic light of two lamps.
precision highp float;
#include ../../modules/lighting/basic.glsl
#include ../../modules/lighting/tone.glsl
uniform vec3 E;  // eye
in vec3 P;
in vec2 U;
flat in vec3 N;
flat in float lamp;
out vec4 o;

float hash(vec2 p) {
  p = fract(p * vec2(.1031, .1973));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f *= f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}

void main() {
  vec2 p = U * 2., d = .5 - abs(fract(p) - .5), w = fwidth(p);
  // The joints between the panels, and what the paint has seen: stains and grain.
  vec2 joint = smoothstep(vec2(.008) + w, vec2(.008), d);
  float wear = noise(p * 1.7) * .6 + noise(p * 7.) * .4;
  float grain = mix(noise(p * 60.), .5, clamp(max(w.x, w.y) * 30., 0., 1.));
  vec3 a = mix(vec3(.2, .22, .23), vec3(.38, .4, .4), wear + .3 * grain) * (.9 + .2 * hash(floor(p) + 7.));
  a *= 1. - .75 * max(joint.x, joint.y);
  vec3 v = normalize(E - P);
  vec3 c = ambient(N, a, vec3(.1, .09, .08), vec3(.12, .14, .17));
  c += lit(P, N, v, a, vec3(0, 3, 1.7), vec3(3.6, 3.1, 2.4));
  c += lit(P, N, v, a, vec3(0, 3, -2.3), vec3(2.2, 2.8, 3.6));
  o = vec4(display(lamp > .5 ? vec3(3) : c), 1);
}
