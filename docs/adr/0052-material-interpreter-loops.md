# ADR-0052 — Run each material instruction in its own loop

Accepted (#167). Keeps [ADR-0004](0004-deterministic-generation.md): every map,
mean and lighting probe keeps its bytes at 256², 512² and 1024².
[#168](https://github.com/teemuvirkkala/96k-fps/issues/168) measures SIMD and
compiler flags from this scalar baseline.

## Context

`Materials::run` looped over the texels once per instruction and matched the
opcode inside that loop. The optimised Wasm (`wasm-opt -Oz`, `run` inlined into
`init`) showed, for every texel of every instruction, an `i32.div_u` for the row,
two `f32.div` for x and y, a reload of the colour plane's bounds and a 20-way
`br_table` on the opcode. NOISE took about 60% of each layer and hashed four
lattice corners per octave and texel. The wall program ran three times (layers 8,
9 and 1) with the same NOISE parameters.

## Decision

Keep the recipe format, ABI, logical layer IDs and register planes. In `run`:

1. Decode each instruction once and run its own loop. Coordinate operations
   walk rows from a table of texel centres. Register operations walk the planes
   through raw pointers, reading texel i of every source before writing texel i,
   so in-place and repeated operands (`ADD,3,3,4`, `MUL,2,2,2`) stay valid.
   The final Wasm has the `br_table` in the instruction loop only.
2. Evaluate NOISE and BRICK a row at a time. Each octave hashes the row's two
   lattice rows once and a cell's four corners once for the texels it covers.
   Each texel still adds the same values in the same order.
3. Inline the saturation and minimum in the interpreter loops. The shared
   out-of-line `sat` and `mn` stay for the rest of the crate.
4. Share the three wall NOISE planes across layers 8, 9 and 1. `generate` keeps
   each one before any scaling in the albedo of layers 2 to 4. Those layers are
   idle until the walls are done and their run overwrites every byte, so peak
   memory does not change. Three extra planes would cost 3 MiB at 512² and
   12 MiB at 1024². The memo is cleared for every new game.
5. In the final pass, multiply by the reciprocal of a power-of-two texel count,
   which rounds as dividing does, and look up the diffuse share of each metal
   byte in a table. Wrap normal neighbours with edge comparisons, not `%`.

Host tests keep the previous interpreter as `run_reference`, and the scalar
`noise` and `brick`. They compare every layer at 256² and 512² over two
passes, aliased and chained operands, wrapped normals at 37² and 64², and
random programs of every instruction, bit for bit, including means, scratch
registers and diagnostic heights. `test/build.test.mjs` checks content hashes at
all three sizes over two `init` calls. `test/diagnostics.test.mjs` checks the
height layers at 512² and 1024².

## Rejected

- **Fusing SB into the instruction before it.** Applying an in-place SB inside
  the NOISE, BRICK or SB loop that wrote the register made every layer slower,
  including those with nothing to fuse. The total for all materials at 512² rose
  17% with a shared row closure and 1–4% with separate fused loops.
- **Tiled execution.** In-cache planes (256²) cost SB 0.91 ns/texel against
  1.35 at 512², and ADD 0.45 against 0.48. All the streaming operations together
  would save about 10 ms of 283 ms at 512², about 3%, before the NORMAL halo and
  shorter noise rows take their share.
- **Removing empty layer 6** is a layout change for #166, #169 and #170. It
  would save 10% of array storage and uploads (about 2.7 MiB at 512² with
  mipmaps) and no arithmetic.

## Measurements

`npm run bench:materials -- --base <rev>` builds both revisions with the
`bench` feature (never in the page), optimises them as the page build does and
alternates fresh instances. Node 22.23.5 (V8 12.4), Linux x86-64 cloud
container, Intel Xeon 2.3 GHz, Rust 1.97.0, binaryen 132. Medians of 7 runs at 512², in ms:

| Step | Layer 8 | Layer 9 | Layer 1 | All materials | Packed page |
|---|---:|---:|---:|---:|---:|
| Base, per-texel dispatch (ea566cd) | 180.0 | 180.8 | 183.8 | 1067.6 | 48,186 |
| 1. Dispatch per instruction | 155.5 | 152.4 | 158.5 | 924.2 | 48,393 |
| 2. Row noise | 75.2 | 73.5 | 80.1 | 431.1 | 48,555 |
| 3. Row bricks, inline clamps | 57.7 | 54.5 | 55.5 | 323.4 | 48,668 |
| 4. Shared wall noise | 56.6 | 34.3 | 38.1 | 290.4 | 48,947 |
| 5. Final pass, normal wrap | 56.3 | 33.8 | 36.9 | 283.1 | 49,025 |

Base against the final candidate, 5 runs, median [min, max] in ms. Peak memory
is the instance memory after `init`:

| Side | All materials | `init`, first call | `init`, repeat call | Peak memory |
|---|---|---|---|---|
| 256² | 266.4 [258.3, 281.8] → 73.9 [70.1, 81.9] | 351.8 → 167.3 | 352.5 → 163.3 | 13.1 MiB, unchanged |
| 512² | 1043.8 [1035.1, 1084.6] → 271.6 [267.3, 282.8] | 1144.4 → 362.0 | 1137.0 → 356.4 | 36.4 MiB, unchanged |
| 1024² | 4275.1 [4208.3, 4291.6] → 1262.8 [1222.4, 1328.6] | 4319.5 → 1365.9 | 4387.2 → 1308.0 | 129.4 MiB, unchanged |

The packed page sizes in the step table predate merging 0.29.0-alpha. On top of it
the page grows by 849 bytes, from 48,282 to 49,131 of 98,304. No Android phone or desktop
browser was available for these runs. The Ready, Generation and Upload timings
on Chrome for Android listed in #167 still need to be measured on a device, with
`npm run serve` and `adb reverse tcp:8000 tcp:8000`.
