# ADR-0063: Minify shaders with our own parser, without touching the arithmetic

**Status:** Accepted. A check on a real Android phone is open.

## Context

The build only removed comments and spaces from the shaders, and esbuild sees them as strings.
#208 (part 1) proposed shorter names and numbers, and #210 a full minifier. One tool should do
both. Any change to the order of floating-point work can change pixels.

## Decision

1. **Own the minifier.** `tools/glsl-min.mjs` is one file without dependencies. It knows nothing
   about this game: no shader or variable name appears in it, so rewriting a shader cannot break
   it, no outside release can change its output, and it can move to its own repository later.
   Do not add a second renamer: this replaces part 1 of #208.
2. **Parse, then print.** The source becomes a tree with resolved scopes. The minifier renames
   everything except uniforms, ins, outs and macros, respells numbers and swizzles, removes
   unused code and constant branches, merges declarations, and drops spare braces and parentheses.
3. **Leave arithmetic alone.** `a+(b+c)` keeps its parentheses and operands are never swapped.
   Literals fold only when both inputs and the result are exact in 32 bits.
4. **Fail on unknown syntax.** Structs, interface blocks, `switch`, conditional compilation and
   function-like macros stop the build. Add support when a shader needs one.
5. **Choose names by context.** The most used names go first, and each takes the letter most
   often seen between the same neighbours, in this shader or an earlier one.
6. **Keep diagnostics readable.** `--debug` and `--diagnostics` builds ship the old, only
   stripped, shaders, because `tools/capture.mjs` patches them by their text.
7. **Compare pixels.** `npm run shader-compare` draws a scripted session, fixed cameras and forced
   effects with both versions and fails on any different byte. It needs Chromium, so CI does not
   run it: run it when the minifier or a shader changes. `npm test` checks each transformation,
   that the output is the same on every run, and that it still saves at least 600 bytes.

## Results

Whole page at 0.35.0-alpha, 53,738 bytes. "Context mixing" is the change in the estimated JS
stream with ADR-0062's 8 models.

| Minifier | Deflate | Context mixing |
|---|---:|---:|
| #208 part 1, as measured there | −546 | – |
| `shader-minifier-wasm` 0.2.1 (Shader Minifier and .NET, 32 MB) | −1,026 | −949 |
| the same without inlining | −943 | −854 |
| `@nuskey8/shader-minifier` 0.1.1 (a rewrite, nine days old) | −1,098 | −947 |
| **`tools/glsl-min.mjs`** | **−868** | **−785** |

## Consequences

- About 160 bytes stay on the table against Shader Minifier, for no 32 MB binary dependency and no
  reordered expressions. The build takes about 0.1 s longer.
- Functions and variables used once are not inlined. With Shader Minifier that was worth 83
  bytes, below the 100-byte threshold in #210, and moving code into a branch can break
  derivatives. Joining statements with commas changed the page by 2 bytes, so it is left out.
- The comparison ran on SwiftShader. Phone drivers compile the shaders themselves, so compile,
  frame time and appearance still need a check on a real Android phone (ADR-0001).
