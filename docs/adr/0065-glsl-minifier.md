# ADR-0065: Minify shaders with our own parser, without touching the arithmetic

**Status:** Accepted, without a check on a real phone.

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
5. **Choose names for the packer.** Code that several shaders share, such as `light.glsl`, gets
   the same names in each, so the second copy still packs to almost nothing. The rest go by use:
   the most used first, each taking the letter most often seen between the same neighbours.
6. **Keep diagnostics readable.** `--debug` and `--diagnostics` builds ship the old, only
   stripped, shaders, because `tools/capture.mjs` patches them by their text.
7. **Compare pixels.** `npm run shader-compare` draws a scripted session, fixed cameras and forced
   effects with both versions and fails on any different byte. It needs Chromium, so CI does not
   run it: run it when the minifier or a shader changes. `npm test` checks each transformation,
   that the output is the same on every run, and that it still saves at least 400 bytes.

## Results

Whole page at 0.37.0-alpha, 56,012 bytes. "Context mixing" is the change in the estimated JS
stream with ADR-0062's 8 models.

| Minifier | Deflate | Context mixing |
|---|---:|---:|
| `shader-minifier-wasm` 0.2.1 (Shader Minifier and .NET, 32 MB) | −232 | −700 |
| the same without inlining | −300 | −660 |
| `@nuskey8/shader-minifier` 0.1.1 (a rewrite, nine days old) | −297 | −702 |
| `tools/glsl-min.mjs` without shared names | −459 | – |
| **`tools/glsl-min.mjs`** | **−586** | **−720** |

At 0.35.0-alpha, before `room.frag` and `gun.frag` shared their lighting code, the same tools saved
1,026, 943 and 1,098 bytes and ours 868. #208 measured −546 there for its part 1.

## Consequences

- No 32 MB binary dependency and no reordered expressions. The build takes about 0.1 s longer.
- The saving depends on names lining up. `test/glsl-min.test.mjs` checks that shared code comes
  out the same in two shaders.
- Functions and variables used once are not inlined. With Shader Minifier that was worth 83 bytes
  at 0.35.0-alpha and cost 68 at 0.37.0-alpha, and moving code into a branch can break
  derivatives. Joining statements with commas changed the page by 2 bytes, so it is left out.
- The comparison ran on SwiftShader. Phone drivers compile the shaders themselves. The check on a
  real Android phone that #210 asked for was skipped, so if a phone shows shader errors or wrong
  colours, compare with a `--debug` build, which ships the readable shaders.
