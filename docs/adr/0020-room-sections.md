# ADR 0020 – Compile room sections to direct Rust calls

**Status** Superseded by [ADR-0085](0085-level-from-map-recipes.md): map recipes replaced this code. What follows describes the code as it was.

## Decision

Keep [ADR 0016](0016-compact-level-records.md). Cargo runs [build.rs](../../build.rs)
on the host to check [rooms.rs](../../rooms.rs) and write Rust into OUT_DIR.
The generated macros expand where the two cargo groups and the
[panel prefabs](0019-mesh-prefabs.md) previously appeared. No section reader,
fixture or extra request ships with the page.

Sections describe usable space inside the existing shell. Their openings reserve
clearance. The unique shell, jambs, layer 6 lift, lights and probe planes stay
procedural in world.rs. The existing target call sends one set of bounds to
cuboid for drawing, collision and contact. Floor cargo is solid. Corridor cargo
also contributes footprints to bake_contact on every rebuild. Panels remain
decorative. The bay lies outside the corridor contact texture.

## Move a section

Edit level() in rooms.rs. Coordinates are integer centimetres. The origin is
the world X centre and minimum Z. Cargo starts at a local XYZ corner and extends
by its positive size. For example, corridor crate 3 uses
`cube(3, [200, 0, 500], 120, None)`. With origin [0, -1200] its world Z range
is -7.00 to -5.80 metres. Change 500 to 550 to move it 50 cm toward spawn.
The cube helper picks layer 5. Use Cargo directly for unequal dimensions or
another material. Layer 6 is reserved.

To move a group, follow the translated_section test. Split cargo 4–6 into a
new corridor section, subtract 1800 from their local Z positions, shorten the
first section to 1800 and give the second a length of 550 and origin [0, 650].
This moves the stack and lone crate together by 50 cm. Leave the panels in
the first section. A panel with side -1 mirrors the frame across X. Its world
Z must be a whole metre for the current prefab API.

Keep IDs 0–6 unique. A supported crate must immediately follow its base,
have a larger ID, sit flush and fit on top. The compiler propagates the
destruction bit through the stack. The dissolve in lib.rs copies a single
triangle range ending at the highest affected ID. Preserve that order.
Run `npm test` and inspect any intentional content change before updating
the golden hash.

## Measurements

Base d4759e0 and the generated calls both packed to **33,229 B (+0 B)**,
33.8% of 98,304 B. The optimized Wasm was byte-identical. Node 24.22.3,
Rust 1.97.0, locked npm dependencies and the production packer were common
to all builds.

| Placements | Expansion | HTML bytes | Init ms | Rebuild ms |
| ---: | --- | ---: | ---: | ---: |
| 7 | Direct | 33,229 | 1,110.5 | 13.50 |
| 7 | Wasm loop | 33,338 | 1,120.8 | 13.81 |
| 42 | Direct | 33,681 | 1,125.5 | 13.67 |
| 42 | Wasm loop | 33,951 | 1,100.0 | 14.86 |

The decoder used eight i16 fields per placement (ID, six centimetre bounds
and flags), division by 100.0 and a loop per group. It cost **+109 B** on
the playable layout and **+270 B** on the larger fixture. The latter added
35 static bevelled boxes before ID 6 so both variants kept the seven gameplay
targets. For i from 0 through 34, the low corner in cm was
`[-475 + 35*(i%5), 0, -1050 + 135*(i/5)]` with integer division,
size `[30, 30 + 2*i, 30]`, material 5, FIT and BV. ID -1 selected cuboid
directly. This measures repeated geometry, not 42 independent destructibles.

Separate instrumented builds exposed rebuild and active slices. Timings are
Node wall-clock medians of five rounds after one warm-up, alternating variant
order. Each round timed one full init including materials and probe lighting,
then averaged 20 intact rebuilds including contact baking. Timings vary with
host load. Packed size determines the decision.

## Verification

Comparing the base and generated calls at startup and after setting destruction
bits 0 through 6 one at a time gave matching SHA-256 digests for active
vertices, seven target ranges, active solids, footprints and all contact
bytes at every step. Vertex counts were 11,472, 11,406, 11,340, 11,274,
11,208, 11,142, 11,076 and 11,010. Separate runs applied support masks
and compared direct and decoded placement output at both scales.
The golden hash stayed unchanged. The production tests cover door travel,
player passage, projectile hits, support cascades, contact and shadow updates.

Headless Chromium, 1280 × 720, looking down negative Z at eye height 1.65 m.

![Corridor from spawn](../corridor.webp)
![Service bay from behind the lift](../bay.webp)
