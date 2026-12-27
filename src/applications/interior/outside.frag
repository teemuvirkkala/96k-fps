#version 300 es
// See outside.vert for the PARTs. Light is in units of a sheet of paper in the sun, about: the
// eye takes the bright day outside and the dim room each by itself, as no single photograph can.
#define PART 0
precision highp float;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler2DShadow;
uniform sampler2D W;             // boards, as in interior.frag
uniform sampler2DArray R;        // ripples: slope to the right and to the house, height, and slope squared
uniform sampler2DShadow Z;       // the pier as the sun sees it
uniform float K;                 // the layer of ripples to draw
#include outside.glsl
in vec3 P, N;
in vec2 U;
flat in int mat;
out vec4 o;
const float PI = 3.14159265;
const vec3 SUNLIGHT = vec3(5.6, 4.9, 4.), SKYLIGHT = vec3(1.15, 1.45, 1.8);
// Metres that a layer of ripples covers before it repeats.
const vec2 WIDE = vec2(37., 7.1);

// The sky without its clouds, as the sea mirrors it.
vec3 sky(vec3 d) {
  float s = max(dot(d, SUN), 0.), high = pow(max(d.y, 0.), .5);
  return mix(vec3(.84, .95, 1.03), vec3(.05, .19, .56), high) + vec3(1., .78, .5) * (.2 * pow(s, 6.) + .5 * pow(s, 60.));
}
vec3 clouds(vec3 d) {
  vec3 c = sky(d);
  float s = max(dot(d, SUN), 0.);
  c += vec3(90, 80, 64) * smoothstep(.99982, .99994, s) + vec3(3., 2.6, 2.) * pow(s, 1500.) + vec3(1.2, 1., .7) * pow(s, 180.);
  // Two decks: heaps of cloud that the wind drives in, and thin ice far above them.
  float over = max(d.y, 0.) + .07;
  vec2 at = d.xz / over, wind = E.w * vec2(.004, .011);
  float veil = cloudy(at * vec2(.5, 1.3) + 3. + wind * .3, 4);
  c = mix(c, vec3(1.15, 1.12, 1.08) + vec3(1., .8, .5) * pow(s, 12.), smoothstep(.45, .85, veil) * .5);
  vec2 q = at * .85 + wind;
  q += .35 * vec2(noise(q * 1.7 + 4.), noise(q * 1.7 + 9.));
  float thick = cloudy(q, 6), toward = cloudy(q + SUN.xz / (SUN.y + .07) * .11, 5);
  float cover = smoothstep(.5, .66, thick), core = smoothstep(.54, .85, thick);
  // From behind, a cloud is bright where it is thin and dark in its middle.
  float lit = clamp(.62 + (thick - toward) * 2.6 - .55 * core, 0., 1.);
  vec3 heap = mix(vec3(.42, .49, .58), vec3(1.75, 1.7, 1.62), lit) + vec3(1.6, 1.25, .8) * pow(s, 14.) * (1. - core);
  c = mix(c, heap, cover);
  // Towards the horizon all of it fades into the haze.
  return mix(sky(vec3(d.x, max(d.y, .012), d.z)) * vec3(.98, .97, .96), c, smoothstep(-.005, .17, d.y));
}
vec3 haze(vec3 c, vec3 v, float far) {
  return mix(c, sky(normalize(vec3(v.x, .015, v.z))) * vec3(.92, .95, .97), 1. - exp(-far * .00022));
}

// How much of the sun gets past the pier. `soft`: how wide the edge is, in texels.
float sunny(vec3 p, float soft) {
  vec3 s = sunward(p);
  if (min(s.x, s.y) < .01 || max(s.x, s.y) > .99) return 1.;
  float lit = 0.;
  for (int i = 0; i < 8; i++) {
    float turn = float(i) * 2.4, r = soft * sqrt((float(i) + .5) / 8.);
    lit += texture(Z, vec3(s.xy + r * vec2(cos(turn) / 2048., sin(turn) / 2048.), s.z - .0009));
  }
  return lit / 8.;
}
vec3 bump(vec3 n, float high, float deep) {
  // A relief's normal without tangents, after Mikkelsen.
  vec3 x = dFdx(P), y = dFdy(P), a = cross(y, n), b = cross(n, x);
  float d = dot(x, a);
  return normalize(n - deep * sign(d) * (dFdx(high) * a + dFdy(high) * b) / max(abs(d), 1e-9));
}

// ---------------------------------------------------------------- the sea
mat2 turned(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }
// The ripples around q: slope, height and slope squared, of both layers.
vec4 ripples(vec2 q) {
  mat2 a = turned(.35), b = turned(-.5);
  // Shifted here and there, so that no repeat shows.
  q += 2.6 * vec2(noise(q * .11), noise(q * .11 + 5.));
  // Gusts roughen the sea in patches.
  float gust = .72 + .5 * smoothstep(.3, .7, cloudy(q * .013 + E.w * vec2(.01, -.03), 3));
  vec4 r = texture(R, vec3(a * q / WIDE.x, 0)), s = texture(R, vec3(b * q / WIDE.y, 1));
  return vec4((r.xy * a + s.xy * b) * gust, r.z + .3 * s.z, (r.w + s.w) * gust * gust);
}
// How much of the pier a ray from the water at p along d meets.
float met(vec3 p, vec3 d, float soft) {
  if (d.y < .02) return 0.;
  vec2 to = vec2(d.x * PIER_COS + d.z * PIER_SIN, d.x * PIER_SIN - d.z * PIER_COS), from = along(p.xz), at = from + to * (PIER_DECK - .3 - p.y) / d.y;
  float edge = .12 + soft * (PIER_DECK - p.y);
  float half_ = at.y > PIER_LONG ? PIER_HEAD : PIER_HALF, hit = smoothstep(edge, -edge, abs(at.x) - half_) * step(0., at.y) * smoothstep(edge, -edge, at.y - PIER_LONG - 2. * PIER_HEAD);
  // The piles on its way there.
  for (int i = -1; i < 2; i += 2) {
    float t = (float(i) * PIER_PILE - from.x) / (abs(to.x) < 1e-3 ? 1e-3 : to.x), y = from.y + to.y * t, off = abs(fract(y / PIER_BENT + .5) - .5) * PIER_BENT;
    float wide = .2 + soft * t;
    if (t > 0. && p.y + d.y * t < PIER_DECK && y > 3. && y < PIER_LONG + 1.) hit = max(hit, .2 / wide * smoothstep(wide * 1.6, wide * .4, off));
  }
  return hit;
}
vec3 sea(vec3 v, float far) {
  vec2 q = bent(U), dx = dFdx(q), dy = dFdy(q), slope = vec2(0);
  float crest = 0., after = 0., lost = .0035, rise = 0.;
  for (int i = 0; i < SWELLS; i++) {
    vec2 k = B[i].xy;
    float size = length(k), a = dot(k, q) + B[i].w, high = B[i].z;
    // A wave smaller than a pixel only makes the sea rougher.
    float keep = smoothstep(2.6, .9, abs(dot(k, dx)) + abs(dot(k, dy)));
    slope += k * high * cos(a) * keep;
    lost += .5 * size * size * high * high * (1. - keep);
    crest += size * high * sin(a) * keep;
    // What the crest was here a little while ago.
    after += size * high * sin(a + 1.5 * sqrt(9.81 * size)) * keep;
    rise += high * sin(a) * keep;
  }
  slope /= max(1. - SHARP * crest, .35);
  vec4 r = ripples(U);
  slope += r.xy;
  // What the mipmaps have averaged away.
  float rough = lost + max(r.w - dot(r.xy, r.xy), 0.), sigma = sqrt(rough);
  vec3 n = normalize(vec3(-slope.x, 1, -slope.y));
  float nv = max(dot(n, v), .02), lit = sunny(P, 16.);

  // The average mirror of a rough sea, after Bruneton, Neyret and Holzschuch.
  float mirror = .02 + .98 * pow(1. - nv, 5. * exp(-2.69 * sigma)) / (1. + 22.7 * pow(sigma, 1.5));
  vec3 d = reflect(-v, n);
  d = normalize(vec3(d.x, abs(d.y) + .35 * sigma, d.z));
  float hidden = met(P, d, .5 * sigma + .05);
  // Clouds hang over it all: some of the blue is grey.
  vec3 seen = mix(sky(d), vec3(.72, .77, .82), .3 * smoothstep(.0, .5, d.y));
  seen = mix(seen, vec3(.05, .045, .04), hidden);
  // What comes back up out of the water, and what the sun sends through a thin crest.
  float deep = P.z < -38. || far > 170. ? 9. : max(P.y - shore(P.xz).x, 0.);
  vec3 through = exp(-deep * vec3(.62, .2, .16) * 1.4);
  vec3 body = vec3(.009, .04, .049) * (1. - .7 * hidden) * 1.2 + through * vec3(.1, .11, .08);
  float behind = pow(max(dot(normalize(vec3(SUN.x, 0, SUN.z)), normalize(vec3(-v.x, 0, -v.z))), 0.), 3.);
  body += vec3(.012, .1, .085) * lit * (.25 + .75 * behind) * smoothstep(.25, 2.3, rise + 1.2 * r.z) * (.35 + .65 * smoothstep(.0, .3, length(slope)));
  vec3 c = mix(body, seen, mirror);
  // The sun on all the little slopes that a pixel holds.
  vec3 h = normalize(SUN + v);
  vec2 off = -h.xz / h.y - slope;
  float share = exp(-.5 * dot(off, off) / rough) / (2. * PI * rough), f = .02 + .98 * pow(1. - max(dot(h, v), 0.), 5.);
  c += SUNLIGHT * lit * min(share * f / (4. * max(v.y, .04) * h.y * h.y * h.y * h.y), 7.);

  // Foam: where a crest folds over, in streaks behind it, and against rocks and piles.
  vec2 at = U + .6 * r.xy;
  float lace = 1. - abs(2. * cloudy(at * .55 + E.w * .03, 4) - .94) * 2.2, fine = cloudy(at * 3.1 - E.w * .11, 4);
  float web = clamp(lace * .75 + fine * .7 - .12, 0., 1.);
  // Further off than its holes can be seen, foam is an even grey.
  web = mix(web, .46, smoothstep(.15, .9, max(length(dFdx(U)), length(dFdy(U)))));
  float gust = noise(U * .045 + E.w * .05);
  float white = smoothstep(.11, .2, crest + .2 * (gust - .5) + .04 * r.z) * smoothstep(.34, .62, web + .34 * smoothstep(.12, .23, crest));
  white = max(white, .62 * smoothstep(.05, .2, after + .22 * (gust - .5)) * smoothstep(.46, .85, web));
  float near_ = smoothstep(1.7, .1, deep + .5 * sin(E.w * .8 + U.x * .7 + 3. * fine));
  white = max(white, near_ * smoothstep(.75 - .6 * near_, 1.05 - .5 * near_, web + .15));
  vec2 pile = along(P.xz);
  if (pile.y > 3. && pile.y < PIER_LONG + 1.) {
    float ring = length(vec2(abs(pile.x) - PIER_PILE, (fract(pile.y / PIER_BENT + .5) - .5) * PIER_BENT));
    white = max(white, smoothstep(1.5, .3, ring + .7 * fine) * smoothstep(.25, .6, web + .2));
  }
  vec3 foam = .82 / PI * (SUNLIGHT * lit * max(dot(normalize(vec3(-slope.x * 1.4, 1, -slope.y * 1.4)), SUN), .12) + SKYLIGHT * 1.3) * (.75 + .4 * fine);
  return mix(c, foam, clamp(white, 0., 1.) * .93);
}

// ---------------------------------------------------------------- the shore
// Smooth noise in three dimensions, for stone that looks any way.
float solid(vec3 p, int octaves) {
  float c = 0., a = .5;
  for (int i = 0; i < octaves; i++) {
    float z = floor(p.z), f = p.z - z;
    c += a * mix(noise(p.xy + 17.3 * z), noise(p.xy + 17.3 * z + 17.3), f * f * (3. - 2. * f));
    p = vec3(SPIN * p.xy, p.z * 2.).yzx + 7.3;
    a *= .5;
  }
  return c;
}
vec3 land(vec3 v) {
  const vec2 e = vec2(.03, 0);
  vec2 here = shore(U);
  vec3 n = normalize(vec3(here.x - shore(U + e).x, e.x, here.x - shore(U + e.yx).x));
  // Nothing grows on a steep side.
  float rocky = smoothstep(.35, .65, max(here.y, smoothstep(.9, .7, n.y)) + .3 * (cloudy(U * 2.3, 3) - .45));
  vec3 g = P * 5., f = P * 27.;
  float grain = solid(g, 4), fine = solid(f, 2), over = P.y - (SEA_LEVEL);
  vec3 rock = mix(vec3(.13, .12, .11), vec3(.4, .38, .35), grain * .8 + .3 * fine);
  rock = mix(rock, vec3(.34, .3, .12), smoothstep(.5, .7, cloudy(U * 1.1 + 5., 4)) * smoothstep(3.6, 4.8, over) * .6);
  // Spray keeps the lower rocks wet, and weed grows on them.
  float wet = smoothstep(3.6, 2.2, over + 1.2 * grain);
  rock = mix(rock, mix(vec3(.03, .032, .028), vec3(.035, .05, .015), smoothstep(.45, .6, cloudy(U * 2.7, 3))), wet * .85);
  float blades = noise(vec2(U.x * 34., U.y * 9. + 3. * noise(U * 5.)));
  vec3 grass = mix(vec3(.055, .085, .022), vec3(.24, .23, .085), .55 * blades + .5 * cloudy(U * .7, 3) * grain * 1.8);
  vec3 base = mix(grass, rock, rocky);
  // Closer than the grid's points: the grain of the rock, and tufts.
  vec3 tilt = vec3(solid(g + vec3(.14, 0, 0), 4), solid(g + vec3(0, .14, 0), 4), solid(g + vec3(0, 0, .14), 4)) - grain;
  tilt = tilt * mix(1.2, 3.4, rocky) + (vec3(solid(f + vec3(.3, 0, 0), 2), solid(f + vec3(0, .3, 0), 2), solid(f + vec3(0, 0, .3), 2)) - fine) * mix(1.4, .6, rocky);
  n = normalize(n - tilt + n * dot(tilt, n));
  // Gaps between boulders get less of the sky.
  float open = mix(1., smoothstep(-.5, .55, here.x - .5 * (shore(U + vec2(.7, .3)).x + shore(U - vec2(.7, .3)).x) + .25), rocky);
  float lit = sunny(P, 5.) * smoothstep(-.02, .1, dot(n, SUN));
  vec3 c = base / PI * (SUNLIGHT * lit * max(dot(n, SUN), 0.) + SKYLIGHT * (.55 + .45 * n.y) * (.35 + .65 * open));
  // Grass lets light from behind through.
  c += (1. - rocky) * grass * vec3(1., 1.1, .4) * SUNLIGHT * lit * .07;
  vec3 h = normalize(SUN + v);
  // White water runs off them after each wave.
  float high = 0.;
  for (int i = 0; i < SWELLS; i++) high += B[i].z * (.5 + .5 * sin(dot(B[i].xy, bent(U)) + B[i].w + 1.1));
  float run = smoothstep(1.1, -.6, over - high + .8 * grain) * smoothstep(.62, .4, abs(cloudy(vec2(U * 3.3) + vec2(0, over * .8 + E.w * .5), 4) - .47) * 5.);
  c = mix(c, .8 / PI * (SUNLIGHT * lit * .5 + SKYLIGHT * 1.2), run * .85);
  c += (1. - run) * rocky * wet * (SUNLIGHT * lit * pow(max(dot(n, h), 0.), 90.) * .7 + sky(reflect(-v, n)) * (.03 + .5 * pow(1. - max(dot(n, v), 0.), 5.)) * open);
  return c;
}

// ---------------------------------------------------------------- the pier
vec3 pier(vec3 v, float far) {
  vec3 n = normalize(N);
  // Its own metres: across, up from the deck and out to sea.
  vec2 on = along(P.xz);
  vec3 p = vec3(on.x, P.y - (PIER_DECK), on.y), m = vec3(n.x * PIER_COS + n.z * PIER_SIN, n.y, n.x * PIER_SIN - n.z * PIER_COS), way = abs(m);
  bool head = p.z > PIER_LONG;
  float half_ = head ? PIER_HEAD : PIER_HALF;
  // Under the deck only what the water sends up arrives.
  float under = smoothstep(.0, -.5, p.y) * smoothstep(.7, -.2, abs(p.x) - half_), open = 1. - .72 * under, lit = sunny(P + n * .05, 1.6), gloss = .12;
  vec3 base;
  if (mat == MAT_DECK || mat == MAT_TIMBER || mat == MAT_PILE) {
    // Along the grain, then across it.
    vec2 g = mat == MAT_PILE ? vec2(p.y, atan(m.z, m.x) * .2 + p.z) : way.x > .6 ? p.zy : way.y > .6 ? p.zx : p.xy;
    float own = .5, gap = 0.;
    if (mat == MAT_DECK && way.y > .6) {
      const float BOARD = .19;
      float board = floor(p.z / BOARD), f = fract(p.z / BOARD), w = fwidth(p.z) / BOARD;
      own = mix(hash(vec2(board, 3.)), .5, smoothstep(.3, 1.2, w));
      gap = mix(smoothstep(.45 - .5 * w, .47 + .5 * w, abs(f - .5)), .08, smoothstep(.3, 1.2, w));
      g = vec2(p.x + 5. * own, p.z);
      n = bump(n, .012 * own + .01 * smoothstep(.5, .35, abs(f - .5)), 1. - smoothstep(.1, .5, w));
    }
    vec4 wood = texture(W, vec2(g.x * .5, g.y / 1.12));
    float dark = dot(wood.rgb * wood.rgb, vec3(.4, .4, .2));
    // Salt and sun turn timber grey.
    base = mix(vec3(.17, .15, .13), vec3(.5, .47, .425), smoothstep(.05, .3, dark)) * (.72 + .5 * own) * (.85 + .3 * noise(g * vec2(.8, 7.)));
    base *= 1. - .9 * gap;
    n = bump(n, wood.a * .004, 1. - smoothstep(10., 40., far));
    // Where the waves reach, piles are wet, and shells and weed grow on them.
    float wash = P.y - (SEA_LEVEL) + .5 * noise(vec2(p.z * 3., g.y * 9.));
    vec3 grown = mix(vec3(.028, .034, .022), vec3(.17, .165, .145), smoothstep(.55, .75, noise(g * vec2(17., 21.))) * smoothstep(-1.5, .6, wash));
    float wet = smoothstep(2.4, 1.3, wash);
    base = mix(base, grown, wet);
    gloss += .5 * wet;
  } else if (mat == MAT_LANTERN) {
    base = vec3(.25, .3, .32);
    gloss = 1.;
  } else {
    base = vec3(.035, .04, .042);
    gloss = .4;
  }
  float nl = max(dot(n, SUN), 0.);
  vec3 c = base / PI * (SUNLIGHT * lit * nl + open * (SKYLIGHT * (.6 + .4 * n.y) + SUNLIGHT * vec3(.05, .06, .06) * (.5 - .5 * n.y)) + under * vec3(.1, .16, .18) * (.6 - .4 * n.y));
  vec3 h = normalize(SUN + v);
  float f = .04 + .96 * pow(1. - max(dot(n, v), 0.), 5.);
  c += gloss * (f * sky(reflect(-v, n)) * open * smoothstep(-.4, .3, reflect(-v, n).y) * .7 + SUNLIGHT * lit * pow(max(dot(n, h), 0.), 40.) * .25 * step(0., dot(N, SUN)));
  if (mat == MAT_LANTERN) c += vec3(1.1, .8, .42);
  return c;
}

void main() {
  if (PART == 4) return;
  if (PART == 5) {
    // Waves that fit the layer a whole number of times, sharp like the wind's. The sum of the squares lets
    // the mipmaps say how rough the sea is where they average it (after Olano and Baker).
    o = vec4(0);
    float wide = K < .5 ? WIDE.x : WIDE.y, most = K < .5 ? 13. : 26., steep = K < .5 ? .07 : .115;
    for (int i = 0; i < 22; i++) {
      float x = float(i), turn = (hash(vec2(x, K + 2.)) - .5) * (2.2 + 1.2 * x / 22.);
      vec2 k = round(vec2(sin(turn), cos(turn)) * 3. * pow(most / 3., (x + .5) / 22.));
      float size = 2. * PI * length(k) / wide, a = 2. * PI * (dot(k, U) + hash(vec2(x, K + 7.))) - sqrt(9.81 * size) * E.w, e = exp(sin(a) - 1.);
      o.xy += normalize(k) * steep * cos(a) * e;
      o.z += (e - .47) * steep / size * 6.;
    }
    o.w = dot(o.xy, o.xy);
    return;
  }
  vec3 to = E.xyz - P, v = normalize(to), c;
  float far = length(to);
  if (PART == 0) c = clouds(normalize(P));
  else {
    c = PART == 1 ? sea(v, far) : PART == 2 ? land(v) : pier(v, far);
    c = haze(c, -v, far);
  }
  // Squeezed as in interior.frag.
  c *= 1.8;
  o = vec4(c / (1. + max(c.r, max(c.g, c.b))), 1);
}
