# ADR-0074: Split the page's main module into loop, renderer and effects

**Status:** Accepted (#235).

## Context

`src/game.js` held GL set-up, effects, the loop and drawing in one function of 414 lines. Any
change to one of them meant reading the others.

## Decision

- **`src/game.js` keeps start-up, the frame loop and every gameplay call.**
- **`src/renderer.js` owns** the programs, textures, targets and the shadow, scene and post passes.
  It reads Wasm memory and the frame, and never calls a gameplay export.
- **`src/effects.js` owns the state** of glass, hit flash, steam and vaporization.
- The idle loop allocates nothing new.

## Consequences

- Nothing changes on screen or in play: the GL calls are the same, in the same order.
- The page grows by 24 bytes for the calls between the modules.
- The order of the imports in `src/game.js` decides how well the page packs. The two modules
  with `light.glsl` in their shaders stay next to each other.
