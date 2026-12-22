# Moving bay ribs and corridor pipe supports

**A record of #112, no longer a guide.** `PLACEMENTS` is gone: these parts are fixtures in
[map themes](../assets/maps/README.md#themes) since
[ADR-0085](adr/0085-level-from-map-recipes.md).

Edit `PLACEMENTS` in `rooms.rs` and run `npm run build`. Coordinates are world Z in centimetres because both families attach to fixed walls. This follows the host compilation pattern in [ADR 0020](adr/0020-room-sections.md).

The first example places two 35 cm deep solid ribs on each bay wall, starting at −19 and −15 m. The existing side loop emits each pair after its wall. Six bracket pairs start at −10 m with a 4 m pitch. Each emits the positive side first, then a collar and two bolts on odd indices, then the negative side. Brackets have no collision or contact flags.

## Data-only variant

Move the first pair of mirrored ribs forward 50 cm and shift all brackets forward 25 cm. This is the entire change after freezing the implementation.

```diff
 const PLACEMENTS: Placements = Placements {
-    bay_ribs: [-1900, -1500],
-    support_start: -1000,
+    bay_ribs: [-1850, -1500],
+    support_start: -975,
     support_step: 400,
 };
```

The host checks rib ordering, bay wall limits, cargo overlap, support spacing, pipe ends and clearance from the three corridor ribs including the extra collar depth. New arrangements of these assemblies require only data. New shapes, counts or collar patterns still require Rust and a review of vertex and collision capacity. The compiler emits loops at the original call sites. No placement table or parser ships.

## Measurements for #112

Node 24.22.3, Rust 1.97.0, locked dependencies and the standard production build gave these self-contained HTML sizes.

| Build | Bytes | Change from previous |
| --- | ---: | ---: |
| Main at 9573302 | 35,744 | |
| First example | 35,743 | −1 |
| Data-only variant | 35,744 | +1 |

For the first example, temporary native release tests called init and rebuilt with destruction masks 0, 3, 48 and 127 (intact, bay stack gone, hall stack gone and all cargo gone). Serialized active vertices, target ranges, solids, feet, contact texels, lighting planes and both probe grids matched the base exactly. Rebuild retains baked probes. The production golden hash stayed unchanged. Tests covered door travel from both sides, threshold protection, movement, stack collapse and rebuild uploads.

Chromium SwiftShader PNGs matched byte for byte at 1280 × 720 for both `npm run shot:pipe-support-x` and the same diagnostic capture with view `[0, 10, 0, 0]`.

## Remaining direct geometry

Removing one group at a time from the first example measured the following page reductions. These are isolated costs including compression effects. They do not predict migration savings.

| Group | Bytes removed | Reason to retain |
| --- | ---: | --- |
| Three hall buttresses and swept ribs | 433 | Split return passage needs continuous collision footprints, bevels and resting surfaces. |
| Four light assemblies | 100 | Fixture IDs control damage and lighting. |
| Twin cable trays | 324 | Loops already share rails, 158 rungs, cables and hangers with fixture-dependent exceptions. |
| Spawn door jambs | 28 | One mirrored pair rests against the sealed target. |
| Bay bulkheads, jambs, guides and side walls | 102 | The lift opening and travel constrain the mirrored spans. |

The lintel halves clear the moving slab by 6 cm. The slab, sealed target, end caps and corridor shell remain bespoke. Pipe runs already use extrusion data, and cargo, wall panels and prefab details already use host recipes.
