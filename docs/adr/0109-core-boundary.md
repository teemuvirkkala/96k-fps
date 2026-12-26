# ADR-0109: Keep a core that never names the game

**Status:** Accepted, 2026-12-26 (#339).

## Context

The engine and the game share files, state and `use crate::*`. So nobody can tell what the engine
needs, what it costs, or whether another game could start from it. The core page measures the cost, but
only by switching parts off.

## Decision

- **`src/core/` holds the core**, and the game is everything else in `src/`. The game may use the
  core. The core never names the game.
- **Imports are named.** A core file imports from other core files, never `crate::*`.
- **The build hands the core its content** as generated files, so far only the compiled materials.
- **The compiler checks it.** A test compiles `src/core/` as a crate of its own. That also finds a
  method that a game file adds to a type of the core. The test reads the text for what the compiler
  lets through: files included from elsewhere, imports in JS and the switches of the core page.
- **It stays in this crate and repository.** The files are flat modules of `src/lib.rs`, so that
  `build.rs` can include the same files. A crate of its own can follow when a second project needs it.
- **Files move once they are clean.** What serves both sides stays outside until it is split.

## Consequences

- A type of the core and its methods live in one place. The game adds its own methods outside.
- Host code, Wasm and tests read the same core files, as before.
- A core file that needs a value from the game has to take it as a parameter or a const generic.
- The folder is smaller than the core page until the state is split.
