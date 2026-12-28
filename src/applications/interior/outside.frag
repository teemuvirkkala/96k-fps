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
uniform sampler2DArray C;        // surfaces, a layer each: stone, gravel and lichen (surface() below)
uniform float K;                 // the layer of ripples or of the surface to draw
#include outside.glsl
in vec3 P, N;
in vec2 U;
in vec4 L;
flat in int mat;
out vec4 o;
const float PI = 3.14159265;
// Of the sun or the moon, of the sky, and how bright all else is against the day. main() sets them.
vec3 SUNLIGHT, SKYLIGHT, DIM;
// Metres that a layer of ripples covers before it repeats.
const vec2 WIDE = vec2(37., 7.1);

// The sky without its clouds, as the sea mirrors it.
vec3 sky(vec3 d) {
  float s = max(dot(d, SUN), 0.), high = pow(max(d.y, 0.), .5);
  vec3 day = mix(vec3(.84, .95, 1.03), vec3(.05, .19, .56), high) + vec3(1., .78, .5) * (.2 * pow(s, 6.) + .5 * pow(s, 60.));
  vec3 night = mix(vec3(.014, .021, .038), vec3(.003, .006, .016), high) + vec3(.03, .037, .05) * (.35 * pow(s, 6.) + .7 * pow(s, 60.));
  return mix(day, night, F);
}
// The stars, one here and there in cells around the horizon and up from it.
vec3 stars(vec3 d) {
  vec2 at = vec2(atan(d.x, -d.z), asin(clamp(d.y, -1., 1.))) * 42., cell = floor(at), own = vec2(hash(cell + 3.1), hash(cell.yx + 7.7));
  float far = distance(at - cell, .2 + .6 * own), wide = max(length(fwidth(d)) * 42., .035), bright = hash(cell + 11.3);
  // One narrower than a pixel is dimmer instead.
  return mix(vec3(1., .82, .65), vec3(.7, .82, 1.), own.x) * step(.45, own.y) * pow(bright, 6.) * smoothstep(wide, 0., far) * min(.004 / (wide * wide), 1.)
    * (.8 + .2 * sin(E.w * (2. + 5. * own.x) + 40. * own.y));
}
vec3 clouds(vec3 d) {
  vec3 c = sky(d);
  float s = max(dot(d, SUN), 0.);
  vec3 glow = vec3(3., 2.6, 2.) * pow(s, 1500.) + vec3(1.2, 1., .7) * pow(s, 180.);
  c += (1. - F) * (vec3(90, 80, 64) * smoothstep(.99982, .99994, s) + glow);
  if (F > 0.) {
    // The moon with its seas.
    vec2 face = (d - SUN * s).xy * 60.;
    c += F * (vec3(2.6, 2.5, 2.2) * smoothstep(.99985, .99988, s) * (.45 + .75 * smoothstep(.3, .62, cloudy(face * 1.9 + 2.3, 4))) + glow * vec3(.03, .037, .05) + stars(d));
  }
  // Two decks: heaps of cloud that the wind drives in, and thin ice far above them.
  float over = max(d.y, 0.) + .07;
  vec2 at = d.xz / over, wind = E.w * vec2(.004, .011);
  float veil = cloudy(at * vec2(.5, 1.3) + 3. + wind * .3, 4);
  c = mix(c, (vec3(1.15, 1.12, 1.08) + vec3(1., .8, .5) * pow(s, 12.)) * DIM, smoothstep(.45, .85, veil) * .5);
  vec2 q = at * .85 + wind;
  q += .35 * vec2(noise(q * 1.7 + 4.), noise(q * 1.7 + 9.));
  float thick = cloudy(q, 6), toward = cloudy(q + SUN.xz / (SUN.y + .07) * .11, 5);
  float cover = smoothstep(.5, .66, thick), core = smoothstep(.54, .85, thick);
  // From behind, a cloud is bright where it is thin and dark in its middle.
  float lit = clamp(.62 + (thick - toward) * 2.6 - .55 * core, 0., 1.);
  vec3 heap = mix(vec3(.42, .49, .58), vec3(1.75, 1.7, 1.62), lit) + vec3(1.6, 1.25, .8) * pow(s, 14.) * (1. - core);
  c = mix(c, heap * DIM, cover);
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
// What the pier's four lamps (outside.rs) give at night to something at p that looks along n. With `eye`, the way there, it is
// what water as rough as that mirrors of them.
vec3 lamps(vec3 p, vec3 n, vec3 eye, float rough) {
  float sum = 0.;
  for (int i = 0; i < 4; i++) {
    float across_ = (float(i % 2) * 2. - 1.) * (PIER_HALF - .78), out_ = 10. + 18. * float(i);
    vec3 to = vec3(PIER_X + across_ * PIER_COS + out_ * PIER_SIN, PIER_DECK + 3.2, PIER_Z + across_ * PIER_SIN - out_ * PIER_COS) - p, l = normalize(to);
    float far = 1. / (dot(to, to) + .1);
    if (rough > 0.) {
      vec3 h = normalize(l + eye);
      vec2 off = -h.xz / h.y - n.xz;
      sum += far * exp(-.5 * dot(off, off) / rough) / (2. * PI * rough) * (.02 + .98 * pow(1. - max(dot(h, eye), 0.), 5.)) / (4. * max(eye.y, .04) * h.y * h.y * h.y * h.y);
    } else sum += far * max(dot(n, l), 0.);
  }
  return F * vec3(1.5, .92, .42) * min(sum, 1.);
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
  vec3 seen = mix(sky(d), vec3(.72, .77, .82) * DIM, .3 * smoothstep(.0, .5, d.y));
  seen = mix(seen, vec3(.05, .045, .04) * DIM, hidden);
  // What comes back up out of the water, and what the sun sends through a thin crest.
  float deep = P.z < -38. || far > 170. ? 9. : max(P.y - surface(P.xz), 0.);
  vec3 through = exp(-deep * vec3(.62, .2, .16) * 1.4);
  vec3 body = vec3(.009, .04, .049) * (1. - .7 * hidden) * 1.2 + through * vec3(.1, .11, .08);
  float behind = pow(max(dot(normalize(vec3(SUN.x, 0, SUN.z)), normalize(vec3(-v.x, 0, -v.z))), 0.), 3.);
  body += vec3(.012, .1, .085) * lit * (.25 + .75 * behind) * smoothstep(.25, 2.3, rise + 1.2 * r.z) * (.35 + .65 * smoothstep(.0, .3, length(slope)));
  vec3 c = mix(body * DIM, seen, mirror);
  if (F > 0.) c += lamps(P, vec3(slope.x, 0, slope.y) * -1., v, rough + .002) * (1. - hidden);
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
// Metres that a surface covers before it repeats.
const float STONE = 1.9, GRAVEL = 1.3, LICHEN = .9;
// Noise that repeats after `wide` cells, and the sum of `octaves` of it, each twice as fine.
float tiled(vec2 p, float wide) {
  vec2 i = floor(p), f = p - i;
  f *= f * (3. - 2. * f);
  vec4 c = mod(vec4(i, i + 1.), wide) + wide * 1.37;
  return mix(mix(hash(c.xy), hash(c.zy), f.x), mix(hash(c.xw), hash(c.zw), f.x), f.y);
}
float rough(vec2 u, float wide, int octaves, float keep) {
  float c = 0., a = 1., sum = 0.;
  for (int i = 0; i < octaves; i++) c += a * tiled(u * wide, wide), sum += a, a *= keep, wide *= 2.;
  return c / sum;
}
// Cells around u that repeat: how far the nearest one's middle is, how much further the next, and two numbers of its own.
vec4 cells(vec2 u, float wide) {
  vec2 p = u * wide, at = floor(p);
  vec4 best = vec4(9, 9, 0, 0);
  for (int i = 0; i < 9; i++) {
    vec2 c = at + vec2(i % 3, i / 3) - 1., own = mod(c, wide) + wide * 2.1, off = vec2(hash(own), hash(own.yx + 5.3));
    float d = distance(p, c + off);
    if (d < best.x) best = vec4(d, best.x, off);
    else best.y = min(best.y, d);
  }
  return vec4(best.x, best.y - best.x, best.zw);
}
// Where stone broke, it did along small planes: each cell is one, tilted its own way.
float chips(vec2 u, float wide) {
  vec4 c = cells(u, wide);
  float turn = c.z * 6.283;
  vec2 to = vec2(cos(turn), sin(turn));
  return .5 + .35 * (c.w - .5) + .22 * c.x * (tiled(u * wide * 2. + to, wide * 2.) - .5) - .18 * smoothstep(.12, 0., c.y);
}
// How high a surface is at u, in metres, and what its colour depends on.
vec2 relief(vec2 u, float layer) {
  if (layer < .5) {
    // Bent first, so that neither chips nor cracks are straight.
    vec2 q = u + .035 * (vec2(rough(u, 5., 4, .5), rough(u + .37, 5., 4, .5)) - .5);
    float lumps = rough(q, 4., 8, .56), ridge = 1. - abs(2. * rough(q + .61, 6., 6, .5) - 1.);
    vec4 split = cells(q + .012 * (rough(u, 24., 3, .5) - .5), 3.), fine = cells(q, 11.);
    float crack = smoothstep(.035, 0., split.y) * smoothstep(.42, .6, tiled(u * 5. + .5, 5.)) + .5 * smoothstep(.05, 0., fine.y) * smoothstep(.55, .7, tiled(u * 9., 9.));
    vec4 hole = cells(u, 46.);
    float pit = smoothstep(.3 * hole.w, .05, hole.x) * step(.45, hole.z) * smoothstep(.4, .65, rough(u + .2, 6., 3, .5));
    float high = .05 * lumps + .016 * ridge + .014 * chips(q, 9.) + .007 * chips(q + .3, 23.) - .012 * crack - .005 * pit;
    return vec2(high, clamp(crack + .8 * pit, 0., 1.));
  }
  if (layer < 1.5) {
    // Pebbles, with smaller ones where there is room.
    float high = 0., tone = .3 * rough(u, 32., 4, .6);
    for (int i = 0; i < 3; i++) {
      float wide = i > 1 ? 48. : i > 0 ? 25. : 12.;
      vec4 c = cells(u + .006 * (rough(u, 20., 3, .5) - .5) + .13 * float(i), wide);
      float round_ = sqrt(smoothstep(0., .42, c.y)) * (.35 + .5 * c.z) * step(.22 * float(2 - i), c.w) / wide * .75;
      if (round_ > high) high = round_, tone = .25 + .75 * c.w;
    }
    return vec2(high + .003 * rough(u, 40., 4, .6), tone);
  }
  // Lichen grows outwards from where it began, with a torn edge: 1 in its middle, below 0 beyond it.
  float torn = rough(u, 18., 6, .75) - .5, all = -1.;
  for (int i = 0; i < 2; i++) {
    float wide = i > 0 ? 13. : 5.;
    vec4 c = cells(u + .02 * torn + .41 * float(i), wide);
    all = max(all, 1. - (c.x + .9 * torn) / (.1 + .32 * c.z * c.z));
  }
  return vec2(all, rough(u + .3, 48., 4, .7));
}
// One texel of a surface: how it falls to the right and up, how high it is, and its colour's number.
vec4 texel(vec2 u, float layer) {
  vec2 here = relief(u, layer);
  if (layer > 1.5) return vec4(.5 + .5 * clamp(here.x, -1., 1.), here.y, cells(u, 19.).z, 1);
  const float e = 1. / 1024.;
  float wide = layer < .5 ? STONE : GRAVEL;
  vec2 fall = vec2(relief(u + vec2(e, 0), layer).x, relief(u + vec2(0, e), layer).x) - here.x;
  // The mineral grains of stone: dark mica, pale feldspar.
  float tone = here.y;
  if (layer < .5) {
    vec4 c = cells(u, 170.);
    tone = .5 + .22 * (rough(u + .7, 7., 7, .72) - .5) * 2. + .2 * (c.w - .5) * step(.5, c.z) - .28 * step(.9, c.z) - .42 * here.y;
  }
  return vec4(.5 + .5 * clamp(fall / (e * wide) / 1.6, -1., 1.), clamp(layer < .5 ? (here.x - .01) / .065 : here.x / .05, 0., 1.), clamp(tone, 0., 1.));
}
// The same surface from three sides at p, by which way n looks: how the ground there leans, how high it is, and the number of its colour.
void wrap(vec3 p, vec3 n, float layer, float wide, out vec3 lean, out vec2 what) {
  vec3 w = pow(abs(n), vec3(6));
  w /= w.x + w.y + w.z;
  vec4 x = texture(C, vec3(p.zy / wide, layer)), y = texture(C, vec3(p.xz / wide + .37, layer)), z = texture(C, vec3(p.xy / wide + .71, layer));
  // Whichever stands higher wins where two of them meet, as a smear would show.
  w *= .15 + vec3(x.z, y.z, z.z);
  w = max(w - .55 * max(w.x, max(w.y, w.z)), 0.);
  w /= w.x + w.y + w.z;
  vec2 a = x.xy * 2. - 1., b = y.xy * 2. - 1., c = z.xy * 2. - 1.;
  lean = 1.6 * (w.x * vec3(0, a.y, a.x) + w.y * vec3(b.x, 0, b.y) + w.z * vec3(c, 0));
  what = w.x * x.zw + w.y * y.zw + w.z * z.zw;
}
vec3 leant(vec3 n, vec3 lean, float by) { return normalize(n - by * (lean - n * dot(lean, n))); }
// Sun and sky on something dull.
vec3 dull(vec3 base, vec3 n, float lit, float sees) {
  // What is hidden from the sky still gets some light from the stone around it, in its own colour.
  return base / PI * (SUNLIGHT * lit * max(dot(n, SUN), 0.) + SKYLIGHT * (.55 + .45 * n.y) * (sees + base * (1. - sees) * .6) + SUNLIGHT * .05 * sees * (.5 - .5 * n.y) + (F > 0. ? lamps(P, n, n, 0.) : vec3(0)));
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
  vec3 p = P + L.xyx * vec3(31, 17, 23), n = normalize(N), lean, patch_;
  vec2 what, spot;
  wrap(p, n, 0., STONE, lean, what);
  wrap(p + 3., n, 2., LICHEN, patch_, spot);
  float over = P.y - (SEA_LEVEL), sees = open(P, n), lit = sunny(P + n * .015, 1.8), broad = solid(p * 1.3, 2);
  // Hollows are darker than what stands out, and stained.
  float hollow = smoothstep(.15, .6, what.x);
  vec3 kind = L.x < .6 ? mix(vec3(.25, .245, .24), vec3(.33, .315, .29), L.y) : L.x < .85 ? vec3(.19, .19, .195) : vec3(.35, .29, .23);
  vec3 base = kind * (.4 + 1.15 * what.y) * (.62 + .38 * hollow) * (.75 + .5 * broad) * (.45 + .55 * L.z);
  base = mix(base, base * vec3(1.15, .97, .78), .8 * smoothstep(.4, .56, solid(p * 2.3 + 11., 2)));
  // Lichen on what looks up, too high for the spray: pale crusts, and a yellow one.
  float up = smoothstep(0., .55, n.y) * smoothstep(3.5, 4.5, over + broad), grown = solid(p * 1.7 + 9., 2);
  float edge = max(fwidth(spot.x), .06), pale = smoothstep(-edge, edge, spot.x - .56 - .42 * smoothstep(.56, .36, grown)) * up * (.45 + .55 * spot.y);
  base = mix(base, mix(vec3(.22, .225, .185), vec3(.42, .42, .35), spot.y) * (.45 + .55 * hollow) * (.7 + .6 * what.y), .7 * pale);
  wrap(p + 7.7, n, 2., LICHEN * .8, patch_, spot);
  float yellow = smoothstep(-edge, edge, spot.x - .52 - .45 * smoothstep(.55, .42, solid(p * 1.9 + 21., 2))) * up * (.4 + .6 * spot.y);
  base = mix(base, mix(vec3(.24, .14, .025), vec3(.45, .31, .06), spot.y), .8 * yellow);
  // Wet below a ragged line, with a crust of salt where the spray dries. Weed near the water.
  float line = over + 1.1 * broad + .5 * what.x, wet = smoothstep(3.25, 2.85, line);
  base = mix(base, vec3(.5, .5, .48), .28 * smoothstep(.5, .75, what.y + .3 * broad) * smoothstep(2.9, 3.3, line) * smoothstep(4.3, 3.5, line));
  base = mix(base, mix(base * .34, vec3(.03, .045, .013) * (.4 + 1.2 * what.y), smoothstep(.36, .46, solid(p * 2.1, 2) + .15 * what.x) * smoothstep(2.6, 1.2, over)), wet);
  n = leant(n, lean, mix(1., .7, wet) * (1. - .2 * max(pale, yellow)));
  lit *= smoothstep(-.02, .12, dot(normalize(N), SUN));
  return washed(dull(base, n, lit, sees * (.5 + .5 * L.z) * (.55 + .45 * hollow)), n, v, over, what.x, wet, lit, sees);
}
vec3 land(vec3 v, float far) {
  vec3 n = normalize(N), lean;
  vec2 what;
  wrap(P, n, 1., GRAVEL, lean, what);
  float rocky = smoothstep(.3, .7, ground(U).y + .3 * (cloudy(U * 2.3, 3) - .45)), over = P.y - (SEA_LEVEL);
  float sees = open(P, n), lit = sunny(P, 2.5), hollow = smoothstep(0., .5, what.x);
  // Gravel between the rocks. Under the grass dead blades and soil, and where no tufts are drawn the grass itself.
  vec3 gravel = mix(vec3(.12, .115, .11), vec3(.36, .33, .29), what.y) * (.35 + .65 * hollow);
  float bald = smoothstep(50., 62., abs(P.x)), blades = noise(vec2(U.x * 34., U.y * 9. + 3. * noise(U * 5.)));
  vec3 soil = mix(mix(vec3(.075, .062, .03), vec3(.07, .1, .028), blades) * (.55 + .9 * what.y), mix(vec3(.045, .07, .018), vec3(.17, .165, .06), blades), bald);
  float wet = rocky * smoothstep(3.25, 2.85, over + .6 * what.x + 1.1 * noise(U * 1.3));
  vec3 base = mix(soil, gravel, rocky) * (1. - .6 * wet);
  n = leant(n, lean, mix(.5, 1., rocky));
  // Blades stand between it and the sun.
  return washed(dull(base, n, lit * mix(.35, 1., max(rocky, bald)), sees * mix(.45, 1., max(rocky, bald)) * mix(1., .4 + .6 * hollow, rocky)), n, v, over, what.x, wet, lit, sees);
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
    gloss = 1. - .9 * F;
  } else {
    base = vec3(.035, .04, .042);
    gloss = .4;
  }
  float nl = max(dot(n, SUN), 0.);
  vec3 c = base / PI * (SUNLIGHT * lit * nl + open * (SKYLIGHT * (.6 + .4 * n.y) + SUNLIGHT * vec3(.05, .06, .06) * (.5 - .5 * n.y)) + under * vec3(.1, .16, .18) * DIM * (.6 - .4 * n.y));
  if (F > 0.) c += base / PI * lamps(P, n, n, 0.) * open;
  vec3 h = normalize(SUN + v);
  float f = .04 + .96 * pow(1. - max(dot(n, v), 0.), 5.);
  c += gloss * (f * sky(reflect(-v, n)) * open * smoothstep(-.4, .3, reflect(-v, n).y) * .7 + SUNLIGHT * lit * pow(max(dot(n, h), 0.), 40.) * .25 * step(0., dot(N, SUN)));
  if (mat == MAT_LANTERN) c += mix(vec3(1.1, .8, .42), vec3(9., 5.6, 2.4), F);
  return c;
}

void main() {
  SUNLIGHT = mix(vec3(5.6, 4.9, 4.), vec3(.055, .07, .095), F);
  SKYLIGHT = mix(vec3(1.15, 1.45, 1.8), vec3(.012, .018, .033), F);
  DIM = mix(vec3(1), vec3(.012, .016, .024), F);
  if (PASS > 0) {
    if (PASS == 3) o = vec4(P.y - (SEA_LEVEL));
    return;
  }
  if (PART == 7) {
    o = texel(U, K);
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
