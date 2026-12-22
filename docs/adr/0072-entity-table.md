# ADR-0072: Keep crates, lamps, doors and pickups in one entity table

**Status:** Accepted (#232). Replaces how [ADR-0038](0038-shot-damage.md) stores hit points and
armor; its damage rule stays.

## Context

Crates, lamps and the two doors were numbered mesh ranges with one bit each in a `u32`, and
their hit points and armor followed from the number. Door damage and the lift's height lived in
the frame output for the renderer, and rules read them back. The speed boost was a constant and a
flag, so a map had exactly one, and its cargo could not break.

## Decision

- **One plain array.** The host writes `ENTITIES: [Spawn; N]` into `rooms.rs`. `init` copies it
  into `[Entity; 64]`, the only game state these things have. There are no generic components and
  no allocation. `src/entity.rs` holds the types and defaults and is compiled on both sides, like
  `src/structure.rs`.

| Field | Meaning |
|---|---|
| `kind` | Cargo, lamp, lift, slab (the bay door) or boost |
| `hp`, `armor` | Current hit points and armor rating |
| `at` | Position in gameplay coordinates |
| `on` | The entity it stands on, which takes this one with it |
| `state` | 1 for a dark lamp or a collected boost |

- **The host states every hit point and armor rating**, and the runtime derives neither.

| Kind | Hit points | Armor |
|---|---:|---:|
| Cargo, lamp | 100 | 2 |
| Lift, bay door | 300 | 2 |
| Reinforced door | 300 | 3 |
| Boost | Takes no damage | None (255, more than any shot pierces) |

- **The index is the target ID** of the entity's triangles. The order is chain cargo, lamps, lift,
  slab, then the terminal map's crates and boosts. A crate comes directly before everything that
  stands on it, so a stack is one run of entities and one range of triangles for the dissolve.
- **Maps say what breaks.** Cargo takes `"breakable": true` with optional `hp` (1–1000) and
  `armor` (0–15), and stays static without it. A door takes `armor` in place of `reinforced`, the
  short form of armor 3. The validator reads the same compiled value as the game.
- **The build rejects** values out of range, `armor` next to `reinforced`, `hp` or `armor` on
  static cargo, breakable cargo that no weapon in reach pierces, and cargo on top of a breakable
  crate unless it is breakable too and fits on it. A pickup in reach counts as a weapon, as it does
  for doors.
- **The frame output is only written.** Rays take the lift's height from the door itself.

## Consequences

- A map can hold several boosts and breakable crates. Boosts share one timer: another one starts
  its 20 s again.
- A new kind, such as an enemy, must state its hit points and armor. Moving entities still need a
  way to be drawn (#215).
- The page still takes no doors or weapon pickups from a map. The frame and the shader have two
  door damage slots.
- `<id>.objects` files are version 2: hit points, armor and mode replace the shared last word.
- A test overwrites the frame output after every call and compares the game with an untouched one.
  100,000 frames of random play gave the same frame output, mesh, contact map and probes as
  0.38.4-alpha.
- The page grows by 309 bytes. Starting the boost loops after the doors saved only 25 more and would
  tie the rules to the table's order.
