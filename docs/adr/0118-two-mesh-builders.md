# ADR-0118: Keep a mesh builder each for weapons and enemies

**Status:** Accepted (#394). Replaces step 3 of [ADR-0098](0098-one-mesh-builder.md). Step 1 of it,
[ADR-0033](0033-compiled-weapons.md) and [ADR-0097](0097-enemy-shapes-as-rows.md) stand.

## Context

ADR-0098 proposed one builder and asked to measure again before merging. Since then the page has its own
[packer](0117-ship-the-packer.md). On today's game, in bytes of the final page:

| Build | Change |
|---|---:|
| One box shared by both, the best of four forms | +142 |
| Flat weapon rows, nothing shared | −142 |
| Flat weapon rows, and enemies built by the same loop | −158 |

All of them draw the same triangles. [The benchmark](../../bench/geometry/README.md) has the rest.

## Decision

- **Weapons and enemies share no shape code.** A shared box costs more than the enemies' whole hull. A
  shared loop saves 16 bytes, while how the compiler inlines one call moves the page by about 80.
- **WRC1 stays** as the weapons' format.
- **The benchmark stays,** to ask again when the enemies gain shapes that weapons have.

## Consequences

- A change to weapon shapes cannot break an enemy, nor the other way round.
- Flat weapon rows are a known reserve of about 140 bytes. They share nothing, so they can ship on their
  own. They need new checks, previews and lists of parts, which is not worth it while the budget has room.
- **Not measured:** real phones.
