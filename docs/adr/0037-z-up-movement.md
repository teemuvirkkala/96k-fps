# ADR-0037 — Move the player in Z-up space over support surfaces

Accepted. Replaces the flat rectangle collision used since the first room
(issue #148).

## Decision

Gameplay positions are Z-up metres: X and Y are horizontal and Z is the height of
the feet. `src/movement.rs` owns the solver and the only conversions to the Y-up
renderer and level builders: gameplay `(x, y, z)` is render `(x, z, -y)`, and a
render box from `cuboid` becomes a gameplay solid with `movement::solid`. The
camera and projectile origin come from the same pose, `Player::eye`, which adds
the 1.65 m eye height to the feet. Diagnostics capture still passes render x and
z, at floor level.

The player stores feet XYZ, vertical velocity and whether it is airborne. Its
limits live in `src/limits.rs` for the host map checks of #155 to include: radius
35 cm, body 1.8 m, eye 1.65 m, step 30 cm, walkable slope 45°, gravity 9.81 m/s².

Collision has two kinds of record:

| Record | Fields | Role |
|---|---|---|
| Solid | `[x0, y0, z0, x1, y1, z1]` | Blocks the body; its top supports it. Platforms, catwalk slabs, walls, crates. |
| Support | `[x0, y0, x1, y1, z_lo, z_hi, axis]` | A surface without thickness. Its height runs from `z_lo` to `z_hi` along `axis` and stays level beyond. Floors, ramps and smoothed stairs. |

Each frame the horizontal move is split into substeps of at most 50 cm, under
twice the radius, so boosted movement cannot skip a solid. Each substep resolves
X then Y as before, sliding along walls. Since
[ADR-0040](0040-structural-records.md), solids alone confine the body: the
hand-kept room bounds are gone.

1. A solid blocks the move when it overlaps the footprint, its top is above the
   step limit and its underside is below the head. The player stops at its face.
2. Over the new footprint, `probe` finds the highest support at or below the
   feet plus the step limit, and the lowest underside of anything above that.
   Surfaces higher than the reach are ceilings, never support, so a bridge
   overhead is not snapped onto and a ramp is not climbed from its high side.
   The move is refused if the body does not fit between support and ceiling.
3. A grounded player follows reachable support up steps and down slopes. If the
   support drops by more than the step limit, the player falls.

A falling player integrates gravity and lands on the highest surface below its
previous height, the first one crossed. Upward motion stops at a ceiling.

Door, reach and pickup volumes test height as well as X and Y with
`Player::within`.

## Consequences

- The current level is all at Z=0 and plays as before: one floor support, and a
  test checks that no solid is low enough to step onto. The 33 cm plinths in the
  bay are why the step limit is 30 cm rather than 35 cm.
- Ramps, stairs, landings, catwalks over a lower route, drops and low ceilings are
  tested with fixtures in `src/movement.rs`, in both directions and at boosted
  speed. Level data that places them arrives with the room graph (#150, #153).
- A moving lift deck is not implemented. It would be a support whose height
  changes, carry a grounded player and check the clearance above. It is
  separate from the sliding lift door.
- Wasm grows by about 610 packed bytes, and the page by 619.
