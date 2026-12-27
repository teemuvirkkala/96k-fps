# ADR-0024 — Specialize profile extrusions and box bevels

Superseded by [ADR-0085](0085-level-from-map-recipes.md): map recipes replaced this code. What follows describes the code as it was.
Extends [mesh recipes](0018-mesh-recipes.md) and
[shared profiles](0022-shared-profiles.md).

## Authoring

Declare a constant `Extrusion<W, N>` in [world.rs](../../src/applications/game/world.rs).
Each of the N rows specifies an XY profile in signed i16 centimetres.
The compiler checks row length against W. The constant constructor checks
the whole batch and converts to metres. Arguments after the rows give
the increasing local Z interval in centimetres, segment count (3–63)
and one material for all sides and exposed ends (valid layer except 6).

| W | Row | Result |
|---|---|---|
| 3 | x, y, radius | Open cylinder |
| 4 | x, y, rx, ry | Open elliptical extrusion |
| 5 | x, y, rx, ry, wall | Circular sleeve with equal inner radii and a positive wall thickness |

All radii must be positive. The sleeve uses the pipe as its inside and the
support as its back. Only the +Z end gets an annulus. The world supplies
the Z origin in metres. The existing arc and sweep sample from the top
counterclockwise, duplicate the seam for whole-tile V and use world Z for U.
The 64th scratch point is reserved for that endpoint at maximum resolution.
Each segment costs six vertices, or twelve with the annulus. The world budget
includes every placement and emission checks remaining capacity before
touching scratch or output. These parts contribute no collision or contact.

For a box prefab, append `.bevel()` to `Recipe::new(&[...])` or use
`FRAME.bevel()` as a separate entry in PREFABS. The existing BV flag cuts
the four vertical edges by up to 2 cm, clamped to a quarter of the smaller
horizontal extent. Each box grows from 36 to 84 vertices. Fins and other
prefabs keep their original edges. The shipped FRAME stays unchanged.

## Worked fixture and cost

Run `npm run shot:pipe-support-x` with Playwright for the production rack
at Z = 2 m. The 20 cm pipe and 22 cm outer sleeve use the same generator.
The support loop places sleeves three times. No golden hashes change.

With Node 24.22.3, Rust 1.97.0 and locked dependencies, the original
8a93120 page was 35,142 B. Before adding the runtime capacity guard,
decoding signed i16 rows at runtime (opaque slice via black_box, same
specialized widths) cost 35,151 B versus 35,100 B for constant conversion.
Choose constant conversion. The final guarded page is 35,118 B (−24 B).

With the generator frozen, add a 15 cm pipe and three 18 cm outer sleeves
by changing only the constants. This benchmark measures mesh cost alone.
The extra rows below the bracket would need support geometry for a finished room.

```diff
-const PIPES: Extrusion<3, 6> = Extrusion::new([
+const PIPES: Extrusion<3, 7> = Extrusion::new([
     [535, 295, 20], [535, 245, 12], [535, 350, 14],
     [-535, 280, 16], [-535, 330, 16], [-520, 55, 18],
+    [535, 190, 15],
 ], [-1200, 1200], 10, 3);
-const COLLAR: Extrusion<5, 1> = Extrusion::new([[535, 295, 20, 20, 2]], [5, 11], 10, 3);
+const COLLAR: Extrusion<5, 2> = Extrusion::new([[535, 295, 20, 20, 2], [535, 190, 15, 15, 3]], [5, 11], 10, 3);
```

| Build | HTML bytes | Increment | Extra vertices vs shipped |
|---|---:|---:|---:|
| Shipped rack | 35,118 | −24 vs original | 0 |
| First addition above | 35,137 | +19 | 420 |
| Also append [535, 145, 11] and [535, 145, 11, 11, 4], counts 8 and 3 | 35,140 | +3 | 840 |

Compression makes increments specific to each build. New rows reuse the
existing placement loop. New placement patterns, independent collision,
different cap rules and other profile families still require Rust changes.
