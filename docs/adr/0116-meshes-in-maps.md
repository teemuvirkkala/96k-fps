# ADR-0116: Draw meshes in maps and let boxes block for them

**Status:** Accepted, 2026-12-26 (#272). It is step 6 of [ADR-0087](0087-one-asset-graph.md) and
builds on [ADR-0099](0099-sculpted-meshes.md). Not checked on a real phone.

## Decision

- **A fixture or a crate names a mesh.** Recipes of rooms, routes and lights do not change.
- **The mesh is drawn, boxes block.** The box around it, or boxes that are not drawn, stand for it in
  movement, placement and contact shadows. A body never meets triangles. Shots do, as they always have.
- **A placement is one structural record.** The host works out the box, checks it, counts the vertices
  and numbers the mesh. Wasm expands the record into vertices, a solid and a footprint, by the same code
  as the host. JavaScript and GLSL see only more triangles.
- **The builder belongs to the level module,** since records need it. Enemies use it from there.
- **Each placement has its own vertices.** Instances would need another path for drawing, shots and
  destruction.
- **A room or connection has a limit of mesh vertices.** The build refuses more until a phone has
  measured it.
- **The level still ships none.** The code for meshes is compiled only if a map or an enemy has one.

## Trial

The page grew by 890 bytes for the first crate with a mesh, nearly all of it code, and by 28 for a mesh
fixture after it. A plain box as a fixture took 12. The first mesh would leave 220 bytes of the budget.

## Consequences

- A mesh in the level needs room in the page first, or an asset that boxes cannot make.
- A solid mesh deeper than the strip along a wall that fixtures may fill has to be cargo.
