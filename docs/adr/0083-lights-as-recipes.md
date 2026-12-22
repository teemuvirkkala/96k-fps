# ADR-0083 — Author every light as a recipe

Accepted (issue #227). Extends the light table of [ADR-0064](0064-one-light-table.md) and the
fixtures of [ADR-0047](0047-decoration-themes.md).

## Context

The map's lamps came from fixtures and themes. The starting corridor's four and the service bay's
one were an array in `src/lamps.rs`, and the failing tube was "light 3" in the frame loop.
When the issue was written the three rooms after the bay copied the bay's lamp too. Since
[ADR-0078](0078-level-map-file.md) the `lamp` fixture lights them.

## Decision

[lights/start.json](../../assets/maps/lights/start.json) lists the five.
[assets/maps/README.md](../../assets/maps/README.md#lights-of-the-first-rooms) documents the fields.

- **One parser** reads the `light` object here and in fixtures.
- **Order is fixed:** the corridor's four, then the bay's. The corridor's mesh and bounce bake
  use lights 0 to 3 by index. The issue's `chain` entry is gone, since those rooms are in the map.
- **Meshes follow the light** in X and Y, now in the bay as well. Their heights are constants, so
  any Z but 438 is an error.
- **One colour unit.** `Light::colour` counts in 1/40800. A step of `rgb` is 160 units and a step
  of `tint` 51, so both are exact, and dividing gives the same `f32` as the author's number.
- **`flicker`** marks the failing tube. Its timing stays in Rust. It is refused outside the
  corridor, because no other bounce light follows live power.
- `.decor` records carry the new unit and are version 3. Listings print `rgb` or `tint`, whichever
  states the colour in whole steps.

The file goes away when the corridor and the bay move into the map (ADR-0078, steps 2 and 3).

## Consequences

- The lights, their glow, the mesh and the corridor's probes are bit for bit the same. The
  terminal's probes multiply by the colour in another order, which moves 194 of 4,000 values by at
  most 4e-9.
- The colours are no longer stored twice. The page shrinks by 43 bytes to 64,072.
