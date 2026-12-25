// The room's lighting, inserted by tools/glsl.mjs into room.frag and gun.frag
// so that the world and the weapon cannot drift apart (ADR-0063). Call
// bounce() first: it sets the globals below for panels(). P is the world
// position, n the normal and v the direction to the eye, all in world space.
//
// Colours, directions and weights are mediump, which phones work out in 16 bits:
// steps of 1/1024 of a value, nothing over 65504 and nothing sure under 6e-5.
// Positions, distances to a lamp and texture coordinates need 32. Desktops
// ignore mediump: npm run test:precision shows what a wrong one breaks.
//
// SKY is defined by both: false for the level, true for the second set of
// programs that takes over at the island (render.js), so that no pixel of the
// level pays for daylight. REFLECT is true for a third set, used while the
// Reflections setting is on (reflections.js).
#include tone.glsl
#include lamps.glsl
precision highp sampler2DArrayShadow;
precision mediump sampler3D;
uniform sampler2DArrayShadow S;  // depth from each lamp that casts shadows (shadow.vert)
uniform sampler3D I;       // bounce light: PROBE_X x PROBE_Y x PROBE_Z probes, red, green and blue side by side along x
uniform sampler3D probes;  // the terminal's bounce light: columns, rows and floor levels (lighting.rs)
flat in highp uvec2 list;  // the lamps that shine here, a bit for each (lamps.glsl)
uniform mediump samplerCube cube;  // the player's room without its lamps, whose highlights panels() adds
uniform vec4 room[3];  // the box it fills: (low corner, strength), high corner, where the cube was drawn from
uniform mediump vec2 open;  // of the sun and the sky, the share at the eye (island.js)
// Whether render z is past the exit, from 0 to 1 over a step through it.
mediump float outside(float z) { return smoothstep(-(EXIT_Z) - .1, -(EXIT_Z) + .1, -z); }
mediump vec3 cd, f0, R;  // diffuse colour, face-on reflectance, reflected eye direction
mediump float nv, ar;    // n.v and the squared roughness after anti-aliasing
highp int panel = -1;  // the first row of the lamp within 1 m of P, set by panels()

// Metallic-roughness PBR for albedo a, metalness m and perceptual roughness r.
// Light colours include the factor pi, so diffuse is just the albedo.
mediump vec3 bounce(vec3 P, vec3 n, vec3 v, mediump vec3 a, mediump float m, mediump float r) {
  vec3 dn = fwidth(n);
  cd = a * (1. - m);
  f0 = mix(vec3(.04), a, m);
  nv = max(dot(n, v), .004);  // times the least al in panels(), 16 bits still hold it
  // Widen the highlight where the normal changes fast within a pixel, so
  // normal-mapped gloss does not sparkle (Kaplanyan's specular anti-aliasing).
  ar = sqrt(min(r * r * r * r + min(dot(dn, dn), .2), 1.));

  // Bounce light: diffuse plus Karis's fit of the split-sum specular term.
  mediump vec4 e = r * vec4(-1, -.0275, -.572, .022) + vec4(1, .0425, 1.04, -.04);
  mediump vec2 g = vec2(-1.04, 1.04) * (min(e.x * e.x, exp2(-9.28 * nv)) * e.x + e.y) + e.zw;
  // The light arriving from direction n is a + b.n per channel: probes baked
  // in lib.rs, blended by the hardware between the eight around P.
  vec3 pg = clamp((P - PROBE_AT) / PROBE_STEP,
      vec3(0), vec3(PROBE_X - 1, PROBE_Y - 1, PROBE_Z - 1)) + .5;
  // Extend the baked room's bounce into the narrower rooms past it.
  // Blend from its far wall to the central probe slice over the first 5 m.
  // The dot after PROBE_X and PROBE_Z makes the count a float.
  pg = mix(pg, vec3(clamp(P.x + (BAKED_X), .5, PROBE_X. - .5), pg.y, .5 * PROBE_Z.), smoothstep(-(BAKED_FAR), -(BAKED_FAR) + 5., -P.z));
  mediump mat3x4 sh = mat3x4(0);
  // Not where the terminal's own probes below have replaced them.
  if (P.z > TERMINAL_START_Z - 4.) for (int i = 0; i < 3; i++) sh[i] = texture(I, (pg + vec3(i * PROBE_X, 0, 0)) / vec3(3 * PROBE_X, PROBE_Y, PROBE_Z));
  if (P.z < TERMINAL_START_Z) {
    // Past the bay, the probes of the map's own lamps, even in every direction.
    // Sample inside the room rather than on its wall.
    mediump vec3 lit = texture(probes, vec3((vec2(P.x, -P.z) + vec2(n.x, -n.z) * .7 - FILL_AT) / 1.5 + .5, .5 + FILL_LEVEL) / FILL_SIZE).rgb;
    mediump float t = smoothstep(-(TERMINAL_START_Z), -(TERMINAL_START_Z) + 4., -P.z);
    for (int i = 0; i < 3; i++) sh[i] = mix(sh[i], vec4(lit[i], 0, 0, 0), t);
  }
  // Outside, the sun and the sky of island.frag, as much of them as the trees
  // leave where the eye is, and what the ground throws back. Both faces of the exit's wall lie in one plane: tell them apart by the normal.
  mediump float day = SKY ? outside(P.z + .5 * n.z) : 0.;
  if (SKY && day > 0.) for (int i = 0; i < 3; i++)
    sh[i] = mix(sh[i], open.x * SUN_LIGHT[i] * vec4(.33, .5 * SUN_X, .32, .5 * SUN_Z) + mix(vec3(.17, .21, .08), SKY_LIGHT, open.y)[i] * vec4(.7, 0, .3, 0), day);
  R = reflect(-v, n);
  mediump vec4 up = vec4(1, n);
  mediump vec3 mirror = max(vec4(1, R) * sh, 0.);
  if (REFLECT) {
    // Where the reflected ray leaves the room's box, seen from the cube's middle.
    vec3 low = room[0].xyz - P, high = room[1].xyz - P, t = max(low / R, high / R), in3 = min(-low, high);
    // A mip whose texels are as wide as the highlight. Outside the box the probes stay.
    mediump vec3 seen = textureLod(cube, P + R * min(t.x, min(t.y, t.z)) - room[2].xyz, log2(1. + 98. * ar)).rgb;
    mirror = mix(mirror, seen, room[0].w * smoothstep(-.4, -.1, min(in3.x, min(in3.y, in3.z))));
  }
  return cd * max(up * sh, 0.) + (f0 * g.x + g.y) * mirror;
}

// Direct light from the panels in list at their live power, with shadows.
mediump vec3 panels(vec3 P, vec3 n, vec3 v) {
  mediump vec3 c = vec3(0), N = n, V = v;
  // From the lowest bit up. A float's exponent is the number of its highest bit.
  for (int w = 0; w < LAMP_WORDS; w++) for (highp uint b = list[w]; b != 0u; b &= b - 1u) {
    highp int i = (32 * w + (floatBitsToInt(float(b & -b)) >> 23) - 127) * LAMP_ROWS;
    vec3 l = L[i].xyz - P;
    mediump vec4 light = L[i + 1];
    float far = length(l);
    mediump vec3 u = l / far;
    mediump float d = far, s = d / L[i].w, nl = max(dot(N, u), 0.);
    if (d < 1.) panel = i;
    // Smooth cut-off at the light's radius. The panels face down and emit
    // like a flat diffuser: falloff with the cosine of the angle below them.
    s *= s;
    s = clamp(1. - s * s, 0., 1.);
    mediump float f = light.w * s * s / (d * d + 1.) * max(u.y, 0.);
    // No light arrives on the ceiling or on faces turned away: skip the
    // shadow lookups and the highlight there.
    if (f * nl <= 0.) continue;
    // Stay in the rooms the light reaches (lamps.rs), also without shadows.
    mediump float inside = 0.;
    for (int j = 0; j < CLIP_BOXES; j++) {
      highp int k = i + 2 + 3 * j;
      mediump vec4 e = clamp(vec4(P.xz, -P.xz) * L[k] + L[k + 1], 0., 1.);
      inside = max(inside, e.x * e.y * e.z * e.w * step(L[k + 2].x - .1, P.y));
    }
    f *= inside;
    if (f <= 0.) continue;
    // Shadow: project like shadow.vert and compare depths. Four bilinear
    // comparisons 1.5 texels apart soften the edge. A point too high for the
    // map's angle is as far out as one lower down on its edge: test that one.
    if (L[i + 4].y >= 0.) {
      float q = max(l.y, max(abs(l.x), abs(l.z)) / 3.9);
      mediump float sh = 0.;
      for (int j = 0; j < 4; j++)
        sh += texture(S, vec4(-l.xz / q / 8. + .5 + (vec2(j & 1, j / 2) - .5) * .003, L[i + 4].y, 1. - .1 / q));
      f *= sh * .25;
    }
    // The panel is a 1.2 x 0.6 m diffuser, not a point. Highlight towards the
    // point on it nearest the reflected ray (Karis's representative point);
    // rays that miss its plane take the nearest edge, so nothing pops.
    // Diffuse light and shadows still come from the centre.
    vec2 hp = clamp(R.xz * (l.y / max(R.y, .001)) - l.xz, -vec2(.6, .3), vec2(.6, .3));
    mediump vec3 w = normalize(l + vec3(hp.x, 0, hp.y));
    w = normalize(w + V);
    // Keep the energy of the lobe widened by the panel's apparent size: the
    // peak of al, the shape of ar. Clamp ar a little against fireflies.
    mediump float a1 = max(ar, .02), al = min(a1 + .2 / d, 1.), a2 = a1 * a1, nh = dot(N, w);
    // Schlick's Fresnel term, (1 - v.h) to the fifth.
    mediump float x = 1. - max(dot(V, w), 0.), x2 = x * x;
    // 1 - nh * nh loses the highlight's shape in 16 bits. The cross product keeps it.
    mediump vec3 k = cross(N, w), F = f0 + (1. - f0) * (x2 * x2 * x);
    // The root of the GGX distribution times pi, squared only below: it is too
    // small to square first. Then Hammon's height-correlated Smith visibility.
    mediump float D = a2 / (dot(k, k) + nh * nh * a2) / al;
    c += light.rgb * (f * (cd * nl + F * (D * D * .5 * nl / mix(2. * nl * nv, nl + nv, al))));
  }
  return c;
}
