# ADR-0099: Sculpt meshes from face edits, and ship none yet

**Status:** Accepted: the format and the tools. Waiting for use: a mesh in the level. This is the
mesh half of step 5 in [ADR-0087](0087-one-asset-graph.md) (#271).

## Decision

- **A mesh is a list of rows** in `assets/meshes`: a block, then `select`, `inset`, `extrude` and
  `material` on its faces. Enemy shapes name it.
- **One builder, `src/mesh.rs`, runs on the host and in Wasm.** The host's checks and counts cannot
  differ from what the game draws.
- **Only a block's six faces can be edited.** Rims and walls are final. So the builder needs memory
  for one face, and its loop stays small.
- **A mesh has at most 100 faces.** No phone has measured more.
- **The page holds only the operators that its meshes use,** and today none.

## The trial

#271 asked for a crate and an enemy part, each also made from plain blocks. Growth of the packed
page in bytes:

| | Sculpted | Plain blocks |
|---|---:|---:|
| Crawler's cover | +757 | +145 |
| Crate | +748 | +62 |
| Vertices, cover / crate | 228 / 228 | 432 / 324 |

The operators are 729 of the 757 bytes. After them a mesh costs about 25. The pictures look much the
same, with cleaner corners on the sculpted cover. That is the case in which #271 says to stop, so the
crawler keeps its shapes.

## Consequences

- Sculpting pays for itself after roughly ten meshes, or sooner if vertices are what runs out. Measure
  again when #272 brings meshes to maps.
- Until then the code is only in the build and the previews, and tests keep it working.
- Not checked on a real phone.
