# ADR-0085: Draw the dark steel's seams and rivets per pixel

**Status:** Accepted for the prototype (issue #245). Frame time on a real phone is still open.

## Context

[ADR-0073](0073-sharp-metal-finish.md) made the finish of the dark steel sharp at every map size.
Its rivets and plate seams still came from the material map, where a rivet is 5 texels wide at
256², so they looked soft next to it. The rivets were cones with a flat top and ran into the bevel
of the seam.

## Decision

`plate` in `room.frag` works out both for layer 2 (dark steel, also the door slabs) from U and its
screen derivatives. Lengths are in recipe units, 1/256 of the 2 m tile.

- **Seams** keep their widths: a dark floor up to 3 units from the plate's edge, then a bevel of 3.
  Each is the share of the pixel that it covers, so a seam thins out evenly with distance and the
  two bevels cancel out.
- **Rivets** are 16 by 8 round a 2 m x 1 m plate, with the corner ones 10 units from both edges.
  A rivet is a shallow dome of radius 2.4 units in a dark ring that reaches 3.2. Its edge is 1.25
  pixels wide. It fades out as a pixel grows from 1.4 to 4.8 units.
- **The finish** covers only the flat of the plate. Nothing brushes or wears the grooves and the
  heads, which have a gloss of their own.
- **The map** of layer 2 keeps the grain in colour and gloss. Its relief and seam shade are gone, so
  no soft copy shows under the sharp one.

## Measurements

Diagnostics build at 1280 x 720, headless Chromium on SwiftShader, whole frame. Near is
`[-4.6, 1.2, -π/2 + 0.1, -0.75]` and wide is `[-4.6, 1.2, -π/2 + 0.4, -0.55]`. Instability and flashes
are as in [ADR-0013](0013-texture-filtering.md), over 6 frames of a 2 cm-a-frame walk along Z or a
0.002 rad-a-frame pan, before → after:

| Path | 256² | 512² | 1024² |
|---|---:|---:|---:|
| Near, walking: instability | 0.01512 → 0.01540 (+1.8%) | 0.01540 → 0.01561 (+1.4%) | 0.01542 → 0.01561 (+1.2%) |
| Near, walking: flashes | 0.01643 → 0.01811 (+10.2%) | 0.01774 → 0.01868 (+5.3%) | 0.01845 → 0.01911 (+3.6%) |
| Near, panning: instability | 0.00421 → 0.00445 (+5.7%) | 0.00433 → 0.00442 (+1.9%) | 0.00445 → 0.00447 (+0.5%) |
| Near, panning: flashes | 0.00455 → 0.00483 (+6.0%) | 0.00469 → 0.00492 (+4.8%) | 0.00482 → 0.00498 (+3.5%) |
| Wide, walking: instability | 0.01602 → 0.01615 (+0.8%) | 0.01620 → 0.01631 (+0.7%) | 0.01625 → 0.01634 (+0.5%) |
| Wide, walking: flashes | 0.01888 → 0.02159 (+14.4%) | 0.02033 → 0.02203 (+8.3%) | 0.02135 → 0.02237 (+4.8%) |
| Wide, panning: instability | 0.00457 → 0.00484 (+5.8%) | 0.00468 → 0.00480 (+2.4%) | 0.00485 → 0.00485 (+0.1%) |
| Wide, panning: flashes | 0.00665 → 0.00719 (+8.1%) | 0.00694 → 0.00745 (+7.3%) | 0.00722 → 0.00754 (+4.4%) |

The issue asked for at most 5% more of either. Instability meets it except when panning at 256², and
flashes meet it at 1024² but not at every smaller size. The new values hardly depend on the map size;
the old ones fall with it because the map blurs the rivets. The walk moves the wall by several pixels a
frame, so the measure also counts plain contrast that moves.

Steeper, glossier domes had a clearer highlight, but raised flashes by 16 to 26% at 1024². Leaving the
finish off the seams lowered both measures and paid for part of the highlight that is left.

Only layer 2 changes in the maps. Its mean colour is lighter without the seam shade, so the bounce
light of the starting corridor rises by 0.27% on average. The terminal's does not change.

## Consequences

- The page grows by 340 bytes to 64,532.
- Every pixel of dark steel does a little more arithmetic and reads no more textures. The difference
  in frame time was within the noise of the software renderer.
- In dim light and from a few metres away the rivets stand out less than before.
- `preview_material` shows layer 2 without seams and rivets.
