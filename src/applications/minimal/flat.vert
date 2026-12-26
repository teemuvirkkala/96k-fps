#version 300 es
// The minimal page's solid: one shade for each face, by the way it looks.
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
uniform mat4 V;  // view-projection
flat out float shade;
void main() {
  gl_Position = V * vec4(p, 1);
  shade = .55 + dot(n, vec3(.1, .4, .3));
}
