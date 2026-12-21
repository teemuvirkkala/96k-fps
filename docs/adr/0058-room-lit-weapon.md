# ADR-0058: Light the weapon from the room's panels

## Status

Accepted. Supersedes the fixed key light and constant ambient of
[ADR-0051](0051-weapon-pbr-finishes.md); its finishes and BRDF stay.

## Context

`gun.frag` lit the weapon with a fixed key light and a constant ambient term,
and scaled the analytic corridor reflections of
[ADR-0049](0049-analytic-weapon-reflections.md) by nothing. The weapon looked
the same under a bright panel, in a dark stretch and under the failing tube
that flickers, while the room around it changed. The overlay has its own
WebGL2 context, so it cannot sample the room's shadow maps or bounce-light
probes, and it was redrawn only when the weapon itself changed.

## Decision

The overlay uploads the room's light rows (`L`, the same position/radius and
colour/live-power banks `room.frag` reads) and the eye position (`E`) to
`gun.frag`. The shader places the weapon 0.35 m below and 0.4 m in front of
the eye at 0.1 m per weapon unit and, for each panel, applies `room.frag`'s
falloff (smooth cut-off at the radius, inverse square, cosine below the
panel) and the existing GGX and diffuse terms in the panel's direction in
weapon space. Panels are points and cast no shadow onto the weapon.

The sum of the panels' radiance, as luminance, drives the ambient: 0.35 is
a floor for bounce light, plus 0.65 times that luminance. The ambient scales
the constant diffuse term and the analytic reflections. Radiance is scaled by
5 so the corridor's typical light at the weapon (luminance 0.2) reproduces
the previous key light and ambient. `npm run shot:materials` lights its
sweep with one white panel in the old key light's direction at that
reference, so it matches the previous output within 0.0015.

`relit` in `overlay.js` redraws the overlay when a panel's live power
changes or the eye moves 10 cm since the last draw. Rust still decides the
flicker and broken lights; JS only uploads them.

## Consequences

The weapon dims, takes the panels' tint and flickers with the light above
it. Standing under the failing tube at (2.25, 4.6), the overlay's mean
brightness is 48.8 with the tube lit and 40.9 dark; before, it stayed at
48.1. The overlay is redrawn while the player walks and during flicker,
where before it was mostly static. The page grows by 347 bytes.
