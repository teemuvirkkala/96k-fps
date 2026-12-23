# ADR-0055: Magnify the material maps with a cubic B-spline up close

**Status:** Accepted, 2026-12-21. Frame time on real GPUs is still open (see Consequences).

## Context

A 1 m wall panel shows a quarter of a material tile: 128, 256 or 512 texels per metre at
256², 512² or 1024². The room's vertical focal length is 1.43, so a wall straight ahead at
distance d gets about 0.715 × (rendered height) / d pixels per metre. One texel covers
exactly one pixel at these distances:

| Screen (rendered height) | 256² | 512² | 1024² |
|---|---|---|---|
| Phone, ratio capped at 2 (≈823 px) | 4.6 m | 2.3 m | 1.15 m |
| 1080p | 6.0 m | 3.0 m | 1.5 m |
| 1440p | 8.0 m | 4.0 m | 2.0 m |

Closer than that, the hardware magnifies level 0 bilinearly. Bilinear interpolation is only
continuous in value, not in slope, so the texel grid shows as creases, and as diamonds in
highlights from the normal map. A player reported textures looking blocky up close on a
phone. Larger maps would need 2048² to reach 1:1 at 1 m on a 1440p screen: about 427 MiB
uncompressed, too much for a 4 GB phone (#200).

## Decision

- `room.frag` estimates level-0 texels per pixel from the unshuffled UV derivatives and the
  array's side. Below 1 it blends towards a cubic B-spline, fully at 0.6 (1.7 pixels per
  texel).
- The B-spline is built from four bilinear `textureLod` taps per array at level 0 (GPU Gems 2,
  ch. 20), on both the albedo and normal arrays. It only runs where it contributes, so distant
  and oblique surfaces keep the hardware's trilinear and anisotropic path.
- The blend weight is continuous, so the switch between the two paths does not show.
- `#bilinear` in the address compiles the shader with the weight at zero, for side-by-side
  checks on real devices. `game.js` replaces `CUBIC 1` in the shader text; a build test keeps
  that text unique.

## Measurements

`node tools/cubic-compare.mjs` renders the diagnostics build at 1280 × 720 with 512² maps in
headless Chromium on SwiftShader. The views are a wall 0.5 m and 1 m away, a slanted wall and
the deck from above. With the levels stretched, cubic removes the stair-stepped edges of the
paint chips and rounds the studs' highlights. The corridor is dark, so the mean difference is
under 0.1 of 255 levels in every crop, and the mean luma gradient falls by 1–3%. A CPU
renderer says nothing about GPU cost.

## Consequences

- 298 more packed bytes (50,633 in total).
- Magnified pixels read 8 bilinear taps instead of 2. Up close this costs fill rate on phones;
  far away nothing changes. Check frame time with `#bilinear` against the default on an
  Adreno and a Mali phone, close to a wall, before building more on it. The
  [phone measurements](../development.md#where-the-time-goes) so far do not separate it from the
  metal finish, and no pixel in that view uses it.
- The B-spline smooths slightly: it does not pass through the texel values. Fine detail up
  close is the job of the detail map, which could fade in more strongly where the material
  texels are magnified (a follow-up).
- Taps reach 1.5 texels into neighbouring panels in the shuffled atlas, as bilinear already
  does by half a texel. Panel edges are seam grooves on both sides, so no bleed showed.
