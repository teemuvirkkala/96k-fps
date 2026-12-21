# ADR-0058: Keep Rust material generation while GPU generation is measured on phones

**Status:** Accepted, 2026-12-21 (#170), for the development prototype and its tools. Generating
materials on the GPU in the page stays a proposal. It would need Android measurements, a
solution for the lighting means and a new ADR that amends
[ADR-0004](0004-deterministic-generation.md), which keeps generation in Wasm.

## Context

The deck is logical layer 0 of the material arrays. Rust runs its 36-instruction program (178 bytes)
(`src/materials.rs`) per texel, writes two RGBA8 layers and sums six lighting means, which
`init` passes to the bounce light. `src/refine.js` uploads the layers into an SRGB8_ALPHA8
array (albedo, gloss) and an RGBA8 array (normal X and Y, metalness, emission) and builds
their mip chains. At 512² the deck is 262,144 texels and two 1 MiB base levels. The question
was whether a WebGL2 fragment shader could produce the same bytes faster on Android, without
visible changes or startup stalls.

## Decision

1. **The page is unchanged.** `dist/index.html` is byte for byte the page built from
   main (51,519 bytes at 0.33.0-alpha). Nothing
   under `tools/gpu-materials/` is bundled, and a test checks the packed script for it.
2. **`tools/gpu-materials/compile.mjs` compiles recipe bytes into GLSL ES 3.00.** It reads
   the program from the Rust build (`bench_program_ptr`), so the shaders cannot drift from
   the recipe. Each instruction becomes straight-line code in Rust's operation order.
   Constants that Rust computes once (TO's a/255, SB's scale and bias, NORMAL's slope) are
   computed in float32 and written as exact literals. It refuses what it cannot reproduce:
   RELIEF, the wall layers' shared noise and panel tweaks, registers read before they are
   written (Rust keeps them from the previous layer), and more than one NORMAL. The same
   statements also compile into float32 JavaScript. `test/gpu-materials.test.mjs` checks that
   emulation against Rust without a GPU, for layers 0, 2, 3, 4, 5 and 7 at 37² and 256². It
   checks the deck against the page's own module too.
3. **Two arithmetic strategies.** *native* is plain GLSL. *exact* rounds every product with
   an opaque bit round trip (XOR with a zero uniform), so the compiler cannot fuse `a * b + c`.
   It corrects division, square root and uint-to-float conversion to round-to-nearest-even
   with 64-bit integer comparisons built from 16-bit limbs. Each correction can be turned on
   alone (`div`, `div+u2f`, …) to see which mismatch it removes.
4. **Three ways to give NORMAL its neighbours.** It never samples the target it draws to.
   *float* writes height, metalness and emission to an RGBA32F intermediate
   (`EXT_color_buffer_float`). *uint* writes the height's bits to RGBA32UI, which core WebGL2
   can render to. *recompute* evaluates the height program at the four wrapped neighbours in
   one pass. All three use explicit wrapped texel indices, so the left neighbour of x = 0 is
   side − 1.
5. **Output as the page stores it.** Albedo bytes are truncated as in Rust. The albedo pass
   writes each byte's exact linear value from a 256-entry R32F table into the SRGB8_ALPHA8
   layer, and the target encodes it back to that byte. Gloss in that layer's alpha and the
   whole RGBA8 layer are written as `byte / 255`. Blending, dithering, scissor, depth,
   stencil and culling are off while generating. Then `generateMipmap` runs on both arrays,
   as in `refine.js`. Copying an RGBA8 framebuffer into an sRGB texture is rejected
   (`INVALID_OPERATION`), so there is no copy fallback.
6. **`tools/gpu-materials/runtime.js` never throws.** It returns the failing stage
   (extensions, compile, allocate, framebuffer, draw, mipmaps). It restores the GL state it
   changed and deletes what it created. A caller keeps the Rust path.
7. **`npm run bench:gpu-deck` (`tools/gpu-deck.mjs`) is the comparison harness.** It runs
   the compiler check and the per-channel comparison at every mip level, including wrapped
   edges, the other nine layers and four fixed views through the production sampler. It
   also runs GPU means, fault injection, cold and warm timing and a packed-size estimate.
   `--android` drives Chrome on a phone over adb.
8. **Ship nothing yet.** See the recommendation.

## Correctness

Headless Chromium 158 on ANGLE over SwiftShader. Texels of layer 0 that differ from Rust at
level 0 (of 65,536, 262,144 and 1,048,576):

| Variant | 256² | 512² | 1024² | Largest error |
|---|---:|---:|---:|---|
| exact (float, uint, recompute) | 0 | 0 | 0 | none |
| native (float, uint, recompute) | 5 | 140 | 567 | 1 byte, gloss, blue or green |

- **exact** matches Rust bit for bit at every mip level, in every view and on every wrapped
  edge. The normal arrays match in every variant. Layers 1 to 9 stay untouched.
- **native** differs only by one byte. Most differences are in gloss, at plate seams and
  bump feet. None is on a wrapped edge. Mip levels inherit them (3, 56 and 292 texels below
  level 0). The four 640 × 360 views differ in 46, 396 and 1,099 of 1.84 million pixels,
  by one byte. That is invisible, but the page is no longer identical across browsers.
- **Native mismatches by source** at 512², from [`ablation-512.txt`](../../bench/gpu-deck/ablation-512.txt):
  approximate division causes 133 of the 140 texels (COLOR's /255, the bevels' /3 and /41,
  noise's /1.75). Uint-to-float conversion, fused products and square root cause the rest.
  Only all four corrections together give zero here. Another GPU may round differently, so
  none of them can be dropped without measuring it.

## Means

The six means cannot come from the GPU with Rust's bits. Rust sums 262,144 float32
contributions in order. A GPU reduction sums 16 × 16 blocks in a tree, so the order differs.
The reduction (one contribution pass and two or three summing passes, RGBA32F) lands within
1e-6 of a double-precision sum. Rust's own sum drifts from that: 1.8e-4, 3.8e-4 and 3.5e-3
relative at 256², 512² and 1024² (0.05624 instead of 0.05641 at 1024²). Reading the
result back stalled the pipeline for 58, 73 and 146 ms on SwiftShader and needed 2, 8 and
32 MiB of transient targets. Using GPU means would change the probe bytes and the golden
hash.

The alternative is build-time constants: the deck's six float32 means at three sizes add
153 bytes to the page. They duplicate content that Rust already computes, so a golden test
would have to keep them in step with the recipes. The visual comparison above reused
Rust's means.

## Measurements

`node tools/gpu-deck.mjs --runs 5 --reloads 5` on commit 83c00ad plus this change. Rust 1.97.0,
Node 22.23.5, headless Chromium 158.0.8127.88, ANGLE on SwiftShader (Subzero), a 4-core Intel
Xeon 2.1 GHz container. Medians in ms from the start of deck generation. Cold is the first
page of a fresh browser; warm is the median of 25 reloads. Full report with ranges:
[`bench/gpu-deck/`](../../bench/gpu-deck/).

| | Rust | native-float | exact-uint |
|---|---:|---:|---:|
| 256², CPU submission (cold) | 19.4 | 51.6 | 460.8 |
| 256², GPU completion (cold / warm) | 47.9 / 33.5 | 182.4 / 163.2 | 971.1 / 965.6 |
| 256², first usable frame (cold) | 59.2 | 193.1 | 981.9 |
| 512², CPU submission (cold) | 69.6 | 51.3 | 448.5 |
| 512², GPU completion (cold / warm) | 116.0 / 105.3 | 234.0 / 218.5 | 1070.8 / 1041.5 |
| 512², first usable frame (cold) | 127.5 | 245.5 | 1082.8 |
| 1024², CPU submission (cold) | 259.8 | 51.9 | 421.6 |
| 1024², GPU completion (cold / warm) | 367.0 / 388.6 | 467.9 / 446.6 | 1431.5 / 1425.8 |
| 1024², first usable frame (cold) | 379.3 | 479.8 | 1443.9 |

- **Rust** includes deck generation (19, 68 and 255 ms cold), the layer upload (0.4 to
  4.7 ms) and the mipmap call. Its longest frame equals its generation, because the harness
  runs it on the main thread. In the page only the 256² start does that. The 512² and
  1024² refinement already runs one layer at a time in a worker
  ([ADR-0056](0056-material-worker.md)), so there the GPU path would save no main-thread time.
- **GPU** includes compilation and linking (7 to 10 ms cold, 1.5 to 2.7 ms warm), allocation
  (1 to 7 ms), two passes and the mipmaps. SwiftShader compiles the shader at the first
  draw: the draws took 42 ms for native and 420 ms for exact at every size. That is
  compilation, not rendering. The GPU path frees the main thread, but on this renderer the
  next frame waits for the GPU work, so the longest frame was 167 to 467 ms (native).
- Completion is a polled fence. SwiftShader offers no timer query, so the GPU time per pass
  is not measured. The harness reads `EXT_disjoint_timer_query_webgl2` where it exists and
  discards disjoint results. The validation readback is never in the timed path.
- On this CPU renderer the GPU path is slower than Rust at every size. exact costs 3 to 5
  times native.

Transient GPU memory beyond the production arrays: 16 bytes per texel for the float and uint
intermediates (1, 4 and 16 MiB), 1 KiB for recompute. Passes: two (one for recompute), plus
the mip generation.

## Faults

At 256², each fault is detected at its stage, and 0 created objects remain. GL state is
restored except after context loss, where there is none to restore. The Rust path then fills
layer 0 with bytes identical to the reference at every level.

| Fault | Detected as | Afterwards |
|---|---|---|
| `EXT_color_buffer_float` missing (forced) | extensions | uint intermediate works |
| Incomplete framebuffer (RGB9_E5 intermediate) | framebuffer, 0x8cd6 | GPU path works |
| Compile failure (broken source) | compile, link failed | Rust path |
| Context loss after the first pass | draw, context lost | restored in 11 ms, Rust and GPU paths work |

## Size

Measured against the 50,975-byte page of 83c00ad, the runtime plus one variant's minified shaders would add 5,711 to 5,771 bytes to the page
(recompute is smallest, exact-uint largest). GPU means add about 300 more. Shaders are 9.6 to
11.8 KB before packing. Every variant's source carries the exact helpers behind preprocessor
switches: 2,024 bytes minified, 865 deflated alone. A native-only build would drop most of
that, so the native estimates are high by up to about 0.9 KB.

## Scaling to other materials

The compiler reproduces layers 0, 2, 3, 4, 5 and 7 bit for bit in emulation. Only the deck
was run on the GPU. The wall layers (1, 8, 9) need RELIEF, which is per-layer Rust code, and
they share noise planes and registers, so they need a GLSL port first. Moving more layers to
the GPU leaves CPU work for lighting in any case. `lighting.gather` runs in Rust and needs
all nine layers' means: build-time constants for every layer and size, or a GPU reduction
with a readback that changes the probes. Geometry, the contact map and the detail tile stay
in Rust.

## Recommendation

Keep generating the deck in Rust. Do not add GPU generation to the page on this evidence.

- Only the exact strategy keeps ADR-0004's identical bytes, and on the one renderer measured
  it is 3 to 5 times slower than native GLSL. Native GLSL changes up to 0.05% of the texels
  by one byte.
- The means need Rust or a readback that changes the content.
- One layer costs about 5.7 KB packed.
- No phone was measured. That is the deciding gap: a mobile GPU could run the passes in a few
  milliseconds, but its driver may compile the 12 KB shader slowly, and its arithmetic may
  disagree with Rust's.

The prototype stays opt-in, pending compatibility, determinism and performance review.
Revisit if `--android` shows exact completing well under Rust's time on a mid-range phone with
zero mismatches at all three sizes. A proposal would then pair GPU maps with build-time means.

## Not measured

- Chrome on Android, and any hardware GPU: no device was available. Ready, Generation,
  Shaders, Uploads, Wait and Draw under Pause → About were not recorded for either path.
  The steps are in [`bench/gpu-deck/README.md`](../../bench/gpu-deck/README.md).
- GPU time per pass: no timer-query extension on SwiftShader.
- `KHR_parallel_shader_compile`, which could hide compile time on phones, was absent.
- Thermal behaviour, and the CPU-side fallback on a device without `EXT_color_buffer_float`
  (only forced here; the uint and recompute paths cover it).

## Rejected

- **A hand-tuned look-alike shader**: the issue rules it out, and it would break ADR-0004.
- **Copying an RGBA8 render into the sRGB array**: WebGL2 rejects the copy.
- **Sampling the target being drawn**: undefined. The normal pass reads a separate
  intermediate, or recomputes the heights.
