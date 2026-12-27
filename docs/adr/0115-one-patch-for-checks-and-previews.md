# ADR-0115: Give one list of changes to every check and preview

**Status:** Accepted, 2026-12-26 (#365). Amends [ADR-0084](0084-recipe-previews-over-mcp.md) and
[ADR-0112](0112-authoring-modules.md).

## Context

Each preview tried unsaved recipes in its own way, and only maps had a check. So nothing checked a
change to several kinds before it was saved.

## Decision

- **One patch.** `changes` is a list of `add`, `remove` and `replace` whose paths start with the kind,
  as `list_recipes` gives them. The same list goes to `check_recipes`, every preview and `measure_cost`.
- **One tree.** `tools/recipe-tree.mjs` reads `assets/` once for each call and lays the patch on that
  copy, whole or not at all. Checks and previews get the trees before and after it. `baseHashes` are
  compared with those same bytes.
- **`check_recipes` is the one check**, for every kind. It runs the compilers of the build, also for
  what uses a changed recipe, and draws nothing. `check_maps` stays, as a view of the maps alone.
- **A mistake is data**: a code, the path of the field, the change behind it and the compiler's message.
  A recipe with mistakes is an answer. An error means that the tool could not check it.
- **A kind names its compiler** in the descriptor that `discovery()` takes. An entry point gives the
  same descriptors to `checks()` and `serve()`, so a server of materials checks only those.
- **`before` draws both trees** in one frame, so only the change differs.
- **Older arguments stay** as short forms: `source`, `rows`, `meshes` and paths without the kind. A list
  that mixes both forms is refused.

## Consequences

- Compilers still stop where they must, so some mistakes show only after others are fixed.
- Only `measure_cost` says what a change costs in the page.
- The page does not change.
