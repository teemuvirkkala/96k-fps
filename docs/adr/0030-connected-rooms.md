# ADR 0030 – Snap repeated modules to the service bay

Accepted. Extends [ADR 0020](0020-room-sections.md).

## Play the example

After installing the locked dependencies, run `CONNECTED=1 npm run build` and
`npm run serve`. Walk straight from spawn, open the lift and continue through
the service bay. The two stacks on the left belong to different bays. Charge a
shot at the lower box in one stack. Its load vanishes and the other stack stays
put. Walk back along the centre line.

```text
World Z (m)       Top view, looking down      clear width
 -35.00        +-------------------------+
               | stack       *           |   stores 1   8 m
 -30.50        +-------+         +-------+
               | stack       *           |   stores 0   8 m
 -26.00        +-------+         +-------+
                       |     *   |           passage 1  3 m
 -23.50                |         |
                       |     *   |           passage 0  3 m
 -21.00        +-------+         +-------+
               |             *           |   service    8 m
 -12.20        +-------+  lift   +-------+
                             ↑
                         spawn hall
```

Each star is a shadow-casting light. Each join has a centred 3 m by 3.7 m
opening. The two passage segments meet under a pair of headers.

## Authoring and validation

The data-only addition to an empty chain is [src/connected.rs](../../src/connected.rs).
The compiler expands each run from the lift toward negative Z. Local X starts
at the centre, Y at the floor and Z at the far end. The near anchor is at
local Z equal to the segment length. All dimensions are centimetres.
The first anchor snaps to the service section's origin. The next snaps to
the preceding far face. The end wall, movement stop and floor shading follow
the last face. The host checks both openings, reserves the wider approach
through the module and keeps cargo outside the 20 cm frames.

Each run has a unique name. Each copy owns a dense set of local cargo IDs
starting at zero. A support references the immediately preceding box in the
same copy. The compiler remaps those IDs to runtime targets, checks physical
support and builds destruction masks. Moving or repeating a run requires no
global renumbering. Each segment call generates surfaces, solid rectangles
and a destructible fixture. Its centre also supplies the light position.
The generated frame layout gives Rust and the JS packer the same light banks,
door offsets and shadow layer count. Only the selected geometry ships.

The chain supports up to six segments, 31 targets, 64 solids and a far wall
at or above Z = -45 m, within the 60 m view and shot range. The existing
vertex limit applies to the combined mesh. The vaulted spawn hall and lift
remain specific to this level. Turns, offset openings, different ceiling heights
and new structural profiles require engine work. Beyond the lift, the game
uses the service bay's ambient approximation and live shadows. The original
bounce probes and contact texture cover the spawn hall.

## Recipe-only measurement

With the generator frozen and `CONNECTED=1`, start from an empty array in
`src/connected.rs`. This is the entire addition for the first example.

```diff
 [
+    Run {
+        id: "passage", count: 2, half: 150, length: 250,
+        near: PORT, far: PORT, cargo: vec![],
+    },
+    Run {
+        id: "stores", count: 2, half: 400, length: 450,
+        near: PORT, far: PORT,
+        cargo: vec![
+            Cargo { id: 0, low: [-330, 0, 130], size: [130; 3], material: 5, support: None },
+            Cargo { id: 1, low: [-320, 130, 140], size: [110; 3], material: 5, support: Some(0) },
+        ],
+    },
 ]
```

For a third bay edit
only [src/connected.rs](../../src/connected.rs) and rebuild with the same flag.

```diff
-        id: "stores", count: 2, half: 400, length: 450,
+        id: "stores", count: 3, half: 400, length: 450,
```

| Packed HTML | Bytes | Change from previous row |
| --- | ---: | ---: |
| Base cbfe232 | 35,743 | |
| Original level, new compiler | 35,742 | −1 |
| Passage and two bays | 36,182 | +440 |
| Passage and three bays | 36,205 | +23 |

Node 24.22.3, Rust 1.97.0 and locked npm dependencies were common to
all four production builds. Folding the shadow count at pack time and
specializing the empty light list reduced the original-level build from
35,748 to 35,742 bytes. The original [ADR 0004](0004-deterministic-generation.md)
golden stays unchanged. The example uses a separate Wasm build in
[test/connected.test.mjs](../../test/connected.test.mjs).

## Fixed views

Run `npm run shot -- --connected` with Playwright available. This captures
1280 × 720 diagnostics frames at time zero. These reduced views show the
passage looking out, the stacks and their shadows, and the return to the lift.

| Passage | Stores | Return |
| --- | --- | --- |
| ![Passage](../views/passage.webp) | ![Stores](../views/stores.webp) | ![Return](../views/return.webp) |
| (0, −18.5) | (0.9, −26.6) | (−0.5, −34) |
