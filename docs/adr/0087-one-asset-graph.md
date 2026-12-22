# ADR-0087: Grow the recipes into one asset graph

**Status:** Proposed. Each step can be accepted alone.

Materials, weapons and map fixtures are separate recipe formats that cannot refer to each other,
so a new material or a sculpted crate means changing engine code.

## Decision

- **Materials and meshes share one source format:** JSON rows with an operator, named inputs and
  parameters. The build checks types and assigns registers and texture layers.
- **Each type keeps its own small evaluator.** Texel loops and mesh edits share little code.
- **Operators that no asset uses are compiled out.**
- **Rooms, doors, routes and lights stay outside** and only refer to assets. So do weapons, whose
  format works and is compact.
- **Stop** if the shared format is larger and makes no new asset possible.

## Steps

1. #267: materials as JSON rows
2. #268: only the operators in use
3. #269: warp and blur, and the wall relief from operators
4. #270: materials by name
5. #271: mesh operators, once something needs them
6. #272: meshes as map fixtures

## Consequences

- Materials compile in Node, beside the previews' operator table. Meshes compile in host Rust,
  because maps need their exact bounds.
- The level's vertex buffer is nearly full, so sculpted meshes need a frame time from a real phone.
