#version 300 es
// See island.vert for the PARTs.
#define PART 0
precision highp float;
precision highp int;
precision highp sampler2D;
precision mediump sampler2DArray;
precision highp sampler2DArrayShadow;
in vec3 P, N;
in vec4 W, K;
uniform sampler2D G, C;
uniform sampler2DArray A, B;  // the textures below: colour and cover or height; normal, gloss and thinness
uniform mediump sampler2D D, F;  // pictures of trees: colour and cover; normal and light
uniform sampler2DArrayShadow Q;  // the sun's shadows of what is close by
uniform vec4 E, Y;
uniform float X;  // 1: write linear colour for bloom, as in room.frag. Or the texture to paint
layout(location=0) out vec4 o;
layout(location=1) out vec4 q;
#include ../../../modules/lighting/tone.glsl
#include sun.glsl
const vec3 sun = vec3(SUN_X, SUN_Y, SUN_Z);
in mediump vec4 H;  // for plants, the air before them: its light, and how much passes
float sq(float x) { return x * x; }

// ---- Painting the textures, once. All of them repeat.
vec3 rnd(int x, int y, int s) {
  uvec3 v = uvec3(x, y, s) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v >> 8u) / 16777216.;
}
// Smooth noise of n x m cells, and six octaves of it.
float noise(vec2 p, ivec2 n, int s) {
  p *= vec2(n);
  ivec2 i = ivec2(floor(p)), j = i + 1;
  vec2 f = p - vec2(i);
  f *= f * (3. - 2. * f);
  i = (i % n + n) % n;
  j = (j % n + n) % n;
  return mix(mix(rnd(i.x, i.y, s).x, rnd(j.x, i.y, s).x, f.x), mix(rnd(i.x, j.y, s).x, rnd(j.x, j.y, s).x, f.x), f.y);
}
float cloudy(vec2 p, ivec2 n, int s) {
  float c = 0., a = .5;
  for (int i = 0; i < 6; i++, n *= 2, a *= .5) c += a * noise(p, n, s + i);
  return c / .984;
}
// Distance to the edges of stones, and a number of the nearest.
vec2 cells(vec2 p, int n, int s) {
  p *= float(n);
  ivec2 i = ivec2(floor(p));
  float near = 9., next = 9., own = 0.;
  for (int k = 0; k < 9; k++) {
    ivec2 c = i + ivec2(k % 3, k / 3) - 1, w = (c % n + n) % n;
    vec3 r = rnd(w.x, w.y, s);
    float d = length(vec2(c) + r.xy - p);
    if (d < near) next = near, near = d, own = r.z;
    else next = min(next, d);
  }
  return vec2(next - near, own);
}
vec4 paint;  // colour, and cover or height
vec4 skin;   // slope, gloss and thinness
// A leaf from its stalk at `at` along `turn`, over what is there already.
void leaf(vec2 p, vec2 at, float turn, float size, float wide, vec3 tone, vec2 tilt) {
  p = fract(p - at + .5) - .5;
  vec2 t = vec2(cos(turn), sin(turn));
  p = vec2(dot(p, t), dot(p, vec2(-t.y, t.x))) / size;
  float w = wide * pow(max(p.x, 0.), .6) * (1. - p.x) * 2.6, y = abs(p.y);
  if (p.x < 0. || p.x > 1. || y > w) return;
  float rib = smoothstep(.02, .0, y), vein = smoothstep(.3, .0, abs(fract(p.x * 9. - y * 5.) - .5));
  paint = vec4(tone * (.82 + .3 * rib + .12 * vein + .25 * y / w), 1);
  tilt += (p.y > 0. ? .35 : -.35) * vec2(-t.y, t.x);
  skin = vec4(tilt, .55, 1);
}
void texture_(vec2 p, int layer) {
  float n = cloudy(p, ivec2(4), 3), fine = cloudy(p, ivec2(40), 7), h = 0., deep = 0.;
  vec3 green = mix(vec3(.035, .085, .014), vec3(.1, .17, .025), n);
  skin = vec4(0, 0, .5, 1);
  if (layer == 0) {
    // Half a frond: 20 narrow leaflets with light between them. u runs from the stalk to their tips.
    float at = p.y * 20., row = floor(at), y = at - row - .5;
    vec3 r = rnd(int(row), 1, 5);
    y += (r.x - .5) * .4 * p.x;
    float w = .3 * sqrt(max(1. - pow(p.x / (.82 + .17 * r.y), 3.), 0.)) * smoothstep(-.1, .12, p.x);
    vec3 c = mix(vec3(.03, .075, .014), vec3(.075, .13, .025), r.z * .7 + .3 * fine);
    c = mix(c, vec3(.2, .15, .06), smoothstep(.8, 1., p.x) * r.x);
    paint = vec4(c * (.8 + .5 * smoothstep(.1, .0, abs(y))), smoothstep(-.03, .03, w - abs(y)));
    skin = vec4(0, y * 1.5 + (r.y - .5) * .7, .6, 1);
    if (p.x < .035) paint = vec4(.13, .15, .05, 1), skin = vec4(p.x * 20., 0, .4, 0);
  } else if (layer == 1) {
    // Twigs in all directions with leaves on both sides.
    paint = vec4(green * .5, 0);
    for (int i = 0; i < 260; i++) {
      vec3 r = rnd(i, 2, 5), t = rnd(i % 20, 3, 5);
      float side = i / 20 % 2 == 0 ? 1. : -1., along = (float(i / 20) + .6 * r.x) / 13., turn = float(i % 20) * 2.4 + t.x + (along - .5) * (t.y - .5) * 2.;
      vec2 at = .5 + (t.yz - .5) * .3 + vec2(cos(turn), sin(turn)) * along * .32;
      float age = r.y;
      vec3 c = mix(vec3(.02, .052, .012), vec3(.08, .125, .025), age * age) * (.45 + .55 * float(i) / 260.);
      leaf(p, at, turn + side * (.5 + .6 * r.z), .085 + .035 * r.x, .3, c, (r.yz - .5) * 1.1);
    }
  } else if (layer == 2) {
    // One broad leaf, with ribs from its middle to its edge.
    float x = abs(p.x - .5) * 2., w = 1.02 * sqrt(max(sin(pow(p.y, .75) * 3.14), 0.)) * (1. - .1 * sq(sin(p.y * 40. + x)));
    float rib = fract(p.y * 14. - x * 2.5), fold = abs(rib - .5) * 2.;
    paint = vec4(mix(vec3(.018, .06, .014), vec3(.05, .11, .025), .5 * fold + .5 * n) * (.8 + 1. * smoothstep(.05, .0, x)), smoothstep(-.02, .02, w - x));
    skin = vec4((p.x > .5 ? .4 : -.4) * x, (rib > .5 ? -.45 : .45), .8, 1);
  } else if (layer == 3) {
    // Bark in long plates, with moss and lichen.
    vec2 k = cells(p + vec2(.05 * n, .0), 7, 11);
    float crack = abs(noise(p + vec2(.04 * fine, 0), ivec2(18, 3), 21) - .5) + .5 * abs(noise(p, ivec2(34, 7), 22) - .5);
    h = smoothstep(.0, .22, crack) * .8 + .25 * fine;
    deep = 9.;
    vec3 c = mix(vec3(.05, .036, .025), vec3(.2, .165, .125), h * (.6 + .5 * k.y));
    c = mix(c, vec3(.3, .32, .27), smoothstep(.56, .64, cloudy(p, ivec2(5), 31)) * .7);
    c = mix(c, vec3(.05, .085, .02), smoothstep(.5, .62, cloudy(p, ivec2(3), 41)) * .8);
    paint = vec4(c, 1);
    skin.zw = vec2(.25, 0);
  } else if (layer == 4) {
    // A palm's trunk with the scars of its leaves, and beside it the green sleeve.
    float ring = fract(p.y * 9. + .08 * n), y = abs(p.x - .25);
    h = smoothstep(.0, .12, ring) * smoothstep(1., .9, ring) + .2 * fine;
    deep = 5.;
    vec3 c = mix(vec3(.09, .075, .06), vec3(.27, .25, .21), h * .6 + .5 * n);
    c = mix(c, vec3(.36, .37, .33), smoothstep(.55, .62, cloudy(p, ivec2(7), 51)) * .8);
    if (p.x > .5) c = mix(vec3(.075, .13, .03), vec3(.2, .2, .05), n + .3 * sin(p.x * 100.) * .3), h = .03 * sin(p.x * 150.);
    paint = vec4(c, 1);
    skin.zw = vec2(p.x > .5 ? .7 : .3, 0);
  } else if (layer == 5) {
    // Dead leaves on dark soil.
    paint = vec4(mix(vec3(.02, .013, .008), vec3(.06, .04, .025), fine), .2 * fine);
    skin.w = 0.;
    for (int i = 0; i < 230; i++) {
      vec3 r = rnd(i, 4, 5), t = rnd(i, 5, 5);
      float top = float(i) / 230.;
      vec3 c = mix(mix(vec3(.06, .035, .02), vec3(.2, .12, .055), t.x), mix(vec3(.3, .2, .09), vec3(.13, .13, .04), t.y), t.z * t.z);
      float had = paint.a;
      paint.a = -1.;
      leaf(p, r.xy, r.z * 6.28, .1 + .08 * t.y, .24 + .15 * t.z, c * (.3 + .7 * top), (t.xy - .5) * .9);
      if (paint.a < 0.) paint.a = had;
      else paint.a = .3 + .7 * top;
    }
    skin.zw = vec2(.35, 0);
  } else if (layer == 6) {
    // Low growth: small leaves and blades over moss.
    paint = vec4(mix(vec3(.02, .032, .008), vec3(.055, .08, .016), fine), .3 * fine);
    for (int i = 0; i < 300; i++) {
      vec3 r = rnd(i, 6, 5), t = rnd(i, 7, 5);
      float top = float(i) / 300.;
      leaf(p, r.xy, r.z * 6.28, .05 + .09 * t.x, t.y > .5 ? .09 : .3, mix(vec3(.022, .05, .011), vec3(.075, .105, .025), t.z) * (.35 + .65 * top), (t.xy - .5) * 1.2);
    }
    paint.a = max(paint.a * .8, .1);
    skin.zw = vec2(.35, .5);
  } else if (layer == 7) {
    // Stone that breaks along layers and cracks.
    vec2 k = cells(p + .03 * vec2(n, fine), 5, 61), l = cells(p.yx + .04 * fine, 13, 62);
    h = smoothstep(.0, .12, k.x) * .55 + smoothstep(.0, .2, l.x) * .16 + .5 * cloudy(p * vec2(1, 2), ivec2(6), 63) + .3 * k.y;
    deep = 14.;
    vec3 c = mix(vec3(.075, .07, .065), vec3(.27, .255, .235), h * .75);
    c = mix(c, vec3(.2, .13, .08), smoothstep(.5, .7, cloudy(p, ivec2(3), 71)) * .45);
    c = mix(c, vec3(.05, .07, .025), smoothstep(.53, .66, cloudy(p, ivec2(4), 81)) * .6);
    paint = vec4(c, h * .6);
    skin.zw = vec2(.3, 0);
  } else if (layer == 8) {
    float wave = sin((p.y * 7. + .5 * n + .25 * sin(p.x * 6.283)) * 6.283);
    h = .1 * wave + .35 * fine;
    deep = 4.;
    paint = vec4(mix(vec3(.19, .145, .095), vec3(.33, .265, .185), .3 + .5 * fine + .15 * wave) * (.9 + .25 * rnd(int(p.x * 512.), int(p.y * 512.), 9).x), .3);
    skin.zw = vec2(.2, 0);
  } else {
    // Noise in four channels, for everything that must not repeat by eye.
    float a = cloudy(p, ivec2(4), 101), b = cloudy(p + .1 * a, ivec2(5), 111);
    paint = vec4(a, b, cloudy(p, ivec2(9), 121), noise(p, ivec2(64), 131));
    h = cloudy(p, ivec2(8), 141);
    deep = 30.;
    skin.zw = vec2(noise(p, ivec2(24), 151), 1. - abs(2. * b - 1.));
  }
  if (deep > 0.) skin.xy -= vec2(dFdx(h), dFdy(h)) * deep;
}

// ---- Light.
#include air.glsl
mediump vec3 haze(mediump vec3 c, mediump vec4 h) { return c * pow(vec3(h.a), vec3(.8, 1, 1.25)) + h.rgb; }
// The share of the sun that reaches p: shadows of the trees close by, further off
// what the trees leave on average, in spots.
float shine(vec3 p, vec3 n, float open, int taps) {
  vec3 s = sunward(p + n * .06);
  float edge = max(abs(s.x), abs(s.y)), l = open;
  if (edge < 1.) {
    float lit = 0.;
    for (int i = 0; i < taps; i++)
      lit += texture(Q, vec4(s.xy * .5 + .5 + vec2(cos(float(i) * 2.4), sin(float(i) * 2.4)) * .0007 * float(i), Y.w, s.z * .5 + .4985));
    l = mix(lit / float(taps), open, smoothstep(.85, 1., edge));
  }
  return l;
}
// base in the sun's light l, under a share of open sky. Leaves are thin: light
// from behind comes through them, greener and warmer. Gloss mirrors the sky. Colours
// need 16 bits only, as in light.glsl, but the highlight's high power needs more.
mediump vec3 lit(mediump vec3 base, vec3 normal, vec3 view, mediump float l, mediump float open, mediump float thin, mediump float gloss) {
  mediump vec3 n = normal, v = view;
  mediump float nl = dot(n, sun), nv = abs(dot(n, v)), f = .04 + .96 * pow(max(1. - nv, 0.), 5.) * gloss;
  mediump vec3 c = base * SUN_LIGHT * l * max(nl, 0.);
  c += thin * base * vec3(1., 1.15, .3) * SUN_LIGHT * l * (.4 * max(-nl, 0.) + .5 * pow(max(dot(v, sun), 0.), 4.) + .06);
  // What the crowns let through is green.
  mediump vec3 around = mix(vec3(.17, .21, .08), SKY_LIGHT * 1.15, open * (.6 + .4 * n.y)) * (.62 + .38 * n.y) + SUN_LIGHT * .035 * open * (.5 - .5 * n.y);
  c += base * (around + thin * open * vec3(.3, .42, .1) * (.5 - .5 * n.y));
  // Too far off to see a leaf shine.
  if (PART == 4) return c;
  float shape = exp2(3. + 6. * gloss);
  mediump float shine = pow(max(dot(normal, normalize(sun - view)), 0.), shape) * (shape + 8.) * .02;
  vec3 r = reflect(view, normal);
  return c + SUN_LIGHT * l * step(0., nl) * f * shine + sky(r) * f * open * gloss * .6 * smoothstep(-.3, .5, r.y);
}
// A texture's normal on a surface whose own is n, without tangents in the mesh.
vec3 bump(vec3 n, vec2 uv, vec2 s) {
  vec3 x = dFdx(P), y = dFdy(P), u = cross(y, n), w = cross(n, x);
  vec2 a = dFdx(uv), b = dFdy(uv);
  vec3 t = u * a.x + w * b.x, k = u * a.y + w * b.y;
  return normalize(n - (t * s.x + k * s.y) * inversesqrt(max(max(dot(t, t), dot(k, k)), 1e-12)));
}
vec2 grid(vec3 p) {
  float row = (EXIT_Z - p.z) / ISLAND_STEP;
  return (vec2((p.x - EXIT_X) / ISLAND_STEP + .5 * float(ISLAND_SIDE), (row < 0. ? row - 1. : row) + float(ISLAND_ROW)) + .5) / float(ISLAND_SIDE);
}
// Colour and skin of layer k at uv.
void cover(vec2 uv, float k, out vec4 c, out vec4 s) {
  c = texture(A, vec3(uv, k));
  s = texture(B, vec3(uv, k));
}
void main() {
  vec3 v = normalize(PART == 3 ? P : P - E.xyz), c = vec3(0);
  float cover_ = 1.;
  if (PART == 7) {
    texture_(W.xy, int(X));
    o = paint;
    q = vec4(clamp(skin.xy, -1., 1.) * .5 + .5, skin.zw);
    return;
  }
  if (PART == 3) {
    // Two decks of clouds that drift, lit from the side the sun is on.
    vec2 at = v.xz / (max(v.y, 0.) + .12), w = at * .055 + E.w * vec2(.0006, .0004);
    vec4 n = texture(A, vec3(w, 9)), fine = texture(A, vec3(w * 4.3, 9));
    float d = n.x * .75 + fine.y * .25, thick = smoothstep(.47, .68, d), toward = texture(A, vec3(w + sun.xz * .012, 9)).x;
    float s = max(dot(v, sun), 0.), high = smoothstep(.45, .75, texture(A, vec3(at * vec2(.02, .05), 9)).y) * .35;
    thick = max(thick, high) * smoothstep(.0, .16, v.y);
    c = sky(v) + vec3(26, 20, 13) * smoothstep(.9994, .9998, s);
    vec3 cloud = mix(vec3(.38, .43, .5), vec3(1.05, 1, .95), clamp(.75 + (n.x - toward) * 5. - (d - .55) * 1.6, 0., 1.)) + vec3(.6, .45, .28) * pow(s, 10.) * (1.2 - thick);
    c = mix(c, cloud, thick * .92);
  } else if (PART == 2) {
    float depth = P.y - texture(G, grid(P)).x, far = length(P - E.xyz);
    vec2 w = P.xz * .045;
    vec2 wave = (texture(B, vec3(w + E.w * .012, 9)).xy + texture(B, vec3(w.yx * 2.3 - E.w * .02, 9)).xy + texture(B, vec3(w * .21 + E.w * .003, 9)).xy) - 1.505;
    vec3 n = normalize(vec3(wave.x, 1.8 + far * .006, wave.y)), r = reflect(v, n);
    float mirror = .02 + .98 * pow(1. - max(dot(n, -v), 0.), 5.);
    // Water takes red first, then green, on the way down along the view.
    vec3 through = exp(-max(depth, 0.) / max(-v.y, .03) * vec3(.35, .09, .06));
    c = mix(mix(vec3(.004, .045, .07), vec3(.05, .24, .24), through.g), sky(vec3(r.x, abs(r.y), r.z)), mirror);
    c += SUN_LIGHT * 3. * pow(max(dot(r, sun), 0.), 300.);
    float edge = depth + .35 * sin(E.w * .6 + texture(A, vec3(P.xz * .006, 9)).x * 30.), lace = texture(A, vec3(P.xz * .11 + wave * .2, 9)).z;
    float foam = smoothstep(.9, .0, edge) * smoothstep(.38, .6, lace) + smoothstep(.12, .0, abs(edge - .15)) * .6;
    foam = clamp(foam, 0., 1.);
    c = haze(mix(c, vec3(1.3, 1.3, 1.25), foam), air(P));
    cover_ = max(foam, 1. - through.r * .92 * (1. - mirror)) * smoothstep(-.12, .02, depth);
  } else if (PART == 4) {
    // A picture of a whole tree, lit now.
    vec4 t = texture(D, W.xy);
    cover_ = (t.a - .5) / max(fwidth(t.a), .08) + .5;
    cover_ = min(cover_, 1.) * K.w;
    if (cover_ < .2) discard;
    mediump vec4 s = texture(F, W.xy);
    mediump vec3 z = N, x = normalize(vec3(z.z, 0, -z.x)), m = s.xyz * 2. - 1., n = normalize(x * m.x * W.w + cross(z, x) * m.y + z * m.z);
    mediump vec3 base = t.rgb * mix(vec3(.75, .8, .7), vec3(1.3, 1.15, 1.), K.z);
    c = haze(lit(base, n, v, K.x * (.25 + .75 * smoothstep(.1, .75, s.a)), K.y * s.a, .45, .25), H);
  } else if (PART == 0) {
    vec2 on = grid(P);
    vec4 g = texture(G, on), a, s;
    vec2 open = texture(C, on).xy;
    vec3 n = normalize(vec3(-g.y, 1, g.z));
    vec4 wide = texture(A, vec3(P.xz * .011, 9)), near = texture(A, vec3(P.xz * .09, 9));
    float over = P.y - (ISLAND_SEA), steep = smoothstep(.8, 1.05, length(g.yz) + (near.x - .5) * .7 + (wide.y - .5) * .6 + smoothstep(560., 820., P.y) * .5);
    float beach = smoothstep(5., 3.4, over + near.y * 2.), gloss = .3, thin = 0.;
    vec2 uv = P.xz / 2.3;
    // From afar the woods are leaves and not soil, and need no detail.
    vec3 woods = vec3(.035, .06, .015) * (.5 + wide.y + near.x * .5);
    float off = smoothstep(120., 400., length(P - E.xyz)) * smoothstep(.8, .4, open.x);
    a = vec4(woods, 1);
    s = vec4(.5, .5, .3, 0);
    if (beach > .5) cover(P.xz / 1.7, 8., a, s);
    else if (off < .99) {
      // Litter lies in the shade, and low plants take what light there is.
      cover(uv, 5., a, s);
      vec4 a2, s2;
      cover(uv * 1.1, 6., a2, s2);
      float m = smoothstep(-.15, .15, (open.x - .42) * .8 + (near.z - .5) * 1.3 + (wide.x - .5) * .8 + (a2.a - a.a) * .3);
      a = mix(a, a2, m);
      s = mix(s, s2, m);
      thin = .3 * m;
      // Large patches in other tones, so that no repeat shows.
      a.rgb = mix(a.rgb * (.55 + .9 * wide.y), woods, off);
    }
    vec3 m = bump(n, uv, (s.xy * 2. - 1.) * 1.2);
    if (steep > 0.) {
      vec2 side = abs(n.x) > abs(n.z) ? P.zy : P.xy;
      side = n.y > .8 ? P.xz : side;
      vec4 a2, s2;
      cover(side / 7., 7., a2, s2);
      vec4 big = texture(A, vec3(side.yx / 61., 7));
      a2.rgb *= .45 + 2.4 * big.g;
      float k = smoothstep(.3, .7, steep + (a2.a - .3) * .5);
      a = mix(a, a2, k);
      m = normalize(mix(m, bump(n, side / 7., (s2.xy * 2. - 1.) * 1.3 + (texture(B, vec3(side.yx / 61., 7)).yx * 2. - 1.)), k));
      thin *= 1. - k;
    }
    // Wet sand is dark and mirrors the sky.
    float wet = beach * smoothstep(1.1, .5, over + near.y * .5);
    a.rgb *= 1. - .55 * wet;
    gloss += .6 * wet;
    float l = g.w * shine(P, n, open.y, 4);
    c = haze(lit(a.rgb * (.45 + .55 * smoothstep(.0, .5, a.a + beach)), m, v, l, open.x, thin, gloss), air(P));
  } else {
    // A model close by: its bark, its leaves or a rock.
    float k = floor(W.z + .5);
    vec3 at = vec3(W.xy, k);
    vec4 t = texture(A, at);
    if (k < 2.5) {
      vec2 px = fwidth(W.xy) * 512.;
      // Small copies lose cover, so give it back.
      t.a *= 1. + (k < .5 ? .15 : .3) * clamp(log2(max(px.x, px.y)), 0., 5.);
      cover_ = (t.a - .5) / max(fwidth(t.a), .01) + .5;
    }
    if (PART == 5) {
      if (t.a < .5) discard;
      return;
    }
    cover_ = clamp(cover_, 0., 1.) * K.w;
    if (cover_ < .15) discard;
    vec4 s = texture(B, at);
    vec3 n = normalize(N);
    if (k < .5 || k == 2.) n = gl_FrontFacing == (dot(n, v) < 0.) ? n : -n;
    if (k != 1. && dot(n, v) > 0.) n = -n;
    n = bump(n, W.xy, (s.xy * 2. - 1.) * (k < 3. ? .8 : 1.3));
    vec3 base = t.rgb;
    if (k < 2.5) base *= mix(vec3(.8, .85, .7), vec3(1.25, 1.12, 1.), K.z);
    if (PART == 6) {
      o = vec4(base, t.a > .5 ? 1. : 0.);
      if (t.a < .5) discard;
      if (n.z < 0.) n = -n;
      q = vec4(n * .5 + .5, W.w);
      return;
    }
    // Moss climbs the foot of rocks and trunks.
    if (k == 7.) base = mix(base, vec3(.05, .08, .018), smoothstep(.3, .8, n.y + s.x - .5) * .8 * step(ISLAND_SEA + 5., P.y));
    // On a leaf seen from its edge, a pixel's middle can lie so far outside the leaf
    // that these reach thousands: one pixel then glows.
    c = haze(lit(base, n, v, K.x * shine(P, k < 3. ? sun * 2. : n, K.y, k < 3. ? 1 : 3), K.y * clamp(W.w, 0., 1.), k < 2.5 ? .8 * s.a : 0., s.z), clamp(H, 0., 1.));
  }
  if (X < .5) c = display(c);
  o = vec4(c, cover_);
}
