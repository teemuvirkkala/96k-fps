# ADR-0120: Pack each weapon shape as one flat row

**Status:** Accepted. Replaces the WRC1 format of [ADR-0033](0033-compiled-weapons.md) and the "WRC1 stays" of
[ADR-0119](0119-two-mesh-builders.md). The rest of both stands.

## Context

WRC1 nested its rows: mirror images, repeats and mounted parts were blocks around others, which Rust walked
recursively. The [benchmark](../../bench/geometry/README.md) of #394 found that a flat list makes the page smaller.

## Decision

- **A row is one shape** with its layer, its owner, and whether it has a mirror image and copies by a step.
  [weapon_rows.rs](../../src/applications/game/weapon_rows.rs) describes the bytes and reads them in one loop.
- **[The packer](../../tools/pack-weapons.mjs) folds copies** within an assembly, wherever they are in it. It says
  which vertices each authored shape has, for `list_parts`, the highlight and the tests.
- **Checks stay where they were:** the host checks everything, and Rust checks the bytes again only in tests and
  previews, before it draws.
- **Enemies keep their own rows,** as in ADR-0119.

## Consequences

- The page shrinks by 129 bytes.
- The shapes of an assembly come in another order in the mesh, the same for each weapon, so weapons still
  blend. Their form, materials and motion groups stay.
- A repeated group of several shapes becomes a repeated row for each.
- The stream has no header. The previews and the game are always built from the same sources.
- **Not measured:** real phones.
