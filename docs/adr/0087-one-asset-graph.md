# ADR-0087: Grow the recipes into one asset graph

**Status:** Proposed. Nothing here is built. Each step has its own issue and can be accepted alone.

## Context

.kkrieger described nearly all its content in one graph of typed operators: a texture fed a
material, a material and a mesh fed a scene. This game has the same idea in separate formats:

- **Materials** are byte programs with hand-picked registers, written in Rust.
- **Weapons** are JSON rows compiled to WRC1. No operator can edit a shape after it is made.
- **Maps** are JSON, but their fixtures are only boxes and pipes.

Nothing links them. A map names a material by a layer number that Rust, JavaScript and GLSL repeat.
Adding a material or a sculpted crate therefore means changing engine code.

## Proposal

- **One way to write assets.** Materials and meshes are versioned JSON: an ordered list of rows,
  each with an operator, its inputs by name and its parameters. Assets refer to each other by name.
- **Typed values.** A row makes a pattern, a colour or a mesh. The build checks the types, assigns
  registers and layers, and reports mistakes with file and row.
- **A small evaluator per type.** The graph is shared in the source and the compiler, not in one
  interpreter that has to handle texels and faces alike. The page gets flat streams, as now.
- **Only what is used ships.** Operators that no asset uses are compiled out, as
  `structure::kinds` does for level records ([ADR-0042](0042-structural-records.md)).
- **Materials compile in Node**, beside the operator table that the previews use
  ([ADR-0084](0084-recipe-previews-over-mcp.md)). **Meshes compile in host Rust**, with the module
  that Wasm runs, because maps need their exact bounds.

Outside the graph:

- **The room graph, doors, routes and lights.** They carry gameplay rules and the checks on foot
  ([ADR-0048](0048-map-validation.md)). Rooms only refer to assets.
- **Weapon recipes.** WRC1 works and is compact. Convert it only if that measures smaller.
- **Detail sharper than a texel**, which stays in GLSL.

## Steps

| Step | Issue | Changes the picture |
|---|---|---|
| Write materials as named JSON rows | #267 | No |
| Compile only the material operators in use | #268 | No |
| Add warp and blur, and build the wall relief from operators | #269 | Yes |
| Name materials and assign their layers at build time | #270 | No |
| Sculpt meshes with select, inset, extrude and bevel | #271 | No, until an asset uses it |
| Place meshes as map fixtures | #272 | Yes |

The first three are worth doing even if the rest never happens. Start the mesh operators when
something needs them, such as the first enemy (#215).

**Stop rule.** Measure the complete page at every step ([ADR-0025](0025-asset-size.md)). A step that
changes no picture follows the rule for
[architecture-only changes](../size.md#architecture-only-changes). If a shared format is larger than
the separate ones and makes no new asset possible, keep the separate ones.

## Consequences

- A new material or shape becomes a change to data.
- Blur reads neighbouring rows, so the bands of the compressed maps need wider margins
  ([ADR-0066](0066-compressed-maps.md)), and its sums must not depend on where a band starts.
- Sculpted meshes need vertices, and the level's buffer is nearly full. Raising the limit needs a
  frame time from a real phone ([ADR-0001](0001-phones-are-a-target.md)).
- Two compilers remain, Node and Rust.

## Alternatives

- **One interpreter for everything**, closest to .kkrieger. Rejected for now: texel loops and mesh
  edits share little code, and working formats would have to be rewritten first.
- **Keep the formats apart.** This costs nothing, but every new material still touches Rust,
  JavaScript and GLSL, and fixtures stay boxes.

## Measured so far

Leaving out unused operators in a prototype on 0.47.0-alpha shrinks the page by 189 bytes, from
63,699 to 63,510, with byte-identical 512² material maps. The other steps are not measured.
