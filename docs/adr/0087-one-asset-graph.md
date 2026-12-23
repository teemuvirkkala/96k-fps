# ADR-0087: Grow the recipes into one asset graph

**Status:** Proposed. Each step can be accepted alone.

Materials, weapons and map fixtures are separate recipe formats that cannot refer to each other,
and the shapes of enemies were Rust constants. So a new material, a sculpted crate or
another body for an enemy means changing engine code.

## Decision

- **Materials and meshes share one source format:** JSON rows with an operator, named inputs and
  parameters. The build checks types and assigns registers and texture layers.
- **Each type keeps its own small evaluator.** Texel loops and mesh edits share little code.
- **Enemy bodies are meshes too.** Their shapes, joints and poses are data. States, physics and
  legs stay in Rust.
- **Operators that no asset uses are compiled out.**
- **Rooms, doors, routes and lights stay outside** and only refer to assets.
- **Weapons keep their format,** which works and is compact, unless a prototype (#292) shows that
  sharing one is worth it.
- **Stop** if the shared format is larger and makes no new asset possible.

## Steps

1. #267: materials as JSON rows. Done in [ADR-0088](0088-material-rows.md)
2. #268: only the operators in use
3. #269: warp and blur, and the wall relief from operators
4. #270: materials by name
5. #277: enemy shapes as rows. Done in [ADR-0090](0090-simulated-enemies.md). Then #271: mesh operators in the same rows, once something needs them
6. #272: meshes as map fixtures

The prototype of #292 follows #277 and does not wait for the other steps.

## Consequences

- Materials compile in Node, beside the previews' operator table. Meshes compile in host Rust,
  because maps need their exact bounds.
- The level's vertex buffer is nearly full, so sculpted meshes need a frame time from a real phone.
