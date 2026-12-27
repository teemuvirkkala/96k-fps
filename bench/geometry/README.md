# Shared shapes for weapons and enemies

What the page would save if weapons and enemies shared the code for their shapes (#394). The answer: too
little. [ADR-0118](../../docs/adr/0118-two-mesh-builders.md) has the decision.

```sh
npm run bench:geometry                                 # every build, in about a minute and a half
npm run bench:geometry -- 'flat rows' 'shared walls'   # some of them, and the game as it is
```

It builds the game in temporary copies with the changes in
[tools/geometry-fixtures.mjs](../../tools/geometry-fixtures.mjs), so nothing in the checkout changes.
`rows.mjs` and `rows.rs` are the flat rows: the packer and its reader.
`test/geometry-size.test.mjs` checks that the changes still fit the sources.

## Common shapes

| Shape | Weapons | Enemies | Shared |
|---|---|---|---|
| Box | 250 blocks, all but two with cut edges: four walls, a chamfer around each cap and the caps | `hull`, whose two caps can differ in size: six faces and no chamfer | The four walls, and the caps |
| Cylinder | 275 tubes along any axis, with rims and bores | `drum`: the pipe of the level's own geometry | Nothing left: the enemies already use the level's |
| Prism of any outline | 109 plates and 15 bevels | – | – |
| Cable | 6 | – | – |
| Sculpted mesh | – | `mesh`, which the game leaves out while no enemy has one | – |

The rows are those of the base gun and both attachments, with mirror images and repeats written out.
The vertices differ too. A weapon's has 7 numbers in units of 10 cm: position, normal, and the material with
the motion group. Its normals come after the warps. An enemy's has 9 in metres, with texture coordinates, and
its normals are those of its faces.

So the box is the one shape to share. The builds share its topology, inlined in both or as one function, and leave each
vertex to its own writer.

## Results

On the sources of `026e481`, with Node 22.24.0 and Rust 1.97.0, on a cloud machine. Bytes of the Wasm are raw /
packed, and the packed ones are estimates that do not add up to a page. The vertices are those of one
weapon and of all enemies. The times are the median of 3 in Node.

| Build | Page | Change | Wasm without the weapon rows | Weapon rows | Vertices | All weapons, ms | Start, ms | Meshes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| The game | 81,264 | 0 | 111,974 / 45,316 | 3,595 / 2,795 | 99,852 / 1,656 | 68 | 623 | – |
| `rows written out` | 82,702 | +1,438 | 111,323 / 45,072 | 10,525 / 4,476 | the same | 72 | 614 | equal |
| `flat rows` | 81,122 | −142 | 111,218 / 45,014 | 3,826 / 2,955 | the same | 66 | 621 | equal |
| `flat rows, enemies too` | 81,106 | −158 | 111,064 / 45,001 | 3,826 / 2,951 | the same | 65 | 626 | equal |
| `shared box, inlined` | 81,702 | +438 | 113,206 / 45,755 | 3,595 / 2,794 | the same | 68 | 614 | same bytes |
| `shared box, one copy` | 81,621 | +357 | 113,157 / 45,674 | 3,595 / 2,792 | the same | 67 | 616 | same bytes |
| `shared walls` | 81,406 | +142 | 112,364 / 45,461 | 3,595 / 2,792 | the same | 68 | 635 | same bytes |
| `shared triangle writer` | 81,422 | +158 | 112,553 / 45,476 | 3,595 / 2,792 | the same | 75 | 618 | equal |
| `no hulls at all` | 81,081 | −183 | 111,603 / 45,135 | 3,595 / 2,793 | the same | 75 | 621 | not compared |

- **The baseline** has nested rows: mirror images and repeats are blocks around others. Without them
  (`rows written out`) the rows cost far more than the code that reads them.
- **Data only:** `flat rows` gives each row its own mirror image and copies, so the reader has one loop. It
  saves 142 bytes and shares nothing.
- **Shared loop:** the enemies' rows through that loop save 16 more. Whether the compiler inlines the one
  box or not moves the page by 81, so 16 is no evidence of a saving.
- **Shared topology** makes the page larger in every form. The hull is six faces in a list that the level's
  meshes also use, and removing it altogether, `no hulls at all`, would save only 183 bytes. The adapters
  between two orders of corners and two vertex formats cost more than that.
- Times differ by no more than they do from run to run.

## What counts as the same

- **Weapons:** the shader blends two weapons vertex by vertex. So triangles may come in another order only if
  they do in every weapon alike. Each keeps its winding, material and motion group, and its positions and
  normals to 0.00006, the limit of `test/weapon-compiler.test.mjs`.
- **Enemies:** the triangles of each moving part may change places. They keep their winding, texture
  coordinates, normals and material.
- **Everything else** that the build hands to the game is the same text: poses, collision boxes, anchors, rules
  and the ranges that a weapon leaves out. The level's mesh is the same bytes.
- **Previews:** a build that shares code also builds the previews' generator, which must draw what its game
  draws.

## Before flat rows could ship

They are a prototype. The packer lacks the checks of `tools/wrc1.mjs`, the reader those that refuse broken bytes
in a preview, and `list_parts` needs the vertices of each row in the new order. Flat rows for the enemies
have no code left for a sculpted mesh.
