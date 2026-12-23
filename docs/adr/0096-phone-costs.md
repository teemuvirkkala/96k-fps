# ADR-0096: Keep depth first, and hold the metal finish where it is

**Status:** Accepted, 2026-12-23. Settles the open phone cost of
[ADR-0091](0091-depth-first.md), and amends [ADR-0055](0055-cubic-magnification.md),
[ADR-0073](0073-sharp-metal-finish.md) and [ADR-0086](0086-sharp-rivets-and-seams.md).

## Context

Those decisions were accepted without knowing what they cost on a phone. Two frame tests on a
OnePlus 8T (Adreno 650) now agree ([numbers](../development.md#where-the-time-goes), #290).

## Decision

- **The depth pass stays.** It saves about 6.5 ms per frame.
- **The metal finish and the cubic filter spread no further**, such as to the painted walls or the
  deck, until they are cheaper. Together they take about 12.5 of 31 ms.

## Consequences

- Making the finish and the filter cheaper with the same picture comes next (#293). The test does
  not tell them apart yet.
- In the measured view the finish covers 27% of the room's pixels and the filter none. Their code may
  slow down every pixel, which is a guess.
- Other phone GPUs are not measured.
