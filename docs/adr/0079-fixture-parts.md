# ADR-0079 — Give map fixtures round pipes, light strips and bevels

Accepted (issue #218). Extends the fixtures of [ADR-0047](0047-decoration-themes.md)
and the structural records of [ADR-0042](0042-structural-records.md).

## Decision

A fixture can use the parts the starting corridor is made of.
[assets/maps/README.md](../../assets/maps/README.md#fixtures) documents the fields.

- **Materials:** `strip` is the glowing strip (layer 7) and `pipe` the pipe paint
  (layer 3). `steel` is gone: it was the breach door's slab (layer 8), where
  `room.frag` draws the door's cracks. `trim` is the same steel without them, and
  the `pipe` and `support` fixtures now use it.
- **Bevels:** a box takes `bevel`, 2 or 4 cm on its vertical edges. It uses the two
  flag bits `cuboid` already had.
- **Pipes:** a fixture takes up to 8 `pipes` along its Y. Each becomes a `PIPE`
  record, the box around the pipe. `src/world.rs` sweeps it with the same code as the
  corridor's pipes: 10 sides, open ends, 60 vertices.

Defaults:

- A pipe is checked as the box around it, so the doorway and overlap rules apply.
- `solid` covers pipes too: a solid pipe blocks as that box.
- A pipe's length can be `"span"`, like a box's.
- `lamp` is not a pipe material, because only its underside glows. A light fixture
  needs a box, which carries its diffuser.

Pipes along Z, elbows, collars and end caps are left out.

## Consequences

- `expand()` in `src/structure.rs` still gives the host's counts and the runtime's
  mesh and collision. A test compares them for a fixture with every part in all four
  turns.
- The page compiles the pipe generator only when its records use one.
- Existing maps keep their records, except that `steel` boxes are now `trim`.
