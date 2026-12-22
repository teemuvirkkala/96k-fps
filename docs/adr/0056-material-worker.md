# ADR-0056 — Generate one material layer at a time in the worker

Accepted (#169). Amends the worker of [ADR-0044](0044-progressive-maps.md),
whose messages, upload and swap stay as they are. Keeps
[ADR-0004](0004-deterministic-generation.md) and
[ADR-0001](0001-phones-are-a-target.md).

## Context

Since 0.25 the page refines 256² maps to 512² or 1024² in a Blob worker
(ADR-0044). The worker called `init(side)`: it reserved all ten layers, built
the world, baked three lighting passes and reset the weapon, only to copy two
layer spans out. At 1024² its private instance held 129.5 MiB, next to the
live game, both texture pairs and two transferred buffers.

## Decision

1. **`generate_layer(side, layer)`** (`src/lib.rs`) runs one logical layer's
   production recipe and nothing else. It returns the byte length of each
   output (`4·side²`), 0 when memory cannot grow, or −1 for a side other than
   256, 512 or 1024 or a layer outside 0–5, 7–9. The output is read through
   `ptr(PTR_ALBEDO)` and `ptr(PTR_NORMALS)`, with no layer offset.
2. **One output slot plus scratch.** `Materials::reserve(side, 1)` carves one
   albedo and one normals layer, eight float registers and the colour plane,
   plus three planes for the wall NOISE results. Every recipe writes all four
   channels of the slot and every register before reading it, so nothing is
   cleared. The three wall layers (1, 8, 9) run one program, so whichever comes
   first at a side computes the NOISE planes and the others copy them, as
   `generate()` does. A new side drops them. A layer's bytes therefore never
   depend on the order of requests, repeats, earlier sides or what the
   registers held: host tests fill the registers with NaN and the slot with
   junk between layers and compare with `generate()`.
3. **The worker body** (`produce` in `src/refine.js`) calls
   `generate_layer`, reads `memory.buffer` after the call (growth detaches older
   views), copies the two spans with `slice` and transfers those copies. It
   never transfers the instance memory. Sides and layers must be exact
   integers before they reach Wasm, which would truncate `512.5` or `'512'`.
4. **Messages are unchanged** (ADR-0044):

   ```js
   {module, ptrs: [PTR_ALBEDO, PTR_NORMALS]}   // once, main → worker
   {job: 7, side: 1024, layer: 8}               // one outstanding request
   {job: 7, side: 1024, layer: 8, albedo, normals}  // two transferred 4 MiB buffers
   {job: 7, side: 1024, layer: 8, error: 'allocation'}  // or 'request'
   ```

5. **Startup failures release everything.** If `new Worker` or cloning the
   module throws, `workerProducer` terminates the worker and revokes its object
   URL before the page reports *Textures stay 256² (worker)*. Previously a
   denied worker left the URL alive.
6. **One worker.** A second worker with a disjoint queue is not worth its
   memory (below).

## Measurements

Commit 05403e0 plus this change, Node 22.23.5, Rust 1.97.0, headless
Chromium 158.0.8127.88 on a 4-core 2.1 GHz Xeon VM, no GPU, no thermal
throttling observed. `npm run bench:worker` (`tools/worker-bench.mjs`): five
fresh contexts per mode and side, a bare page and a consumer that asks for the
next layer one frame after each reply. Median (range).

| side | mode | to last layer, ms | peak MiB | main long tasks | longest, ms | worst frame, ms |
|---|---|---|---|---|---|---|
| 512 | `init` on the main thread | 855 (802–1118) | 36.5 | 1 | 848 | 833 |
| 512 | `generate_layer` per frame, main thread | 699 (515–826) | 21.5 | 6 | 147 | 133 |
| 512 | worker with `init` (ADR-0044) | 1094 (1030–1172) | 36.5 | 0 | 0 | 17 |
| 512 | **1 worker with `generate_layer`** | 719 (644–783) | 21.5 | 0 | 0 | 17 |
| 512 | 2 workers | 597 (570–733) | 43.0 | 0 | 0 | 17 |
| 1024 | `init` on the main thread | 2809 (2289–3078) | 129.5 | 1 | 2802 | 2800 |
| 1024 | `generate_layer` per frame, main thread | 2299 (2068–2621) | 69.5 | 9 | 532 | 533 |
| 1024 | worker with `init` (ADR-0044) | 2609 (2294–2749) | 129.5 | 0 | 0 | 17 |
| 1024 | **1 worker with `generate_layer`** | 2357 (2208–2624) | 69.5 | 0 | 0 | 17 |
| 1024 | 2 workers | 2277 (1875–2509) | 139.0 | 0 | 0 | 17 |

- Worker startup (construction to instance) took 7–8 ms, 9–10 ms for two.
  Transferring a reply took 0.2–0.4 ms at every side.
- Workers kept the input delay of real mouse events at its 15–17 ms floor
  (rAF-aligned events). On the main thread the p95 delay was 131 ms at 512²
  and 461 ms at 1024² per layer; a blocking `init` delivered no event at all
  until it ended.
- At 256² one worker took 246 ms and 9.5 MiB, against 536 ms and 13.3 MiB
  with `init`. The page starts no worker there.
- **A second worker** saves 17% at 512² and 3% at 1024² on four cores, for
  twice the scratch memory (139 MiB at 1024²). On phones, with fewer fast
  cores and the GPU driver and the game's frame competing, it would save less.
  It does not earn its memory. #168 and #170 need no more workers.
- In an earlier run without the shared wall noise, one `generate_layer`
  worker was 10% slower than the `init` worker at 1024² (2612 against
  2375 ms). The three planes cost 12 MiB there.

`npm run test:worker` (`tools/worker-faults.mjs`) runs the packed page,
served without cross-origin isolation headers, in headless Chromium with
SwiftShader. It saves 512 or 1024, injects one fault per fresh page and checks
the reported outcome, continuing frames, at most one outstanding layer, a
terminated worker, a revoked URL, and no request but the page and its own Blob
URL. All ten cases pass: no fault at 512² and 1024², stale and duplicate
replies, worker denied, Blob URL blocked, module clone failure, worker crash,
allocation failure, malformed reply and cancellation (a lost context) while
the worker spends three seconds in one layer.

Later the default run, which CI uses, was cut to what only a browser can show:
maps at 512² and compressed at 2048² without a WebGL error, a worker crash and
a lost context. `test/refine.test.mjs` covers the other faults with a fake
WebGL and worker, and `-- --all` still runs them all in the browser.

Not measured: Chrome on Android, real GPUs, thermal behaviour over sustained
runs and the Pause → About timings on hardware. Emulation checks layout only.

## Consequences

- During a 1024² job the worker holds 69.5 MiB instead of 129.5 MiB; at 512²,
  21.5 MiB instead of 36.5 MiB. The live instance, textures and buffers are as
  in ADR-0044.
- Layers reach the page sooner: a worker no longer builds the world before the
  first layer, so at 512² the last layer arrives in 719 ms, down from 1094 ms.
- The page grows by 223 bytes on 0.32.0-alpha, from 50,975 to 51,198: the
  export, its checks and the one-slot layout in Wasm, and the stricter worker
  body and its cleanup in JS. Not clearing the slot saved 25 bytes; the host test that fills it with
  junk guards that. The progressive-texture JS packs to about 1.5 KB.
- `generate_layer` reserves the maps again. The page calls it only on the
  worker's private instance; calling it on the live instance would move its
  maps and detach the page's views.
