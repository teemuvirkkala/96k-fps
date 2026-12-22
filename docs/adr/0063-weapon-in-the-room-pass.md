# ADR-0063: Draw the weapon in the room's pass with the room's lighting

## Status

Accepted; real-phone cost is open. Supersedes
[ADR-0049](0049-analytic-weapon-reflections.md) and the overlay, approximated
panels and scale factors of [ADR-0060](0060-room-lit-weapon.md). The finishes of
[ADR-0051](0051-weapon-pbr-finishes.md) stay.

## Context

The weapon had its own WebGL2 context, which cannot read the room's shadow
maps. It approximated the room's light, scaled it, and compressed it with a
different curve, so it looked pasted on (#205). Its camera direction also came
from the wrong elements of the view matrix (the translation), so reflections
followed the player's position instead of the heading, and left and right were
swapped.

## Decision

- **One context.** `render()` in `src/overlay.js` draws the weapon into the
  room's multisampled HDR buffer every frame, from its own vertex array.
  Canvas2D keeps the plasma, scope and crosshair.
- **Depth.** The weapon is drawn first, in the nearest hundredth of the depth
  range. The world uses the rest, so walls never cut into the weapon, no
  second depth clear is needed, and the room behind it is not shaded.
- **Position.** `gun.vert` keeps the weapon's own projection and also places
  each vertex in the world through the whole camera basis, pitch included, at
  0.1 m per model unit.
- **One lighting function.** `src/shaders/light.glsl` holds the probes, panels,
  shadows and BRDF that were in `room.frag`. `tools/glsl.mjs` inserts it into
  `room.frag` and `gun.frag` at `#include light.glsl`. `tone.glsl` holds the
  exposure and ACES curve the same way.
- **One tone curve.** The weapon writes linear colour. Its own lights (rails,
  display, plasma) are scaled to the room's exposure. Seams, grip ribs and
  copper trim now change the finish instead of adding light.
- **Contact shade.** The weapon writes its view depth into the scene's alpha
  and the world writes 0. The composite in `post.frag` does what
  `gun-post.frag` did, with no extra target or pass. The amber display no
  longer feeds the glow, which repeated its digits in linear light.

The weapon casts no shadow into the world.

## Consequences

- The weapon darkens in a crate's shadow: its stock keeps 78% of the light it
  gets there with the shadow maps emptied, and 100% beside the crates.
- It is darker than before, as the room around it is, and takes bloom.
- Where the muzzle reaches into a wall or crate, it is lit as at that point.
- Without float targets (`#ldr`) it has no contact shade or glow.
- Up to 99,864 vertices (99,696 since #208) are now drawn every frame, also while standing still.
  Software rendering cannot predict what this costs a phone, so it **must be
  measured on one**. If it is too slow, use a mesh with less detail.
- `npm run shot:weapon-light` checks shadow, depth and tone. `npm run
  shot:materials` compares lobes in linear light.
- The page shrinks by 959 bytes.
