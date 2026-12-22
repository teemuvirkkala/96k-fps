# ADR 0032 – Freight terminal

The layout below is superseded by [ADR-0050](0050-freight-terminal-map.md): the
terminal is now a map recipe with a separate tunnel 4 m up. `src/connected.rs` and
`CONNECTED=0` are gone since [ADR-0076](0076-level-map-file.md).

The default connected level continues beyond the first cargo bay into an 18 m
long, 20 m wide freight hall. A partition creates a maintenance route that
rejoins the main floor at both ends. Both routes lead to a 7 m cargo vault.
A recessed store off the maintenance route contains a
single green speed boost: walk into it for 20 seconds of 50% faster movement.
It disappears when collected and returns when a new game starts.

The terminal is attached to the far face of the last connected run. Its width
and lengths live in `src/connected.rs`; `rooms.rs` validates the dimensions,
entrance bay and layout range before emitting constants. The assembly currently
has a fixed partition, storage recess, lights and cargo placement relative to
those bounds. It is not yet a general graph of arbitrary rooms and doors.
Collision capacity reserves space for the terminal, and the original level
(`CONNECTED=0`) retains its original shell and movement bounds.

The terminal uses the existing corridor bounce probes with a small ambient
fill; the new ceiling panels do not add shadow-map lights. The ground cargo is
static. These choices keep the additional route small and avoid adding shadow
layers to mobile rendering. `test/terminal.test.mjs` walks the packed game
through both routes, checks the partition and collects the boost. Run
`npm run map` for an annotated overhead view or `npm run shot -- --connected`
for fixed terminal and store views (both need Playwright and Chromium).
