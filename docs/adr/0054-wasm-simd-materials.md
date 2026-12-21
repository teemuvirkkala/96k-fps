# ADR-0054 — Keep the scalar page while Wasm SIMD is measured on phones

Accepted (#168) for the tooling and the opt-in kernels. Shipping SIMD stays a
proposal until Android measurements exist. Builds on
[ADR-0052](0052-material-interpreter-loops.md), keeps
[ADR-0004](0004-deterministic-generation.md) and replaces "No wasm SIMD for now"
in [ADR-0007](0007-shadow-maps-on-demand.md) with measured evidence.

## Context

The page builds Rust at `opt-level = "z"` and runs `wasm-opt -Oz`. The current
module has no vector instructions. Since #167, material generation runs each
instruction in its own loop. The register instructions (ADD, MUL, MIX, SB, TO)
stream through planes of f32 values, COLOR, PAINT and SHADE stream through the
colour plane, and GLOSS, EMIT and METAL convert values to bytes. The recipes run
SB 103 times, ADD 26, MUL 25, COLOR and PAINT 21, TO 12, GLOSS, EMIT and METAL 18,
NOISE 18, BRICK 28 and NORMAL 9.

## Decision

1. **The page stays scalar.** `npm run build` is unchanged. Its Wasm is byte
   for byte the module built before this change: 49,920 bytes, page 49,131.
2. **`src/simd.rs` holds four-lane kernels** for ADD, MUL, MIX, SB, TO, COLOR,
   PAINT, SHADE and the byte conversions. They are built only with
   `--features simd` and `-C target-feature=+simd128`. Otherwise stubs return
   0, the scalar loops in `run` process every texel and the code folds away.
   Each kernel processes `n & !3` texels with the scalar expression's operations
   in the same order, without fused or reassociated arithmetic. `run` finishes the tail.
   Operands are register planes that are either the same plane or disjoint.
   A block loads all its source lanes before storing, so `ADD,3,3,4` works in
   place. The clamp uses `pmax` and `pmin`, which match
   `if x < 0 {0} else if x > 1 {1} else {x}` for NaN and −0. The byte
   conversion uses `trunc_sat`, which matches Rust's `as u8`.
3. **`npm run bench:simd`** (`tools/simd-bench.mjs`) builds each variant into
   its own target directory. It keeps the stack flag from `.cargo/config.toml`, because
   `--config` appends to it. For each variant it checks the bytes, inspects the
   vector loops, measures sizes and timing, and tests the capability path.
   Experimental flags exist only in the tool.
4. **Ship a SIMD module only once Chrome on Android shows a gain**, and then
   F (release size policy with explicit kernels) is the candidate: see
   the consequences below.

## Correctness

Every variant matches A bit for bit at 256², 512² and 1024² over two `init`
calls. The checks cover textures, detail, vertices, probes, the contact map,
each layer's maps and the means. They also run 30 staged programs on registers
seeded with ±0, the clamp edges and their neighbours, subnormals, ±∞, NaN and
random values. The programs use every aliasing pattern (`ADD,3,3,4`,
`MUL,2,2,2`, `MIX,1,1,1,1`, `TO,7,7`) and colour chains through NaN and
infinities, at 256² and at 37² for the scalar tail. The issue's example leaves r3 at
[5,5,5,5] and r4 at [4,3,2,1]. No variant has imports.

The only difference is the sign of a NaN in the colour plane, in one 37² program
(E and F). Wasm leaves the sign and payload of NaN results to the engine, and
scalar code already differs between x86 and ARM, so the tool compares float
planes with NaNs made canonical and reports raw NaN bits separately. A NaN
reaches the output bytes only as 0, and the recipes produce none: the golden
hashes are unchanged.

## Vector code in the optimised modules

Symbolised companion builds (`strip = false`, `wasm-opt -g`) have the same
vector counts as the stripped modules.

- **A, B, C, C/Oz, z/O3**: no vector instructions.
- **D** (O3, +simd128): 1,788. LLVM vectorises loops all over the module (`synth`,
  weapon meshes, `world::rebuild`), and in `init` ADD, MUL and MIX for distinct
  operands, BRICK rows, DOTS and NOISE lattice hashing with lane extracts.
  ADD and MUL are guarded by run-time alias checks, so in-place `ADD,3,3,4` stays
  scalar (0.47 ns/texel against 0.50 in C). SB and the colour loops stay scalar.
- **E** (D plus kernels): 2,035. It adds the kernels' loops, for example `v128.load×2 f32x4.add
  v128.store` for ADD and three `i8x16.shuffle` spreads per colour block.
- **F** (z/Oz plus kernels): 139, all in the kernels. `init` has eight vector
  loops: copy, the colour channel loop, MUL, TO, SB, MIX, SHADE and ADD. The
  out-of-line `simd::imp::bytes` loop has `trunc_sat` and four `store8_lane`.
  LLVM turns `/ 8` into an exact `× 0.125` and `pmax(x, 0)` into `lt` and `andnot`.
- **F/auto** (z/Oz, +simd128 alone): 12, none of them arithmetic: `-Oz` does not
  vectorise.

These kernels remain scalar in every variant: NOISE, CELLS, BRICK, STRIPE, DOTS,
RELIEF and NORMAL, the final packing pass and its order-sensitive mean sums, and
the detail tile. D and E auto-vectorise parts of NOISE and BRICK.

## Measurements

`node tools/simd-bench.mjs --runs 5` and the same with `--browser --variants A,C,D,E,F`
(commit f7070db plus this change). Rust 1.97.0, binaryen 132, Node 22.23.5 (V8 12.4), headless
Chromium 158.0.8127.88, on a 4-core Intel Xeon 2.1 GHz Linux cloud
container. Each sample runs in a new Node process or a new browser
context, and the variants alternate. Medians of 5, in ms. The full reports with
ranges are in [bench/simd/](../../bench/simd/).

Sizes in bytes (page = `dist/index.html` with that Wasm; fallback = both
modules plus the 116-byte detection script):

| Variant | Rust | wasm-opt | simd128 | Wasm | Page | Page change | Page with fallback |
|---|---|---|---|---:|---:|---:|---:|
| A | z | -Oz | | 49,920 | 49,131 | 0 | |
| B | s | -Os | | 51,317 | 48,847 | −284 | |
| C | 3 | -O3 | | 78,589 | 56,223 | +7,092 | |
| C/Oz | 3 | -Oz | | 77,683 | 55,886 | +6,755 | |
| z/O3 | z | -O3 | | 50,674 | 49,259 | +128 | |
| D | 3 | -O3 | auto | 89,848 | 59,134 | +10,003 | 85,453 |
| E | 3 | -O3 | kernels | 92,240 | 59,706 | +10,575 | 86,002 |
| F | z | -Oz | kernels | 54,702 | 50,974 | +1,843 | 77,331 |
| F/auto | z | -Oz | auto | 52,615 | 50,271 | +1,140 | 76,658 |

All materials (`bench_layer` for every layer, plus the detail tile) and first `init`, in ms:

| | A | B | C | D | E | F |
|---|---:|---:|---:|---:|---:|---:|
| Node 256², materials | 110.0 | 119.6 | 94.2 | 86.2 | 67.8 | 83.4 |
| Node 512², materials | 407.8 | 466.3 | 330.8 | 306.6 | 235.2 | 299.3 |
| Node 1024², materials | 1603.7 | 1917.9 | 1366.7 | 1199.3 | 961.9 | 1242.8 |
| Node 512², `init` first / repeat | 824 / 494 | 774 / 594 | 615 / 379 | 532 / 349 | 398 / 292 | 627 / 408 |
| Chromium 256², materials | 126.2 | | 107.2 | 106.6 | 92.0 | 103.7 |
| Chromium 512², materials | 485.1 | | 357.1 | 435.9 | 354.0 | 387.5 |
| Chromium 1024², materials | 1908.5 | | 1374.7 | 1664.8 | 1365.1 | 1473.7 |
| Chromium 512², `init` first / repeat | 860 / 550 | | 613 / 494 | 551 / 544 | 420 / 465 | 686 / 496 |

Hot instructions at 512², ns per texel, Node (Chromium in brackets):

| Instruction | A | C | D | E | F |
|---|---:|---:|---:|---:|---:|
| ADD 3,3,4 | 0.61 (0.60) | 0.52 (0.57) | 0.47 (0.52) | 0.17 (0.17) | 0.24 (0.24) |
| SB | 1.24 (1.19) | 0.91 (1.43) | 0.87 (1.34) | 0.20 (0.19) | 0.37 (0.24) |
| TO | 1.25 (1.14) | 0.91 (1.14) | 0.31 (0.29) | 0.27 (0.36) | 0.35 (0.29) |
| COLOR | 7.30 (6.65) | 6.66 (6.63) | 6.66 (6.53) | 0.96 (1.05) | 1.60 (1.48) |
| PAINT | 7.79 (6.68) | 6.73 (6.79) | 6.76 (6.63) | 1.24 (1.43) | 1.62 (1.79) |
| GLOSS | 3.18 (3.41) | 3.11 (3.22) | 2.92 (2.93) | 0.44 (0.57) | 0.53 (0.52) |
| NOISE | 20.7 (57.6) | 17.8 (18.4) | 17.3 (66.6) | 17.6 (65.8) | 20.5 (57.8) |
| BRICK | 4.76 (4.22) | 3.58 (5.46) | 1.09 (1.07) | 1.06 (1.12) | 4.68 (4.20) |
| NORMAL | 14.1 (12.5) | 13.2 (12.5) | 10.8 (11.1) | 11.2 (11.2) | 14.1 (12.8) |

SIMD effects at 512²:
- **D against C**, from auto-vectorisation: materials 7% faster in Node, 22% slower in Chromium.
- **E against D**, from the kernels: 23% faster in Node, 19% faster in Chromium.
- **F against A**, the kernels under the release size policy: 27% faster in Node and 20% in
  Chromium, for +1,843 bytes.

Compile (about 1 ms), instantiation (0.1 ms) and frame cost (3.3–4.2 µs per
frame over 600 frames) do not change measurably. Instance memory is the same in every
variant: 13.1 MiB at 256², 36.4 MiB at 512² and 129.4 MiB at 1024². In Node
the first `init` takes 140–1,050 ms longer than the repeat, probably because V8
runs it in its baseline compiler until it tiers up. In Chromium the gap is
smaller, and at 1024² D and E repeat more slowly than they start.

Chromium's NOISE costs 57 ns/texel under -Oz/-Os, about three times Node's,
and 18 ns at O3 without SIMD. Its auto-vectorised NOISE (D, E) costs 65 ns.
That is why scalar C matches E there, and why NOISE, not the streaming
instructions, decides the speed-oriented variants.

## Capability and fallback

The tool validates a 31-byte probe module with one `v128` constant
(`WebAssembly.validate`, before any instantiation). That costs 116 bytes of JS before
packing. An engine without SIMD rejects the whole SIMD module at compile, even
if no vector code runs. binaryen's validator with SIMD disabled rejects D, E, F
and F/auto and accepts A to z/O3, so a fallback must ship both modules. Shipping
F with A raises the page to 77,331 bytes (+28,200).

Not measured: no engine without SIMD was available. Node 22 and Chromium 158
have no switch to turn it off, so the rejection path was exercised only with
binaryen's validator and the size of the dual payload. Engines with SIMD:
Chrome 91, Firefox 89 and Safari 16.4 and later.

## Consequences

- **Not measured yet: Chrome on Android.** No phone was available, so the Ready,
  Generation, Shaders, Uploads, Wait and Draw rows under Pause → About were not recorded for any
  variant. To record them, build a candidate page by putting
  `target/simd-bench/F.page.wasm` in place of `dist/game.wasm` (or by building
  with the flags above), serve it with `npm run serve` and
  `adb reverse tcp:8000 tcp:8000`, and alternate it with A. Run five fresh
  starts and five reloads at each size, and note the device, Chrome version,
  temperature and charging state.
- **If Android confirms about 20%**, F costs +1,843 bytes. Shipping it alone
  drops engines without SIMD, so ADR-0001 would have to name a minimum browser.
  A fallback costs +28 KB. Shipping alone versus with a fallback is the owner's decision.
- **C-level speed without SIMD** costs +7 KB. A cheaper next experiment
  is to compile only NOISE and BRICK for speed. LLVM cannot do that within one
  crate at z, so it needs restructuring.
- The kernels and the tool add no bytes to the page. `run` calls the stubs, so
  scalar and SIMD share one interpreter, and any change to a streaming
  instruction must update its kernel. `npm run bench:simd` checks the kernels
  against A.

## Rejected

- **`+simd128` alone at the release size policy (F/auto)**: +1,140 bytes, no
  arithmetic vectorised and no speedup (397 against 408 ms in Node).
- **Speed-oriented compilation with auto-vectorisation (D)**: +10 KB, and slower
  than scalar O3 in Chromium.
- **Relaxed SIMD, fused multiply-add and reassociated sums**: they break
  ADR-0004, so they were not tried.
