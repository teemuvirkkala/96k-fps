# Meshes

One JSON file per mesh, named after its `id`. Start with a block, pick some of its faces, then push
or shrink them. An [enemy](../enemies/README.md#shapes-parts-and-poses) can use a mesh as a shape, and a
[map](../maps/README.md#meshes) as a fixture or a crate. Lengths are whole centimetres right, ahead and up of the mesh's
origin, from -127 to 127. The build checks every row and names the file, row and field that is wrong.

Nothing in the game uses a mesh yet, so the page holds none of this:
[ADR-0099](../../docs/adr/0099-sculpted-meshes.md) and [ADR-0116](../../docs/adr/0116-meshes-in-maps.md)
say why, and when that changes.

`rows` run in order:

| `op` | Fields | What it does |
|---|---|---|
| `box` | `size`, `material`, `at` | Starts a block of width, length and height `size`, with the middle of its base `at` a place, or at the origin without one. Width and length are even |
| `hull` | `bottom`, `top`, `material` | Starts a block between two level rectangles, each `[x0, x1, y0, y1, z]` |
| `select` | `faces` | Picks faces of the latest block: `top`, `bottom`, `front`, `back`, `left`, `right`, `sides`, `all`, or a list of these. It replaces the selection before it |
| `inset` | `by` | Shrinks each picked face, `by` away from every edge, and leaves a rim around it |
| `extrude` | `by` | Moves each picked face straight out, or in if `by` is negative, and adds its side walls |
| `material` | `material` | Changes the picked faces: `dark-metal`, `pipe`, `cargo-container` or `lens` |

[crate.json](crate.json) is a crate with a recessed panel in each side:

```json
{"version":1,"id":"crate","rows":[
  {"op":"box","size":[120,120,120],"material":"cargo-container"},
  {"op":"select","faces":"sides"},
  {"op":"inset","by":10},
  {"op":"extrude","by":-4}]}
```

- A picked face stays picked after it is inset or extruded, and the next row works on what is left of
  it. Rims and walls cannot be picked. They take the material that the face had at that moment.
- A new `box` or `hull` starts with nothing picked. Edits never reach an earlier block.
- A block has 6 faces, and each `inset` or `extrude` adds 4 per picked face. A mesh may have 100, or
  600 vertices. The crate has 6 + 16 + 16 = 38 faces and 228 vertices.
- The build refuses an inset that leaves nothing of a face, and an extrusion of a face through the
  one opposite. It does not see walls that cross in other ways: look at the picture.

`preview_mesh` shows a recipe before it is saved
([Preview recipes with Claude](../../docs/wasm-preview.md#preview-recipes-with-claude)), and
`preview_enemy` takes unsaved ones in the same `changes`. `src/mesh_source.rs` compiles a recipe and
`src/modules/level/mesh.rs` builds its faces, on the host and in the game.
