# ADR-0029 — Place decorative clamps along local rails

**Status** Superseded by [ADR-0085](0085-level-from-map-recipes.md): map recipes replaced this code. What follows describes the code as it was.

## Decision

Keep shallow seams and dots in the [material programs](../../src/modules/materials/materials.rs)
with DOTS and [wall relief](0021-wall-relief.md) feeding NORMAL. Only a
change in silhouette needs a mesh. A Clamps leaf in the existing prefab
graph generates boxes on the host. It shares the typed length and material
overrides from [ADR-0028](0028-assembly-parameters.md). Only pipes accept
the pipes override.

Place the origin at the start of the exposed face, centred vertically.
Local +Z follows the rail. Each clamp projects 4 cm toward -X and overlaps
the support by 2 cm. It spans 10 cm vertically and 6 cm along the rail.
The host transforms opposite corners through the parent pose and sorts
the bounds so reflections and quarter turns preserve winding.

Margins apply to both ends of the full footprint. Pitch must be at least
6 cm. Reject more than 32 candidate slots before thinning. Density is a
percentage, starting at the first slot for positive values. Slot i survives
when (i × density) modulo 100 is below density. Reject any surviving
footprint overlapping a half-open exclusion interval, even partially.
This keeps a quiet span from shifting nearby clamps. The prefab graph
checks total vertices before expansion and place! checks remaining mesh
capacity. Each box costs 36 vertices with no collision or contact flags.

## Worked example

Copy `src/detail_fixture.rs` over src/decor.rs
in a scratch checkout and build. The first two roots attach the same rule
to existing mirrored 96 cm upper rails. Starts are 9, 27, 63 and 81 cm.
A shortened lower rail uses cargo metal and drops the last clamp.
The example stays on side walls at least 3.52 m from the hall centre
along Z, clear of the end doors and outside the walkable floor.
Authors must supply suitable faces and exclusions. There is no automatic
door detection. A different clamp profile still requires code.

The entire data-only change after freezing the implementation is

```diff
--- a/src/decor.rs
+++ b/src/decor.rs
@@ -1,2 +1,26 @@
-pub const PARTS: super::Library = &[];
-pub const ROOTS: &[super::Child] = &[];
+use super::{Child, Library, Part::*, Pose, child, details::Rail, parameters::Value::*};
+
+pub const PARTS: Library = &[(
+    "clips",
+    Clamps(Rail {
+        length: 96,
+        material: 3,
+        margin: 9,
+        pitch: 18,
+        density: 100,
+        exclude: &[(36, 54)],
+    }),
+)];
+
+pub const ROOTS: &[Child] = &[
+    child("clips", [582, 196, 352]),
+    Child {
+        pose: Pose {
+            at: [-582, 196, -448],
+            mirror: true,
+            turn: 0,
+        },
+        ..child("clips", [0; 3])
+    },
+    child("clips", [582, 136, 361]).with(&[("length", Cm(78)), ("material", Material(5))]),
+];
```

## Verification

Measured from 4019250 with Node 24.22.3, Rust 1.97.0, npm ci and default
release settings. Build successive prefixes of ROOTS for the last three
rows. The default decoration list stays empty. No golden hashes changed.

| Cumulative content | Extra vertices | HTML bytes | Delta from base | Last addition |
| --- | ---: | ---: | ---: | ---: |
| Base | 0 | 35,744 | 0 | — |
| Rule support | 0 | 35,744 | 0 | 0 |
| First rail | 144 | 35,824 | +80 | +80 |
| Mirrored pair | 288 | 35,931 | +187 | +107 |
| Pair and lower variant | 396 | 35,959 | +215 | +28 |

Preconverting bounds to f32 on the host and forcing the emitter inline
produced 35,970 bytes for all three. Keep signed 16-bit centimetres.

With all three roots, use the diagnostics camera at 1280 × 720 with
pitch zero and the following (X, Z, yaw in radians) poses.

| View | Pose |
| --- | --- |
| Near | 4.9, 4, 1.5708 |
| Opposite | -4.9, -4, -1.5708 |
| Distant | 0, 4, 1.5708 |
| Oblique | 5, 5.25, 0.58 |
| Oblique shifted | 5, 5.26, 0.58 |

Near views show separated clips and a clear centre. At distance the clips
merge into the rail while the vent stays readable. No visible tiling breaks,
clipping or flashing between the two oblique samples. These fixed views
do not assess flicker over a continuous camera path.
