#version 300 es
// The light that the room shows moves towards what the last pass found: page.js draws this over it,
// a little in each frame. At dusk it is some of the day's and some of the lamp's, and as the sky closes some of
// the clear day's and some of the overcast one's.
precision highp float;
precision highp sampler2D;
uniform sampler2D T, N, G;
uniform vec2 F;  // the night's share, and the overcast sky's of the day
out vec4 o;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  o = mix(mix(texelFetch(T, at, 0), texelFetch(G, at, 0), F.y), texelFetch(N, at, 0), F.x);
}
