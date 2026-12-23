# ADR-0073: Work out the metal finish per pixel in the shader

**Status:** Accepted for the prototype. It is expensive on a real phone.

## Context

A player saw little difference between 256² and 2048² maps on a phone and found the walls
blurry next to the gun. The dark steel's only noise has cells of 6.2 to 1.6 cm, which 256² maps
already hold, and its gloss follows that noise, so highlights break up into soft clouds. On a
view of the lower corridor wall, going from 512² to 1024² changed 0.03% of the pixels by more
than 8 of 255 levels. More noise octaves hardly helped: the large cells still dominate.

## Decision

For layers 2 (dark steel, also the door slabs) and 3 (pipes), `room.frag`:

- keeps a quarter of the map's gloss contrast;
- cuts worn patches out of the same gloss at a level, with an edge one pixel wide;
- adds brushed streaks along U and two sizes of scratches to gloss, colour and slope.

Streaks fade out as they get near the size of a pixel, and scratches get weaker instead of
thinner, so neither should flicker. The recipes and the Wasm are unchanged, so `GOLDEN` is too.

## Measurements

Diagnostics build at 1280 x 720 with 512² maps, headless Chromium on SwiftShader. Instability is
the mean second difference of luma between frames, as in [ADR-0013](0013-texture-filtering.md),
over 8 frames.

| Path | Before | After |
|---|---:|---:|
| Steel, walking 2 cm a frame | 0.01762 | 0.01656 |
| Steel, panning 0.002 rad a frame | 0.00439 | 0.00428 |
| Pipes, panning | 0.00335 | 0.00350 |
| Corridor, walking | 0.00711 | 0.00671 |

Frame time did not change beyond the noise of the software renderer.

## Consequences

- The page grows by 477 bytes to 60,720.
- Pixels of steel and pipe evaluate four value noises and two scratches more. On an Adreno 650
  the finish, with the cubic filter's code, takes about 12 ms of a 31 ms frame
  ([measurements](../development.md#where-the-time-goes)). Do not extend it to the painted walls
  and the deck before that cost is down.
- The finish is cosmetic. The bounce light still uses the mean colour of the maps.
