#version 300 es
// The light that the room shows moves towards what the last pass found: page.js draws this over it,
// a little in each frame.
precision highp float;
precision highp sampler2D;
uniform sampler2D T;
out vec4 o;
void main() {
  o = texelFetch(T, ivec2(gl_FragCoord.xy), 0);
}
