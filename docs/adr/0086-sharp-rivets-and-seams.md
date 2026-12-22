# ADR-0086: Draw the dark steel's seams and rivets per pixel

**Status:** Accepted for the prototype (#245). Frame time on a real phone is still open.

## Context

[ADR-0073](0073-sharp-metal-finish.md) made the dark steel's finish sharp at every map size. Its
seams and rivets still came from the map and looked soft next to it.

## Decision

`plate` in `room.frag` draws both, and layer 2's map is flat, so no soft copy shows. Each rivet's head
is brushed across the plate's grain, so that no scratch runs on over its edge.

![Before and after up close, with 512² maps](../rivets-close.webp)

## Consequences

- **More flicker than #245 allowed (5%).** Measured as in [ADR-0013](0013-texture-filtering.md) at 256²
  to 1024², instability rises by 11 to 18% and flashes by 13 to 46% close to the wall, and by 2 to 5%
  and 4 to 12% a few metres away. Fainter rivets met the limit at 1024² but looked blurry.
- The map is lighter without the seams' shade, which adds 0.27% to the starting corridor's bounce light.
- Slanted bevel edges show steps of about a pixel, from the specular anti-aliasing in `light.glsl`.
- `preview_material` shows layer 2 without seams and rivets.
