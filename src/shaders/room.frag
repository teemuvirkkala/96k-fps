#version 300 es
// 1. for cubic magnification of the material maps, 0. with #bilinear (game.js).
#define CUBIC 1.
// The page compiles this shader twice (renderer.js): true for the surfaces with
// the metal finish, false for the rest, which then hold none of its code. The
// compiler cannot know which M a program draws, so start a test for other
// surfaces with !METAL.
#define METAL true
// Whether daylight can reach what is drawn (light.glsl).
#define SKY false
// Whether the room is mirrored: a setting (light.glsl).
#define REFLECT false
precision highp float;
precision mediump sampler2DArray;
in vec3 P, N;
in vec2 U;
flat in float M;
flat in mediump vec3 glow;  // glow of the lamp or strip this pixel belongs to
uniform sampler2D D;  // micro slopes and height
uniform sampler2DArray A;  // albedo (sRGB) + gloss
uniform sampler2DArray B;  // tangent-space normal x, y + metalness + emission
uniform sampler2DArray surface;  // metalness, emission at half the side with 2048² maps, else B again
uniform sampler2D C;       // contact map of the baked room, top-down (world.rs)
uniform vec3 Y; // flashlight direction, zero when off
uniform vec4 Z; // vaporization origin and radius, zero for intact geometry
uniform vec4 J;            // impact position and intensity
uniform vec4 E;            // eye position, time
uniform float H;
uniform vec4 T; // first impacts in slab coordinates
uniform vec2 W; // lift and fixed door damage
uniform float X;           // 1: write linear colour for bloom (post.frag)
out vec4 o;
#include light.glsl

// Metal finish for the dark steel and the pipes, worked out per pixel so that
// it stays sharp at every map size.
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// Brushed streaks: value noise with cells of 1/f, about -.5 to .5. x runs
// along the streaks. They fade out as a cell gets near the pixel size px.
float streaks(vec2 p, vec2 f, vec2 px) {
  p *= f;
  vec2 i = floor(p), s = smoothstep(0., 1., p - i), e = vec2(1, 0);
  float n = mix(mix(hash(i), hash(i + e), s.x), mix(hash(i + e.yx), hash(i + 1.), s.x), s.y);
  return (n - .5) * (1. - smoothstep(.3, 1., px.y * f.y));
}
// One straight scratch in most cells of 1/f: its slope in xy, its cover in z.
// Thinner than a pixel, it keeps a pixel's width and loses strength instead.
vec3 scratch(vec2 p, float f, float px) {
  p = p * f + vec2(.3, .7) * f;
  vec2 i = floor(p), c = p - i - .5;
  float r = hash(i), a = 6.283 * hash(i + 17.), w = .006, d = max(px * f, w);
  vec2 t = vec2(cos(a), sin(a) * .5);
  t /= length(t);
  float x = dot(c, vec2(-t.y, t.x)) - (r - .5) * .4, y = abs(dot(c, t));
  float on = (1. - smoothstep(d * .5, d * 1.5, abs(x))) * w / d * (1. - smoothstep(.1, .15 + .3 * r, y)) * step(.35, r);
  return vec3(vec2(-t.y, t.x) * clamp(x / d, -1., 1.) * on, on);
}
// The share of a pixel w wide, centred on x, that lies between a and b.
float cover(float x, float a, float b, float w) {
  return clamp((min(x + w * .5, b) - max(x - w * .5, a)) / w, 0., 1.);
}
// Seams and rivets of the dark steel's 2 m x 1 m plates (ADR-0086): their slope
// in xy, their shade in z and the cover of a rivet's head in w. Lengths are in
// recipe units, 1/256 of U. t1 and t2 are the screen derivatives of U.
vec4 plate(vec2 p, vec2 t1, vec2 t2) {
  // Mirror the plate to one quarter: a runs from its centre, e from its edge.
  vec2 q = (fract(p * vec2(1, 2)) - .5) * vec2(256, 128), a = abs(q), e = vec2(128, 64) - a;
  vec2 px = max(sqrt(t1 * t1 + t2 * t2) * 256., 1e-4);
  // The groove: a dark floor up to 3 units from the edge, then a bevel of 3.
  // Under a wide pixel the bevels of both plates cancel out.
  vec2 k = e.x < e.y ? vec2(1, 0) : vec2(0, 1);
  float d = dot(e, k), w = dot(px, k);
  // The slope takes two pixels to turn, which softens the steps in its highlight.
  float bevel = cover(d, 3., 6., 2. * w) - cover(-d, 3., 6., 2. * w), ground = cover(d, -3., 3., w);
  // 16 x 8 rivets round the plate, evenly between the corner ones, which sit
  // 10 units from both edges. A lattice point further in has none.
  vec2 s = vec2(236. / 15., 108. / 7.), c = min((floor(a / s) + .5) * s, vec2(118, 54)), r = a - c;
  float l = length(r), on = c.x > 117. || c.y > 53. ? 1. - smoothstep(1.4, 4.8, max(px.x, px.y)) : 0.;
  r *= sign(q);
  // The pixel's width along the radius.
  w = max(length(vec2(dot(r, t1), dot(r, t2))) / max(l, .001) * 256., 1e-4);
  // A dome of radius 2.4 in a dark ring that reaches 3.2.
  float head = cover(l, -2.4, 2.4, w) * on, ring = cover(l, -3.2, 3.2, w) * on - head;
  return vec4(sign(q) * k * .9 * bevel + r * .2 * head, (1. - .87 * ground) * (1. - .85 * ring), head);
}

void main() {
  // Deck and wall panels (layers 0 and 1) break the 2 m repeat: each 1 m panel
  // shows one of its tile's four panels, maybe mirrored, picked by a hash of
  // where it is. Straight walls instead follow an 8 m reinforced layout.
  // Seams stay in place.
  vec2 t1 = dFdx(U), t2 = dFdy(U), w = vec2(1), q = U, G = floor(U * 2.);
  // Slabs (6,8) use steel. Their indicators (9,10) use strip lights.
  bool slab = METAL && (M == 6. || M == 8.);
  mediump float K = 1.;
  float layer = slab ? 2. : M >= 9. ? 7. : M;
  bool side = !METAL && M == 1. && abs(N.x) > .9999 && abs(N.y) < .0001;
  float bay = floor(G.x * .5);
  float slot = mod(bay, 4.);
  bool service = floor(bay * .25) == (P.x > 0. ? 0. : -1.);
  if (!METAL && M < 2.) {
    // Both walls, the vault and the end walls share coordinates: tell them apart.
    uvec2 c = uvec2(G + 64. + 128. * step(vec2(0, .001), vec2(P.x, -N.y)) + vec2(256. * step(0., N.z), 0));
    // Keep straight-wall reinforcements on the ribs' 8 m grid; hash only
    // after merging cells so each complete plate has one mirror and tone.
    if (side) {
      if (slot == 0.) layer = 9., c &= ~1u;
      else if (service && slot == 1.) layer = 8., c.y &= ~1u;
    }
    uint i = c.x * 0x9e3779b1u ^ c.y * 0x85ebca6bu;
    i ^= i >> 15; i *= 0x2c1b3c6du; i ^= i >> 12;
    w = vec2(i & 1u, i >> 1 & 1u) * 2. - 1.;
    // The lowest wall panels take the tile's lower row, which is dirtier.
    vec2 o = vec2(i >> 2 & 1u, abs(N.x) > .9 && P.y < 2.16 ? 1u : i >> 3 & 1u);
    if (side) {
      // The left and right wall UVs run in opposite vertical directions.
      w = vec2(1., -sign(N.x));
      // The tile's first panel is the vent, its last the plain one.
      if (layer == 1.) o = vec2(!(service && slot == 2. && mod(G.x, 2.) == 0. && P.y >= 2.16));
    }
    // Pair one ribbed plate with one hatch in each tall bay.
    if (layer == 8.) o.x = mod(G.x, 2.);
    q = (o + .5 + w * (U * 2. - G - .5)) * .5;
    if (layer >= 8.) {
      if (layer == 9.) q.x = U.x;
      q.y = U.y * w.y;
    }
    float tint = float((i >> 8) & 255u) / 127.5 - 1.;
    float wave = sin(dot(P, vec3(.73, 1.17, .51)))
               * sin(dot(P, vec3(-.41, .67, 1.31)));
    K = (1. + (side ? .02 : .07) * tint)
      * (1. + (side ? .05 : .08) * wave);
  }
  vec3 Q = vec3(q, layer);
  mediump vec4 a = texture(A, Q), b = texture(B, Q);
  // Where q jumps within a 2 x 2 block of pixels (at seams), the hardware would
  // pick the smallest mip level. Sample again there with the gradients of the
  // unshuffled coordinates; textureGrad everywhere costs much more.
  if (!METAL && dot(fwidth(q) - fwidth(U), vec2(1)) > .1) {
    a = textureGrad(A, Q, t1 * w, t2 * w);
    b = textureGrad(B, Q, t1 * w, t2 * w);
  }
  // Up close a level-0 texel covers several pixels and bilinear filtering
  // shows its grid, most of all in normal-mapped highlights. From 1 to 1.7
  // pixels per texel, blend in a cubic B-spline built from four bilinear taps
  // per map (GPU Gems 2, ch. 20). #bilinear in the address turns it off.
  float ts = float(textureSize(A, 0).x), bc = (1. - smoothstep(.6, 1., ts * max(length(t1), length(t2)))) * CUBIC;
  if (bc > 0.) {
    vec2 x = q * ts - .5, f = fract(x), e = 1. - f, i = x - f;
    // Six times the B-spline weights: w0 = e³, w1, w2, w3 = f³.
    vec2 w1 = 3. * f * f * f - 6. * f * f + 4., w3 = f * f * f, g0 = e * e * e + w1;
    vec2 s0 = (i - .5 + w1 / g0) / ts, s1 = (i + 1.5 + w3 / (6. - g0)) / ts;
    mediump vec4 ca = vec4(0), cb = vec4(0);
    for (int j = 0; j < 4; j++) {
      vec2 h = vec2(j & 1, j >> 1), g = mix(g0, 6. - g0, h) / 6.;
      vec3 s = vec3(mix(s0, s1, h), layer);
      ca += textureLod(A, s, 0.) * g.x * g.y;
      cb += textureLod(B, s, 0.) * g.x * g.y;
    }
    a = mix(a, ca, bc);
    b = mix(b, cb, bc);
  }
  // Compressed normals hold x and y only (ADR-0066).
  if (textureSize(surface, 0) != textureSize(B, 0)) b.zw = textureGrad(surface, Q, t1 * w, t2 * w).xy;
  a.rgb *= K;
  mediump float gw = fwidth(a.a);

  // Tangent frame from screen-space derivatives: no tangents in the vertices.
  vec3 n = normalize(N), d1 = dFdx(P), d2 = dFdy(P);
  mediump vec2 h = (b.xy * 2. - 1.) * w;
  // Sample before divergent branches. Keep both luminous materials clean.
  // A cargo face spans about 1 m, most other tiles span 2 m.
  float repeats = M == 5. ? 4. : 8.;
  mediump vec3 micro = texture(D, U * repeats).rgb - .5;
  // Half-frequency scores stay continuous across shuffled panels. Stretch
  // along pipe axes (U.x) and transform slopes back into the tangent frame.
  vec2 scale = M == 3. ? vec2(.25, 1) : vec2(1);
  mediump vec2 mid = texture(D, (U * scale).yx * (repeats * .5) + vec2(.37, .13)).yx - .5;
  micro.xy += mid * scale * (M == 0. ? .35 : .65);
  if (M == 4. || M >= 7.) micro = vec3(0);
  a.rgb *= 1. + micro.z * .85;
  a.a = clamp(a.a + micro.z * .45, 0., 1.);
  // Layers 2 and 3. room.vert picks their surfaces: keep the two in step.
  if (METAL) {
    vec2 px = max(abs(t1), abs(t2)), F = U;
    mediump vec4 relief = layer == 2. ? plate(U, t1, t2) : vec4(0, 0, 1, 0);
    // A rivet's head is brushed across the plate's grain and more finely, so
    // that no streak or scratch runs on over its edge.
    bool turned = relief.w > .5;
    if (turned) F = U.yx * 1.5, px = px.yx * 1.5;
    // The map's gloss is soft noise. Keep a hint of it, and cut worn patches
    // out of it at a level, which gives them an edge as sharp as the screen.
    // Nothing wears the floor of a groove, which the shade marks.
    mediump float g = a.a + .16 * streaks(F, vec2(24, 90), px) + .14 * streaks(F, vec2(90, 260), px), e = max(gw, .01);
    mediump float worn = relief.z * smoothstep(-e, e, g - (layer == 2. ? .77 : .8));
    mediump float fine = streaks(F, vec2(5, 500), px), broad = streaks(F + 3., vec2(2, 170), px);
    mediump vec3 cuts = scratch(F, 7., max(px.x, px.y)) + scratch(F.yx, 19., max(px.x, px.y)).yxz;
    a.a = mix(a.a, .56, .75) + .26 * fine + .1 * broad + .13 * worn + .3 * cuts.z + .2 * relief.w;
    a.a = clamp(a.a, 0., .9);
    a.rgb *= relief.z * (1. + .25 * worn + .3 * fine + .1 * broad + 1.2 * cuts.z + .6 * relief.w);
    mediump vec2 marks = cuts.xy * .9 + vec2(0, .28 * fine + .05 * broad);
    micro.xy += turned ? marks.yx : marks;
    h += relief.xy;
  }
  if (side) {
    vec2 stretch = vec2(1.73, .19);
    float dirt = textureGrad(D, U * stretch + vec2(.13, .37),
                             t1 * stretch, t2 * stretch).z;
    float streak = smoothstep(.50, .78, dirt);
    float base = 1. - smoothstep(1.12, 1.72, P.y);
    float stripe = 1. - smoothstep(.035, .055, abs(P.y - 1.85));
    float wear = 1. - smoothstep(.45, 1.25,
        length(P.zy - vec2(4. * sign(P.x), 1.95)));
    a.rgb *= mix(vec3(1.), vec3(.82, .88, .91), stripe);
    a.rgb *= 1. - .10 * base - .05 * streak - .04 * wear;
    a.a = max(0., a.a - .06 * base - .04 * streak - .06 * wear);
  }
  // With reflections the deck is damp. Dry paint would hardly show them. The film
  // lies in patches, darkens what it soaks and levels the fine relief.
  if (REFLECT && !METAL && M == 0. && N.y > .9) {
    vec2 p = P.xz + .5 * sin(P.zx * 1.9);
    mediump float film = smoothstep(-.6, .1, sin(p.x * 1.1 + 1.3) * sin(p.y * .8) + .4 * sin(p.x * 2.7 - p.y * 2.1) + micro.z);
    a.a = mix(a.a, .98, film);
    a.rgb *= 1. - .35 * film;
    b.z *= 1. - film;
    h *= 1. - .9 * film;
    micro.xy *= 1. - .97 * film;
  }
  vec3 c2 = cross(d2, n), c1 = cross(n, d1);
  vec3 t = c2 * t1.x + c1 * t2.x, s = c2 * t1.y + c1 * t2.y;
  float k = inversesqrt(max(dot(t, t), dot(s, s)));
  n = normalize(mat3(t * k, s * k, n) * vec3(h + micro.xy * .45, sqrt(max(1. - dot(h, h), 0.))));

  // Gloss 0..1 maps to perceptual roughness 1..0.08 (lib.rs's G() is the
  // inverse). light.glsl holds the lighting shared with the weapon.
  vec3 v = normalize(E.xyz - P);
  mediump vec3 c = bounce(P, n, v, a.rgb, b.z, 1. - a.a * .92);
  // Contact darkening of the bounce light, strongest where a crate, buttress,
  // rib or wall meets the surface. Faces turned up read the distance to the
  // nearest contact, the others their height above the surface they stand on.
  // The rooms past the baked one lie outside its contact map. Those with
  // probes of their own take no contact darkening.
  float y;
  if (P.z < BAKED_FAR) y = P.z < TERMINAL_START_Z ? 1. : N.y > .9 ? min(min(P.x - (DARK_LOW), DARK_HIGH - P.x), P.z + BAY_DEPTH) : P.y;
  else {
    mediump vec3 m = texture(C, (P.xz + N.xz * .05 - CONTACT_AT) / CONTACT_SIZE).rgb;
    y = N.y > .9 ? (P.y < .3 ? m.r : m.g) * .64 - .32 : P.y - m.b * 2.55;
  }
  if (y >= 0.) c *= mix(.3, 1., smoothstep(0., .2, y));

  c += panels(P, n, v);
  vec2 fracture = vec2(0);
  // glow is the lamp this pixel belongs to. A broken one shows its fracture.
  mediump vec3 em = glow;
  if (!METAL && M == 4. && panel >= 0 && O[panel * CLIP_BOXES * 3 + 2].z > 0.) fracture = P.xz - L[panel].xz;
  float damage = M == 6. || M == 9. ? W.x : W.y;
  if (!METAL && M >= 9.) {
    // Indicators reflect nothing: their paint is teal, so a lamp close by would
    // turn their red white.
    if (M < 12.) c = vec3(0);
    if (M == 12.) em = vec3(.01, 2., .08);
    // Even light, so that the cross reads as one.
    else if (M == 14.) a = b = vec4(1);
    else if (M == 13.) a = b = vec4(1), em = vec3(.01, .06, .2) * (.7 + .3 * N.y);
    else if (M == 9. && H > 0. && damage == 0.) em = vec3(.01, 1., .03);
    else if (M == 11. || damage > 0.) em = vec3(5., .003, .001);
  }
  c += a.rgb * b.a * 4. * em;
  if (slab && damage > 0.) {
    // Radial fractures in slab space stay attached as the lift moves.
    vec2 p = P.xy - (M == 6. ? T.xy + vec2(0., H) : T.zw);
    p += .027 * sin(21. * p.yx + sin(53. * p)) + .014 * micro.xy;
    float r = length(p), angle = atan(p.y, p.x);
    float reach = r / (damage * (.8 + .23 * sin(5. * angle)));
    float crack = abs(sin(6. * angle + sin(9. * angle) + .4 * sin(16. * r)));
    float rim = abs(r - .11 * damage + micro.z * .09);
    c *= smoothstep(.08, .55, reach);
    c += vec3(2., .21, .015) * max(1. - smoothstep(.004, .028, rim),
        (1. - smoothstep(.04, .18, crack)) * (1. - smoothstep(.18, 1., reach)));
  }
  // Flashlight: a point at the eye, so l = h = v, Fresnel is f0 (v.h = 1)
  // and n.h = n.v. The room lights' GGX and visibility times n.l reduce to
  // .25 / mix(n.v, 1, alpha). Back-facing normals (n.v <= 0) take no light, and
  // Y is zero while it is off.
  vec3 delta = P - E.xyz;
  float mu = dot(n, v);
  if (mu > 0. && Y != vec3(0)) {
    float a1 = max(ar, .02), a2 = a1 * a1, x = mu * mu * (a2 - 1.) + 1.;
    c += smoothstep(.945, .989, dot(-v, Y)) * 14. / (1. + .11 * dot(delta, delta)) *
        (cd * mu + f0 * (.25 * a2 / (x * x * mix(mu, 1., a1))));
  }
  if (!METAL && fracture != vec2(0)) {
    vec2 p = fracture + vec2(.08,-.03);
    float a = atan(p.y,p.x), r = length(p);
    float edge = r - .19 - .06 * sin(7.*a) - .035 * cos(17.*a);
    float crack = abs(sin(5.*a + .4*sin(32.*r) + sin(9.*a))) * r;
    c = edge < 0. ? vec3(.002) : c * .35 + vec3(.18,.28,.32) *
        (1. - smoothstep(.002,.012,min(edge,crack)));
  }
  // Shade the inside of the lift pocket, including the retracted slab.
  if (P.y > LIFT_TOP && all(lessThan(abs(P.xz - LIFT_AT), LIFT_HALF)))
    c *= .08;
  if (Z.w > 0.) {
    vec3 cell = floor(P * 36.);
    float grain = fract(sin(dot(cell, vec3(13., 71., 29.))) * 43758.);
    float edge = length(P - Z.xyz) + .28 * grain - Z.w;
    if (edge < 0.) discard;
    c += vec3(4., 1.1, .07) * (1. - smoothstep(0., .22, edge));
  }
  vec3 hit = P - J.xyz;
  c += PLASMA_IDLE * J.w / (1. + 55. * dot(hit, hit));
  // Distance haze: a dim tint that takes a quarter of the
  // colour at the far end of the 24 m corridor. Linear, before exposure.
  // From outside it is the island's.
  mediump float day = SKY ? outside(E.z) : 0., haze = 1. - exp(mix(-.012, -.0012, day) * length(E.xyz - P));
  c = mix(c, mix(vec3(.004, .025, .032), vec3(.35, .4, .43), day), haze);
  // With bloom (X = 1) post.frag adds the glow and tone maps this linear
  // colour. Its alpha is 0 there, which marks the world: see gun.frag.
  if (X < .5) c = display(c);
  o = vec4(c, 1. - X);
}
