# ADR-0071: Flatten the Wasm before optimising it and shorten its export names

**Status:** Accepted, without a check on a real phone.

## Context

`wasm-opt -Oz` already made the module small, and Wasm numbers its functions and locals, so there
is little left to minify as [ADR-0065](0065-glsl-minifier.md) did for the shaders. Two costs
remained: code that packs badly, and the names of the 34 exports, stored once in the module and
again wherever the JS uses them.

## Decision

1. **Flatten first.** The build runs `wasm-opt --flatten --rereloop -Oz -Oz`. Flattening splits
   nested expressions, so the two `-Oz` runs rebuild the code from simpler parts.
2. **Let esbuild choose the names.** Its `mangleProps` option shortens every property named like
   an export, also in the material worker's source, and avoids names the JS already uses. The
   build writes the same names into the module's export section. Exports the JS does not use take
   the remaining short names.
3. **Rename only in the page.** `dist/game.wasm` and the debug and diagnostics builds keep the
   readable names. `target/exports.json` maps readable names to the page's, for the tests and
   tools that look into the page.
4. **One place for the settings.** `tools/wasm.mjs` holds the passes and the renamer. The build,
   the size report and the benchmarks import it.

## Results

Whole page on top of 0.38.4-alpha.

| Change | Page | Change |
|---|---:|---:|
| Before | 60,690 | – |
| Flatten | 60,137 | −553 |
| **Flatten and short names** | **59,934** | **−756** |

`init(256)` took 314 ms instead of 303 ms (median of 30 in Node on x86). The runs overlap widely, so
that may be noise.

Tried at 0.38.2-alpha and left out:

- **Rust `opt-level = "s"`** saves 429 bytes more on top of flattening, but `init`
  took about 16% longer than before either change.
- **Rebuilding `core` for size** saves under 100 bytes and needs unstable compiler options.
- **`-O3`, `-O4`** and more inlining make the page larger. `--converge`, `--gufa` and merging
  similar functions change it by 2 bytes or less.

## Consequences

- An export must not share its name with a browser API that the game uses: esbuild would rename
  both, and the call would fail in the browser. `memory`, `frame` and `look` are safe today.
- The module's code is the same in the page and in `dist/game.wasm`. A test checks that only the
  export names differ, so tests on `dist/game.wasm` still cover the page.
- Code that replaces exports inside the packed page, such as `tools/worker-faults.mjs`, must look
  up their names in `target/exports.json`.
