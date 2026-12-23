# ADR-0092: Store a scatter as a run once that saves bytes

**Status:** Accepted (#212). No level uses it yet. Amends [ADR-0047](0047-decoration-themes.md),
which stores every copy.

## Decision

- `src/scatter.rs` holds the seeded stream and the expansion. The host places and checks copies
  with it, and Wasm expands with it.
- A **run** is one copy's records, the stream's state, the spread and the number of draws. It
  makes the records the host checked, in the same order.
- **Rejected draws are marked** in 64 bits, instead of searching for a seed without any. The page
  needs no clearance checks, and existing placements stay.
- Copies that a run cannot repeat exactly stay plain records: lights, and boxes that a vault's
  arch shortens.
- `break_even()` in [rooms.rs](../../rooms.rs) decides per level. Below it the page has neither runs
  nor their code.

## Break-even

Runs must save 40 records, plus 3 per scatter: two rooms with 24 copies each. One scatter never
does, as it has at most 32 copies. Page bytes with panels added to the level:

| Scatters × copies | Stored | Runs | Change |
|---|---:|---:|---:|
| 1 × 32 | 71,911 | 72,018 | +107 |
| 2 × 20 | 71,986 | 72,042 | +56 |
| 6 × 8 | 72,092 | 72,165 | +73 |
| 2 × 24 | 72,067 | 72,043 | −24 |
| 2 × 32 | 72,127 | 72,041 | −86 |

## Consequences

- A stored copy costs only about 8 bytes, so runs save little before a level has hundreds.
- A room still holds at most 48 details. The level's vertex buffer has room for about 65 more
  panels, so larger savings need a bigger buffer first.
- Dense rooms are not measured on a phone.
