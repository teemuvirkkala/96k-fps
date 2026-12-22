# ADR-0071: Share constants through `src/layout.rs` and split the page's main module

**Status:** Accepted (#235).

## Context

`src/layout.rs` already gave JS Rust's memory offsets. The probe grid, contact map size, vertex
limit, focal length, resting gun pose, weapon event codes and packed state bits were still copied
by hand between Rust, JS, GLSL and tests. A copy that drifts fails quietly: bolts would leave
from beside the barrel. `src/game.js` held GL set-up, effects, the loop and drawing in one
function of 414 lines.

## Decision

- **`src/layout.rs` is the one source** for a value that two languages need. It stays a list of
  `usize` and `f32` literals: no expressions, no tables.
- **Each reader gets literals.** Rust includes the file. `tools/build.mjs` defines the names for
  esbuild, which folds them, and `fillLayout` writes them into the shaders before they are
  minified. A `usize` becomes an int in GLSL and an `f32` a float.
- **`tools/layout.mjs` lists every name by type** and rejects unknown, missing, duplicate or
  malformed definitions. A new constant needs a line in both files.
- **Tests import `test/frame.mjs`**, which reads the same file, gives a view of the frame, and
  defines the names as globals for tests that run modules from `src/` directly.
- **The gun's tilt, scope drop and lift on narrow screens are shared too.** #235 did not list
  them, but Rust and the overlay place the muzzle with them.
- **`src/game.js` keeps start-up, the frame loop and every gameplay call.** `src/renderer.js`
  owns the programs, textures, targets and passes. `src/effects.js` owns the state of glass, hit
  flash, steam and vaporization. The renderer reads Wasm memory and the frame, and never calls a
  gameplay export.

## Consequences

- `test/muzzle.test.mjs` compares where Rust launches a bolt with where the overlay draws the
  muzzle, for every weapon on wide and narrow screens. They agree within 0.01 overlay units, and
  a 1% change to any one gun constant on one side fails.
- `test/layout.test.mjs` pins the event codes, answers and state bits, so renumbering them is a
  deliberate change.
- The Wasm and the minified shaders are byte for byte the same. The page grows by 12 bytes for
  the calls between the modules.
- The order of the imports in `src/game.js` decides how well the page packs. The two modules
  with `light.glsl` in their shaders stay next to each other.
