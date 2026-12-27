// The random numbers of src/core/math.rs, with its bits on any GPU whose highp is
// IEEE's 32-bit float, for the detail tile drawn on the GPU (#385).
uniform highp uint Z; // 0. The compiler cannot know, so it never fuses a product into a sum

highp uint hash(highp uint x) {
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  return x ^ x >> 16;
}
// rnd(x, y, 1). A GPU may round a whole uint either way: its halves convert exactly
// and their sum rounds once, to even.
highp float rnd(highp uint x, highp uint y) {
  x = hash(x * 0x9e3779b1u ^ hash(y + 0x85ebca6bu));
  return (float(x >> 16) * 65536. + float(x & 65535u)) / 4294967296.;
}
highp float mul(highp float a, highp float b) {
  return uintBitsToFloat(floatBitsToUint(a * b) ^ Z);
}
