# ADR-0088 — Write materials as named JSON rows

Accepted (issue #267). Step 1 of the asset graph that
[ADR-0087](https://github.com/teemuvirkkala/96k-fps/blob/fbe54d1ab1b8bf2fd9986e58f230ba2048813c93/docs/adr/0087-one-asset-graph.md)
proposes, and useful without the others. Changes the program format of
[ADR-0084](0084-recipe-previews-over-mcp.md).

## Context

The seven materials were one byte array in `src/materials.rs`. An author picked registers by hand,
noted their use in comments and wrote numbers through the macros `S()`, `B()` and `G()`. Materials
were the only visual assets that were not JSON.

## Decision

- **One file per material** in `assets/materials`, with rows of an operator, named inputs and
  parameters. `catalog.json` gives each its texture layer.
- **A compiler in Node**, `tools/compile-materials.mjs`, which `build.rs` runs. The operators' names
  and limits were already in `tools/operators.mjs`, and a preview needs no Rust build this way.
  The interpreter is unchanged.
- **Rows keep their order.** A value takes the lowest free register and gives it back after its last
  use. A ninth live value is an error, so the author decides what to move.
- **`to` and `relief` end their input.** They write over its register, so reading the old name
  afterwards is an error instead of a copy that costs bytes.
- **Decimals convert as the macros did**, including the cut towards zero.
- **`preview_material` takes the same rows** and no longer takes registers. Without rows it compiles
  the layer's file, so the export that read the program from the Wasm is gone: it could be older than
  the file.

## Consequences

- The generated content is byte for byte the same.
- Only the register numbers in the programs differ from before. The page packs 27 bytes smaller.
- JSON has no comments. Names carry what the register notes said, and
  [the authoring guide](../../assets/materials/README.md) has the rest.
- The raised centre of the wall panels is now in both `wall-panels.json` and `relief()`. A Rust test
  compares them.
- A new operator needs a row in `tools/operators.mjs`, as before.
