#version 300 es
// The interior's surfaces, metallic-roughness. Diffuse light is looked up: light.rs traced what
// arrives everywhere, and from which side most of it comes. The floor and the table mirror the
// room as page.js drew it upside down, and everything else mirrors the room from its middle.
// page.js compiles this once for each PART, so that no pixel pays for code of another: 0 paint and metal, 1 the
// curtains, 2 the glass star, 3 the panes, 4 the wood of the floor and the table and 5 the puzzle. PASS is 1 for what a mirror or the cube sees of
// them, 0 for the player's own view, and 2 for the puzzle from above, which tells what lies under its pieces how much light they leave.
#define PART 0
#define PASS 0
precision highp float;
precision highp sampler2D;
precision highp samplerCube;
uniform mat4 V;
uniform vec3 E;     // eye
// To the sun, and how wide it is a metre away; its light, which goes at night, and the curtains' plane; what cloth passes on, and their
// hem; what it lets through, and their head; the room's corner; the table's; their plane
// in the atlas; and how far from the chart of the left and the right one's front that of its back is. The room's
// and the table's w are the metres of cloth to a texel of light, along and up. Then the table's top in the atlas; the
// camera's exposure and white balance, and the night's share of the light; how the light switch's rocker leans, for interior.vert; the
// overcast sky's share of the day, how hard it rains, how wet everything is, and how much of the lamp is on; the lean of the four in the niche;
// a flash of lightning as outside.frag has it, and in w how much of the overcast sky's light it lends the room; and last the mirror ball's spots: how bright,
// how far it has turned, and how far above its place it is.
uniform vec4 K[LIGHT_CONSTANTS];
uniform vec4 B[DRAPE_HIGH];  // the edges of the left and the right curtain, from hem to head
uniform vec4 J;     // how the star is turned, as a cosine and a sine, and how far the panel is in the wall and to the side
uniform vec2 DJ;    // how far the star has turned since its light in A was found, as a cosine and a sine
uniform vec2 M;     // 1 for a mirror's or the cube's picture, 0 for the player's, -1 without mirrors; and the height that a mirror's room ends at
uniform sampler2D L, D, S, W, T, R, Q, A;  // light, where from, sun, boards, tile, the room under the floor and under the table, the light around the star
uniform sampler2D F, I;  // the puzzle: how high its pieces lie over the table, seen from above, and in g where one is in the hand; and its picture
uniform vec4 Z[PIECES + 1];  // as in interior.vert
uniform samplerCube C;
uniform highp sampler3D O;  // smooth noise in a, and bumps (clouds.frag)
uniform vec4 EV;    // the exposure of the room and of what is outside, and what is sharp, as 1 over its metres (eye.rs)
in vec3 P;
centroid in vec2 U;  // on the right curtain 2 more
centroid in vec3 N;
flat in int mat;
centroid in float G;
out vec4 o;
const float PI = 3.14159265;

float hash(vec2 p) {
  p = fract(p * vec2(.1031, .1973) + .37);
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f *= f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}

// ---------------------------------------------------------------- the curtains
// Where the sun's ray to p goes through the curtains' plane, and how far from p that is.
vec3 veil(vec3 p) {
  float k = (-K[1].w - p.z) / K[0].z;
  return vec3(p.xy + K[0].xy * k, k);
}
// How much of the sun the curtains keep from p. The farther away an edge is, the softer.
float covered(vec3 p) {
  vec3 q = veil(p);
  if (q.z <= 0. || q.y > K[3].w) return 0.;
  float v = clamp((q.y - K[2].w) / (K[3].w - K[2].w), 0., 1.) * float(DRAPE_HIGH - 1), r = K[0].w * q.z + .001;
  int j = min(int(v), DRAPE_HIGH - 2);
  vec4 e = smoothstep(-r, r, (q.x - mix(B[j], B[j + 1], v - float(j))) * vec4(1, -1, 1, -1));
  return (e.x * e.y + e.z * e.w) * smoothstep(-r, r, q.y - K[2].w);
}

// ---------------------------------------------------------------- outside
#include sky.glsl
// What comes through the window, for the pictures in the floor, the table and the metal: as bright as it is
// for the room (sky in scene.rs), and without what is too small to see there. outside.frag draws the real view.
vec3 outside(vec3 d) {
  vec3 c = mix(air(d), vec3(.95, .97, 1.), .55 - .3 * clamp(d.y, 0., 1.)) * K[1].rgb / SUNLIGHT;
  c = mix(c, (1. - K[9].w) * (vec3(1.1, 1.35, 1.4) + vec3(1.2, 1.3, 1.3) * smoothstep(-.12, 0., d.y)), smoothstep(.004, -.004, d.y));
  // While it rains it is dark too, and the sky is a grey pall over a grey sea.
  c = mix(c, (1. - K[9].w) * (d.y < 0. ? GREY * .3 : overcast(d)) * vec3(4.46, 4.61, 4.75), K[11].x);
  c += K[13].w * overcast(d) * vec3(4.46, 4.61, 4.75);
  // At night K[1] is dark. What the moon gives is hardly more.
  return c + K[9].w * vec3(.0013, .0016, .0024);
}

// ---------------------------------------------------------------- what a surface mirrors
// The room from its middle, as p would see it along d. In w is more than 8 for the window.
vec4 around(vec3 p, vec3 d, float rough) {
  vec3 low = vec3(-K[4].x, 0, K[4].z), high = vec3(K[4].x, K[4].y, -K[4].z);
  vec3 to = (mix(low, high, step(0., d)) - p) / (d + vec3(equal(d, vec3(0))) * 1e-5);
  float far = max(min(to.x, min(to.y, to.z)), 0.);
  return textureLod(C, p + d * far - vec3(0, 1.35, 0), 7. * rough * (1.7 - .7 * rough));
}

// Where the mirrored room has the point p, which is really above the plane.
vec2 below(vec3 p, float plane) {
  vec4 c = V * vec4(p.x, 2. * plane - p.y, p.z, 1);
  return c.xy / c.w * .5 + .5;
}
vec3 level(sampler2D room, vec3 v, vec3 n, float alpha, float plane) {
  vec2 size = vec2(textureSize(room, 0));
  vec3 r = reflect(-v, n);
  // How far away what it mirrors is, from its height above the plane.
  float high = textureLod(room, below(P, plane), 4.).a, away = clamp(high / max(r.y, .05), .01, 14.), near = distance(E, P);
  float spread = 2. * alpha * away / (away + near) * .5 * FOCAL * min(size.x, size.y);
  float lod = clamp(log2(spread * max(v.y, .2) + .7), 0., 7.);
  // A rough surface smears towards the eye more than across.
  vec3 t = normalize(vec3(v.x, 0, v.z) + vec3(1e-4, 0, 0)), c = vec3(0);
  float sum = 0.;
  for (int i = -3; i < 4; i++) {
    float k = float(i) * .42, w = exp(-k * k * 1.3);
    vec3 d = reflect(-v, normalize(n + t * alpha * k));
    d.y = max(d.y, .01);
    c += w * textureLod(room, below(P + d * away, plane), lod).rgb;
    sum += w;
  }
  return c / sum;
}

// ---------------------------------------------------------------- wood
// Boards along p.x, `size` long and wide, each with its own place in the texture. Returns the
// colour and the height, and in `slope` how it falls along and across.
vec4 boards(vec2 p, vec2 size, float from, vec2 dx, vec2 dy, out vec2 slope, out float own) {
  float lane = floor(p.y / size.y);
  p.x += size.x * hash(vec2(lane, from));
  vec2 cell = vec2(floor(p.x / size.x), lane), f = p - cell * size;
  own = hash(cell + from * 7.3);
  float other = hash(cell.yx + 19.1 + from);
  vec2 way = vec2(own > .5 ? 1. : -1., other > .5 ? 1. : -1.);
  vec2 scale = vec2(.5, 1. / (.14 * float(WOOD_LANES)));
  vec2 middle = vec2((.5 * size.x + (2. - size.x) * fract(own * 13.7)) * .5, (floor(other * 7.99) + .5) / float(WOOD_LANES));
  vec2 at = middle + (f - .5 * size) * way * scale;
  dx *= scale;
  dy *= scale;
  vec4 c = textureGrad(W, at, dx, dy);
  // Whatever the size of the texture, the slope is that over a texel of WOOD_LONG.
  vec2 whole = vec2(textureSize(W, 0)), texel = 1. / whole;
  slope = vec2(textureGrad(W, at + vec2(texel.x, 0), dx, dy).a, textureGrad(W, at + vec2(0, texel.y), dx, dy).a) - c.a;
  slope *= way * vec2(.05, .16) * whole / vec2(WOOD_LONG, 2 * WOOD_LONG);
  return vec4(c.rgb * c.rgb, c.a);
}
vec4 boards(vec2 p, vec2 size, float from, out vec2 slope, out float own) { return boards(p, size, from, dFdx(p), dFdy(p), slope, own); }
const vec3 STAIN = vec3(.375, .288, .252); // the table's

// ---------------------------------------------------------------- the star
// The glass on the table. star.rs has its shape and colours, and has traced what it does to the light. Here a ray from the
// eye goes through the same planes. Places are metres from its foot's middle: right, towards the window and up, before it was
// turned. room() turns them to where they are.
const vec3 SLOPE = vec3(1. / STAR_LONG, (1. - STAR_WIDE / STAR_LONG) / STAR_WIDE, 1. / STAR_HIGH);
const float DENSE = 1.52;
// The planes around a point: two slopes, the rim below each, the foot, and the two that it shares with its neighbours.
// The way that each looks, and how far out it is.
vec4 plane(int i) {
  float a = i % 2 == 0 ? 1. : -1.;
  return i < 2 ? vec4(SLOPE * vec3(1, a, 1), 1. + STAR_RIM * SLOPE.z) : i < 4 ? vec4(SLOPE.x, SLOPE.y * a, 0, 1) : i < 5 ? vec4(0, 0, -1, 0) : vec4(-1, -a, 0, 0);
}
const vec2 STAR = vec2(STAR_X, STAR_Y);
vec2 room(vec2 v) { return vec2(J.x * v.x - J.y * v.y, J.y * v.x + J.x * v.y); }
// In the axes of point k, which is green, blue, red or yellow: out along it, across it and up. And back.
vec3 into(int k, vec3 v) { return k == 0 ? v.yxz : k == 1 ? v : k == 2 ? vec3(-v.y, v.xz) : vec3(-v.x, v.yz); }
vec3 back(int k, vec3 v) { return k == 0 ? v.yxz : k == 1 ? v : k == 2 ? vec3(v.y, -v.x, v.z) : vec3(-v.x, v.yz); }
// What is left of light after `far` metres of it.
vec3 faded(int k, float far) {
  return exp(-far * (k == 0 ? vec3(75, 9, 50) : k == 1 ? vec3(90, 38, 6) : k == 2 ? vec3(6, 95, 90) : vec3(4, 16, 110)));
}

// ---------------------------------------------------------------- the mirror ball
// In the niche, with four lamps in the star's colours above it. disco.rs moves it. Its mirrors stand in rows.
const vec3 BALL = vec3(BALL_X, BALL_Z, -BALL_Y);
// In which of its mirrors, each `size` radians wide, a direction from its middle is, and how far from the middle of that: along the row and up.
vec2 facet(vec3 d, float size, out vec2 cell) {
  float up = asin(clamp(d.y, -1., 1.)), row = floor(up / size), middle = (row + .5) * size, round_ = 2. * PI * max(cos(middle), .01), many = max(floor(round_ / size + .5), 3.);
  float at = fract(atan(d.z, d.x) / (2. * PI) + K[14].y + hash(vec2(row, 3.1))) * many;
  cell = vec2(floor(at), row);
  return vec2((at - cell.x - .5) / many * round_, up - middle);
}
// The spots that it throws on what is at p and looks along n. The light goes out through the niche's opening, and none gets through the table.
vec3 spots(vec3 p, vec3 n) {
  // The cube map holds still, so it goes without them.
  if (K[14].x == 0. || PASS == 1 && M.y < 0.) return vec3(0);
  vec3 to = p - BALL;
  float far = length(to), lit = max(-dot(n, to) / far, 0.);
  if (p.x < NICHE_X) {
    vec3 hole = BALL + to * (NICHE_X - BALL_X) / to.x;
    vec2 at = vec2(-hole.z, hole.y) - vec2(NICHE_Y, NICHE_Z), edge = min(at, vec2(NICHE_WIDE, NICHE_TALL) - at);
    lit *= smoothstep(-.004, .004, min(edge.x, edge.y));
    vec2 top = BALL.xz + to.xz * (K[5].z - BALL.y) / min(to.y, -1e-3);
    if (p.y < K[5].z - .01 && all(lessThan(abs(top), K[5].xy))) lit = 0.;
  }
  if (lit == 0.) return vec3(0);
  vec2 cell, at = facet(to / far, .17, cell);
  float own = hash(cell + 7.7);
  // No mirror sits quite straight, and some are blind.
  at += (vec2(own, fract(own * 17.)) - .5) * .07;
  return K[14].x * lit / (.8 + .07 * far * far) * step(.12, fract(own * 91.)) * smoothstep(.046, .03, length(at)) * faded(int(fract(own * 53.) * 4.), .025);
}

// Where the star had what it has at q now, when its light was found.
vec2 before(vec2 q) { return vec2(DJ.x * q.x + DJ.y * q.y, DJ.x * q.y - DJ.y * q.x); }
vec4 around_star(vec2 q) {
  vec2 at = clamp(((q - vec2(0, CAST_Y - STAR_Y)) / CAST_WIDE + .5) * float(CAST_SIDE), .5, float(CAST_SIDE) - .5);
  return textureLod(A, at / vec2(CAST_SIDE, CAST_SIDE + SOFT_SIDE), 0.);
}
// The sun on the table's top at q, a place in the room from the star's middle, against all of it, and in w how much there would be without the star. Both
// are without the curtains.
// `known`: how far this is inside the texture of the star's surroundings.
vec4 sunny(vec2 q, out float known) {
  vec2 edge = .5 - abs(q - vec2(0, CAST_Y - STAR_Y)) / CAST_WIDE;
  known = smoothstep(0., .06, min(edge.x, edge.y));
  // What the star takes and adds turns with it until it is found anew. What the window's frame keeps stays where it is.
  vec4 here = around_star(q), then = around_star(before(q));
  return vec4(max(here.a + then.rgb - then.a, 0.), here.a);
}
// What the star leaves of all other light on the table's top at q.
vec3 soft(vec2 q) {
  q = before(q);
  vec2 edge = .5 * SOFT_WIDE - abs(q);
  float known = smoothstep(0., .04, min(edge.x, edge.y));
  vec2 at = (clamp((q / SOFT_WIDE + .5) * float(SOFT_SIDE), .5, float(SOFT_SIDE) - .5) + vec2(0, CAST_SIDE)) / vec2(CAST_SIDE, CAST_SIDE + SOFT_SIDE);
  // By day, by night and under an overcast sky, beside each other. By day the lamp adds too little to see here.
  vec2 next = vec2(float(SOFT_SIDE) / float(CAST_SIDE), 0);
  return mix(vec3(1), mix(mix(textureLod(A, at, 0.), textureLod(A, at + 2. * next, 0.), K[11].x), textureLod(A, at + next, 0.), K[9].w).rgb, known);
}
// How much of the sun and of all other light the pieces of the puzzle leave at a place in the room, `high` over the table's top.
vec2 beneath(vec2 place, float high) {
  vec2 at = place / K[5].xy * .5 + .5, to = vec2(K[0].x, -K[0].z) / K[0].y / K[5].xy * .5;
  vec2 left = vec2(1);
  // Towards the sun, farther and farther.
  for (int i = 0; i < 4; i++) {
    float up = .0007 * exp2(1.3 * float(i));
    left.x = min(left.x, smoothstep(.0006, -.0002, textureLod(F, at + to * up, .5 * float(i)).r * PIECES_HIGH - high - up));
  }
  // Gaps between them are dark.
  left.y -= .45 * smoothstep(.0002, .0025, textureLod(F, at, 1.5).r * PIECES_HIGH - high) + .25 * smoothstep(0., .002, textureLod(F, at, 3.5).r * PIECES_HIGH - high);
  float over = Z[PIECES].x - high;
  if (over > 0.) left *= 1. - vec2(1, .8) * vec2(textureLod(F, at + to * over, min(over * 60., 2.)).g, textureLod(F, at, 1.5 + min(over * 120., 3.)).g);
  return left;
}
// The light on the table's top at q.
vec3 lit(vec2 q) {
  vec2 place = q + STAR, at = K[8].xy + K[8].zw * place;
  float known;
  vec4 near = sunny(q, known);
  // The curtains count where the light lands. Glass bends it by less than their edges are soft or their folds deep.
  vec3 sun = mix(vec3(textureLod(S, at, 0.).r), near.rgb, known) * mix(vec3(1), K[3].rgb, covered(vec3(place.x, K[5].z, -place.y)));
  return textureLod(L, at, 0.).rgb * soft(q) + K[1].rgb * K[0].y * sun + spots(vec3(place.x, K[5].z, -place.y), vec3(0, 1, 0));
}
// The foot is ground, so that it is as white as the light on it.
vec3 foot(vec2 q) { return .62 * lit(room(q)) / PI; }
// What there is to see from q along d, but for the star itself.
vec3 beyond(vec3 q, vec3 d) {
  q.xy = room(q.xy);
  d.xy = room(d.xy);
  vec2 at = q.xy - d.xy * q.z / min(d.z, -1e-4), place = at + STAR;
  if (d.z < 0. && all(lessThan(abs(place), K[5].xy))) {
    vec2 slope;
    float own;
    vec4 wood = boards(vec2(.95 - place.y, place.x + 4.95), vec2(1.9, .1125), 6., vec2(.002, 0), vec2(0, .002), slope, own);
    return wood.rgb * STAIN * (.86 + .28 * own) * lit(at) / PI;
  }
  vec4 c = around(vec3(q.x + STAR_X, q.z + K[5].z, -q.y - STAR_Y), vec3(d.x, d.z, -d.y), 0.);
  // Eyes are used to the day behind the window.
  return c.rgb * mix(1., .3, smoothstep(4., 8., c.a));
}
// The same with the star, as light that leaves one point of it sees another.
vec3 across(vec3 q, vec3 d) {
  for (int k = 0; k < 4; k++) {
    vec3 o = into(k, q), a = into(k, d);
    float from = 1e-4, to = 9.;
    for (int i = 0; i < 7; i++) {
      vec4 n = plane(i);
      float left = n.w - dot(n.xyz, o), pace = dot(n.xyz, a), t = left / (abs(pace) < 1e-6 ? 1e-6 : pace);
      if (pace < 0.) from = max(from, t);
      else to = min(to, t);
    }
    if (from < to) {
      q += d * to;
      return .9 * faded(k, to - from) * (q.z < 1e-4 ? foot(q.xy) : beyond(q, d));
    }
  }
  return beyond(q, d);
}
// How much a surface mirrors. c and k: how straight light meets it and goes on, eta: how much denser what it leaves is.
float mirrored(float c, float k, float eta) {
  vec2 r = vec2(eta * c - k, eta * k - c) / vec2(eta * c + k, eta * k + c);
  return .5 * dot(r, r);
}

vec3 star(vec3 v) {
  mat2 back_ = mat2(J.x, -J.y, J.y, J.x);
  vec3 q = vec3(back_ * (vec2(P.x, -P.z) - STAR), P.y - K[5].z), d = vec3(back_ * vec2(-v.x, v.z), -v.y), sun = vec3(back_ * vec2(K[0].x, -K[0].z), K[0].y);
  int k = abs(q.x) > abs(q.y) ? q.x > 0. ? 1 : 3 : q.y > 0. ? 0 : 2;
  // The edges are polished round, a millimetre wide or as wide as a pixel.
  vec3 apart = fwidth(P);
  float wide = max(.0007, .6 * max(apart.x, max(apart.y, apart.z)));
  vec3 n = normalize(back(k, SLOPE * vec3(1, clamp(into(k, q).y / wide, -1., 1.), smoothstep(-wide, wide, q.z - STAR_RIM))));
  n = normalize(n - d * max(.02 + dot(n, d), 0.));
  float c = -dot(d, n), g = sqrt(1. - (1. - c * c) / (DENSE * DENSE)), share = mirrored(c, g, 1. / DENSE);
  vec3 seen = across(q, reflect(d, n)) * share, left = vec3(1. - share);
  // The sun in it, where no curtain is in the way.
  float known, nl = dot(n, sun), nh = max(dot(n, normalize(sun - d)), 0.), e = nh * nh * (1.6e-5 - 1.) + 1.;
  if (nl > 0.) seen += K[1].rgb * nl * sunny(room(q.xy - sun.xy * q.z / sun.z), known).a * (1. - covered(P)) * share * min(1.6e-5 / (PI * e * e), 200.) * .25;
  d = d / DENSE + n * (c / DENSE - g);
  for (int i = 0; i < 9; i++) {
    // The nearest of the planes around this point of the star.
    vec3 o = into(k, q), a = into(k, d);
    float t = 9.;
    int side = 4;
    for (int j = 0; j < 7; j++) {
      vec4 m = plane(j);
      float pace = dot(m.xyz, a), s = max(m.w - dot(m.xyz, o), 0.) / max(pace, 1e-6);
      if (pace > 1e-6 && s < t) t = s, side = j;
    }
    q += d * t;
    left *= faded(k, t);
    if (side == 4) return seen + left * foot(q.xy);
    if (side > 4) {
      k = side == 5 ? 1 - k % 2 : 3 - k % 2;
      continue;
    }
    n = normalize(back(k, plane(side).xyz));
    c = dot(d, n);
    g = 1. - DENSE * DENSE * (1. - c * c);
    if (g > 0.) {
      g = sqrt(g);
      share = mirrored(c, g, DENSE);
      seen += left * (1. - share) * across(q, d * DENSE + n * (g - DENSE * c));
      left *= share;
      if (max(left.r, max(left.g, left.b)) < .02) break;
    }
    d = reflect(d, n);
  }
  return seen;
}

// The panes, all three in one: the insulated glass of the inner sashes, where this is drawn, and the single one behind it. Each
// lets the view through and mirrors the room a little, on both of its sides. page.js blends the result over the view. The
// gas between the two of the insulated glass bends them apart, so each has a picture of its own, and a film of metal on one of
// them colours what it mirrors.
vec4 panes(vec3 v, vec3 g) {
  vec3 c = vec3(0);
  float through = 1.;
  for (int i = 0; i < 3; i++) {
    // From the inside out: how far behind the first one it stands, and how it is bent.
    float deep = i < 1 ? 0. : i < 2 ? .02 : .121, bow = i < 1 ? .012 : i < 2 ? -.012 : 0.;
    vec3 p = P - v * deep / max(v.z, .05), n = normalize(g + vec3((p.xy - vec2(sign(p.x) * .475, 1.4)) * bow, 0));
    float once = .04 + .96 * pow(1. - abs(dot(v, n)), 5.), share = 2. * once / (1. + once);
    c += through * around(p, reflect(-v, n), 0.).rgb * (i < 2 ? vec3(1.3, .9, 1.15) : vec3(1)) * share;
    through *= 1. - share;
  }
  // Salt and dust on the outer one, wiped here and there and run down with the rain. Sunlight that comes through lights them up, most where it nearly
  // meets the eye. The camera looks past them, so they have no sharp edges.
  vec3 q = vec3(P.xy, 0);
  vec4 down = texture(O, vec3(P.x * 3.1, P.y * .23, .6));
  float film = texture(O, q * .43 + .2).a, runs = down.a, spots = down.r;
  vec2 off = abs(vec2(abs(P.x) - .49, P.y - 1.4)) - vec2(.36, .72);
  float dirt = .16 + .5 * smoothstep(.42, .7, film) * (.4 + .6 * smoothstep(.4, .62, runs)) + .35 * smoothstep(.5, .75, spots) * smoothstep(.45, .6, film) + .5 * smoothstep(-.1, .1, max(off.x, off.y));
  float day = (1. - K[9].w) * (1. - .9 * K[11].x);
  c = c * K[9].rgb * .13 * EV.x + day * dirt * EV.y * vec3(12.3, 12.2, 11.8) * (.003 + .034 * min(turning(max(dot(-v, K[0].xyz), 0.), .72), 1.2));
  return vec4(c, through * (1. - .09 * dirt * day));
}
// Squeezed below 1, so that the samples of an edge against the window average well, and its root, which needs fewer
// bits. lens.frag undoes both.
vec3 squeeze(vec3 c) { return sqrt(c / (1. + max(c.r, max(c.g, c.b)))); }

// How much of the light on a wall reaches a place `deep` behind it, from the edges of the niche's opening.
float ajar(float deep) {
  vec2 at = vec2(-P.z, P.y) - vec2(NICHE_Y, NICHE_Z);
  vec4 edge = max(vec4(at, vec2(NICHE_WIDE, NICHE_TALL) - at), 0.) + 1e-4;
  edge = .5 + .5 * edge / sqrt(edge * edge + deep * deep);
  return edge.x * edge.y * edge.z * edge.w;
}

void main() {
  // A mirror shows what is above it. The cube is seen from under the lamp, which would be in the way.
  if (PASS == 2) {
    float high = P.y - K[5].z;
    o = vec4(mat == MAT_LIFTED ? vec2(0, 1) : vec2(high / PIECES_HIGH, 0), 0, 1);
    return;
  }
  if ((PASS == 1 || PART == 2) && M.x > .5 && (P.y < M.y + .001 || M.y < 0. && P.y > 1.4 && P.y < 2.59 && dot(P.xz, P.xz) < .1)) discard;
  // A curtain is one sheet with a front, into the room, and a back.
  bool back = PART == 1 && !gl_FrontFacing;
  vec2 at = U;
  if (U.x > 1.) at -= 2.;
  if (back) at += U.x > 1. ? K[7].zw : K[7].xy;
  // A piece of the puzzle has the light of the table under it.
  if (PART == 5) at = K[8].xy + K[8].zw * vec2(P.x, -P.z);
  vec3 v = normalize(E - P), g = normalize(back ? -N : N), n = g, base = vec3(.8), c;
  if (PART == 3) {
    vec4 glass = panes(v, g);
    // What is blended is a root already: right over a view of middling brightness, and close to it over any other.
    float seen = .3 * glass.a;
    c = glass.rgb / (1. + max(glass.r, max(glass.g, glass.b)));
    o = vec4(sqrt(seen + c) - sqrt(seen), sqrt(glass.a));
    return;
  }
  if (PART == 2) {
    c = star(v);
  } else if (PART == 1) {
    // The weave goes with the cloth: U in metres of it.
    vec4 weave = texture(T, at * vec2(textureSize(L, 0)) * vec2(K[4].w, K[5].w) / .055);
    float sun = G * texture(S, K[6].xy + veil(P).yx * K[6].zw).r;
    // Thin places between thick threads let more of the sun through. The side towards the window has the sun on it.
    // Cloth mirrors nothing, not even at a flat angle.
    vec3 light = texture(L, at).rgb * (.45 + 1.1 * weave.a) + K[1].rgb * sun * (!back ? K[2].rgb * (1.9 - 1.8 * weave.b) : vec3(.25, .012, .014)) + vec3(.45, .03, .035) * spots(P, g);
    c = light * (1. + vec3(.3, .1, .1) * pow(1. - max(dot(v, g), 0.), 3.)) / PI;
  } else if (PART == 0 && PASS == 1 && mat == MAT_OUTSIDE) {
    c = outside(-v);
  } else if (PART == 0 && mat == MAT_BULB) {
    // Frosted glass, when it is off.
    c = mix(.7 * around(P, g, 1.).rgb, vec3(16, 11.4, 6.6) * (.45 + .55 * max(dot(v, g), 0.)), K[11].w);
  } else if (PART == 0 && mat == MAT_SPOT) {
    // Coloured glass, with a light behind it or without.
    int k = (P.x > BALL_X ? 1 : 0) + (-P.z > BALL_Y ? 2 : 0);
    c = faded(k, .02) * (.25 * around(P, g, 1.).rgb + K[14].x * (.5 + 1.5 * max(dot(v, g), 0.))) + .04 * around(P, reflect(-v, g), .1).rgb;
  } else if (PART == 0 && mat == MAT_BALL) {
    vec3 q = P - BALL - vec3(0, K[14].z, 0);
    c = vec3(0);
    if (length(q) > BALL_R + .0005) c = vec3(.87, .64, .32) * around(P, reflect(-v, g), .3).rgb;
    else {
      // Each mirror is flat, so all of it looks as its middle does. Between them is dark glue.
      const float SIZE = .23;
      vec2 cell, at = facet(g, SIZE, cell);
      vec3 east = normalize(vec3(-g.z, 0, g.x)), north = cross(east, g);
      float own = hash(cell + 7.7), wide = fwidth(g.x) + fwidth(g.y) + fwidth(g.z);
      n = normalize(g - east * (at.x + .05 * (own - .5)) - north * (at.y + .05 * (fract(own * 17.) - .5)));
      vec3 r = reflect(-v, n);
      c = .85 * around(P, r, 0.).rgb;
      for (int k = 0; k < 4; k++) {
        vec3 lamp = normalize(vec3(BALL_X + (k % 2 == 1 ? .075 : -.075), NICHE_Z + NICHE_TALL, -BALL_Y - (k > 1 ? .11 : -.11)) - P);
        c += K[14].x * faded(k, .02) * (6. * smoothstep(.93, .98, dot(r, lamp)) + .12 * max(dot(n, lamp), 0.));
      }
      c *= mix(.6, .06 + .94 * smoothstep(.5 * SIZE, .4 * SIZE, max(abs(at.x), abs(at.y))), smoothstep(.2, .05, wide));
    }
  } else {
    float rough = .5, metal = 0., gloss = .04, dark = 1.;
    vec3 light = texture(L, at).rgb, from = texture(D, at).rgb;
    // What the sun gives without the curtains, and through them.
    vec2 slope;
    float sun = texture(S, at).r, hidden = sun > 0. ? covered(P) : 0.;
    vec3 way = abs(g), bare = vec3(sun * (1. - hidden)), veiled = K[3].rgb * sun * hidden;
    if (PART == 5) {
      float high = P.y - K[5].z, known;
      vec2 place = vec2(P.x, -P.z), left = beneath(place, high);
      // Where the sun's ray to it would reach the table.
      vec4 near = sunny(place - vec2(K[0].x, -K[0].z) / K[0].y * high - STAR, known);
      bare = mix(bare, near.rgb * (1. - hidden), known) * left.x;
      veiled = mix(veiled, near.rgb * K[3].rgb * hidden, known) * left.x;
      light *= left.y * soft(place - STAR);
      // Printed paper on grey board. Its cut edge is worn.
      vec3 ink = pow(texture(I, U).rgb, vec3(2.3));
      ink = max(mix(vec3(dot(ink, vec3(.3, .6, .1))), ink, 1.25), 0.);
      float paper = smoothstep(.3, .6, g.y) , fibre = noise(P.xz * 1900.);
      base = mix(vec3(.36, .33, .28) * (.8 + .4 * fibre), min(1.35 * ink, .92) * mix(.45, 1., smoothstep(-.3, .9, G)), paper);
      rough = mix(.95, .7, paper);
      gloss = .015;
    } else if (PART == 4 && mat == MAT_FLOOR) {
      const vec2 size = vec2(1.6, .14);
      float own;
      vec2 p = vec2(P.z + 9., P.x + 7.03);
      vec4 wood = boards(p, size, 1., slope, own);
      // The joints, and the rounded edges beside them.
      float lane = floor(p.y / size.y);
      vec2 f = fract(vec2(p.x + size.x * hash(vec2(lane, 1)), p.y) / size), edge = (.5 - abs(f - .5)) * size, w = fwidth(p) + 1e-5;
      vec2 joint = smoothstep(vec2(.0009) + w, vec2(.0004), edge) * min(vec2(1), .0013 / w);
      vec2 round = smoothstep(vec2(.0035), vec2(.0005), edge) * min(vec2(1), .003 / w) * sign(f - .5);
      base = wood.rgb * (.82 + .36 * own) * mix(vec3(1.03, 1, .95), vec3(.97, 1, 1.06), fract(own * 5.3));
      dark = 1. - .85 * max(joint.x, joint.y);
      // No board lies quite level.
      slope += round * -.28 + (vec2(own, fract(own * 7.7)) - .5) * .009 + .0022 * cos(p * vec2(4.1, 47.) + own * 40.);
      n = normalize(vec3(-slope.y, 1, -slope.x));
      rough = .3 + .22 * (1. - wood.a) + .05 * noise(p * 3.);
    } else if (PART == 4) {
      vec3 a = mat == MAT_TABLE || mat == MAT_NICHE && way.z < .5 ? vec3(0, 0, 1) : mat != MAT_TABLE_ACROSS ? vec3(0, 1, 0) : vec3(1, 0, 0);
      vec3 b = abs(cross(a, way.x > max(way.y, way.z) ? vec3(1, 0, 0) : way.y > way.z ? vec3(0, 1, 0) : vec3(0, 0, 1)));
      if (dot(b, b) < .5) b = a.x > .5 ? vec3(0, 1, 0) : vec3(1, 0, 0);
      float own;
      vec4 wood = boards(vec2(dot(P, a) + .95, dot(P, b) + 4.95), vec2(1.9, .1125), 3. + float(mat), slope, own);
      base = wood.rgb * (mat == MAT_NICHE ? vec3(1) : STAIN) * (.86 + .28 * own);
      // The niche's light is that of the open one. Behind the panel there is as much of it as the panel lets in.
      if (mat == MAT_NICHE && P.x > NICHE_X + J.z) light *= J.w / NICHE_WIDE;
      if (mat == MAT_TABLE && g.y > .999 && P.y > K[5].z - .001) {
        // Around the star.
        float known;
        vec2 q = vec2(P.x, -P.z) - STAR;
        vec4 near = sunny(q, known);
        light *= soft(q);
        bare = mix(bare, near.rgb * (1. - hidden), known);
        veiled = mix(veiled, near.rgb * K[3].rgb * hidden, known);
        if (PASS == 0) {
          vec2 left = beneath(vec2(P.x, -P.z), 0.);
          bare *= left.x, veiled *= left.x, light *= left.y;
        }
      }
      n = normalize(g - (a * slope.x + b * slope.y) * .55);
      rough = .27 + .2 * (1. - wood.a);
    } else if (mat == MAT_BRASS) {
      base = vec3(.87, .64, .32);
      rough = .27;
      metal = 1.;
    } else if (mat == MAT_SPACER) {
      base = vec3(.8, .81, .82);
      rough = .42;
      metal = 1.;
    } else if (mat == MAT_ENAMEL) {
      base = vec3(.82, .8, .74);
      rough = .35;
    } else if (mat == MAT_CABLE) {
      base = vec3(.03);
      light = around(P, g, 1.).rgb * PI;
    } else if (mat == MAT_ROCKER) {
      // It has the light of the wall behind it, more on the side where that comes from.
      base = vec3(.8, .8, .78);
      rough = .3;
      light *= .3 + .9 * max(dot(g, from), 0.);
    } else {
      // Paint: rolled on the walls, brushed on the wood. The panel takes its own along.
      vec3 q = P;
      if (mat == MAT_PANEL) q.xz -= vec2(J.z, -J.w), light *= ajar(J.z);
      vec2 p = way.x > max(way.y, way.z) ? q.zy : way.y > way.z ? q.xz : q.xy;
      vec3 a = way.x > max(way.y, way.z) ? vec3(0, 0, 1) : vec3(1, 0, 0), b = way.y > max(way.x, way.z) ? vec3(0, 0, 1) : vec3(0, 1, 0);
      slope = (texture(T, p / .42).rg - .502) * (mat == MAT_TRIM ? .1 : .5);
      n = normalize(g - a * slope.x - b * slope.y);
      base = mat == MAT_TRIM ? vec3(.8, .8, .78) : mat == MAT_CEILING ? vec3(.86, .86, .84) : vec3(.83, .82, .79) * (.985 + .03 * noise(p * 2.3));
      rough = mat == MAT_TRIM ? .34 : 1.;
      if (mat != MAT_TRIM) gloss = .02;
    }
    // As in the niche, for what is on its back.
    if (PART == 0 && P.x > NICHE_X + .1) light *= J.w / NICHE_WIDE;
    // Light from one side shades a relief, light from everywhere does not.
    light *= clamp(1. + dot(n - g, from) / max(dot(g, from), .22), .2, 2.2);
    // Between its corners a surface can seem to look away. An edge that turns within a pixel mirrors
    // as widely as a rough surface.
    n = normalize(n + v * max(.04 - dot(n, v), 0.));
    vec3 nx = dFdx(g), ny = dFdy(g);
    rough = pow(rough * rough * rough * rough + min(.5 * (dot(nx, nx) + dot(ny, ny)), .08), .25);
    vec3 l = K[0].xyz, half_ = normalize(l + v), f0 = mix(vec3(gloss), base, metal);
    float nl = max(dot(n, l), 0.), nv = max(dot(n, v), .001), nh = max(dot(n, half_), 0.), alpha = rough * rough, a2 = alpha * alpha;
    vec3 on = K[1].rgb * bare * nl;
    // What the surface mirrors, by the split-sum fit of Karis.
    vec4 t = rough * vec4(-1, -.0275, -.572, .022) + vec4(1, .0425, 1.04, -.04);
    float a4 = min(t.x * t.x, exp2(-9.28 * nv)) * t.x + t.y;
    vec3 share = f0 * (-1.04 * a4 + t.z) + 1.04 * a4 + t.w;
    vec3 shine;
    if (PART == 4 && PASS == 0 && M.x == 0. && mat == MAT_FLOOR) shine = level(R, v, n, alpha, 0.);
    else if (PART == 4 && PASS == 0 && M.x == 0. && mat == MAT_TABLE && g.y > .999 && P.y > K[5].z - .001) shine = level(Q, v, n, alpha, K[5].z);
    else {
      shine = around(P, reflect(-v, n), rough).rgb;
      // Where less light arrives than in the middle of the room, less is mirrored too.
      if (metal < .5) shine *= clamp(dot(light, vec3(1)) / (dot(textureLod(C, g, 6.).rgb, vec3(1)) * PI + .01), 0., 1.3);
    }
    float d = nh * nh * (a2 - 1.) + 1., vis = .25 / mix(nl * nv, 1., alpha * .5 + .02);
    vec3 fresnel = f0 + (1. - f0) * pow(1. - max(dot(v, half_), 0.), 5.);
    c = base * (1. - metal) * (1. - share) * (light + spots(P, n) + on + K[1].rgb * veiled * max(dot(g, l), 0.)) / PI;
    c = (c + shine * share + on * fresnel * min(a2 / (PI * d * d), 60.) * vis) * dark;
  }
  if ((PASS == 1 || PART == 2) && M.x > .5) {
    o = vec4(min(c, 40.), mat == MAT_OUTSIDE ? 9. : P.y - M.y);
    return;
  }
  // How sharp it is goes along: the camera looks at one distance, and what is closer or farther away blurs (lens.frag). There are only four steps of that, so
  // its pixels take turns between two.
  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  o = vec4(squeeze(c * K[9].rgb * EV.x), PASS == 0 ? clamp(1.4 - abs(1. / distance(E, P) - EV.z), 0., 1.) + (turn - .5) / 3. : 1.);
}
