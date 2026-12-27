#version 300 es
// The interior's surfaces, metallic-roughness. Diffuse light is looked up: light.rs traced what
// arrives everywhere, and from which side most of it comes. The floor and the table mirror the
// room as page.js drew it upside down, and everything else mirrors the room from its middle.
precision highp float;
precision highp sampler2D;
precision highp samplerCube;
uniform mat4 V;
uniform vec3 E;     // eye
// To the sun, and how wide it is a metre away; its light, and the curtains' plane; what cloth passes on, and their
// hem; what it lets through, and their head; the room's corner; the table's; their plane
// in the atlas; and how far from the chart of the left and the right one's front that of its back is. The room's
// and the table's w are the metres of cloth to a texel of light, along and up.
uniform vec4 K[LIGHT_CONSTANTS];
uniform vec4 B[DRAPE_HIGH];  // the edges of the left and the right curtain, from hem to head
uniform vec2 M;     // 1 for a mirror's or the cube's picture, and the height that its room ends at
uniform sampler2D L, D, S, W, T, R, Q;  // light, where from, sun, boards, tile, the room under the floor and under the table
uniform samplerCube C;
in vec3 P;
centroid in vec2 U;  // on the right curtain 2 more
centroid in vec3 N;
flat in int mat;
centroid in float G;
out vec4 o;
const float PI = 3.14159265;
// The camera's exposure and white balance.
const vec3 EXPOSURE = vec3(6.3, 7.7, 9.9);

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
// Out of focus and brighter than a camera takes: a lawn, a hedge, trees and a hazy sky.
vec3 garden(vec3 d) {
  float turn = d.x / -d.z, high = d.y / -d.z, t = 1. - clamp(d.y, 0., 1.);
  vec3 c = vec3(3.2, 4.2, 5.8) + vec3(3.9, 3.1, 1.7) * t * t * t;
  c += vec3(2.6, 2.4, 2.) * smoothstep(.45, .8, noise(vec2(turn * 2.4 + 3., high * 6.)) * .65 + noise(vec2(turn * 6., high * 15.)) * .35);
  float crown = .1 + .3 * noise(vec2(turn * 3.1 + 7., 1.)) + .1 * noise(vec2(turn * 11., 4.)) + .02 * noise(vec2(turn * 40., 9.));
  float leaves = noise(vec2(turn * 13. + high * 5., high * 17.)) * .7 + noise(vec2(turn * 29. - high * 9., high * 37.)) * .3;
  c = mix(c, mix(vec3(.12, .22, .07), vec3(1., 1.25, .45), leaves * leaves), smoothstep(.04, -.04, high - crown) * .94);
  float hedge = -.02 + .012 * noise(vec2(turn * 30., 2.));
  c = mix(c, vec3(.16, .3, .08) * (.6 + .8 * leaves), smoothstep(.012, -.012, high - hedge));
  return mix(c, vec3(1., 1.35, .42) * (.8 + .4 * noise(vec2(turn / max(-high, .02) * 2., 3. / max(-high, .02)))), smoothstep(-.09, -.115, high));
}

// ---------------------------------------------------------------- what a surface mirrors
// The room from its middle, as P would see it along d.
vec3 around(vec3 d, float rough) {
  vec3 low = vec3(-K[4].x, 0, K[4].z), high = vec3(K[4].x, K[4].y, -K[4].z);
  vec3 to = (mix(low, high, step(0., d)) - P) / (d + vec3(equal(d, vec3(0))) * 1e-5);
  float far = max(min(to.x, min(to.y, to.z)), 0.);
  return textureLod(C, P + d * far - vec3(0, 1.35, 0), 7. * rough * (1.7 - .7 * rough)).rgb;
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
vec4 boards(vec2 p, vec2 size, float from, out vec2 slope, out float own) {
  vec2 dx = dFdx(p), dy = dFdy(p);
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
  vec2 texel = 1. / vec2(WOOD_LONG, WOOD_WIDE);
  slope = vec2(textureGrad(W, at + vec2(texel.x, 0), dx, dy).a, textureGrad(W, at + vec2(0, texel.y), dx, dy).a) - c.a;
  slope *= way * vec2(.05, .16);
  return vec4(c.rgb * c.rgb, c.a);
}

void main() {
  // The cube is seen from under the lamp, which would be in the way.
  if (M.x > .5 && (P.y < M.y + .001 || M.y < 0. && P.y > 1.4 && P.y < 2.59 && dot(P.xz, P.xz) < .1)) discard;
  // A curtain is one sheet with a front, into the room, and a back.
  bool back = mat == MAT_CURTAIN && !gl_FrontFacing;
  vec2 at = U;
  if (U.x > 1.) at -= 2.;
  if (back) at += U.x > 1. ? K[7].zw : K[7].xy;
  vec3 v = normalize(E - P), g = normalize(back ? -N : N), n = g, base = vec3(.8), c;
  if (mat == MAT_OUTSIDE) {
    c = garden(-v);
    // The pane mirrors the room a little.
    if (M.x < .5) c = c * .92 + around(reflect(-v, g), 0.) * (.06 + .9 * pow(1. - abs(dot(v, g)), 5.));
  } else if (mat == MAT_BULB) {
    c = vec3(16, 11.4, 6.6) * (.45 + .55 * max(dot(v, g), 0.));
  } else {
    float rough = .5, metal = 0., gloss = .04, dark = 1.;
    vec3 light = texture(L, at).rgb, from = texture(D, at).rgb, sheen = vec3(0);
    // What the sun gives without the curtains, and through them.
    vec2 sun = texture(S, at).rr, slope;
    float veiled = sun.x > 0. ? covered(P) : 0.;
    sun *= vec2(1. - veiled, veiled);
    vec3 way = abs(g);
    if (mat == MAT_FLOOR) {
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
    } else if (mat == MAT_TABLE || mat == MAT_TABLE_UP || mat == MAT_TABLE_ACROSS) {
      vec3 a = mat == MAT_TABLE ? vec3(0, 0, 1) : mat == MAT_TABLE_UP ? vec3(0, 1, 0) : vec3(1, 0, 0);
      vec3 b = abs(cross(a, way.x > max(way.y, way.z) ? vec3(1, 0, 0) : way.y > way.z ? vec3(0, 1, 0) : vec3(0, 0, 1)));
      if (dot(b, b) < .5) b = a.x > .5 ? vec3(0, 1, 0) : vec3(1, 0, 0);
      float own;
      vec4 wood = boards(vec2(dot(P, a) + .95, dot(P, b) + 4.95), vec2(1.9, .1125), 3. + float(mat), slope, own);
      base = wood.rgb * vec3(.375, .288, .252) * (.86 + .28 * own);
      n = normalize(g - (a * slope.x + b * slope.y) * .55);
      rough = .27 + .2 * (1. - wood.a);
    } else if (mat == MAT_CURTAIN) {
      // The weave goes with the cloth: U in metres of it.
      vec2 cloth = at * vec2(textureSize(L, 0)) * vec2(K[4].w, K[5].w);
      vec4 weave = texture(T, cloth / .055);
      float lit = G * texture(S, K[6].xy + veil(P).yx * K[6].zw).r;
      // Thin places between thick threads let more of the sun through.
      // The side towards the window has the sun on it.
      light = light * (.45 + 1.1 * weave.a) + K[1].rgb * lit * (!back ? K[2].rgb * (1.9 - 1.8 * weave.b) : vec3(.25, .012, .014));
      base = vec3(1);
      sun = vec2(0);
      rough = 1.;
      gloss = 0.;
      sheen = light * vec3(.3, .1, .1) * pow(1. - max(dot(v, g), 0.), 3.);
    } else if (mat == MAT_BRASS) {
      base = vec3(.87, .64, .32);
      rough = .27;
      metal = 1.;
    } else if (mat == MAT_ENAMEL) {
      base = vec3(.82, .8, .74);
      rough = .35;
    } else if (mat == MAT_CABLE) {
      base = vec3(.03);
      light = vec3(.7);
    } else {
      // Paint: rolled on the walls, brushed on the wood.
      vec2 p = way.x > max(way.y, way.z) ? P.zy : way.y > way.z ? P.xz : P.xy;
      vec3 a = way.x > max(way.y, way.z) ? vec3(0, 0, 1) : vec3(1, 0, 0), b = way.y > max(way.x, way.z) ? vec3(0, 0, 1) : vec3(0, 1, 0);
      slope = (texture(T, p / .42).rg - .502) * (mat == MAT_TRIM ? .1 : .5);
      n = normalize(g - a * slope.x - b * slope.y);
      base = mat == MAT_TRIM ? vec3(.8, .8, .78) : mat == MAT_CEILING ? vec3(.86, .86, .84) : vec3(.83, .82, .79) * (.985 + .03 * noise(p * 2.3));
      rough = mat == MAT_TRIM ? .34 : 1.;
      if (mat != MAT_TRIM) gloss = .02;
    }
    // Light from one side shades a relief, light from everywhere does not.
    light *= clamp(1. + dot(n - g, from) / max(dot(g, from), .22), .2, 2.2);
    // Between its corners a surface can seem to look away. An edge that turns within a pixel mirrors
    // as widely as a rough surface.
    n = normalize(n + v * max(.04 - dot(n, v), 0.));
    vec3 nx = dFdx(g), ny = dFdy(g);
    rough = pow(rough * rough * rough * rough + min(.5 * (dot(nx, nx) + dot(ny, ny)), .08), .25);
    vec3 l = K[0].xyz, half_ = normalize(l + v), f0 = mix(vec3(gloss), base, metal);
    float nl = max(dot(n, l), 0.), nv = max(dot(n, v), .001), nh = max(dot(n, half_), 0.), alpha = rough * rough, a2 = alpha * alpha;
    // Cloth mirrors nothing, not even at a flat angle.
    float mirrors = step(.001, gloss);
    vec3 on = K[1].rgb * sun.r * nl;
    // What the surface mirrors, by the split-sum fit of Karis.
    vec4 t = rough * vec4(-1, -.0275, -.572, .022) + vec4(1, .0425, 1.04, -.04);
    float a4 = min(t.x * t.x, exp2(-9.28 * nv)) * t.x + t.y;
    vec3 share = (f0 * (-1.04 * a4 + t.z) + 1.04 * a4 + t.w) * mirrors;
    vec3 shine;
    if (M.x < .5 && mat == MAT_FLOOR) shine = level(R, v, n, alpha, 0.);
    else if (M.x < .5 && mat == MAT_TABLE && g.y > .999 && P.y > K[5].y - .001) shine = level(Q, v, n, alpha, K[5].y);
    else {
      shine = around(reflect(-v, n), rough);
      // Where less light arrives than in the middle of the room, less is mirrored too.
      if (metal < .5) shine *= clamp(dot(light, vec3(1)) / (dot(textureLod(C, g, 6.).rgb, vec3(1)) * PI + .01), 0., 1.3);
    }
    float d = nh * nh * (a2 - 1.) + 1., vis = .25 / mix(nl * nv, 1., alpha * .5 + .02);
    vec3 fresnel = f0 + (1. - f0) * pow(1. - max(dot(v, half_), 0.), 5.);
    c = base * (1. - metal) * (1. - share) * (light + on + K[1].rgb * K[3].rgb * sun.g * max(dot(g, l), 0.)) / PI;
    c = (c + shine * share + on * fresnel * min(a2 / (PI * d * d), 60.) * vis) * dark + sheen / PI;
  }
  if (M.x > .5) {
    o = vec4(min(c, 40.), mat == MAT_OUTSIDE ? 9. : P.y - M.y);
    return;
  }
  // Squeezed below 1, so that the samples of an edge against the window average well. lens.frag
  // undoes it.
  c *= EXPOSURE;
  o = vec4(c / (1. + max(c.r, max(c.g, c.b))), 1);
}
