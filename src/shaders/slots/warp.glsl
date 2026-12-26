    // The ripple shifts the scene. glow.glsl tints it.
    float r = length(e), field = R.z == 0. ? 0. : abs(R.z) * smoothstep(.7, 1.5, r) * (.2 + .8 * max(dot(e / max(r, .01), R.xy), 0.));
    float wave = R.z > 0. ? sin(r * 24. + R.z * 26.) : 0.;
    p = ivec2(clamp(gl_FragCoord.xy + e * wave * field * .03 * size, vec2(0), size - 1.));
