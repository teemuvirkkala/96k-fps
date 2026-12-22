# ADR 0030 – Snap repeated modules to the service bay

Accepted. Extends [ADR 0020](0020-room-sections.md). [ADR-0078](0078-level-map-file.md) replaced the runs of
`src/connected.rs` and `src/annex.rs` described here with [level.json](../../assets/maps/level.json).

## Play the example

Run `npm run build` and `npm run serve` after installing the
locked dependencies. Turn around at spawn to see the reinforced rear door.
Its red indicator signals a lock. The intact steel slab protects a 3.5 m
service corridor against even fully charged shots.

Open the working lift with E. Cross the service bay and follow the passage
to the cracked door. It has already taken one of three hits. Fire two fully
charged shots to enter the cargo bay, then shoot the lower crate on the left
to drop the stack. The route back stays open.

| World Z (m) | Section |
| --- | --- |
| 15.5 to 12 | Closed rear corridor |
| 12 to −12.2 | Spawn hall and working lift |
| −12.2 to −21 | Service bay |
| −21 to −26 | Two passage modules |
| −26 to −30.5 | Damaged door and first cargo bay |
| −30.5 to −48.5 | Freight terminal and maintenance route |
| −48.5 to −55.5 | Cargo vault |

See [ADR 0032](0032-freight-terminal.md) for the terminal and its hidden store.

The recipe in `src/connected.rs` sets the reinforced exit length in
centimetres (200 through 900). Set `breach_hits` to `Some(1)` or `Some(2)`
on one run to place a damaged door at its first entrance. Use `None` for
a clear opening. The fixed door damage slot is shared between the original
level's sealed door and the connected level's breach door. The reinforced
exit has no damage target. Its indicator stays red independently of that slot.

Each join has a centred 3 m by 3.7 m
opening. The two passage segments meet under a pair of headers.

## Authoring and validation

The data-only addition to an empty chain is `src/connected.rs`.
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

The chain supports up to six segments and 31 targets. The connected level has
80 collision slots, including those reserved for the freight terminal. The chain's far wall must be
at or above Z = -45 m, within the 60 m view and shot range. The existing
vertex limit applies to the combined mesh. The vaulted spawn hall and lift
remain specific to this level. Turns, offset openings, different ceiling heights
and new structural profiles require engine work. Beyond the lift, the fixtures
share a teal tint as of 0.18.0-alpha and cast live shadows. The shader
blends from the hall's last row of bounce probes to its centre slice over
5 m. This approximates indirect light without another bake. The contact
texture covers the spawn hall.

## Original recipe-only measurement (before door support)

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

In the original example, for a third bay edit
only `src/connected.rs` and rebuild with the same flag.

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
golden stayed unchanged at the time. The example is now the default, and
[test/connected.test.mjs](../../test/connected.test.mjs) exercises the packed page.

## Original fixed views

Run `npm run shot -- --connected` with Playwright available. This captures
1280 × 720 diagnostics frames at time zero, including both new doors. These earlier views show the
passage looking out, the stacks and their shadows, and the return to the lift.

| Passage | Stores | Return |
| --- | --- | --- |
| ![Passage](../views/passage.webp) | ![Stores](../views/stores.webp) | ![Return](../views/return.webp) |
| (0, −18.5) | (0.9, −26.6) | (−0.5, −34) |
