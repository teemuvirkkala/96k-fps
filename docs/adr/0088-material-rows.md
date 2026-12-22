# ADR-0088 — Write materials as named JSON rows

Accepted (issue #267). Step 1 of [ADR-0087](0087-one-asset-graph.md), and useful without the others.
Changes the program format of [ADR-0084](0084-recipe-previews-over-mcp.md).

Materials were one byte array in `src/materials.rs`, with registers picked by hand and noted in
comments. They were the only visual assets that were not JSON.

## Decision

- **One file per material** in `assets/materials`, with rows of an operator, named inputs and
  parameters. `catalog.json` gives each its texture layer.
- **A compiler in Node**, `tools/compile-materials.mjs`, which `build.rs` runs. The operators' names
  and limits were already in Node, and a preview needs no Rust build this way. The interpreter is
  unchanged.
- **Rows keep their order.** A value takes the lowest free register and gives it back after its last
  use. A ninth live value is an error, so the author decides what to move.
- **`to` and `relief` end their input.** They write over its register, so reading the old name
  afterwards is an error instead of a hidden copy.
- **`preview_material` takes the same rows**, and compiles the layer's file without them. The export
  that read the program from the Wasm is gone: it could be older than the file.

## Consequences

- The generated content is byte for byte the same.
- JSON has no comments. Names carry what the register notes said, and
  [the authoring guide](../../assets/materials/README.md) has the rest.
- The raised centre of the wall panels is in both `wall-panels.json` and `relief()`. A Rust test
  compares them.
