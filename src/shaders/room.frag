#version 300 es
// 1. for cubic magnification of the material maps, 0. with #bilinear (game.js).
#define CUBIC 1.
precision highp float;
precision highp sampler2DArray;
precision highp sampler2DArrayShadow;
precision highp sampler3D;
in vec3 P, N;
in vec2 U;
flat in float M;
flat in vec3 glow;  // glow of the lamp or strip this pixel belongs to
uniform sampler2D D;  // micro slopes and height
uniform sampler2DArray A;  // albedo (sRGB) + gloss
uniform sampler2DArray B;  // tangent-space normal x, y + metalness + emission
uniform sampler2DArrayShadow S;  // depth from each light (shadow.vert)
uniform sampler3D I;       // bounce light: 9 x 6 x 13 probes, red, green and blue side by side along x
uniform sampler3D bounce;       // the terminal's bounce light: columns, rows and floor levels (lighting.rs)
uniform sampler2D C;       // contact map, top-down over x -6.4..6.4, z -12.8..12.8 (lib.rs)
uniform vec3 Y; // flashlight direction, zero when off
uniform vec4 Z; // vaporization origin and radius, zero for intact geometry
uniform vec4 J;            // impact position and intensity
uniform vec4 E;            // eye position, time
uniform vec4 L[LIGHT_ROWS];         // (light position, radius), (light colour, live power)
// Per light, CLIP_BOXES boxes it may shine in: scale and offset of the weight
// inside each side, then (floor, casts shadows, lamp broken, light index).
uniform vec4 O[CLIP_ROWS];
uniform float H;
uniform vec4 T; // first impacts in slab coordinates
uniform vec2 W; // lift and fixed door damage
uniform float X;           // 1: write linear colour for bloom (post.frag)
out vec4 o;

void main() {
  // Deck and wall panels (layers 0 and 1) break the 2 m repeat: each 1 m panel
  // shows one of its tile's four panels, maybe mirrored, picked by a hash of
  // where it is. Straight walls instead follow an 8 m reinforced layout.
  // Seams stay in place.
  vec2 t1 = dFdx(U), t2 = dFdy(U), w = vec2(1), q = U, G = floor(U * 2.);
  // Slabs (6,8) use steel. Their indicators (9,10) use strip lights.
  bool slab = M == 6. || M == 8.;
  float K = 1., layer = slab ? 2. : M >= 9. ? 7. : M;
  bool side = M == 1. && abs(N.x) > .9999 && abs(N.y) < .0001;
  float bay = floor(G.x * .5);
  float slot = mod(bay, 4.);
  bool service = floor(bay * .25) == (P.x > 0. ? 0. : -1.);
  if (M < 2.) {
    // Both walls, the vault and the end walls share coordinates: tell them apart.
    uvec2 c = uvec2(G + 64. + 128. * step(vec2(0, .001), vec2(P.x, -N.y)) + vec2(256. * step(0., N.z), 0));
    // Keep straight-wall reinforcements on the ribs' 8 m grid; hash only
    // after merging cells so each complete plate has one mirror and tone.
    if (side) {
      uint layoutId = slot == 0. ? 3u : (service && slot == 1. ? 2u : 0u);
      if (layoutId >= 2u) {
        layer = 6. + float(layoutId);
        c.y &= ~1u;
        if (layoutId == 3u) c.x &= ~1u;
      }
    }
    uint i = c.x * 0x9e3779b1u ^ c.y * 0x85ebca6bu;
    i ^= i >> 15; i *= 0x2c1b3c6du; i ^= i >> 12;
    w = vec2(i & 1u, i >> 1 & 1u) * 2. - 1.;
    // The lowest wall panels take the tile's lower row, which is dirtier.
    vec2 o = vec2(i >> 2 & 1u, abs(N.x) > .9 && P.y < 2.16 ? 1u : i >> 3 & 1u);
    if (side) {
      w = vec2(1., -sign(N.x));
      if (layer == 1.) {
        bool vent = service && slot == 2. && mod(G.x, 2.) == 0. && P.y >= 2.16;
        o = vent ? vec2(0.) : vec2(1.);
      }
    }
    // Pair one ribbed plate with one hatch in each tall bay.
    if (layer == 8.) o.x = mod(G.x, 2.);
    q = (o + .5 + w * (U * 2. - G - .5)) * .5;
    if (layer >= 8.) {
      // The left and right wall UVs run in opposite vertical directions.
      w.y = -sign(N.x);
      if (layer == 9.) q.x = U.x * w.x;
      q.y = U.y * w.y;
    }
    float tint = float((i >> 8) & 255u) / 127.5 - 1.;
    float wave = sin(dot(P, vec3(.73, 1.17, .51)))
               * sin(dot(P, vec3(-.41, .67, 1.31)));
    K = (1. + (side ? .02 : .07) * tint)
      * (1. + (side ? .05 : .08) * wave);
  }
  vec3 Q = vec3(q, layer);
  vec4 a = texture(A, Q), b = texture(B, Q);
  // Where q jumps within a 2 x 2 block of pixels (at seams), the hardware would
  // pick the smallest mip level. Sample again there with the gradients of the
  // unshuffled coordinates; textureGrad everywhere costs much more.
  if (dot(fwidth(q) - fwidth(U), vec2(1)) > .1) {
    a = textureGrad(A, Q, t1 * w, t2 * w);
    b = textureGrad(B, Q, t1 * w, t2 * w);
  }
  // Up close a level-0 texel covers several pixels and bilinear filtering
  // shows its grid, most of all in normal-mapped highlights. From 1 to 1.7
  // pixels per texel, blend in a cubic B-spline built from four bilinear taps
  // per map (GPU Gems 2, ch. 20). #bilinear in the address turns it off.
  float ts = float(textureSize(A, 0).x), bc = smoothstep(1., .6, ts * max(length(t1), length(t2))) * CUBIC;
  if (bc > 0.) {
    vec2 x = q * ts - .5, f = fract(x), e = 1. - f, i = x - f;
    // Six times the B-spline weights: w0 = e³, w1, w2, w3 = f³.
    vec2 w1 = 3. * f * f * f - 6. * f * f + 4., w3 = f * f * f, g0 = e * e * e + w1;
    vec2 s0 = (i - .5 + w1 / g0) / ts, s1 = (i + 1.5 + w3 / (6. - g0)) / ts;
    vec4 ca = vec4(0), cb = vec4(0);
    for (int j = 0; j < 4; j++) {
      vec2 h = vec2(j & 1, j >> 1), g = mix(g0, 6. - g0, h) / 6.;
      vec3 s = vec3(mix(s0, s1, h), layer);
      ca += textureLod(A, s, 0.) * g.x * g.y;
      cb += textureLod(B, s, 0.) * g.x * g.y;
    }
    a = mix(a, ca, bc);
    b = mix(b, cb, bc);
  }
  a.rgb *= K;

  // Tangent frame from screen-space derivatives: no tangents in the vertices.
  vec3 n = normalize(N), d1 = dFdx(P), d2 = dFdy(P);
  vec2 h = (b.xy * 2. - 1.) * w;
  // Sample before divergent branches. Keep both luminous materials clean.
  // A cargo face spans about 1 m, most other tiles span 2 m.
  float repeats = M == 5. ? 4. : 8.;
  vec3 micro = texture(D, U * repeats).rgb - .5;
  // Half-frequency scores stay continuous across shuffled panels. Stretch
  // along pipe axes (U.x) and transform slopes back into the tangent frame.
  vec2 scale = M == 3. ? vec2(.25, 1) : vec2(1);
  vec2 mid = texture(D, (U * scale).yx * (repeats * .5) + vec2(.37, .13)).yx - .5;
  micro.xy += mid * scale * (M == 0. ? .35 : .65);
  if (M == 4. || M >= 7.) micro = vec3(0);
  a.rgb *= 1. + micro.z * .85;
  a.a = clamp(a.a + micro.z * .45, 0., 1.);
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
  vec3 c2 = cross(d2, n), c1 = cross(n, d1);
  vec3 t = c2 * t1.x + c1 * t2.x, s = c2 * t1.y + c1 * t2.y;
  float k = inversesqrt(max(dot(t, t), dot(s, s)));
  n = normalize(mat3(t * k, s * k, n) * vec3(h + micro.xy * .45, sqrt(max(1. - dot(h, h), 0.))));

  // Metallic-roughness PBR. Gloss 0..1 maps to perceptual roughness 1..0.08
  // (lib.rs's G() is the inverse), before specular anti-aliasing.
  // Light colours include the factor pi, so diffuse is just the albedo.
  vec3 v = normalize(E.xyz - P), dn = fwidth(n);
  vec3 cd = a.rgb * (1. - b.z), f0 = mix(vec3(.04), a.rgb, b.z);
  float r = 1. - a.a * .92, nv = max(dot(n, v), 1e-4);
  // Widen the highlight where the normal changes fast within a pixel, so
  // normal-mapped gloss does not sparkle (Kaplanyan's specular anti-aliasing).
  float ar = sqrt(min(r * r * r * r + min(dot(dn, dn), .2), 1.));

  // Bounce light: diffuse plus Karis's fit of the split-sum specular term.
  vec4 e = r * vec4(-1, -.0275, -.572, .022) + vec4(1, .0425, 1.04, -.04);
  vec2 g = vec2(-1.04, 1.04) * (min(e.x * e.x, exp2(-9.28 * nv)) * e.x + e.y) + e.zw;
  // The light arriving from direction n is a + b.n per channel: probes baked
  // in lib.rs, blended by the hardware between the eight around P.
  vec3 pg = clamp((P - vec3(-6, .3, -12)) / vec3(1.5, 1.18, 2), vec3(0), vec3(8, 5, 12)) + .5;
  // Extend the hall's cool bounce into the narrower service rooms.
  // Blend from the lift edge to the central probe slice over the first 5 m.
  pg = mix(pg, vec3(clamp(P.x + 4.5, .5, 8.5), pg.y, 6.5), smoothstep(12., 17., -P.z));
  mat3x4 sh;
  for (int i = 0; i < 3; i++) sh[i] = texture(I, (pg + vec3(i * 9, 0, 0)) / vec3(27, 6, 13));
  if (TERMINAL && P.z < TERMINAL_START_Z) {
    // Past the bay, the probes of the map's own lamps, even in every direction.
    // Sample inside the room rather than on its wall.
    vec3 fill = texture(bounce, vec3((vec2(P.x, -P.z) + vec2(N.x, -N.z) * .7 - FILL_AT) / 1.5 + .5, .5 + FILL_LEVEL(P.y)) / FILL_SIZE).rgb;
    float t = smoothstep(-(TERMINAL_START_Z), -(TERMINAL_START_Z) + 4., -P.z);
    for (int i = 0; i < 3; i++) sh[i] = mix(sh[i], vec4(fill[i], 0, 0, 0), t);
  }
  vec3 R = reflect(-v, n);
  vec3 c = cd * max(vec4(1, n) * sh, 0.) + (f0 * g.x + g.y) * max(vec4(1, R) * sh, 0.);
  // Contact darkening of the bounce light, strongest where a crate, buttress,
  // rib or wall meets the surface. Faces turned up read the distance to the
  // nearest contact, the others their height above the surface they stand on.
  vec3 m = texture(C, (P.xz + N.xz * .05) / vec2(12.8, 25.6) + .5).rgb;
  float y = N.y > .9 ? (P.y < .3 ? m.r : m.g) * .64 - .32 : P.y - m.b * 2.55;
  // The bay lies outside the corridor's contact map. The terminal map's
  // rooms take no contact darkening.
  if (P.z < -12.) y = TERMINAL && P.z < TERMINAL_START_Z ? 1. : N.y > .9 ? min(4. - abs(P.x), P.z + BAY_DEPTH) : P.y;
  if (y >= 0.) c *= mix(.3, 1., smoothstep(0., .2, y));

  vec2 fracture = vec2(0);
  vec3 em = glow;
  for (int i = 0; i < LIGHT_COUNT; i++) {
    vec3 l = L[i].xyz - P;
    float d = length(l), z = l.y;
    vec4 light = L[i + LIGHT_COUNT];
    vec4 lamp = O[i * CLIP_BOXES * 3 + 2];
    if (M == 4. && d < 1. && lamp.z > 0.) fracture = -l.xz;
    l /= d;
    float nl = max(dot(n, l), 0.);
    // Smooth cut-off at the light's radius. The panels face down and emit
    // like a flat diffuser: falloff with the cosine of the angle below them.
    float f = light.w * pow(clamp(1. - pow(d / L[i].w, 4.), 0., 1.), 2.) / (d * d + 1.) * max(l.y, 0.) * nl;
    // No light arrives on the ceiling or on faces turned away: skip the
    // shadow lookups and the highlight there.
    if (f <= 0.) continue;
    // Stay in the rooms the light reaches (lamps.rs), also without shadows.
    float inside = 0.;
    for (int j = 0; j < CLIP_BOXES; j++) {
      int k = (i * CLIP_BOXES + j) * 3;
      vec4 b = clamp(vec4(P.xz, -P.xz) * O[k] + O[k + 1], 0., 1.);
      inside = max(inside, b.x * b.y * b.z * b.w * step(O[k + 2].x - .1, P.y));
    }
    f *= inside;
    if (f <= 0.) continue;
    // Shadow: project like shadow.vert and compare depths. Four bilinear
    // comparisons 3 texels apart soften the edge. A point too high for the
    // map's angle is as far out as one lower down on its edge: test that one.
    if (lamp.y > 0.) {
      float q = max(z, max(abs(l.x), abs(l.z)) * d / 3.9);
      float sh = 0.;
      for (int j = 0; j < 4; j++)
        sh += texture(S, vec4(-l.xz * d / q / 8. + .5 + (vec2(j & 1, j / 2) - .5) * .003, i, 1. - .1 / q));
      f *= sh * .25;
    }
    // The panel is a 1.2 x 0.6 m diffuser, not a point. Highlight towards the
    // point on it nearest the reflected ray (Karis's representative point);
    // rays that miss its plane take the nearest edge, so nothing pops.
    // Diffuse light and shadows still come from the centre.
    vec2 hp = clamp(R.xz * (z / max(R.y, .001)) - l.xz * d, -vec2(.6, .3), vec2(.6, .3));
    vec3 w = normalize(normalize(l * d + vec3(hp.x, 0, hp.y)) + v);
    // Keep the energy of the lobe widened by the panel's apparent size: the
    // peak of al, the shape of ar. Clamp ar a little against fireflies.
    float a1 = max(ar, .02), al = min(a1 + .2 / d, 1.), a2 = a1 * a1;
    float nh = max(dot(n, w), 0.), x = nh * nh * (a2 - 1.) + 1.;
    vec3 F = f0 + (1. - f0) * pow(1. - max(dot(v, w), 0.), 5.);
    // GGX distribution times pi, and Hammon's height-correlated Smith visibility.
    c += light.rgb * f * (cd + F * a2 * a2 / (al * al * x * x) * .5 / mix(2. * nl * nv, nl + nv, al));
  }
  float damage = M == 6. || M == 9. ? W.x : W.y;
  if (M >= 9.) {
    if (M == 12.) em = vec3(.01, 2., .08);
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
  // .25 / mix(n.v, 1, alpha). Back-facing normals (n.v <= 0) take no light.
  vec3 delta = P - E.xyz;
  float mu = dot(n, v);
  if (mu > 0.) {
    float a1 = max(ar, .02), a2 = a1 * a1, x = mu * mu * (a2 - 1.) + 1.;
    c += smoothstep(.945, .989, dot(-v, Y)) * 14. / (1. + .11 * dot(delta, delta)) *
        (cd * mu + f0 * (.25 * a2 / (x * x * mix(mu, 1., a1))));
  }
  if (any(notEqual(fracture, vec2(0)))) {
    vec2 p = fracture + vec2(.08,-.03);
    float a = atan(p.y,p.x), r = length(p);
    float edge = r - .19 - .06 * sin(7.*a) - .035 * cos(17.*a);
    float crack = abs(sin(5.*a + .4*sin(32.*r) + sin(9.*a))) * r;
    c = edge < 0. ? vec3(.002) : c * .35 + vec3(.18,.28,.32) *
        (1. - smoothstep(.002,.012,min(edge,crack)));
  }
  // Shade the inside of the lift pocket, including the retracted slab.
  if (P.y > 3.701 && abs(P.z + 12.2) < .161 && abs(P.x) < 1.501)
    c *= .08;
  if (Z.w > 0.) {
    vec3 cell = floor(P * 36.);
    float grain = fract(sin(dot(cell, vec3(13., 71., 29.))) * 43758.);
    float edge = length(P - Z.xyz) + .28 * grain - Z.w;
    if (edge < 0.) discard;
    c += vec3(4., 1.1, .07) * (1. - smoothstep(0., .22, edge));
  }
  vec3 hit = P - J.xyz;
  c += vec3(1.0,0.776,0.42) * J.w / (1. + 55. * dot(hit, hit));
  // Distance haze: a dim tint that takes a quarter of the
  // colour at the far end of the 24 m corridor. Linear, before exposure.
  c = mix(c, vec3(.004, .025, .032), 1. - exp(-.012 * length(E.xyz - P)));
  // With bloom (X = 1) post.frag adds the glow and tone maps this linear
  // colour. Without it (no float targets): exposure, ACES fit (Narkowicz), gamma.
  if (X < .5) {
    c *= 1.8;  // exposure
    c = pow(clamp(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), 0., 1.), vec3(1. / 2.2));
  }
  o = vec4(c, 1);
}
