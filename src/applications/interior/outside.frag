#version 300 es
// See outside.vert for each PART and PASS. Light is in units of a sheet of paper in the sun, about: the
// eye takes the bright day outside and the dim room each by itself, as no single photograph can.
#define PART 0
#define PASS 0
precision highp float;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler2DShadow;
uniform sampler2D W;             // boards, as in interior.frag
uniform sampler2DArray R;        // ripples: slope to the right and to the house, height, and slope squared
uniform float K;                 // the layer of ripples to draw
#include outside.glsl
in vec3 P, N;
in vec2 U;
in vec4 L;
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

// How much of the sun gets past the pier and the rocks. `soft`: how wide the edge is, in texels.
float sunny(vec3 p, float soft) {
  vec3 z = on_pier(p), s = on_shore(p);
  float lit = 0.;
  for (int i = 0; i < 8; i++) {
    float turn = float(i) * 2.4, r = soft * sqrt((float(i) + .5) / 8.);
    vec2 off = r * vec2(cos(turn), sin(turn));
    // Outside of either picture nothing is in the way.
    lit += texture(Z, vec3(z.xy + off / 2048., z.z - .0009)) * texture(S, vec3(s.xy + off / vec2(textureSize(S, 0)), s.z - .0007));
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
// The height of rock or ground at a place.
float surface(vec2 p) {
  vec2 at = above(p);
  return mix(ground(p).x, textureLod(H, at, 1.).x + SEA_LEVEL, within(at));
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
  float deep = P.z < -38. || far > 170. ? 9. : max(P.y - surface(P.xz), 0.);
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
// How n leans where the noise around p is uneven: `big` for its lumps and `small` for its grain.
vec3 uneven(vec3 n, vec3 p, float grain, float fine, float big, float small) {
  vec3 g = p * 5., f = p * 27., t = (vec3(solid(g + vec3(.14, 0, 0), 4), solid(g + vec3(0, .14, 0), 4), solid(g + vec3(0, 0, .14), 4)) - grain) * big;
  if (small > .02) t += (vec3(solid(f + vec3(.3, 0, 0), 2), solid(f + vec3(0, .3, 0), 2), solid(f + vec3(0, 0, .3), 2)) - fine) * small;
  return normalize(n - t + n * dot(t, n));
}
// Sun and sky on something dull.
vec3 dull(vec3 base, vec3 n, float lit, float sees) {
  // What is hidden from the sky still gets some light from the stone around it, in its own colour.
  return base / PI * (SUNLIGHT * lit * max(dot(n, SUN), 0.) + SKYLIGHT * (.55 + .45 * n.y) * (sees + base * (1. - sees) * .6) + SUNLIGHT * .05 * sees * (.5 - .5 * n.y));
}
// White water that runs off after each wave, and the shine of what it leaves wet.
vec3 washed(vec3 c, vec3 n, vec3 v, float over, float grain, float wet, float lit, float sees) {
  float high = 0.;
  for (int i = 0; i < SWELLS; i++) high += B[i].z * (.5 + .5 * sin(dot(B[i].xy, bent(P.xz)) + B[i].w + 1.1));
  float run = smoothstep(1.1, -.6, over - high + .8 * grain) * smoothstep(.62, .4, abs(cloudy(P.xz * 3.3 + vec2(0, over * .8 + E.w * .5), 4) - .47) * 5.);
  c = mix(c, .8 / PI * (SUNLIGHT * lit * .5 + SKYLIGHT * 1.2 * (.3 + .7 * sees)), run * .85);
  vec3 h = normalize(SUN + v);
  return c + (1. - run) * wet * (SUNLIGHT * lit * pow(max(dot(n, h), 0.), 90.) * .7 + sky(reflect(-v, n)) * (.03 + .5 * pow(1. - max(dot(n, v), 0.), 5.)) * sees);
}
vec3 stone(vec3 v, float far) {
  // Every rock is of its own piece.
  vec3 p = P + L.xyx * vec3(31, 17, 23), n = normalize(N);
  float grain = solid(p * 5., 4), fine = solid(p * 27., 2), over = P.y - (SEA_LEVEL), sees = open(P, n), lit = sunny(P + n * .015, 1.8);
  vec3 kind = L.x < .6 ? mix(vec3(.25, .245, .24), vec3(.33, .315, .29), L.y) : L.x < .85 ? vec3(.19, .19, .195) : vec3(.35, .29, .23);
  vec3 base = kind * (.55 + .62 * grain + .28 * fine) * (.45 + .55 * L.z);
  // Lichen on what looks up, too high for the spray: pale rings, and a yellow one.
  float up = smoothstep(.1, .6, n.y) * smoothstep(3.4, 4.6, over + grain), spots = solid(p * 2.6 + 9., 4), rings = solid(p * 9. + 4., 3);
  base = mix(base, vec3(.42, .43, .37), .6 * up * smoothstep(.5, .56, spots) * smoothstep(.36, .5, rings));
  base = mix(base, vec3(.42, .29, .05), .65 * up * smoothstep(.55, .6, solid(p * 3.7 + 21., 4)) * smoothstep(.4, .5, rings));
  float wet = smoothstep(3.5, 2.1, over + 1.3 * grain);
  base = mix(base, mix(base * .32, vec3(.03, .043, .013), smoothstep(.47, .6, solid(p * 2.1, 3)) * smoothstep(2.6, 1., over)), wet);
  n = uneven(n, p, grain, fine, 1.5 * smoothstep(70., 25., far), .7 * smoothstep(22., 7., far));
  lit *= smoothstep(-.02, .12, dot(normalize(N), SUN));
  return washed(dull(base, n, lit, sees * (.5 + .5 * L.z)), n, v, over, grain, wet, lit, sees);
}
vec3 land(vec3 v, float far) {
  vec3 n = normalize(N);
  float rocky = smoothstep(.3, .7, ground(U).y + .3 * (cloudy(U * 2.3, 3) - .45)), over = P.y - (SEA_LEVEL);
  float grain = solid(P * 5., 4), fine = solid(P * 27., 2), sees = open(P, n), lit = sunny(P, 2.5);
  // Gravel between the rocks. Under the grass dead blades and soil, and where no tufts are drawn the grass itself.
  vec3 gravel = vec3(.21, .195, .175) * (.45 + .7 * grain + .5 * fine);
  float bald = smoothstep(50., 62., abs(P.x)), blades = noise(vec2(U.x * 34., U.y * 9. + 3. * noise(U * 5.)));
  vec3 soil = mix(mix(vec3(.075, .062, .03), vec3(.07, .1, .028), blades) * (.5 + 1.1 * fine), mix(vec3(.045, .07, .018), vec3(.17, .165, .06), blades), bald);
  float wet = rocky * smoothstep(3.5, 2.1, over + 1.3 * grain);
  vec3 base = mix(soil, gravel, rocky) * (1. - .6 * wet);
  n = uneven(n, P, grain, fine, 2. * smoothstep(60., 20., far), .9 * smoothstep(22., 7., far));
  // Blades stand between it and the sun.
  return washed(dull(base, n, lit * mix(.35, 1., max(rocky, bald)), sees * mix(.45, 1., max(rocky, bald))), n, v, over, grain, wet, lit, sees);
}
vec3 grass(vec3 v) {
  float t = L.x, lit = L.w, sees = U.y * mix(.18, 1., t * (2. - t));
  vec3 n = normalize(N);
  if (dot(n, v) < 0.) n = -n;
  vec3 green = mix(vec3(.035, .075, .014), vec3(.1, .15, .03), L.y), straw = mix(vec3(.2, .15, .06), vec3(.4, .34, .18), L.y);
  // Blades dry out from their tips.
  vec3 base = mix(green, straw, smoothstep(.35, .75, L.z + .35 * t * t)) * (.75 + .5 * t);
  // A blade is thin: with the sun behind it, it glows, greener and warmer.
  float front = max(dot(n, SUN), 0.), through = max(-dot(n, SUN), 0.);
  vec3 c = base / PI * (SUNLIGHT * lit * mix(.25, 1., t) * (front + through * vec3(1.05, 1.15, .45)) + SKYLIGHT * (.6 + .4 * abs(n.y)) * sees);
  vec3 h = normalize(SUN + v);
  return c + (SUNLIGHT * lit * .05 * pow(max(dot(n, h), 0.), 24.) + .05 * sky(reflect(-v, n)) * pow(1. - max(dot(n, v), 0.), 3.)) * sees * step(L.z, .6);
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
  if (PASS > 0) {
    if (PASS == 3) o = vec4(P.y - (SEA_LEVEL));
    return;
  }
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
    c = PART == 1 ? sea(v, far) : PART == 2 ? land(v, far) : PART == 3 ? pier(v, far) : PART == 4 ? stone(v, far) : grass(v);
    c = haze(c, -v, far);
  }
  // Squeezed as in interior.frag.
  c *= 1.8;
  o = vec4(c / (1. + max(c.r, max(c.g, c.b))), 1);
}
