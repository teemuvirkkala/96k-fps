# ADR-0050 — Build the freight terminal from a map recipe

Accepted (issue #156). Supersedes the fixed partition of
[ADR-0032](0032-freight-terminal.md). Uses the map sources of
[ADR-0043](0043-map-sources.md), the structural records of
[ADR-0042](0042-structural-records.md), the themes of
[ADR-0047](0047-decoration-themes.md) and the validation of
[ADR-0048](0048-map-validation.md). Since [ADR-0078](0078-level-map-file.md) the terminal is an
assembly of the level's map, `attach` joins that map to the service bay instead, and
`CONNECTED=0` and `TERMINAL` are gone. The runtime holds 208 solids.

## Decision

The terminal past the cargo bay is [assets/maps/assemblies/terminal.json](../../assets/maps/assemblies/terminal.json),
the five-room loop of #153 with a tunnel node, a secret store and a vault.
`build.rs` compiles and validates it like every catalog map, then
`rooms::generate_with` attaches it to the chain and appends its parts to
`PARTS`. `world.rs` expands them with the chain's. The page has no
terminal-specific walls, partition, bounds or pickup coordinates.

![Plans at Z=0 and Z=4 m and a developed section of both routes](0050-freight-terminal-plan.svg)

Regenerate the figure with `npm run plan`.

| Route | Walkthrough |
|---|---|
| Main | Fork, 3 m corridor, 10 × 12 m cargo hall (amber floods, supports, crates), 3 m corridor, join, vault |
| Maintenance | West up 20 steps of 20 × 60 cm, bend A at 4 m, north 18 m through an enclosed tunnel (blue strips, pipe) with a node halfway, bend B, east down a 12 m ramp, rejoin at the join |
| Store | A secret room off the tunnel node's west face, 4 m up, with the speed boost on its floor |

The centrelines are 18 m apart at the midpoint. Solid walls separate them,
and the map has no opening between them.

### Entry

A map may name an `entry` port: a floor-level opening that stays open to the
level it attaches to. The room emits no wall on that face, and the host level
supplies the doorway. The graph rejects an entry that is connected, has a sill
or shares its face with a connected opening. Standalone, the validator finds
no floor past it, so it is no leak.

`attach` in `rooms.rs` turns the map so its entry faces −Y and moves the
entry's floor centre onto the last bay's far doorway, at gameplay
Y = −`plan.end`. The entry must have the doorway's width and height (300 ×
370 cm), and its room must fit inside the bay's doorway wall. Cargo becomes
static solid boxes, as validated. The page supports cargo and exactly one
boost in the terminal. A door or weapon pickup fails the build.
[ADR-0072](0072-entity-table.md) adds breakable cargo and any number of boosts.

### Generated constants

| Constant | Use |
|---|---|
| `TERMINAL` | Whether a terminal is attached (`CONNECTED=0` has none) |
| `BOOST` | The boost's base centre in gameplay metres, drawn by `world.rs` and collected by `Player::touches_boost` |
| `TERMINAL_START`, `BAY_END` | The entry's and the vault's far wall's render Z, for the shader's ambient fill and tests |
| `TERMINAL_BOUNDS` | The footprint of the rooms and connectors, for the movement envelope test |

The boost is collected when the feet are within 80 cm of it horizontally and
the body overlaps it in height. A body on another floor never collects it.

### Capacity

The runtime holds 192 solids (was 96) and the graph budget matches. The
level and chain use up to 79, the terminal 115. `rooms.rs` checks the sum
and the 8 supports (the floor plane plus the stairs and ramp).

### Stair and ramp shafts

The lowering capped a stair or ramp shaft only at its ceiling. Over the lower
room the shaft (rise plus clearance) is taller than the room's wall, and the
gap opened onto the void. A drawn cap now closes it. It is out of reach, so it
is not solid. Every map with stairs or ramps gains 48 vertices per connector.

## Consequences

- Packed page: 46,487 → 48,162 B (+1,675 B, version string included). The expansion now compiles the
  stair, ramp, rail and turn generators that the chain alone did not use.
- Until [ADR-0064](0064-one-light-table.md), the terminal kept ADR-0032's lighting: emissive lamps and strips, the
  corridor probes and an ambient fill. Contact darkening is off in the terminal.
- The `CONNECTED=0` build is unchanged in behaviour: no terminal, the bay's end
  wall and sign.
- The diagnostics pose takes an optional feet height (`keys`, in cm), so
  `npm run shot -- --connected` frames the upper tunnel, store and ramp.

## Tests

- **Build.** The validator walks each branch both ways with the other closed and
  checks every connection for leaks and obstructions.
- **Runtime** (`world::terminal`). In the shipped level's own collision, a
  blocker closes one branch while the other is walked both ways to the vault.
  The closed branch fails. From the hall and the tunnel node, walking sideways
  stops at the walls. The boost stands on the store floor.
- **Page** (`test/terminal.test.mjs`). The packed Wasm breaches the bay door,
  walks the main route to the vault and backtracks the maintenance route. It
  checks the feet halfway up the ramp and stairs and stays clear of the hall.
  It collects the boost on its floor, rounds the loop again, waits out the
  boost and resets the game.
- **Rule** (`gameplay::tests`). The boost is not collected from below or above.
