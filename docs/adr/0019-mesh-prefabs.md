# ADR-0019: Expand flat mesh prefabs during world construction

**Status** Superseded by [ADR-0085](0085-level-from-map-recipes.md): map recipes replaced this code. What follows describes the code as it was.

[ADR-0027](0027-nested-prefabs.md) extends authoring with nested groups compiled to these flat placements.

## Decision

Keep the [ADR-0018 box format](0018-mesh-recipes.md) and move placement and fins
into `src/recipe.rs`. A prefab ID indexes a flat table of box
streams. Boxes cannot reference other prefabs, so cycles are impossible.
Rust evaluates placement arguments at compile time. Specializing on the quarter
turn removes unused rotations from the current game. Each rebuild emits ordinary
vertices into the existing mesh in placement, copy and recipe order.

The local origin is the wall at floor height. Depth points along −X, height along
+Y and width along +Z. Reflect X first, then apply 0–3 quarter turns about +Y
(one maps X,Z to Z,−X). Translate by origin + copy index × world step, in metres.
Transform box bounds before calling cuboid so reflections preserve outward winding,
normals and world UVs. Flags stay zero. These decorations write no collision
rectangles or contact footprints. Keep solid assets on the existing world path.

## Place a prefab twice

Edit the arguments of `place!` in [wall_prefabs](../../src/applications/game/world.rs).
The existing records use wall sign, Z in whole metres and fin count.

```rust
recipe::place!(self, panel(1, 4, 5), panel(-1, -4, 3));
```

The frame comes first. For positive fin counts the pitch is 0.52 / count,
bottom is 1.4 + (index + 0.3) × pitch and height is 0.4 × pitch.
Zero fins leaves the frame alone.

For a new two-rail assembly insert this entry immediately after FRAME in
PREFABS, before the test-only bracket. Its index is 1.

```rust
Recipe::new(&[
    BOX | 2, 18, 132, 0, 8, 48,
    BOX | 2, 18, 192, 0, 8, 48,
    END,
]),
```

Add the following record to the same batch. This places two pairs at
(6, 0, −7) and (6, 0, −5). The type argument selects zero quarter turns.
The last two constructor arguments disable reflection and fins.

```rust
recipe::Placement::<0>::new(1, [6., 0., -7.], false, 0).repeat(2, [0., 0., 2.]),
```

Repeat and fin counts each range from 0 to 32. Zero copies emit nothing.
The constructor checks IDs, turns and counts. Only the panel accepts fins.
The batch checks all expanded vertices at compile time, reserving 10,824
vertices for the rest of the intact world. The rebuild test checks this
reservation. Update OTHER_VERTICES when changing non-prefab geometry.
A second check verifies remaining capacity before writing the first box.

## Packed cost

Node 24.22.3, Rust 1.97.0 and the same locked npm dependencies on both builds.
Compare direct service_panel calls on 837f2b1 with one record per call.
One panel uses the +X production placement. Sixteen alternate walls at each
Z from −7 to 7 in steps of 2, with five fins on +X and three on −X.

| Packed HTML | Direct | Prefab |
|---|---:|---:|
| One | 32,618 B | 32,635 B |
| Two (game) | 32,644 B | 32,683 B |
| Sixteen | 32,695 B | 32,729 B |
| Mean per additional placement, one to sixteen | 5.13 B | 6.27 B |

The first implementation passed a complete placement at runtime and cost
+184 B. Passing scalar arguments, specializing rotation and checking the
whole batch once reduced growth to +39 B. This buys a reusable transform
and preflight for variable fin counts. Compression makes individual deltas
depend on the other placements.

Temporary native probes matched the base for all active vertices, cargo
ranges, solids, footprints and contact maps at initialization and after
applying each destruction mask in order. Chromium SwiftShader captures at
1280 × 720 matched byte for byte from (±4.9, 1.65, ±4), yaw ±π/2, pitch zero.
