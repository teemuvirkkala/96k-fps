# ADR-0082 — Let a room template be a vault

Accepted (issue #222); frame time not measured on a real phone. Extends the records of
[ADR-0042](0042-structural-records.md), the operators of
[ADR-0046](0046-structural-operators.md) and the checks of
[ADR-0048](0048-map-validation.md).

## Decision

A template takes an optional `shell`: the starting corridor's sloped lower walls, upright
walls and arch over the deck of its `size`.
[assets/maps/README.md](../../assets/maps/README.md#vaults) documents the fields. Rooms
without one compile to the same records as before.

- **Record.** The shell is one `VAULT` record along the room's Y. `src/world.rs` sweeps it
  with the corridor's own profile, so the two cannot drift apart. The deck and the two end
  walls are the box and wall records every room has. The end walls are as wide as the
  flared sides and as high as the crown.
- **Collision.** One upright box stands at each edge of the deck, as in the corridor. The
  body never touches the curve.
- **Page.** The page compiles the generator only when its records use one.

Defaults:

- The vault runs along the room's Y and turns with it. Only its two flat ends take
  connected ports. A connected port, or the map's entry, in a curved side is an error.
- The clear volume stays the box over the deck. Other rooms keep clear of that box widened
  by `flare` on each side.
- Lights and probes ignore the shape and take that widened box. With the deck's box alone
  the page would cut each lamp off 10 cm past the deck and leave the walls black.
- The arch must clear a doorway's top corners, and the body at the deck's edge. The build
  names the port or `shell.spring` if it does not.
- A detail is tested where its inner face is, the one nearest the centre line: it must end
  below the arch there. Further out it may run into the arch, as a rib or a beam should. A
  `"span"` in Z ends there. Cargo stands free, so all of it must be under the arch.
- `fill` still takes the deck's edge as the wall.

Ribs that curve with the arch, vaulted corridors and building the starting corridor from a
recipe are left out.

## Measurements

The template of #222, [vault-hall.json](../../assets/maps/rooms/vault-hall.json), is
10 × 12 m and 6.2 m high.

- Its shell has 186 vertices and 2 solids. The ceiling and side walls it replaces had 90
  vertices and 3 solids.
- The page grows by 34 bytes, all of it Wasm code. The likely cause is that the corridor's
  profile now takes its size as arguments. In a throwaway copy whose cargo hall was this
  vault, the page grew by another 316.

## Consequences

- No shipped map has a vault yet, and the generated content is byte for byte the same.
- A theme's lamp that hangs off the centre line under a flat ceiling is too high for a
  vault. `echo-hall` needs its two lamps 20 cm lower there.
- A vault's own light strips run a metre behind the ones a theme puts on the deck's edge.
  Use one or the other.
