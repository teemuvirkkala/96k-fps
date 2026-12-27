#version 300 es
// The detail tile from its heights T, as Materials::detail_tile makes it: the slopes
// along x and y, wrapped at the edges, then the height. Cut down to whole bytes as in Rust.
precision highp float;
uniform highp usampler2D T;
out vec4 o;
float h(int x, int y) {
  return uintBitsToFloat(texelFetch(T, ivec2(gl_FragCoord.xy) + ivec2(x, y) & 255, 0).x);
}
void main() {
  o = floor(clamp(vec4(.5 + h(-1, 0) - h(1, 0), .5 + h(0, -1) - h(0, 1), h(0, 0), 1), 0., 1.) * 255.) / 255.;
}
