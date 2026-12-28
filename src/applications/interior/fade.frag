#version 300 es
// The light that the room shows moves towards what the last pass found: page.js draws this over it,
// a little in each frame. It is what the night leaves of the day's, and the lamp's on top. As the sky closes,
// the day's is some of the clear one's and some of the overcast one's. Lightning lights the room from the sky alone, so it lends it some of the latter, too.
precision highp float;
precision highp sampler2D;
uniform sampler2D T, N, G;
uniform vec4 F;  // the night's share, the overcast sky's of the day, and how much of the lamp is on, and a flash
out vec4 o;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  o = mix(texelFetch(T, at, 0), texelFetch(G, at, 0), F.y) * (1. - F.x) + texelFetch(N, at, 0) * F.z + texelFetch(G, at, 0) * F.w;
}
