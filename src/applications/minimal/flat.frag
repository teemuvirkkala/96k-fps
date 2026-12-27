#version 300 es
precision mediump float;
flat in float shade;
out vec4 o;
void main() {
  o = vec4(vec3(1, .6, .25) * shade, 1);
}
