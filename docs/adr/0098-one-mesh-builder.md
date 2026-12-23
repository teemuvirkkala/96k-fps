# ADR-0098: Build weapons and enemies with one mesh builder

**Status:** Step 1 accepted and done, step 3 proposed (#292). Follows
[ADR-0087](0087-one-asset-graph.md). Until a page ships step 3,
[ADR-0033](0033-compiled-weapons.md) and [ADR-0097](0097-enemy-shapes-as-rows.md) stand.

## Context

#292 built three pages with all weapons and the crawler. Bytes are raw / packed:

| Step | Page | Change | Generator | Recipes |
|---|---:|---:|---:|---:|
| Main | 71,658 | 0 | 10,535 / 5,417 | 3,845 / 3,001 |
| 1. One source | 71,658 | 0 | same | same |
| 2. Enemies through WRC1 | 72,050 | +392 | 11,240 / 5,682 | 3,863 / 3,031 |
| 3. Weapons through the enemy builder | 71,567 | −91 | 9,742 / 5,111 | 4,049 / 3,120 |

## Decision

- **Weapons join the enemies' rows** (step 3), because the page shrinks: the rule that #292 set.
- **Weapon rows have names** (step 1). It costs nothing and stands alone.
- **WRC1 and its compiler, `tools/wrc1.mjs`, go.** Host Rust packs all meshes.
- **Measure again before merging,** and keep two formats if the saving is gone.

## Consequences

- The gain is small. Flat weapon rows alone give 61 of the 91 bytes, and sharing gives 30. How the
  compiler inlines one call moved the page by 101.
- Enemies cannot use the weapons' operators yet: those write another vertex format, without
  texture coordinates.
- The weapons' triangles come in another order. Shapes, counts, materials and motion groups
  match.
- Generation takes as long as before in Node.
- **Not measured:** real phones, weapon rows packed by host Rust, checks for bad rows in the shared
  builder, and previews.
