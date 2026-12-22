# ADR-0028 — Resolve typed assembly parameters at build time

**Status** Superseded by [ADR-0085](0085-level-from-map-recipes.md): map recipes replaced this code. What follows describes the code as it was.

## Decision

Extend [nested prefabs](0027-nested-prefabs.md) with scoped overrides on a
child reference. The host resolves each field independently. The nearest
override wins, then the enclosing instance's override, then the leaf default.
Each sibling starts from the same inherited values. There is no random state
or dependence on placement indices.

The `src/parameters.rs` checks names, types, duplicate fields and
ranges, including zero-copy instances. A group forwards fields to its pipe
descendants. Panels ignore inherited pipe settings. An override directly on
a panel or on a group without pipes is an error.

The graph cache keys each measurement by name and inherited values after
applying the local overrides. Cycle detection still follows names. Count
vertices with checked arithmetic before expansion, since each frame box
uses 36 vertices and each ten-segment pipe uses 60. The existing placement
batch checks the combined world budget. Coordinates and both endpoints
must fit signed 16-bit centimetre records.

## Author a rack

The rack contains a single reusable stack. Its origin is the centre of the
first pipe at the start of the sweep. The table gives the defaults for this
definition. A different definition can supply its own defaults.

| Field | Typed unit | Accepted range | Short default | Long | Medium |
| --- | --- | --- | ---: | ---: | ---: |
| length | Cm, centimetres along local +Z | 1–2,400 | 120 | 400 | 220 |
| pipes | Count, vertical repetitions | 1–32 | 2 | 3 | 2 |
| material | Material, texture layer ID | 0–9 except reserved 6 | 3 | 2 | 4 |

Apply this data-only change to `src/decor.rs`, or copy
`src/pipe_fixture.rs` over it in a scratch checkout.
Build with only the first root for the short rack, then append the long
rack and finally the last line for the third variant. The third inherits
two pipes even though the previous sibling requested three.

```diff
--- a/src/decor.rs
+++ b/src/decor.rs
@@ -1,2 +1,27 @@
-pub const PARTS: super::Library = &[];
-pub const ROOTS: &[super::Child] = &[];
+use super::{
+    Child, Library,
+    Part::*,
+    child,
+    parameters::{Bundle, Value::*},
+};
+
+pub const PARTS: Library = &[
+    (
+        "stack",
+        Pipes(Bundle {
+            length_cm: 120,
+            pipes: 2,
+            material: 3,
+        }),
+    ),
+    ("rack", Group(&[child("stack", [0; 3])])),
+];
+pub const ROOTS: &[Child] = &[
+    child("rack", [550, 200, -900]),
+    child("rack", [550, 200, -600]).with(&[
+        ("length", Cm(400)),
+        ("pipes", Count(3)),
+        ("material", Material(2)),
+    ]),
+    child("rack", [550, 200, 200]).with(&[("length", Cm(220)), ("material", Material(4))]),
+];
```

The host emits one [extrusion](0024-extrusions.md) per stack. Its fixed
10 cm radius, 30 cm vertical pitch and ten segments remain code choices.
New parameter types and leaf shapes require compiler support. The runtime
receives numeric extrusion records. For transverse placements it rotates
positions and normals together. Reflection of local X leaves this circular
stack unchanged. These are decorations with no collision or contact records.

## Packed page

Measured from 6f21f2b with Node 24.22.3, Rust 1.97.0, locked dependencies
and the default release build. The shipped recipe remains empty. No golden
hashes changed.

| Cumulative content | HTML bytes | Change from base | Added by this root |
| --- | ---: | ---: | ---: |
| Base | 35,744 | 0 | — |
| Parameter support | 35,744 | 0 | — |
| Short | 35,783 | +39 | +39 |
| Short and long | 35,837 | +93 | +54 |
| Short, long and medium | 35,914 | +170 | +77 |
| Three separate definitions | 35,914 | +170 | — |

For the last row, define three separate Pipes leaves using the three
columns as defaults and place each directly at the corresponding root
position without overrides. The resulting HTML matched byte for byte.
Sharing removes repeated authoring data at equal packed cost.

An alternative emitted one single-row extrusion per pipe. The three
cumulative sizes were 35,845, 35,884 and 35,889 bytes. Keep grouped calls
because they cost 62 and 47 fewer bytes for the first two builds and
generate fewer placements. The single-row version saved 25 bytes with
all three racks.
