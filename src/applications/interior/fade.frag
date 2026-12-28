#version 300 es
// The light that the room shows moves towards what the last pass found: page.js draws this over it,
// a little in each frame. At dusk and at dawn it is some of the day's and some of the lamp's.
precision highp float;
precision highp sampler2D;
uniform sampler2D T, N;
uniform float F;  // the night's share
out vec4 o;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  o = mix(texelFetch(T, at, 0), texelFetch(N, at, 0), F);
}
