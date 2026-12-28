#version 300 es
// See outside.vert for each PART and PASS. Light is in units of a sheet of paper in the sun, about: the
// eye takes the bright day outside and the dim room each by itself, as no single photograph can.
#define PART 0
#define PASS 0
precision highp float;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler2DShadow;
uniform sampler2DArray R;        // ripples: slope to the right and to the house, height, and slope squared
uniform sampler2DArray C;        // surfaces, a layer each: stone, gravel, lichen, timber and foam (relief() below)
uniform highp sampler2D M;       // a chart for the sea: how high rock and ground stand over it, how much sun reaches it, how close land is, and how much of the sky it sees
uniform highp sampler2D Q;       // the water: how what the piles stir up falls to the right and outwards, foam, and bubbles below. In pass 5: foam, how high that is, how fast it rises, and bubbles
uniform float K;                 // the layer of ripples or of the surface to draw, or the seconds that the foam moves on
#include outside.glsl
#include clouds.glsl
uniform highp sampler3D W;       // round bumps in three sizes, and smooth noise in a (clouds.frag)
uniform sampler2D I, J;          // the older and the newer picture of the clouds: their light, and in a what they let through
uniform vec4 EV;                 // as in interior.frag
in vec3 P, N;
in vec4 U, L, D;
flat in int mat;
layout(location=0) out vec4 o;
layout(location=1) out vec4 shown;  // of pass 5: Q as the sea reads it
const float PI = 3.14159265;
// The light of the sun and that of the sky, which both follow the weather (main).
vec3 SUNSHINE, SKYLIGHT;
// How much of the latter reaches what looks along n. The sky is brightest around the sun, so what looks away from it is dark. A pall of rain is brightest straight up.
float skyward(vec3 n) { return mix(.46 + .34 * n.y + .24 * dot(n.xz, SUN.xz), .5 + .5 * n.y, RAIN.x); }
// dim() in outside.glsl.
vec3 DIM;
// Metres that a layer of ripples covers before it repeats.
const vec2 WIDE = vec2(37., 7.1);

// The clouds along d, where the wind has carried them since each picture was taken. lod: how blurred.
vec4 drifting(sampler2D clouds, vec3 d, float since, float lod) {
  float up = max(d.y, 0.);
  d.xz -= WIND * since * (up + .02) / (BASE + .35 * THICK);
  return textureLod(clouds, spot(normalize(vec3(d.x, up, d.z))), lod);
}
// The sky without its clouds, or the pall of rain without its undersides, for what mirrors it dimly.
vec3 bare(vec3 d) { return mix(air(d), overcast(d), RAIN.x) + flashed(d); }
// The clouds that rain falls from: one grey sheet, darker where it hangs low, with torn scud below it that runs before the wind.
vec3 pall(vec3 d) {
  float up = max(d.y, 0.) + .07, lod = max(log2(.0025 / (up * up)), 0.);
  vec2 at = d.xz / up * 420. - WIND * 1.8 * E.w;
  float broad = textureLod(W, vec3(at / 5200., .3), lod).a, folds = textureLod(W, vec3(at / 1700. + .3 * broad, .7), lod + 1.6).a, scud = textureLod(W, vec3((at - WIND * 2.5 * E.w) / 900. + .2 * folds, .1), lod + 2.5).a;
  float dark = 1.7 * (broad - .48) + 1.1 * (folds - .48) - .45 * smoothstep(.44, .8, scud);
  return overcast(d) * (1. + dark * smoothstep(0., .22, d.y));
}
// The sky with its clouds, but without the sun itself. a: how much of what is behind the clouds shows.
vec4 heavens(vec3 d, float lod) {
  vec4 c = mix(drifting(I, d, A.x, lod), drifting(J, d, A.y, lod), A.z);
  c.rgb += air(d) * c.a;
  return RAIN.x > 0. ? mix(c, vec4(pall(d), 0), RAIN.x) : c;
}
// The lightning itself, far out at sea: a jagged line from the clouds down to the horizon, with branches that run out on the way.
float jag(float h, float own) { float i = floor(h); return mix(hash(vec2(i, own)), hash(vec2(i + 1., own)), h - i) - .5; }
float jagged(float h, float own) { return .11 * jag(h * 9., own) + .045 * jag(h * 27., own + 1.) + .02 * jag(h * 71., own + 2.) + .008 * jag(h * 190., own + 3.); }
vec3 stroke(vec3 d) {
  float wide = max(length(fwidth(d)), .0008), ahead = max(dot(d.xz, struck()), 1e-3), h = d.y / ahead, own = 13. * STRIKE.z;
  float aside = dot(d.xz, vec2(-struck().y, struck().x)) / ahead - jagged(h, own), sum = 0.;
  for (int i = 0; i < 6; i++) {
    float a = hash(vec2(own, i)), b = hash(vec2(i, own + 5.)), from = .1 + .26 * a, down = from - h, long_ = .05 + .13 * b;
    // The first one is the stroke itself.
    if (i == 0) down = h, long_ = 1.;
    float off = i == 0 ? aside : aside - (a > .5 ? 1. : -1.) * (.35 + .9 * b) * down - .8 * (jagged(h * 1.3, own + 9. * float(i)) - jagged(from * 1.3, own + 9. * float(i)));
    float size = i == 0 ? 1. : .4 * smoothstep(long_, 0., down), there = step(0., down) * step(down, long_);
    sum += there * size * (30. * smoothstep(1.6 * wide, .3 * wide, abs(off)) + 1.5e-4 / (off * off + 1.5e-4));
  }
  return step(1e-2, dot(d.xz, struck())) * smoothstep(.5, .36, h) * min(sum, 40.) * vec3(.8, .86, 1.) / DIM;
}
// The stars, one here and there in cells around the horizon and up from it.
vec3 stars(vec3 d) {
  vec2 at = vec2(atan(d.x, -d.z), asin(clamp(d.y, -1., 1.))) * 42., cell = floor(at), own = vec2(hash(cell + 3.1), hash(cell.yx + 7.7));
  float far = distance(at - cell, .2 + .6 * own), wide = max(length(fwidth(d)) * 42., .035), bright = hash(cell + 11.3);
  // One narrower than a pixel is dimmer instead. The haze at the horizon hides them.
  return mix(vec3(1., .82, .65), vec3(.7, .82, 1.), own.x) * step(.45, own.y) * pow(bright, 6.) * smoothstep(wide, 0., far) * min(.004 / (wide * wide), 1.)
    * smoothstep(.03, .2, d.y) * (.8 + .2 * sin(E.w * (2. + 5. * own.x) + 40. * own.y));
}
// The air between, which takes light away and adds its own. Spray from the surf makes it thicker than up in the sky, and rain
// so much that one sees no farther than a kilometre or two.
vec3 haze(vec3 c, float far) { return mix(c, D.rgb, 1. - exp(-far * mix(vec3(.00015, .00017, .0002), vec3(.0027), RAIN.y))); }

// How much of the sun gets past what stands in `shade` to z, which is a place there. `soft`: how wide the edge is, in texels.
float past(sampler2DShadow shade, vec3 z, float soft) {
  vec2 texel = soft / vec2(textureSize(shade, 0)), a = texel * vec2(.68, .28), b = texel * vec2(-.28, .68);
  return .25 * (texture(shade, vec3(z.xy + a, z.z)) + texture(shade, vec3(z.xy - a, z.z)) + texture(shade, vec3(z.xy + b, z.z)) + texture(shade, vec3(z.xy - b, z.z)));
}
// On the shore, where the pier is in the same picture, and on the pier.
float ashore(vec3 p, float soft) { return past(S, on_shore(p) - vec3(0, 0, .0007), soft); }
float aboard(vec3 p, float soft) { return past(Z, on_pier(p) - vec3(0, 0, .0009), soft); }
// How much of it gets past both. `soft`: how wide the edge is, in texels.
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
// What the pier's four lamps (outside.rs) give at night to something at p that looks along n. With `rough`, it is
// what water as rough as that mirrors of them into the eye.
vec3 lamps(vec3 p, vec3 n, vec3 eye, float rough) {
  float sum = 0.;
  if (F == 0.) return vec3(0);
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
  return F * vec3(1.2, .66, .26) * min(sum, 1.) / DIM;
}
vec3 bump(vec3 n, float high, float deep) {
  // A relief's normal without tangents, after Mikkelsen.
  vec3 x = dFdx(P), y = dFdy(P), a = cross(y, n), b = cross(n, x);
  float d = dot(x, a);
  return normalize(n - deep * sign(d) * (dFdx(high) * a + dFdy(high) * b) / max(abs(d), 1e-9));
}

// How still water at p falls away in the rings that drops make in it, each in a cell so many metres `wide`.
vec2 rings(vec2 p, float wide) {
  vec2 sum = vec2(0);
  for (int i = 0; i < 3; i++) {
    vec2 q = p / wide + float(i) * vec2(.37, .71), cell = floor(q);
    float t = E.w * 1.9 + 7. * hash(cell + 17. * float(i)), age = fract(t), turn = mod(floor(t), 911.);
    vec2 off = q - cell - .32 - .36 * vec2(hash(cell + turn), hash(cell.yx + turn + 3.));
    float r = length(off), w = (r - .3 * age) * 40.;
    sum += off / (r + .02) * cos(w) * exp(-.12 * w * w) * (1. - age) * (1. - age);
  }
  return sum;
}

// ---------------------------------------------------------------- the sea
mat2 turned(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }
// The ripples around q, by how hard the wind blows: slope, height and slope squared, of both layers. The small one lies there twice, in two
// sizes that take turns, or its repeat would show.
vec4 ripples(vec2 q, float gust) {
  mat2 a = turned(.35), b = turned(-.5), c = turned(-.11);
  vec4 r = texture(R, vec3(a * q / WIDE.x, 0)), s = texture(R, vec3(b * q / WIDE.y, 1)), t = texture(R, vec3(c * q / (WIDE.y * 2.3), 1));
  s.xy *= b, t.xy *= c;
  s = mix(t, s, .3 + .7 * smoothstep(.2, .8, r.z * .4 + gust));
  float all = .55 + .75 * gust;
  return vec4((r.xy * a + s.xy) * all, r.z + .3 * s.z, (r.w + s.w) * all * all);
}
// How much of the pier a ray from the water at p along d meets.
float met(vec3 p, vec3 d, float soft) {
  if (d.y < .02) return 0.;
  vec2 to = vec2(d.x * PIER_COS + d.z * PIER_SIN, d.x * PIER_SIN - d.z * PIER_COS), from = along(p.xz);
  // The further a ray goes before it is as high as the deck, the wider it has spread, and the less of it the deck stops.
  float way = (PIER_DECK - .3 - p.y) / d.y, edge = .12 + soft * way;
  vec2 at = from + to * way;
  float half_ = at.y > PIER_LONG ? PIER_HEAD : PIER_HALF, hit = smoothstep(edge, -edge, abs(at.x) - half_) * step(0., at.y) * smoothstep(edge, -edge, at.y - PIER_LONG - 2. * PIER_HEAD) * min(1., half_ / edge);
  // The piles on its way there.
  for (int i = -1; i < 2; i += 2) {
    float t = (float(i) * PIER_PILE - from.x) / (abs(to.x) < 1e-3 ? 1e-3 : to.x), y = from.y + to.y * t, off = abs(fract(y / PIER_BENT + .5) - .5) * PIER_BENT;
    float wide = .2 + soft * t;
    if (t > 0. && p.y + d.y * t < PIER_DECK && y > 3. && y < PIER_LONG + 1.) hit = max(hit, .2 / wide * smoothstep(wide * 1.6, wide * .4, off));
  }
  // A ray that is nearly level meets the next wave first.
  return hit * smoothstep(.02, .25, d.y);
}
// The height of rock or ground at a place.
float surface(vec2 p) {
  vec2 at = above(p);
  return mix(ground(p).x, textureLod(H, at, 1.).x + SEA_LEVEL, within(at));
}
// The chart of the sea, for one texel. Nothing of it moves, so it is drawn once.
vec4 chart(vec2 at) {
  vec3 p = vec3(at.x * STIRRED - 40., SEA_LEVEL, -at.y * STIRRED - 8.);
  float land_ = 0.;
  for (int i = 0; i < 32; i++) {
    float turn = float(i) * 2.4, r = 7. * sqrt((float(i) + .5) / 32.);
    land_ += smoothstep(-3.4, -.6, surface(p.xz + r * vec2(cos(turn), sin(turn))) - (SEA_LEVEL)) / 32.;
  }
  return vec4(surface(p.xz) - (SEA_LEVEL), sunny(p, 14.), land_, airy(p, vec3(0, 1, 0)));
}
// Foam and small waves, one step on. N is how fast the swell moves the water here, and P where it has carried it.
void stir() {
  const float e = 1. / float(STIRRED_SIDE), wide = STIRRED * e;
  vec2 at = gl_FragCoord.xy * e, calm = vec2(at.x * STIRRED - 40., -at.y * STIRRED - 8.);
  vec4 here = textureLod(Q, at, 0.), a = textureLod(Q, at - vec2(e, 0), 0.), b = textureLod(Q, at + vec2(e, 0), 0.), c = textureLod(Q, at - vec2(0, e), 0.), d = textureLod(Q, at + vec2(0, e), 0.);
  float land_ = texture(M, spread(P.xz)).r, deep = P.y - (SEA_LEVEL) - land_, edge = within(at);

  // Small waves run over the swell and die down. Water that streams past a pile rises before it and sinks behind it, which starts them.
  float high = here.g, rise = here.b;
  vec2 pier = along(P.xz), leg = pier.y > 2. ? piled(pier) : vec2(9), flow = vec2(N.x * PIER_COS + N.z * PIER_SIN, N.x * PIER_SIN - N.z * PIER_COS);
  float r = length(leg), speed = length(flow);
  rise += K * (3.2 / (wide * wide) * (a.g + b.g + c.g + d.g - 4. * high) - 3. * exp(-9. * r * r) * dot(leg, flow));
  rise *= exp(-1.1 * K);
  // Rocks throw the swell back too, as it rises at them.
  rise += K * 1.2 * exp(-6. * deep * deep) * N.y;
  high = (high + K * rise) * edge * smoothstep(-.7, 0., deep) * (1. - .25 * K);

  // Foam drifts with the wind, gathers in lines along it where the water sinks between two rolls, and is torn by eddies.
  vec4 eddy = texture(W, vec3(calm * .043, E.w * .017)) - .5, small = texture(W, vec3(calm * .19 + .3, E.w * .06 + .5)) - .5;
  vec2 side = vec2(BLOWS.y, -BLOWS.x);
  float roll = dot(calm, side) * 1.1 + 9. * eddy.a, sinks = cos(roll);
  vec2 drift = BLOWS * .3 + side * .16 * sin(roll) + 1.1 * vec2(eddy.a, texture(W, vec3(calm.yx * .047 + .5, E.w * .017)).a - .5) + .5 * vec2(small.a, small.r * .6);
  vec4 old = texture(Q, at - K * vec2(drift.x, -drift.y) / STIRRED);
  // It is made where a crest breaks, where water meets rock, and where it swirls around a pile.
  float breaks = smoothstep(.2, .3, L.x + .3 * eddy.a + .12 * small.a) + .8 * smoothstep(.35, 1.3, (P.y - (SEA_LEVEL) + 1.1) / max(1.6 - land_, .5) - .6 + small.a) * smoothstep(.02, .14, L.x) * smoothstep(-6., -2., land_);
  float wash = exp(-3.5 * deep * deep) * (.35 + 1.3 * abs(N.y)) * (.6 + 1.6 * smoothstep(-.1, .15, small.a)), legs = exp(-14. * (r - .28) * (r - .28)) * (.2 + .7 * speed);
  float made = 5. * breaks + 3.2 * wash + 2.6 * legs;
  float foam = old.r + K * (made * max(1.15 - old.r, 0.) - old.r * (.26 - .13 * sinks) - .02);
  float milk = mix(old.a, .25 * (a.a + b.a + c.a + d.a), .3) + K * (made * .5 * max(1. - old.a, 0.) - .11 * old.a);
  foam = clamp(foam, 0., 1.2) * edge * smoothstep(-1.2, -.5, deep);
  o = vec4(foam, clamp(high, -.5, .5), rise, clamp(milk, 0., 1.) * edge);
  shown = vec4(.5 + clamp(vec2(b.g - a.g, d.g - c.g) / (2. * wide), -.5, .5), foam / 1.2, o.a);
}
vec3 sea(vec3 v, float far) {
  // What is kept of the water close by, and the chart. Sunlight comes in aslant, so a crest is lit as a place in the chart further towards the sun.
  vec2 at = spread(U.xy), low = spread(P.xz - SUN.xz / SUN.y * (P.y - (SEA_LEVEL)));
  float known = within(at);
  vec4 kept = mix(vec4(.5, .5, 0, 0), texture(Q, at), known), land_ = texture(M, spread(P.xz));
  float gust = D.a, crest = L.x, lit = texture(M, low).g * L.w * (1. - RAIN.x), sees = land_.a, murk = land_.b;

  vec4 r = ripples(U.zw, gust);
  vec2 slope = N.xy + r.xy + vec2(1, -1) * (kept.xy - .5);
  // Rain rings it all over. Where a ring is smaller than a pixel, it only makes the sea rougher.
  float ringed = RAIN.y * smoothstep(.12, .03, length(fwidth(U.xy)));
  if (ringed > 0.) slope += .2 * ringed * rings(U.xy, .42);
  // What the mipmaps have averaged away.
  float rough = N.z + .005 * (RAIN.y - ringed) + max(r.w - dot(r.xy, r.xy), 0.), sigma = sqrt(rough);
  vec3 n = normalize(vec3(-slope.x, 1, -slope.y));
  float nv = max(dot(n, v), .02);

  // The average mirror of a rough sea, after Bruneton, Neyret and Holzschuch.
  float mirror = .02 + .98 * pow(1. - nv, 5. * exp(-2.69 * sigma)) / (1. + 22.7 * pow(sigma, 1.5));
  vec3 d = reflect(-v, n);
  d = normalize(vec3(d.x, abs(d.y) + .35 * sigma, d.z));
  float hidden = far < 130. ? met(P, d, .5 * sigma + .05) : 0.;
  // The slopes within a pixel blur what it mirrors.
  vec3 seen = mix(mirrored(d, clamp(log2(sigma * 510.), 0., 7.)), vec3(.085, .08, .07), hidden) * (.35 + .65 * sees);
  // What comes back up out of the water: little, and green. Close to land sand and weed cloud it, and bubbles whiten it below old foam.
  float deep = max(P.y - (SEA_LEVEL) - land_.r, 0.);
  vec3 through = exp(-deep * vec3(.95, .55, .6));
  vec3 body = mix(vec3(.007, .024, .029), vec3(.042, .052, .036), murk) + through * vec3(.055, .055, .038) + vec3(.045, .07, .062) * kept.w * kept.w;
  body *= (1. - .35 * hidden) * (.45 + .55 * lit) * (.4 + .6 * sees);
  if (BO[0].w > 0.) {
    // Beside the boat its shade lies on the water, and its white side in it.
    vec2 off = P.xz - BO[0].xz, ahead = normalize(BO[1].xz), way = off + SUN.xz / SUN.y * .25;
    float dark = smoothstep(1.5, .75, length(vec2(dot(way, vec2(-ahead.y, ahead.x)) / (BOAT_HALF + .1), dot(way, ahead) / (.5 * BOAT_LONG))));
    vec2 nearer = off + d.xz / max(d.y, .1) * .3;
    float white = smoothstep(1.25, .85, length(vec2(dot(nearer, vec2(-ahead.y, ahead.x)) / BOAT_HALF, dot(nearer, ahead) / (.5 * BOAT_LONG))));
    body *= 1. - (.6 - .25 * RAIN.x) * dark;
    lit *= 1. - .85 * dark;
    seen = mix(seen, mix(vec3(.42, .45, .48), .14 * SKYLIGHT, RAIN.x), .8 * white);
  }
  // What the sun sends through a thin crest.
  float behind = pow(max(dot(normalize(SUN.xz), normalize(-v.xz)), 0.), 3.);
  body += mix(vec3(.007, .04, .032), vec3(.014, .028, .015), murk) * lit * (.2 + .8 * behind) * smoothstep(.4, 2.6, L.z + 1.2 * r.z) * smoothstep(.0, .35, length(slope));
  vec3 c = mix(body, seen, mirror) + lamps(P, vec3(-slope.x, 0, -slope.y), v, rough + .002) * (1. - hidden);
  // The sun on all the little slopes that a pixel holds: how many of them throw it into the eye here, of the most
  // that ever do. It falls off faster than the slopes themselves, so that single waves break the path up.
  vec3 h = normalize(SUN + v);
  vec2 off = -h.xz / h.y - slope;
  float falls = exp(-1.4 * dot(off, off) / rough), f = .02 + .98 * pow(1. - max(dot(h, v), 0.), 5.);
  // Seen this flat, waves hide each other (after Smith), or the sea would only get brighter towards the horizon.
  float most = f / (8. * PI * rough * max(v.y, .5 * v.y + .4 * sigma) * h.y * h.y * h.y * h.y);
  // A soft shoulder: with a hard limit all of the path would be equally white.
  c += SUNSHINE * lit * falls * 6. * most / (most + 6.);

  // How much foam there is. Close by it is kept, and further off it lies on the steepest crests, behind them, and in lines along the wind.
  float some = smoothstep(.17, .27, crest + .16 * (gust - .6) + .05 * r.z) + .5 * smoothstep(.12, .24, L.y + .22 * (gust - .75));
  some += .42 * smoothstep(.52, .66, texture(W, vec3(dot(U.zw, vec2(BLOWS.y, -BLOWS.x)) * .05, dot(U.zw, BLOWS) * .006, .4)).a) * smoothstep(.45, .95, gust);
  float foam = mix(clamp(some, 0., 1.), max(kept.z * 1.2, .3 * some), known);
  // It is lace: the thinner, the larger its holes. Further off than those can be seen it is an even grey.
  vec2 drifts = U.xy - BLOWS * .3 * E.w;
  vec4 lace = texture(C, vec3(drifts / 5.3 + .05 * slope, 4)), large = texture(C, vec3(turned(.7) * drifts / 13.7, 4));
  float web = mix(lace.z, large.z, .42), blur = smoothstep(.1, .8, max(length(dFdx(U.xy)), length(dFdy(U.xy)))), white = mix(smoothstep(.96 - foam, 1.22 - .75 * foam, web), foam * foam * .75, blur);
  white *= smoothstep(0., .12, foam) * (.55 + .45 * smoothstep(.2, .8, foam));
  vec3 lean = normalize(vec3(-slope.x * 1.4 - (lace.x - .5) * .9 * (1. - blur), 1, -slope.y * 1.4 - (lace.y - .5) * .9 * (1. - blur)));
  vec3 froth = .8 / PI * (SUNSHINE * lit * max(dot(lean, SUN), .1) + SKYLIGHT * 1.15 * sees) * (.72 + .4 * mix(lace.w, .5, blur));
  return mix(c, froth, clamp(white, 0., 1.) * .95);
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
const float STONE = 1.9, GRAVEL = 1.3, LICHEN = .9, TIMBER = 1.6;
// Noise that repeats after `wide` cells, and the sum of `octaves` of it, each twice as fine.
float tiled(vec2 p, vec2 wide) {
  vec2 i = floor(p), f = p - i;
  f *= f * (3. - 2. * f);
  vec4 c = mod(vec4(i, i + 1.), wide.xyxy) + wide.xyxy * 1.37;
  return mix(mix(hash(c.xy), hash(c.zy), f.x), mix(hash(c.xw), hash(c.zw), f.x), f.y);
}
float grained(vec2 u, vec2 wide, int octaves, float keep) {
  float c = 0., a = 1., sum = 0.;
  for (int i = 0; i < octaves; i++) c += a * tiled(u * wide, wide), sum += a, a *= keep, wide *= 2.;
  return c / sum;
}
float rough(vec2 u, float wide, int octaves, float keep) { return grained(u, vec2(wide), octaves, keep); }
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
  return .5 + .35 * (c.w - .5) + .22 * c.x * (tiled(u * wide * 2. + to, vec2(wide * 2.)) - .5) - .18 * smoothstep(.12, 0., c.y);
}
// How high a surface is at u, in metres, and what its colour depends on.
vec2 relief(vec2 u, float layer) {
  if (layer < .5) {
    // Bent first, so that neither chips nor cracks are straight.
    vec2 q = u + .035 * (vec2(rough(u, 5., 4, .5), rough(u + .37, 5., 4, .5)) - .5);
    float lumps = rough(q, 4., 8, .56), ridge = 1. - abs(2. * rough(q + .61, 6., 6, .5) - 1.);
    vec4 split = cells(q + .012 * (rough(u, 24., 3, .5) - .5), 3.), fine = cells(q, 11.);
    float crack = smoothstep(.035, 0., split.y) * smoothstep(.42, .6, tiled(u * 5. + .5, vec2(5))) + .5 * smoothstep(.05, 0., fine.y) * smoothstep(.55, .7, tiled(u * 9., vec2(9)));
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
  if (layer > 3.5) {
    // Foam: threads around bubbles that burst, of many sizes, and fine bubbles. Thread and film stand higher the longer they last.
    vec2 q = u + .05 * (vec2(rough(u, 4., 5, .55), rough(u + .37, 4., 5, .55)) - .5);
    float web = 0.;
    for (int i = 0; i < 4; i++) {
      float wide = i > 2 ? 47. : i > 1 ? 23. : i > 0 ? 11. : 5.;
      vec4 c = cells(q + .17 * float(i), wide);
      web = max(web, (1. - .13 * float(i)) * (1. - smoothstep(.0, .34, c.y)) * (.6 + .4 * c.z));
    }
    float film = rough(u + .6, 7., 6, .62);
    return vec2(clamp(.62 * web + 1.1 * (film - .27), 0., 1.), clamp(2.2 * (rough(u + .2, 9., 7, .8) - .5) + .5, 0., 1.));
  }
  if (layer > 2.5) {
    // Timber, with its grain along x. Weather takes the soft wood first, so the grain stands out. It bends around knots, and splits.
    vec4 c = cells(u, 3.);
    float knot = step(.45, c.z) * exp(-170. * c.x * c.x);
    vec2 q = vec2(u.x, u.y + .02 * (rough(u, 3., 2, .5) - .5) + .03 * knot);
    float fibre = grained(q, vec2(2, 20), 5, .75), ring = abs(2. * grained(q + .4, vec2(1, 13), 3, .5) - 1.);
    float crack = 0.;
    for (int i = 0; i < 3; i++) {
      // Rows of splits, each as long and as wide as the number of its row says where it lies.
      float wide = i > 1 ? 41. : i > 0 ? 23. : 9., y = q.y * wide, row = floor(y);
      float open = .11 * smoothstep(.5, .85, tiled(vec2(u.x * 4., row), vec2(4, wide)));
      crack = max(crack, clamp(1.6 - 1.6 * abs(y - row - .5 + .5 * (tiled(vec2(u.x * 7., row + .5), vec2(7, wide)) - .5)) / (open + .001), 0., 1.) * smoothstep(0., .03, open));
    }
    return vec2(.0045 * fibre + .002 * ring + .003 * knot - .007 * crack, .5 + 1.15 * (fibre - .5) + .35 * (ring - .4) - .4 * crack - .4 * knot);
  }
  // Lichen grows outwards from where it began, with a torn edge: 1 in its middle, below 0 beyond it.
  float torn = rough(u, 18., 6, .75) - .5, all = -1.;
  for (int i = 0; i < 2; i++) {
    float wide = i > 0 ? 13. : 5.;
    vec4 c = cells(u + .02 * torn + .41 * float(i), wide);
    all = max(all, 1. - (c.x + .9 * torn) / (.1 + .32 * c.z * c.z));
  }
  return vec2(.5 + .5 * clamp(all, -1., 1.), rough(u + .3, 48., 4, .7));
}
// One texel of a surface: how it falls to the right and up, how high it is, and its colour's number.
vec4 texel(vec2 u, float layer) {
  vec2 here = relief(u, layer);
  // Two kinds of lichen, in x and y and in z and w.
  if (layer > 1.5 && layer < 2.5) return vec4(here, relief(u.yx + .37, layer));
  const float e = 1. / 1024.;
  if (layer > 3.5) return vec4(.5 + 5. * vec2(relief(u + vec2(e, 0), layer).x - here.x, relief(u + vec2(0, e), layer).x - here.x), here);
  float wide = layer < .5 ? STONE : layer < 1.5 ? GRAVEL : TIMBER;
  vec2 fall = vec2(relief(u + vec2(e, 0), layer).x, relief(u + vec2(0, e), layer).x) - here.x;
  // The mineral grains of stone: dark mica, pale feldspar.
  float tone = here.y;
  if (layer < .5) {
    vec4 c = cells(u, 170.);
    tone = .5 + .22 * (rough(u + .7, 7., 7, .72) - .5) * 2. + .2 * (c.w - .5) * step(.5, c.z) - .28 * step(.9, c.z) - .42 * here.y;
  }
  return vec4(.5 + .5 * clamp(fall / (e * wide) / 1.6, -1., 1.), clamp(layer < .5 ? (here.x - .01) / .065 : layer < 1.5 ? here.x / .05 : here.x / .014 + .5, 0., 1.), clamp(tone, 0., 1.));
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
  return base / PI * (SUNSHINE * lit * max(dot(n, SUN), 0.) + SKYLIGHT * skyward(n) * (sees + base * (1. - sees) * .6) + SUNSHINE * .05 * sees * (.5 - .5 * n.y) + lamps(P, n, n, 0.));
}
// White water that runs off after each wave, and the shine of what it and the spray leave wet.
vec3 washed(vec3 c, vec3 n, vec3 v, float over, float grain, float wet, float lit, float sees) {
  if (wet <= 0. && over > 4.6) return c;
  float run = 0.;
  // No wave reaches higher.
  if (over < 4.6) {
    for (int i = 0; i < SWELLS; i++) run += B[i].z * (.5 + .5 * sin(dot(B[i].xy, bent(P.xz)) + B[i].w + 1.1));
    float lace = texture(C, vec3(P.xz * .27 + vec2(0, over * .1 + E.w * .04), 4)).z;
    run = smoothstep(1.1, -.6, over - run + .8 * grain) * smoothstep(.3, .62, lace);
  }
  c = mix(c, .8 / PI * (SUNSHINE * lit * .5 + SKYLIGHT * 1.2 * (.3 + .7 * sees)), run * .85);
  vec3 h = normalize(SUN + v);
  return c + (1. - run) * wet * (SUNSHINE * lit * pow(max(dot(n, h), 0.), 90.) * .7 + bare(reflect(-v, n)) * (.03 + .5 * pow(1. - max(dot(n, v), 0.), 5.)) * sees);
}
vec3 stone(vec3 v, float far) {
  // Every rock is of its own piece.
  vec3 p = P + L.xyx * vec3(31, 17, 23), n = normalize(N), lean;
  vec2 what;
  wrap(p, n, 0., STONE, lean, what);
  vec4 large = texture(W, p * .31), small = texture(W, p.yzx * .57 + .4), grown = texture(C, vec3((p.xz + .3 * p.y) / LICHEN, 2));
  float over = P.y - (SEA_LEVEL), sees = airy(P, n), lit = ashore(P + n * .015, 1.8), broad = large.a - .12;
  // Hollows are darker than what stands out, and stained.
  float hollow = smoothstep(.15, .6, what.x);
  vec3 kind = L.x < .6 ? mix(vec3(.25, .245, .24), vec3(.33, .315, .29), L.y) : L.x < .85 ? vec3(.19, .19, .195) : vec3(.35, .29, .23);
  vec3 base = kind * (.4 + 1.15 * what.y) * (.62 + .38 * hollow) * (.75 + .5 * broad) * (.45 + .55 * L.z);
  base = mix(base, base * vec3(1.15, .97, .78), .8 * smoothstep(.52, .66, small.a));
  // Lichen on what looks up, too high for the spray: pale crusts, and a yellow one.
  float up = smoothstep(0., .55, n.y) * smoothstep(3.5, 4.5, over + broad), pale = smoothstep(.0, .12, grown.x - .72 - .8 * (.5 - large.a)) * up * (.45 + .55 * grown.y);
  base = mix(base, mix(vec3(.22, .225, .185), vec3(.42, .42, .35), grown.y) * (.45 + .55 * hollow) * (.7 + .6 * what.y), .7 * pale);
  float yellow = smoothstep(0., .1, grown.z - .74 - .9 * (small.a - .5)) * up * (.4 + .6 * grown.w);
  base = mix(base, mix(vec3(.24, .14, .025), vec3(.45, .31, .06), grown.w), .8 * yellow);
  // Wet below a ragged line, with a crust of salt where the spray dries. Weed near the water.
  float line = over + 1.1 * broad + .5 * what.x, wet = smoothstep(3.25, 2.85, line);
  // Spray wets what looks up and out to sea in patches, far above the waves, and dries last in the hollows.
  float damp = smoothstep(.52, .6, .6 * small.a + .4 * large.a + .14 * n.y - .1 * n.z - .12 * hollow + .05 * L.x) * smoothstep(8.4, 6., over + 1.2 * broad);
  damp = max(damp, RAIN.z * (.55 + .45 * smoothstep(-.3, .5, n.y)));
  base *= 1. - .58 * damp * (1. - wet);
  base = mix(base, vec3(.5, .5, .48), .28 * smoothstep(.5, .75, what.y + .3 * broad) * smoothstep(2.9, 3.3, line) * smoothstep(4.3, 3.5, line));
  base = mix(base, mix(base * .3, mix(vec3(.022, .036, .009), vec3(.05, .038, .012), smoothstep(.35, .65, large.a)) * (.3 + 1.4 * what.y), smoothstep(.4, .5, small.a + .15 * what.x) * smoothstep(3., 1.9, over)), wet);
  n = leant(n, lean, mix(1., .7, wet) * (1. - .2 * max(pale, yellow)));
  lit *= smoothstep(-.02, .12, dot(normalize(N), SUN));
  return washed(dull(base, n, lit, sees * (.5 + .5 * L.z) * (.55 + .45 * hollow)), n, v, over, what.x, max(wet, .7 * damp * (1. - hollow)), lit, sees);
}
vec3 land(vec3 v, float far) {
  vec3 n = normalize(N), lean;
  vec2 what;
  wrap(P, n, 1., GRAVEL, lean, what);
  vec4 broad = texture(W, vec3(U.xy * .57, .3));
  float rocky = smoothstep(.3, .7, ground(U.xy).y + .3 * (broad.a - .5)), over = P.y - (SEA_LEVEL);
  float sees = airy(P, n), lit = ashore(P, 2.5), hollow = smoothstep(0., .5, what.x);
  // Gravel between the rocks. Under the grass dead blades and soil, and where no tufts are drawn the grass itself.
  vec3 gravel = mix(vec3(.12, .115, .11), vec3(.36, .33, .29), what.y) * (.35 + .65 * hollow);
  float bald = smoothstep(50., 62., abs(P.x)), blades = noise(vec2(U.x * 34., U.y * 9. + 3. * noise(U.xy * 5.)));
  vec3 soil = mix(mix(vec3(.075, .062, .03), vec3(.07, .1, .028), blades) * (.55 + .9 * what.y), mix(vec3(.045, .07, .018), vec3(.17, .165, .06), blades), bald);
  float wet = max(rocky * smoothstep(3.25, 2.85, over + .6 * what.x + 1.1 * broad.a), .75 * RAIN.z);
  vec3 base = mix(soil, gravel, rocky) * (1. - .6 * wet);
  n = leant(n, lean, mix(.5, 1., rocky));
  // Blades stand between it and the sun.
  return washed(dull(base, n, lit * mix(.35, 1., max(rocky, bald)), sees * mix(.45, 1., max(rocky, bald)) * mix(1., .4 + .6 * hollow, rocky)), n, v, over, what.x, wet, lit, sees);
}
// Driftwood and weed. U is where on it, in metres, with its length along x.
vec3 thrown(vec3 v) {
  vec3 n = normalize(N), base, along_ = normalize(D.xyz - n * dot(D.xyz, n)), beside = cross(n, along_);
  vec2 fall;
  float over = P.y - (SEA_LEVEL), sees = airy(P, n), wet = max(smoothstep(3.3, 2.5, over + .5 * L.x), .85 * RAIN.z), rubbed;
  if (L.z < 3.) {
    // Around a log its place jumps from one side to the other, so the slope of the lookup comes from the place itself.
    vec4 wood = textureGrad(C, vec3(vec2(U.x, .09 * atan(U.z, U.y)) * .9 + L.xy * 7., 3), .9 * vec2(dFdx(U.x), length(dFdx(U.yz))), .9 * vec2(dFdy(U.x), length(dFdy(U.yz))));
    // The sea has worn it smooth and the sun has bleached it.
    base = mix(vec3(.15, .125, .1), mix(vec3(.62, .59, .54), vec3(.45, .38, .3), L.x), smoothstep(.1, .8, wood.w)) * (.6 + .4 * wood.z) * (1. - .55 * wet);
    fall = wood.xy * 2. - 1.;
    rubbed = wood.z;
  } else {
    // Ribbons, brown and green, with their own shade between them.
    vec4 strand = texture(C, vec3(U.xz * vec2(.7, 2.3) + L.xy * 7. + .2 * U.y, 3)), other = texture(C, vec3(U.zx * vec2(.9, 2.9) + L.yx * 5., 3));
    rubbed = max(strand.z, other.z);
    base = mix(mix(vec3(.05, .032, .01), vec3(.03, .045, .01), L.x), vec3(.17, .115, .04), smoothstep(.45, .95, max(strand.w, other.w))) * clamp(L.z - 4., .12, 1.);
    fall = .6 * (strand.z > other.z ? strand.xy : other.yx) - .3;
    wet = .12 + .3 * wet;
  }
  float lit = ashore(P + n * .02, 1.8);
  n = leant(n, 1.6 * (fall.x * along_ + fall.y * beside), .9);
  return washed(dull(base, n, lit, sees * (.4 + .6 * rubbed)), n, v, over, rubbed, wet, lit, sees);
}
vec3 grass(vec3 v) {
  float t = L.x, lit = L.w, sees = U.y * mix(.18, 1., t * (2. - t));
  vec3 n = normalize(N);
  if (dot(n, v) < 0.) n = -n;
  vec3 green = mix(vec3(.035, .075, .014), vec3(.1, .15, .03), L.y), straw = mix(vec3(.2, .15, .06), vec3(.4, .34, .18), L.y);
  // Blades dry out from their tips.
  vec3 base = mix(green, straw, smoothstep(.35, .75, L.z + .35 * t * t)) * (.75 + .5 * t) * (1. - .3 * RAIN.z);
  // A blade is thin: with the sun behind it, it glows, greener and warmer.
  float front = max(dot(n, SUN), 0.), through = max(-dot(n, SUN), 0.);
  vec3 c = base / PI * (SUNSHINE * lit * mix(.25, 1., t) * (front + through * vec3(1.05, 1.15, .45)) + SKYLIGHT * (.6 + .4 * abs(n.y)) * sees);
  vec3 h = normalize(SUN + v);
  return c + (SUNSHINE * lit * .05 * pow(max(dot(n, h), 0.), 24.) + (.05 + .3 * RAIN.z) * bare(reflect(-v, n)) * pow(1. - max(dot(n, v), 0.), 3.)) * sees * step(L.z, .6);
}

// ---------------------------------------------------------------- the pier
// Metres between the posts of its railing (outside.rs), about two.
const float POSTED = PIER_LONG - .22, POSTS = POSTED / floor(.5 * POSTED + .5);
// How far z is from the nearest of the pairs of piles.
float bent_(float z) { return z - PIER_BENT * floor(z / PIER_BENT + .5); }
// A screw's head, and the rust that runs down from it. `off`: from its middle to the right and up. `size`: of its head.
// `fine`: metres to a pixel, of which a smaller head only fills a part.
vec2 screw(vec2 off, float size, float fine) {
  float head = smoothstep(size + .5 * fine, size - .5 * fine, length(off)) * min(1., 2. * size / fine);
  float run = smoothstep(-.3, -.02, off.y) * smoothstep(size, -size, off.y), wide = size * (1.3 + 1.2 * run);
  return vec2(head, run * smoothstep(wide + .5 * fine, .2 * wide, abs(off.x)) * min(1., 2. * wide / fine));
}
vec3 pier(vec3 v, float far) {
  vec3 n = normalize(N);
  // Its own metres: across, up from the deck and out to sea.
  vec2 on = along(P.xz);
  vec3 p = vec3(on.x, P.y - (PIER_DECK), on.y), m = vec3(n.x * PIER_COS + n.z * PIER_SIN, n.y, n.x * PIER_SIN - n.z * PIER_COS), way = abs(m);
  bool head = p.z > PIER_LONG;
  float half_ = head ? PIER_HEAD : PIER_HALF, fine = far * .002;
  // Under the deck only what the water sends up arrives.
  float under = smoothstep(.0, -.5, p.y) * smoothstep(.7, -.2, abs(p.x) - half_), open = 1. - .72 * under, lit = aboard(P + n * .05, 1.6), gloss = .12;
  vec3 base;
  if (mat == MAT_DECK || mat == MAT_TIMBER || mat == MAT_PILE) {
    // Which way the grain runs and what lies across it on this side, a number for each piece, and the nearest screw.
    vec3 a, b;
    vec2 piece, off = vec2(9);
    float gap = 0., size = .022, worn = 0.;
    if (mat == MAT_DECK) {
      const float BOARD = PIER_BOARD;
      float board = floor(p.z / BOARD), f = fract(p.z / BOARD), w = fwidth(p.z) / BOARD;
      a = way.y > .6 ? vec3(1, 0, 0) : vec3(0, 1, 0), b = vec3(0, 0, 1);
      piece = vec2(board, 3.);
      // Below them it is dark.
      gap = max(mix(smoothstep(.45 - .5 * w, .47 + .5 * w, abs(f - .5)), .08, smoothstep(.3, 1.2, w)), step(p.y, -.045));
      // Two nails in each board over each joist, and feet along the middle.
      float x = abs(p.x);
      off = vec2(x - (x > .67 * PIER_HALF ? PIER_HALF - .12 : .35 * PIER_HALF), (abs(f - .5) - .26) * BOARD);
      size = .008;
      worn = smoothstep(1.3, .3, x + .5 * noise(p.xz * vec2(2., .6)));
      n = bump(n, .012 * hash(piece) + .01 * smoothstep(.5, .35, abs(f - .5)), 1. - smoothstep(.1, .5, w));
    } else if (mat == MAT_PILE) {
      a = vec3(0, 1, 0);
      piece = floor(vec2(p.x * .5 + .5, p.z + .5));
      if (p.y > -.35 && !head) {
        // A post of the railing, screwed to its two boards.
        b = way.x > .6 ? vec3(0, 0, 1) : vec3(1, 0, 0);
        off = vec2(way.x > .6 ? p.z - .3 - POSTS * floor((p.z - .3) / POSTS + .5) : 9., p.y - (p.y > .43 ? .74 : .4));
      } else b = vec3(m.z, 0, -m.x);
    } else if (way.z < .6 && p.y > -.4) {
      // Along the pier: joists from one pair of piles to the next, and the boards of the railing, from every other post.
      a = vec3(0, 0, 1), b = way.x > .6 ? vec3(0, 1, 0) : vec3(1, 0, 0);
      float z = bent_(p.z), row = floor(p.y * 3. + .29);
      piece = vec2(floor(p.x * 2.) + 9. * row, row < 0. ? floor(p.z / PIER_BENT) : floor((p.z - .3) / (2. * POSTS) + .5 * mod(row, 2.)) + 40.);
      if (row < 0.) {
        gap = .8 * smoothstep(.004 + fine, .004, abs(z)) * min(1., .012 / fine);
        if (way.x > .6) off = vec2(abs(z) - .2, p.y + .2);
      }
    } else if (p.y > -.66 || head) {
      // The beams that lie on the piles.
      a = vec3(1, 0, 0), b = way.z > .6 ? vec3(0, 1, 0) : vec3(0, 0, 1);
      piece = vec2(floor(p.z + .5), 5.);
      off = vec2(way.x > .6 ? bent_(p.z) : abs(p.x) - PIER_PILE, p.y + .5);
      size = .032;
    } else {
      // The braces, from one pile's top to the other's foot (outside.rs), with a screw at the ends and where they cross.
      float side = bent_(p.z) > 0. ? 1. : -1.;
      a = normalize(vec3(side * 2. * PIER_PILE, -3.4, 0)), b = way.z > .6 ? vec3(-a.y, a.x, 0) : vec3(0, 0, 1);
      piece = vec2(floor(p.z + .5), 7. + side);
      vec2 q = vec2(p.x, p.y + 2.5);
      off = q - a.xy * 2.05 * clamp(floor(dot(q, a.xy) / 2.05 + .5), -1., 1.);
      size = .026;
    }
    float own = hash(piece * .73 + 1.7), other = hash(piece.yx * .37 + 4.1);
    // Around a pile, how far along its skin: the seam is on the side that the house never sees.
    vec2 g = vec2(dot(p, a), mat == MAT_PILE && (p.y <= -.35 || head) ? .18 * atan(m.z, -m.x) : dot(p, b));
    // Each piece takes its own part of the timber, so the slope of the lookup comes from before that shift.
    vec4 wood = textureGrad(C, vec3(g / TIMBER + vec2(own, other) * 7., 3), dFdx(g) / TIMBER, dFdy(g) / TIMBER);
    vec2 fall = wood.xy * 2. - 1.;
    // Salt and sun turn timber grey, but not all of it alike: some is newer and still yellow, and some is dark with rot. `wide` and `fine_` stain it.
    vec4 wide = texture(W, vec3(g * vec2(.21, .5), own * 3.)), near_ = texture(W, vec3(g * vec2(.9, 2.3), other * 3.));
    float tone = clamp(wood.w + .3 * (own - .5), 0., 1.), stain = smoothstep(.5, .68, wide.a);
    base = mix(vec3(.12, .102, .085), vec3(.52, .49, .445), tone * tone * (3. - 2. * tone)) * (.68 + .6 * own);
    base = mix(base, base * vec3(1.08, .9, .72), smoothstep(.5, .95, other));
    if (mat != MAT_PILE) base = mix(base, base * vec3(1.35, 1.08, .74), step(.93, other));
    base *= (1. - .5 * stain * (1. - worn)) * (1. - .5 * step(.9, own) * near_.a);
    base = mix(base, vec3(.42, .39, .34) * (.6 + .6 * tone), .45 * worn);
    vec2 iron = screw(off, size, fine);
    base = mix(base, vec3(.17, .065, .022) * (.7 + .6 * tone), .85 * iron.y);
    base = mix(base, vec3(.075, .05, .04), iron.x);
    base *= 1. - .9 * gap;
    // Gulls sit on what is highest, and it runs down from there.
    float perch = smoothstep(.56, .66, wide.a + .1 * near_.a) * smoothstep(.86, 1.02, p.y + .25 * near_.a) + smoothstep(.62, .68, wide.a) * step(-.05, p.y) * step(p.y, .05) * .6;
    base = mix(base, vec3(.6, .59, .54), clamp(perch, 0., 1.) * smoothstep(.35, .6, near_.a + .3 * wood.z) * .85);
    // Out on the platform and near the shore spray keeps the deck wet in patches.
    float puddle = mat == MAT_DECK ? smoothstep(.5, .6, texture(W, vec3(p.xz * .14, .37)).a + .16 * smoothstep(60., 84., p.z) - .1 * worn + .07 * RAIN.z) * way.y : 0.;
    base *= 1. - .5 * puddle;
    // Rain soaks all of it but what the deck keeps dry.
    float soaked = RAIN.z * (1. - under) * (1. - puddle);
    base *= 1. - .5 * soaked;
    // Where the waves reach, piles are dark and wet, with a green slime above. Weed hangs below a ragged edge, and a crust of barnacles sits between the two.
    float ragged = 1.5 * texture(W, vec3(g.y * 1.4 + own, p.y * .13, other)).a, wash = P.y - (SEA_LEVEL) - 1.1 * ragged - .4 * wood.w;
    float damp = smoothstep(2.75, 2.3, wash), slime = smoothstep(3.4, 2.4, wash) * smoothstep(.36, .6, near_.a), weed = smoothstep(1.2, .5, wash + .6 * near_.a), wet = max(damp * .8, weed);
    vec4 shells = textureGrad(C, vec3(g / .3 + own, 1), dFdx(g) / .3, dFdy(g) / .3);
    float crust = smoothstep(2.35, 1.7, wash) * smoothstep(-.6, .5, wash), shell = smoothstep(.2, .42, shells.z) * smoothstep(.66 - .22 * crust, .74 - .2 * crust, .6 * near_.a + .55 * wide.a) * crust;
    base = mix(base, base * vec3(.24, .22, .19), damp);
    base = mix(base, vec3(.045, .075, .018) * (.4 + 1.1 * wood.w), .75 * slime);
    base = mix(base, vec3(.036, .045, .014) * (.4 + 1.5 * wood.w), .85 * weed);
    base = mix(base, mix(vec3(.13, .125, .115), vec3(.56, .54, .48), shells.w) * (.45 + .55 * shells.z), .92 * shell);
    fall = mix(fall * (1. - .5 * worn), 1.4 * (shells.xy * 2. - 1.), shell);
    vec3 lean = fall.x * a + fall.y * b;
    n = leant(n, 1.6 * vec3(lean.x * PIER_COS + lean.z * PIER_SIN, lean.y, lean.x * PIER_SIN - lean.z * PIER_COS), 1.);
    // Cracks lie in their own shade.
    open *= .55 + .45 * smoothstep(.1, .6, wood.z);
    gloss += .5 * wet * (1. - shell) + .3 * iron.x + 1.1 * puddle + .55 * soaked * (.4 + .6 * way.y);
    n = normalize(mix(n, normalize(N), .85 * puddle));
    if (puddle * RAIN.y > 0.) {
      vec2 ring = rings(p.xz, .21) * smoothstep(.06, .015, fine) * .3 * puddle * RAIN.y;
      n = normalize(n - vec3(ring.x, 0, ring.y));
    }
  } else if (mat == MAT_LANTERN) {
    base = vec3(.25, .3, .32);
    gloss = 1.;
  } else {
    // Dark paint on iron. Rust breaks through it in blisters, most at the foot, in the joints and below the shade, and runs down.
    vec4 rust = texture(W, vec3(p.xy, p.z) * vec3(1.9, .55, 1.9)), fine_ = texture(W, vec3(p.xy, p.z) * vec3(5.3, 2.1, 5.3) + .4);
    float eaten = smoothstep(.5, .6, rust.a + .35 * (fine_.a - .5) + .3 * smoothstep(.7, 0., p.y) + .2 * smoothstep(3.1, 3.5, p.y));
    base = mix(vec3(.035, .045, .045), mix(vec3(.12, .04, .014), vec3(.36, .135, .035), fine_.a), eaten);
    base = mix(base, vec3(.55, .54, .5), smoothstep(.5, .8, n.y) * smoothstep(.45, .55, fine_.a) * step(3.3, p.y) * .8);
    n = bump(n, .006 * eaten + .004 * fine_.a, 1.);
    gloss = mix(.5, .06, eaten);
  }
  float nl = max(dot(n, SUN), 0.);
  vec3 c = base / PI * (SUNSHINE * lit * nl + open * (SKYLIGHT * skyward(n) + SUNSHINE * vec3(.05, .06, .06) * (.5 - .5 * n.y)) + under * vec3(.1, .16, .18) * (.6 - .4 * n.y) + lamps(P, n, n, 0.) * open);
  vec3 h = normalize(SUN + v);
  float f = .04 + .96 * pow(1. - max(dot(n, v), 0.), 5.);
  c += gloss * (f * bare(reflect(-v, n)) * open * smoothstep(-.4, .3, reflect(-v, n).y) * .7 + SUNSHINE * lit * pow(max(dot(n, h), 0.), 40.) * .25 * step(0., dot(N, SUN)));
  if (mat == MAT_LANTERN) c += mix(vec3(1.1, .8, .42), vec3(7.4, 4., 1.5) / DIM, F);
  return c;
}

// ---------------------------------------------------------------- the rain
// What water in the air shows. It gathers light from almost everywhere, most of it from the sky.
vec3 watery() { return STRIKE.x * vec3(.3, .33, .42) / DIM + 1.7 * overcast(vec3(0, .6, 0)) + 2.5 * lamps(P, normalize(E.xyz - P), vec3(0, 1, 0), 0.); }
vec4 splashed() {
  // A crown, and some droplets that it throws, each on its own way up and down again.
  float age = L.x, sum = .5 * smoothstep(.16, .0, U.y + 1. - .35 * age * (1. - age)) * smoothstep(.12, .0, abs(abs(U.x) - .45 * age));
  for (int i = 0; i < 5; i++) {
    vec2 own = vec2(hash(vec2(L.y, i)), hash(vec2(i, L.y + 5.)));
    vec2 at = vec2((own.x * 2. - 1.) * age * .9, (1.6 + 2.6 * own.y) * age - 3.4 * age * age - .95);
    sum += smoothstep(.16, .04, distance(U.xy, at));
  }
  return vec4(watery(), .5 * min(sum, 1.) * L.z * (1. - age));
}
// What is outside along d, as a drop shows it: much of it, small and upside down.
vec3 about(vec3 d) {
  vec3 sky = mirrored(normalize(vec3(d.x, max(d.y, .02), d.z)), 2.5);
  // The sea far off, then rocks and grass below the window.
  vec3 low = mix(vec3(.105, .12, .122), vec3(.035, .043, .026), smoothstep(-.05, -.5, d.y)) * mix(vec3(3), vec3(1), RAIN.x);
  vec3 c = mix(low, sky, smoothstep(-.03, .03, d.y));
  if (F > 0.) for (int i = 0; i < 4; i++) {
    float across_ = (float(i % 2) * 2. - 1.) * (PIER_HALF - .78), out_ = 10. + 18. * float(i);
    vec3 to = vec3(PIER_X + across_ * PIER_COS + out_ * PIER_SIN, PIER_DECK + 3.2, PIER_Z + across_ * PIER_SIN - out_ * PIER_COS) - P;
    c += F * vec3(1.2, .66, .26) * 60. / dot(to, to) * pow(max(dot(normalize(to), d), 0.), 900.) / DIM;
  }
  return c;
}
// A drop on the outer pane. The eye looks through the flat side that sticks to the glass, and out through the round one.
vec4 bead(vec3 v) {
  float size = L.x, large = smoothstep(.0009, .0032, size);
  vec2 q = U.xy;
  // None is quite round: a large one hangs down, and dirt holds on to its rim here and there.
  float turn = atan(q.y, q.x), far = length(vec2(q.x * (1. + .22 * large * q.y), q.y * (1. - .1 * large) + .06 * large));
  far *= 1. + large * (.07 * sin(2. * turn + 6.3 * L.y) + .05 * sin(3. * turn + 40. * L.w) + .03 * sin(5. * turn + 90. * L.y)) * (1. - .6 * L.z);
  float edge = max(fwidth(far), .02), shape = smoothstep(1. + .5 * edge, 1. - .5 * edge, far);
  // How the round side falls away: flat in the middle of a large drop, which its weight presses, and steep at the rim.
  float steep = mix(1.05, 1.25, large) * mix(far, far * far, .55 * large);
  vec3 n = normalize(vec3(-q / max(length(q), 1e-3) * steep, 1)), d = refract(-v, vec3(0, 0, 1), 1. / 1.33), out_ = refract(d, n, 1.33);
  // Past the steepest angle all light stays inside, so the rim is dark.
  vec3 c = dot(out_, out_) < .5 ? .25 * about(reflect(d, n)) : about(out_) * (1. - .75 * pow(1. - max(dot(-out_, n), 0.), 4.));
  // The film above a drop that runs.
  float film = L.z * smoothstep(.62, .3, abs(q.x) + .12 * sin(q.y * 2.3 + 9. * L.w)) * smoothstep(-.2, .6, q.y) * smoothstep(9., 2., q.y);
  if (film > shape) return vec4(about(normalize(-v + vec3(.5 * q.x, .1, 0))), .4 * film);
  return vec4(c, shape * min(1., .6 * size / (distance(P, E.xyz) * K) + .1));
}

// ---------------------------------------------------------------- the boat
// Painted planks that overlap, white with a red one on top, and wood inside. U is where on it, in its own metres with -z to the bow, and L how far
// up the planks and along them.
vec3 boat(vec3 v, float far) {
  vec3 n = normalize(N), up = BO[2].xyz, base;
  float lit = aboard(P + n * .05, 1.6), gloss = .5, open = 1., fine = far * .002;
  if (mat == MAT_HULL) {
    float plank = L.x * 7., f = fract(plank), edge = smoothstep(.2, 0., f) * min(1., .05 / fine), chip = mix(noise(U.zy * vec2(5., 21.)), .5, smoothstep(.01, .04, fine));
    // Each plank stands out at its lower edge, with a line of shade below that.
    n = normalize(n - up * .35 * edge);
    base = plank > 5. ? vec3(.5, .035, .022) : vec3(.85, .84, .79);
    // Below the waterline another paint, and what the sea leaves above it.
    float wet = smoothstep(.09, .03, U.y + .04 * chip);
    base = mix(base, vec3(.07, .12, .1), wet);
    base *= (1. - .45 * edge) * (.86 + .14 * chip) * mix(vec3(1), vec3(.8, .78, .66), smoothstep(.3, .1, U.y));
  } else if (mat == MAT_ROPE) {
    base = vec3(.42, .36, .25), gloss = 0.;
  } else {
    float grain = mix(noise(U.xz * vec2(61., 5.) + 7. * U.y), .5, smoothstep(.004, .02, fine));
    base = mix(vec3(.24, .125, .05), vec3(.5, .31, .14), grain);
    // The sun has to get over the edge, and so has the sky.
    float deep = max(.36 - U.y, 0.);
    open = 1. - .6 * smoothstep(0., .4, deep);
    // How far towards the sun the edge is from there.
    vec2 to = vec2(dot(SUN, cross(BO[1].xyz, up)), dot(SUN, BO[1].xyz)) / max(dot(SUN, up), .1), at = vec2(U.x, -U.z) + to * deep;
    lit *= smoothstep(1.05, .95, length(at / vec2(BOAT_HALF, .53 * BOAT_LONG)));
    gloss = .25;
  }
  // Rain darkens what soaks it up, and makes all of it shine.
  float soaked = RAIN.z * (.4 + .6 * smoothstep(-.3, .6, n.y));
  base *= 1. - (mat == MAT_HULL ? .12 : .4) * soaked;
  gloss = mix(gloss, 1., .7 * soaked);
  vec3 c = base / PI * (SUNSHINE * lit * max(dot(n, SUN), 0.) + open * (SKYLIGHT * skyward(n) + SUNSHINE * vec3(.12, .14, .14) * (.5 - .5 * n.y)) + lamps(P, n, n, 0.) * open);
  vec3 h = normalize(SUN + v), r = reflect(-v, n);
  return c + gloss * ((.04 + .96 * pow(1. - max(dot(n, v), 0.), 5.)) * bare(r) * open * smoothstep(-.3, .3, r.y) * .6 + SUNSHINE * lit * pow(max(dot(n, h), 0.), 60.) * .3);
}

void main() {
  DIM = dim();
  SUNSHINE = SUNLIGHT * (1. - RAIN.x);
  SKYLIGHT = mix(vec3(1.02, 1.24, 1.52), GREY * 2.44, RAIN.x) + STRIKE.x * vec3(.6, .66, .85) / DIM;
  if (PASS > 0) {
    if (PASS == 3) o = vec4(P.y - (SEA_LEVEL));
    if (PASS == 4 && PART == 0) {
      // mirrored() turned around.
      vec2 at = vec2(U.x * 2. - 1., U.y);
      float r = dot(at, at);
      o = vec4(heavens(normalize(vec3(2. * at.x, max(1. - r, 0.), -2. * at.y)), 1.5).rgb, 1);
    }
    if (PASS == 4 && PART == 2) o = chart(U.xy);
    if (PASS == 5) stir();
    return;
  }
  if (PART == 7) {
    o = texel(U.xy, K);
    return;
  }
  if (PART == 8) {
    o = vec4(open(vec3(U.xy, K).xzy * AIRY_WIDE.xzy + AIRY.xzy, vec3(0)));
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
      float size = 2. * PI * length(k) / wide, a = 2. * PI * (dot(k, U.xy) + hash(vec2(x, K + 7.))) - sqrt(9.81 * size) * E.w, e = exp(sin(a) - 1.);
      o.xy += normalize(k) * steep * cos(a) * e;
      o.z += (e - .47) * steep / size * 6.;
    }
    o.w = dot(o.xy, o.xy);
    return;
  }
  vec3 to = E.xyz - P, v = normalize(to), c;
  float far = length(to);
  if (PART > 10) {
    vec4 water = PART == 11 ? vec4(watery(), L.x * (1. - U.x * U.x) * (1. - U.y * U.y)) : PART == 12 ? splashed() : bead(v);
    c = water.rgb * vec3(2.2, 2.5, 2.95) * DIM * EV.y;
    o = vec4(sqrt(c / (1. + max(c.r, max(c.g, c.b)))), water.a);
    return;
  }
  if (PART == 0) {
    vec3 d = normalize(P);
    vec4 all = heavens(d, 0.);
    c = all.rgb;
    if (STRIKE.x > 0.) c += flashed(d) * (.2 + smoothstep(.1, 1.4, all.g)) + STRIKE.x * stroke(d); // The clouds keep their shapes.
    // The sun's disc is half a degree wide, and darker towards its edge.
    float off = length(cross(d, SUN)) / .00465, w = fwidth(off);
    c += step(0., dot(d, SUN)) * smoothstep(1. + .5 * w, 1. - .5 * w, off) * vec3(200, 185, 160) * (.5 + .5 * sqrt(max(1. - off * off, 0.))) * (1. - F) * (1. - RAIN.x);
    // Its glare in the eye falls with the square of the angle.
    if (dot(d, SUN) > 0.) c += SUNSHINE * 20. / (off * off + 2.);
    if (F > 0.) {
      // The moon with its seas, larger than it is, and the stars.
      vec2 face = (d - SUN * dot(d, SUN)).xy * 60.;
      float disc = smoothstep(3.8, 3.4, off) * step(0., dot(d, SUN));
      c += F * all.a * mix(stars(d), vec3(2.1, 1.8, 1.35) * (.45 + .75 * smoothstep(.3, .62, cloudy(face * 1.9 + 2.3, 4))), disc) / DIM;
    }
  }
  else {
    c = PART == 1 ? sea(v, far) : PART == 2 ? land(v, far) : PART == 3 ? pier(v, far) : PART == 4 ? stone(v, far) : PART == 9 ? thrown(v) : PART == 10 ? boat(v, far) : grass(v);
    if (PART < 4 || PART == 10) c = haze(c, far);
  }
  // Exposed and balanced to white for the day outside, then squeezed as in interior.frag.
  c *= vec3(2.2, 2.5, 2.95) * DIM * EV.y;
  // Like all of the room it is less sharp while the camera looks at something close.
  o = vec4(sqrt(c / (1. + max(c.r, max(c.g, c.b)))), min(1.4 - EV.z, 1.));
}
