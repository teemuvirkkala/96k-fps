# ADR-0049: Reflect an analytic corridor in clean weapon shading

## Status

Superseded by [ADR-0063](0063-weapon-in-the-room-pass.md).

## Context

The weapon is drawn in a separate WebGL2 overlay. Its model coordinates use X
along the barrel, Y up, and Z to the camera's right. Fixed reflection bands
therefore stay attached to the weapon and cannot represent ceiling and wall
lights in the corridor. The overlay has no room cubemap or HDR environment map.

## Decision

Evaluate a small analytic corridor environment in the weapon fragment shader:
dark walls, a cyan ceiling, turquoise side strips and a restrained warm
directional accent. Reflect the eye vector about each weapon normal, then rotate
the result from weapon axes into world X/Y-up/Z using the camera's horizontal
forward vector from the existing view matrix. Keep Y as up in both frames.

Assign roughness by weapon material. Higher roughness widens and dims the
analytic lobes; Schlick Fresnel reduces reflection at face-on angles. This
fallback needs no external assets, cubemap or room-rendering changes.

## Consequences

The reflection direction follows the room as the player turns and remains the
same for normal and inspect views. It is an approximation: the analytic
environment does not sample baked room probes or occlusion, so small local
lighting differences cannot appear in the weapon reflections.
