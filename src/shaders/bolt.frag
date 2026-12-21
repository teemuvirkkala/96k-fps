#version 300 es
precision highp float;
in vec2 uv;
uniform float W;
out vec4 o;
void main(){
  if (W > 1.) {
    o = vec4(vec3(.48,.82,1.) * uv.x, 1.);
    return;
  }
  float r = length(uv);
  if (r > 1.) discard;
  // Negative power encodes the age of a steam puff.
  if (W < 0.) {
    o = vec4(vec3(.32, .39, .44) * (-4. * W * (1. + W)) * (1. - smoothstep(0., 1., r)), 1.);
    return;
  }
  vec3 c = W > .5 ? vec3(1.0,0.329,0.2) : vec3(1.0,0.776,0.42);
  o = vec4((c * 2. + vec3(1. - smoothstep(.08,.27,r))) * (1. - smoothstep(.2,1.,r)),1.);
}
