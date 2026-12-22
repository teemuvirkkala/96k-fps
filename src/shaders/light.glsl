// The room's lighting, inserted by tools/glsl.mjs into room.frag and gun.frag
// so that the world and the weapon cannot drift apart (ADR-0063). Call
// bounce() first: it sets the globals below for panels(). P is the world
// position, n the normal and v the direction to the eye, all in world space.
#include tone.glsl
precision highp sampler2DArrayShadow;
precision highp sampler3D;
uniform sampler2DArrayShadow S;  // depth from each light (shadow.vert)
uniform sampler3D I;       // bounce light: PROBE_X x PROBE_Y x PROBE_Z probes, red, green and blue side by side along x
uniform sampler3D probes;  // the terminal's bounce light: columns, rows and floor levels (lighting.rs)
uniform vec4 L[LIGHT_ROWS];         // (light position, radius), (light colour, live power)
// Per light, CLIP_BOXES boxes it may shine in: scale and offset of the weight
// inside each side, then (floor, casts shadows, lamp broken, light index).
uniform vec4 O[CLIP_ROWS];
vec3 cd, f0, R;  // diffuse colour, face-on reflectance, reflected eye direction
float nv, ar;    // n.v and the squared roughness after anti-aliasing
int panel = -1;  // the panel within 1 m of P, set by panels()

// Metallic-roughness PBR for albedo a, metalness m and perceptual roughness r.
// Light colours include the factor pi, so diffuse is just the albedo.
vec3 bounce(vec3 P, vec3 n, vec3 v, vec3 a, float m, float r) {
  vec3 dn = fwidth(n);
  cd = a * (1. - m);
  f0 = mix(vec3(.04), a, m);
  nv = max(dot(n, v), 1e-4);
  // Widen the highlight where the normal changes fast within a pixel, so
  // normal-mapped gloss does not sparkle (Kaplanyan's specular anti-aliasing).
  ar = sqrt(min(r * r * r * r + min(dot(dn, dn), .2), 1.));

  // Bounce light: diffuse plus Karis's fit of the split-sum specular term.
  vec4 e = r * vec4(-1, -.0275, -.572, .022) + vec4(1, .0425, 1.04, -.04);
  vec2 g = vec2(-1.04, 1.04) * (min(e.x * e.x, exp2(-9.28 * nv)) * e.x + e.y) + e.zw;
  // The light arriving from direction n is a + b.n per channel: probes baked
  // in lib.rs, blended by the hardware between the eight around P.
  vec3 pg = clamp((P - vec3(PROBE_AT_X, PROBE_AT_Y, PROBE_AT_Z)) / vec3(PROBE_STEP_X, PROBE_STEP_Y, PROBE_STEP_Z),
      vec3(0), vec3(PROBE_X - 1, PROBE_Y - 1, PROBE_Z - 1)) + .5;
  // Extend the hall's cool bounce into the narrower service rooms.
  // Blend from the lift edge to the central probe slice over the first 5 m.
  // The dot after PROBE_X and PROBE_Z makes the count a float.
  pg = mix(pg, vec3(clamp(P.x + .5 * PROBE_X., .5, PROBE_X. - .5), pg.y, .5 * PROBE_Z.), smoothstep(12., 17., -P.z));
  mat3x4 sh;
  for (int i = 0; i < 3; i++) sh[i] = texture(I, (pg + vec3(i * PROBE_X, 0, 0)) / vec3(3 * PROBE_X, PROBE_Y, PROBE_Z));
  if (TERMINAL && P.z < TERMINAL_START_Z) {
    // Past the bay, the probes of the map's own lamps, even in every direction.
    // Sample inside the room rather than on its wall.
    vec3 lit = texture(probes, vec3((vec2(P.x, -P.z) + vec2(n.x, -n.z) * .7 - FILL_AT) / 1.5 + .5, .5 + FILL_LEVEL(P.y)) / FILL_SIZE).rgb;
    float t = smoothstep(-(TERMINAL_START_Z), -(TERMINAL_START_Z) + 4., -P.z);
    for (int i = 0; i < 3; i++) sh[i] = mix(sh[i], vec4(lit[i], 0, 0, 0), t);
  }
  R = reflect(-v, n);
  return cd * max(vec4(1, n) * sh, 0.) + (f0 * g.x + g.y) * max(vec4(1, R) * sh, 0.);
}

// Direct light from every panel at its live power, with shadows.
vec3 panels(vec3 P, vec3 n, vec3 v) {
  vec3 c = vec3(0);
  for (int i = 0; i < LIGHT_COUNT; i++) {
    vec3 l = L[i].xyz - P;
    float d = length(l), z = l.y;
    vec4 light = L[i + LIGHT_COUNT];
    if (d < 1.) panel = i;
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
    if (O[i * CLIP_BOXES * 3 + 2].y > 0.) {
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
  return c;
}
