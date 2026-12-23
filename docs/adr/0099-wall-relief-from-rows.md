# ADR-0099: Build the wall relief from ordinary rows

**Status:** Accepted (#269). Supersedes [ADR-0021](0021-wall-relief.md). Step 3 of
[ADR-0087](0087-one-asset-graph.md).

The ribs, hatch, bolts, braces and frames of the walls were Rust code behind one operator, `relief`.
Layers 8 and 9 had no program: the engine ran that of layer 1 and changed its bricks on the way. So a
new wall plate meant changing the engine.

## Decision

- **`relief` is gone.** The masks `rect` and `disc` are operators like the others, and `stripe`
  already made ribs and braces.
- **Each wall layer has its own file.** The engine treats no layer's rows differently.
- **`warp` is a field of a pattern, not a row,** because it changes where that one pattern reads.
- **`blur` adds up integers.** A running sum in `f32` depends on where a band starts, and the bands of
  [ADR-0066](0066-compressed-maps.md) must give the same bits as a whole map.
- **The build limits what is slow:** the octaves of warped noise and the reach of the blurs in one
  material. [The operator list](../../tools/operators.mjs) has the numbers.

## Consequences

- Wall plates can be redesigned in JSON, and `preview_material` shows them.
- The three files repeat the rows of the shared wear. That costs little in the packed page, but a
  change to the wear must be made three times.
- `sb` cuts its scale to steps of 1/8, so tones and slopes differ slightly from before. The seams,
  paint, chips and grime are the same.
- The GPU prototype ([ADR-0058](0058-gpu-material-prototype.md)) can compile the walls too, but not a
  blur.
- The raised centre is no longer in both a recipe and Rust, as
  [ADR-0088](0088-material-rows.md) noted.
