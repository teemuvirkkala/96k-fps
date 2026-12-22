# ADR-0060: Light the weapon from the room's panels

## Status

Superseded in part by [ADR-0063](0063-weapon-in-the-room-pass.md), which draws the
weapon in the room's context with its shadows. Supersedes the fixed key light and constant ambient of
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

Highlights aim at the point of each 1.2 x 0.6 m panel nearest the reflected
ray and widen with the panel's apparent size, as in `room.frag`. The fixed
ceiling band in the analytic `environment()` is removed: the panels replace it.

Bounce light comes from the room's baked probes. The overlay uploads them from
Wasm memory, and `gun.frag` maps them at the weapon as `room.frag` does, for
the world normal. They are scaled by 9 so the corridor's bounce gives the
authored ambient, and the analytic reflections scale with the probes' mean
light. Radiance is scaled by 5, so the corridor's typical panel light at the
weapon (luminance 0.2) reproduces the previous key light. `npm run
shot:materials` lights its sweep with one white panel 100 m away in the old
key light's direction, with probes at the old ambient, so the widths still
compare the finishes' lobes.

`relit` in `overlay.js` redraws the overlay when a panel's live power
changes or the eye moves 10 cm since the last draw. Rust still decides the
flicker and broken lights; JS only uploads them.

## Consequences

The weapon takes the panels' tint and their area highlights, and the room's
bounce light where it stands. The probes hold the panels' steady output, so
bounce light and the reflections scaled by it do not follow flicker or broken
lights, in the room or on the weapon. Under the failing tube at (2.7, 3.7),
the overlay's mean brightness is 41.0 with the tube lit and 40.2 dark (48.1
before this ADR, fixed). [ADR-0061](0061-live-bounce-light.md) makes the
bounce light follow live power;
[#205](https://github.com/teemuvirkkala/96k-fps/issues/205) tracks drawing the
weapon in the main context. The overlay is redrawn while the player walks and
during flicker. The page grows by 610 bytes.
