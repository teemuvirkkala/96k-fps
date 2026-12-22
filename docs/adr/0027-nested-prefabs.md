# ADR-0027 — Resolve decorative prefab references on the host

**Status** Superseded by [ADR-0085](0085-level-from-map-recipes.md): map recipes replaced this code. What follows describes the code as it was.

## Decision

Extend [ADR-0019](0019-mesh-prefabs.md) with a host-only library of named
panels and groups. [rooms.rs](../../rooms.rs) appends the flattened roots
after the section panels in the same placement batch. The runtime still sees
flat placements. Only Rust tests include the generated examples.

Declare parts in any order. The `src/prefabs.rs` checks every
definition, including unused and zero-copy references. It rejects duplicate or
missing names, cycles, paths longer than 16 named parts, turns outside 0–3,
and repeat or fin counts outside 0–32. With [ADR-0028](0028-assembly-parameters.md),
it caches subtree depth and vertex count per parameter set,
using checked 32-bit multiplication and addition before allocating expanded
calls. Empty branches emit nothing. The absolute limit is 32,768 vertices
at 36 per box or 60 per pipe. The existing placement macro checks the combined batch against
the remaining world budget at compile time and again before emission.

Visit children in declaration order, finishing each copy before the next.
For each copy reflect local X, turn about Y, then translate by the origin
plus the copy index times the step in parent centimetres. Apply the parent
transform last. A parent reflection reverses the child's turn. A child array
restarts for every parent copy. Convert final coordinates to metres once.

## Build a machine bay from data

Replace `src/decor.rs` with the
`src/bay_fixture.rs`. This is the complete data change
for the first measurement.

```diff
--- a/src/decor.rs
+++ b/src/decor.rs
@@ -1,2 +1,37 @@
-pub const PARTS: super::Library = &[];
-pub const ROOTS: &[super::Child] = &[];
+use super::{Child, Library, Part::*, Pose, child};
+
+pub const PARTS: Library = &[
+    ("panel", Panel(2)),
+    (
+        "machine",
+        Group(&[Child {
+            count: 2,
+            step: [0, 0, 100],
+            ..child("panel", [20, 0, 0])
+        }]),
+    ),
+    (
+        "bay",
+        Group(&[
+            Child {
+                pose: Pose {
+                    at: [100, 0, 0],
+                    turn: 1,
+                    mirror: false,
+                },
+                ..child("machine", [0; 3])
+            },
+            child("panel", [0, 50, 0]),
+        ]),
+    ),
+];
+pub const ROOTS: &[Child] = &[Child {
+    name: "bay",
+    pose: Pose {
+        at: [500, 0, 100],
+        turn: 0,
+        mirror: true,
+    },
+    count: 2,
+    step: [0, 0, 300],
+}];
```

The machine spaces two panels along local Z. The bay turns the machine
and adds a raised copy of the same panel. Mirroring the bay puts the first
two panels at (4, 0, 0.8) and (3, 0, 0.8) metres with turn 3. The raised
panel lands at (5, 0.5, 1) with turn 0. All three are reflected. The second
bay adds 3 m to Z. The mesh test compares every ordered vertex with six
explicit placements across two rebuilds and checks collision and contacts.

For the variant change only the panel definition.

```diff
-    ("panel", Panel(2)),
+    ("panel", Panel(4)),
```

Groups, transforms and fin counts need only recipe edits. The leaf still
depends on the five-box frame at runtime ID 0. Adding another leaf type
requires a host mapping and its box count. Solid geometry and contact
footprints remain on the world path.

## Packed page

Measured against 14fcc2c with Node 24.22.3, Rust 1.97.0, npm ci and the
default release build. Each row uses the same shipped room as its base.

| Build | HTML bytes | Change from base |
| --- | ---: | ---: |
| Base | 35,744 | 0 |
| Compiler with empty roots | 35,744 | 0 |
| Two-fin recipe | 35,890 | +146 |
| Six explicit placements | 35,890 | +146 |
| Four-fin variant | 35,889 | +145 |
| Two-fin recipe with machine pairs folded into runtime repeats | 35,909 | +165 |

The variant costs −1 byte relative to the first example. Folding each machine
pair into a two-copy placement with a −1 m X step cost 19 extra bytes, so
the compiler emits individual calls. No golden hashes changed.
