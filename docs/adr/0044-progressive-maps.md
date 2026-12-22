# ADR-0044 — Start at 256² and refine to the selected maps in a worker

Accepted. Amends [ADR-0041](0041-startup.md), which generated one side per load.
The worker generates one layer at a time with `generate_layer` since
[ADR-0056](0056-material-worker.md); the messages are unchanged.
[ADR-0065](0065-compressed-maps.md) adds 2048² as compressed blocks.

## Decision

The live Wasm instance always runs `init(256)`. The pause menu still selects
256, 512 (default) or 1024 and saves `localStorage.maps` as before; legacy 1
reads as 1024 and 0, missing or blocked storage as 512. A failed 256
allocation is a startup error shown in the HUD.

After the first unpaused frame, a selection above 256 starts one job. The page
clones its compiled module into a Blob worker, which instantiates it with
private memory and calls `init(side)` there. No 512 job runs for 1024, and a
failed job never retries at another side or on the main thread.

Messages (`src/refine.js`, owned with #169):

```js
{module, ptrs: [PTR_ALBEDO, PTR_NORMALS]}       // once
{job, side, layer}                               // main → worker, one at a time
{job, side, layer, albedo, normals}              // two transferred 4·side² byte buffers
{job, side, layer, error}                        // 'request' or 'allocation'
```

The page requests the logical layers 0–5, 7, 8 and 9 in order and asks for
the next only after the previous one is uploaded. It drops replies for other
jobs or layers and duplicates. An error, a wrong side, a wrong length or a
worker error ends the job. A lost context cancels it.

The first reply allocates a second pair of immutable arrays at the target
side: `SRGB8_ALPHA8` albedo and `RGBA8` normals with full mip chains, the same
filtering and anisotropy, layer 6 left zero. Each frame uploads bands of rows
to both arrays, sized from the measured upload time to stay near 4 ms. After
the last layer one frame builds both mip chains, and the next frame binds both
new arrays to units 0 and 1 and deletes the old pair. A failure deletes the
partial pair and the worker and keeps the working pair. Uploads wait while the
game is paused or in portrait.

The pause menu shows the requested side in the selector. Under About it adds
the target's time, generation, upload and mipmap times, or the reason the
maps stayed at 256². Diagnostics builds generate once at their build default
and do not refine.

## Lighting

Bounce light keeps the means of the 256² maps for the whole session, so the
swap changes no lighting. Compared with direct generation, the probes differ by
1.2% on average, at most 1.8% of the brightest probe at 512² (1.1% and 1.2% at
1024²). Collision, geometry, detail, contact maps and shadows stay live.

## Consequences

- Gameplay never waits for 512² or 1024² maps. In headless Chromium with
  software WebGL, the first frame took 1.2–1.3 s at every selection instead of
  about 1.4, 2.2 and 5.6 s with direct loading.
- The target arrives later than direct loading: the worker generates the whole
  set first, and the upload takes about one frame per layer.
- Peak memory during a job: the live 13 MiB instance plus the worker's private
  instance (36 MiB at 512², 129 MiB at 1024²), at most two transferred layer
  buffers (2 or 8 MiB), and both texture pairs (6.7 MiB plus 26.7 or 106.7 MiB)
  until the swap. The worker ends when the job ends.
- The worker regenerates the whole world, not just the materials. A
  material-only export (#169) can replace `init` there without changing the
  messages.
- About 1.4 KB more packed JS.
