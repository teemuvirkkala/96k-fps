# ADR-0110: Wear the weapons with the room's detail map

**Status:** Accepted, 2026-12-26. No phone has measured it. Amends
[ADR-0051](0051-weapon-pbr-finishes.md).

## Context

ADR-0051 keeps one colour and one roughness for each finish and leaves surface noise off. So a large
flat plate shows a single tone, most of all where a lamp's highlight covers it, while the
room around it is scuffed and stained.

## Decision

- **The weapon reads the room's detail map**, the 256² slopes and height that `room.frag` already
  uses. It is on the GPU while the weapon is drawn, so there is no new texture, upload or
  generator code.
- **Two reads a pixel**, fine marks and broad stains, laid along the axis that the face is nearest to. They
  change the normal, the colour and the roughness.
- **The recipe says how much.** `wear` in [finishes.json](../../assets/weapons/finishes.json) is a number for
  each material. The formulas stay in GLSL, as in [ADR-0067](0067-weapon-data-on-the-host.md).
- **Metal bevels are rubbed bare.** The shader finds them by how fast the normal turns, so the mesh
  carries no extra data.

## Consequences

- Every weapon pixel costs two more texture reads.
- A change to the detail map changes the weapons too.
- The wear is fixed in weapon space. It slides over parts that move in a charge or a switch.
