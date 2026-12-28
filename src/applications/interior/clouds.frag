#version 300 es
// The clouds: PART 0 is a layer of the noise that they are made of, 1 the heaps from above, and 2 a picture of the sky before
// the window. clouds.js draws the first two once and the picture bit by bit, over and over.
#define PART 0
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
#include sky.glsl
#include clouds.glsl
uniform sampler3D N;  // round bumps, three times as fine in each of r, g and b, and smooth noise in a
uniform float K;      // the layer to draw
in vec2 U;
out vec4 o;

vec3 hash3(vec3 p) {
  p = fract(p * vec3(.1031, .1030, .0973) + .11);
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
// 1 in the middle of round bumps and less between them, `wide` across the texture, which repeats.
float bumps(vec3 u, float wide) {
  vec3 p = u * wide, at = floor(p);
  float near_ = 9.;
  for (int i = 0; i < 27; i++) {
    vec3 c = at + vec3(i % 3, i / 3 % 3, i / 9) - 1., to = c + hash3(mod(c, wide) + wide) - p;
    near_ = min(near_, dot(to, to));
  }
  return 1. - min(sqrt(near_), 1.);
}
float smooth_(vec3 u, float wide) {
  vec3 p = u * wide, i = floor(p), f = p - i;
  f *= f * (3. - 2. * f);
  float c = 0.;
  for (int k = 0; k < 8; k++) {
    vec3 e = vec3(k & 1, k >> 1 & 1, k >> 2), w = mix(1. - f, f, e);
    c += w.x * w.y * w.z * hash3(mod(i + e, wide) + wide * 3.).x;
  }
  return c;
}
float rolling(vec2 u, float wide) { return smooth_(vec3(u, .5 / wide), wide); }

// Every heap is a dome on a flat underside. They come in families with clear sky between those.
float heaps(vec2 u) {
  // Bent, so that none is round.
  u += .008 * (vec2(rolling(u, 21.), rolling(u + .5, 21.)) - .5) + .0035 * (vec2(rolling(u, 53.), rolling(u + .5, 53.)) - .5);
  float best = -1.;
  for (int size = 0; size < 3; size++) {
    float wide = size > 1 ? 31. : size > 0 ? 17. : 9., cell = FIELD / wide;
    vec2 p = u * wide, at = floor(p);
    for (int i = 0; i < 25; i++) {
      vec2 c = at + vec2(i % 5, i / 5) - 2.;
      vec3 own = hash3(vec3(mod(c, wide) + 3.7, float(size) * 9. + 2.));
      vec2 middle = c + .15 + .7 * own.xy, v = (middle - p) * cell;
      float family = .6 * rolling(middle / wide, 5.) + .4 * rolling(middle / wide + .3, 11.);
      float grown = smoothstep(.50, .80, family + .34 * (own.z - .5)), r = cell * (.2 + .42 * grown) * step(.02, grown);
      if (r <= 0.) continue;
      float x = length(v) / r, high = r * (.8 + .6 * own.x) / THICK;
      best = max(best, x < 1. ? high * sqrt(1. - x * x) : (1. - x) * r / THICK);
    }
  }
  return .5 + .5 * clamp(best, -1., 1.);
}

// ---------------------------------------------------------------- the picture
const float EARTH = 6371e3, SOLID = .055;  // of a cloud's light lost in a metre
// `lod`: the power of two of the metres that a texel of the picture covers there.
// How much cloud is at p, `high` of THICK over the undersides under a heap that reaches `top`.
float thick(vec3 p, float high, float top, float lod, bool fine) {
  // It boils up slowly, and leans with the wind.
  vec3 q = p - vec3(WIND.x, .7, WIND.y) * A.w;
  q.xz -= WIND * 40. * high;
  vec4 n = textureLod(N, q / 1900., max(lod - 3.9, 0.));
  float round_ = .62 * n.r + .27 * n.g + .11 * n.b;
  // Big bumps on the tops, small ones at the undersides.
  float over = top * (.72 + .5 * n.a) - high + (round_ - .56) * mix(.3, .72, smoothstep(0., .35, high));
  float small = .5;
  if (fine && over > -.12 && over < .2) {
    vec4 m = textureLod(N, q.yzx / 417. + .3, max(lod - 1.7, 0.));
    // Torn wisps low down, and firm bumps above.
    small = .6 * m.r + .3 * m.g + .1 * m.b;
    over += (mix(1. - small, small, smoothstep(.02, .2, high)) - .58) * mix(.42, .28, smoothstep(0., .2, high));
    vec4 l = textureLod(N, q.zxy / 97. + .7, max(lod + .4, 0.));
    over += (mix(1. - l.r, l.r, smoothstep(.1, .4, high)) * .65 + .35 * l.g - .54) * .1;
  }
  // The undersides hang a little lower here and there.
  return smoothstep(0., .035 + .05 * n.a, over) * smoothstep(0., .07, high - .16 * (1. - n.a) - .13 * (1. - round_) - .05 * (1. - small) + .13);
}
float height(vec3 p) { return (p.y + dot(p.xz, p.xz) / (2. * EARTH) - BASE) / THICK; }
// How far along d a height over the sea is.
float reach(vec3 d, float high) {
  return 2. * high / (d.y + sqrt(d.y * d.y + 2. * high * dot(d.xz, d.xz) / EARTH));
}
vec4 picture(vec3 d) {
  float c = dot(d, SUN), start = reach(d, BASE), end = min(reach(d, BASE + THICK * 1.05), 60000.);
  vec3 bright = vec3(texelFetch(Y, ivec2(0), 0).a, texelFetch(Y, ivec2(0, 1), 0).a, texelFetch(Y, ivec2(0, 2), 0).a), clear = air(d);
  // What the air in front of a cloud takes from it, in a metre, and all of the air.
  const vec3 LOST = vec3(.0000072, .0000135, .0000295) + .0000018;
  vec3 all = 1. - exp(-vec3(.103, .182, .325) / max(d.y, .02));

  // Ice far above, in threads that the wind there combs.
  float far = reach(d, 8200.);
  vec2 at = d.xz * far - WIND * 5. * A.w;
  at = mat2(.83, -.56, .56, .83) * at;
  float lod = max(log2(far / 26000.), 0.);
  vec2 bend = vec2(textureLod(N, vec3(at / 31000., .2), lod).a, textureLod(N, vec3(at / 31000., .7), lod).a) - .5;
  at += bend * vec2(5000., 2600.);
  float field = textureLod(N, vec3(at / 60000., .4), lod).a + .35 * textureLod(N, vec3(at / 23000., .1), lod).a;
  float thread = 0., part = .5;
  vec2 q = at / vec2(52000., 7000.);
  for (int i = 0; i < 5; i++) thread += part * textureLod(N, vec3(q, .13 + .17 * float(i)), lod).a, q = q * vec2(2.1, 2.2) + bend * .12 + .37, part *= .56;
  float ice = .55 * smoothstep(.62, .95, field) * smoothstep(.34, .80, thread) * smoothstep(.02, .12, d.y);
  vec3 dim = exp(-LOST * .7 * far);
  // Ice sends most of the light on, close to its old way.
  vec4 sum = vec4(0, 0, 0, 1);
  vec3 high_ = bright * 1.08 * (.55 * turning(c, .85) + .45 * turning(c, .25)) * 1.5 + vec3(.13, .18, .28);
  vec4 veil = vec4(high_ * ice * dim + clear * ice * min((1. - dim) / all, 1.), 1. - ice);

  // The heaps. Near ones are looked at every few metres, and the empty air between them in strides.
  float t = start, left = 1., depth = 0., weight = 0.;
  t += hash3(vec3(gl_FragCoord.xy, 7.)).x * .004 * t;
  vec3 light = vec3(0);
  bool in_ = false;
  // Light goes on through a cloud in ever wider turns, and each time loses less on its way (after Wrenninge).
  vec3 turns = vec3(mix(turning(c, .82), turning(c, -.2), .35), mix(turning(c, .5), turning(c, -.1), .4), .0796);
  for (int i = 0; i < 220 && t < end && left > .012; i++) {
    vec3 p = d * t;
    float high = height(p), wide = max(t * .0045, 9.), top = heap(p.xz, 0.);
    if (top < -.02 && high > top * .6 + .22 || top * 1.3 + .4 < high) {
      t += max(wide * 3., max(-top, 0.) * .55 * THICK);
      in_ = false;
      continue;
    }
    lod = log2(t * .0015);
    float here = thick(p, high, top, lod, true);
    if (here <= 0.) {
      t += wide * 1.6;
      in_ = false;
      continue;
    }
    // Back to where it began.
    if (!in_ && i > 0) {
      in_ = true;
      t -= wide * 1.1;
      continue;
    }
    // What stands between here and the sun.
    float before = 0., s = 0., step_ = 22.;
    for (int j = 0; j < 6; j++) {
      vec3 r = p + SUN * (s + .5 * step_);
      float up = height(r);
      if (up < 1.1) before += thick(r, up, heap(r.xz, 0.), lod + .4 * float(j), j < 2) * step_;
      s += step_;
      step_ *= 1.9;
    }
    before *= SOLID;
    vec3 got = bright * (turns.x * exp(-before) + .55 * turns.y * exp(-.28 * before) + .4 * turns.z * exp(-.09 * before));
    // The sky from above, and what the sea sends up.
    float deep = max(top - high, 0.);
    got += vec3(.19, .27, .42) * (.12 + .88 * clamp(high * 1.4, 0., 1.)) * exp(-1.4 * deep) + vec3(.05, .058, .064) * (1. - .6 * clamp(high * 2., 0., 1.));
    float gone = 1. - exp(-here * SOLID * wide);
    light += left * gone * got;
    depth += left * gone * t;
    weight += left * gone;
    left *= 1. - gone;
    t += wide;
  }
  if (weight > 0.) {
    dim = exp(-LOST * depth / weight);
    light = light * dim + clear * (1. - left) * min((1. - dim) / all, 1.);
  }
  // Far away all of it goes under in the haze.
  return vec4(light + left * veil.rgb, left * veil.a);
}

void main() {
  if (PART == 0) {
    vec3 u = vec3(U, K);
    o = vec4(bumps(u, 4.), bumps(u, 11.), bumps(u, 29.), 0);
    o.a = .5 * smooth_(u, 4.) + .27 * smooth_(u + .3, 9.) + .15 * smooth_(u + .6, 19.) + .08 * smooth_(u + .1, 41.);
  } else if (PART == 1) o = vec4(heaps(U), 0, 0, 1);
  else o = picture(toward(U));
}
