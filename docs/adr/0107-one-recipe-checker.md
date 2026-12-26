# ADR-0107: Check every recipe in host Rust

**Status:** Accepted, 2026-12-26 (#334). Amends the compilers in Node of
[ADR-0033](0033-compiled-weapons.md) and [ADR-0088](0088-material-rows.md), and the line on
materials in [ADR-0087](0087-one-asset-graph.md).

## Context

Host Rust checks maps, enemies, meshes and music. Node checks plants, sounds, materials and weapons.
So `cargo test` needs Node, some limits are written in both languages, and the Node checkers stop at
the first mistake. ADR-0088 chose Node because a preview then needs no Rust build.

## Decision

- **One checker, two builds.** `recipes/` runs inside `build.rs` and, for the Node tools, as a Wasm
  module that never ships.
- **It reads no files.** The caller passes the documents, so an unsaved recipe gets the same answer
  as a saved one.
- **Every kind answers the same calls.** `check` gives the compiled files or every mistake with its
  file and field. `describe` gives the fields with their limits, from the table that `check` uses.
- **It holds the JSON parser and field reader** that maps use too.
- **Kinds move one at a time:** plants first, then sounds, materials, weapons and weapon meshes. The
  Node checker of a kind goes when both agree. The meshes wait for step 3 of
  [ADR-0098](0098-one-mesh-builder.md).
- **`build.rs` includes it as a module.** As a Cargo dependency, even an empty crate changed the
  page's Wasm.

## Consequences

- The page stays byte for byte the same.
- Node keeps build order, shaders, pictures and the recipe search, but no recipe rules once all kinds
  have moved.
- The first tool that checks a recipe in a fresh container builds the module, which takes seconds.
- A mistake in a recipe stops `npm run build` in Cargo instead of before it.
