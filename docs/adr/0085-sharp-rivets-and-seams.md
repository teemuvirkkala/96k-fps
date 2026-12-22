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
  A rivet is a dome of radius 2.4 units in a dark ring that reaches 3.2, with edges one pixel wide.
  It fades out as a pixel grows from 1.4 to 4.8 units.
- **The finish** goes on over the bevels and the heads. A head is glossier and brushed across the
  plate's grain, so the plate's streaks and scratches break at its edge. Worn patches skip the floor
  of a seam.
- **The map** of layer 2 keeps the grain in colour and gloss. Its relief and seam shade are gone, so
  no soft copy shows under the sharp one.

## Images

![The near and the wide view before and after, with 256² and 1024² maps](../rivets.webp)

![Rivets and seams up close before and after, at two pixels per CSS pixel with 512² maps](../rivets-close.webp)

## Measurements

Diagnostics build at 1280 x 720, headless Chromium on SwiftShader, whole frame. Near is
`[-4.6, 1.2, -π/2 + 0.1, -0.75]` and wide is `[-4.6, 1.2, -π/2 + 0.4, -0.55]`. Instability and flashes
are as in [ADR-0013](0013-texture-filtering.md), over 6 frames of a 2 cm-a-frame walk along Z or a
0.002 rad-a-frame pan, before → after:

| Path | 256² | 512² | 1024² |
|---|---:|---:|---:|
| Near, walking: instability | 0.01512 → 0.01704 (+12.7%) | 0.01540 → 0.01726 (+12.0%) | 0.01542 → 0.01726 (+11.9%) |
| Near, walking: flashes | 0.01643 → 0.02273 (+38.4%) | 0.01774 → 0.02326 (+31.1%) | 0.01845 → 0.02372 (+28.6%) |
| Near, panning: instability | 0.00421 → 0.00491 (+16.6%) | 0.00433 → 0.00487 (+12.5%) | 0.00445 → 0.00493 (+10.8%) |
| Near, panning: flashes | 0.00455 → 0.00531 (+16.6%) | 0.00469 → 0.00540 (+15.0%) | 0.00482 → 0.00546 (+13.4%) |
| Wide, walking: instability | 0.01602 → 0.01808 (+12.8%) | 0.01620 → 0.01824 (+12.6%) | 0.01625 → 0.01827 (+12.4%) |
| Wide, walking: flashes | 0.01888 → 0.02758 (+46.1%) | 0.02033 → 0.02794 (+37.4%) | 0.02135 → 0.02830 (+32.6%) |
| Wide, panning: instability | 0.00457 → 0.00539 (+17.9%) | 0.00468 → 0.00535 (+14.1%) | 0.00485 → 0.00541 (+11.5%) |
| Wide, panning: flashes | 0.00665 → 0.00780 (+17.2%) | 0.00694 → 0.00805 (+16.0%) | 0.00722 → 0.00814 (+12.7%) |

The issue asked for at most 5% more of either, and this does not meet it. A first version did at
1024², with shallow domes, faint rings and a plain finish on heads and seams. Its rivets looked blurry
next to the plate, so sharpness won. The walk moves the wall by several pixels a frame, so the measure
also counts plain contrast that moves, and `main` scores low at 256² because the map blurs the rivets.
From `[-3, 6, -π/2 + 1, -0.25]`, a few metres away, over 10 frames at 256² and 1024², instability rises
by 2 to 5% and flashes by 4 to 12%.

Only layer 2 changes in the maps. Its mean colour is lighter without the seam shade, so the bounce
light of the starting corridor rises by 0.27% on average. The terminal's does not change.

## Consequences

- The page grows by 338 bytes to 64,530.
- Every pixel of dark steel does a little more arithmetic and reads no more textures. In the
  first version the difference in frame time was within the noise of the software renderer.
- Slanted bevel edges show steps of about a pixel. They come from the specular anti-aliasing that
  `light.glsl` shares with the weapon, which works in blocks of 2 x 2 pixels.
- `preview_material` shows layer 2 without seams and rivets.
