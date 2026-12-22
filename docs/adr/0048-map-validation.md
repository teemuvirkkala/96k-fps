# ADR-0048 — Validate maps on foot at build time

Accepted (issue #155). Checks the room graphs of [ADR-0039](0039-room-graph.md),
read from the sources of [ADR-0043](0043-map-sources.md) and lowered to the
structural records of [ADR-0042](0042-structural-records.md), with the player
limits of [ADR-0037](0037-z-up-movement.md).

## Decision

`src/validate.rs` is host Rust with `std`, included by `rooms.rs`. After
`Catalog::compile` has resolved a map's graph and objects, it walks the world
the runtime would build. It expands the map's parts, its doors and its cargo
with `structure::expand`, the runtime's code, and keeps the solids and supports.
It then searches feet positions on a 10 cm grid as `src/movement.rs` moves the
body: radius 35 cm, body 180 cm and step 30 cm, all from `src/limits.rs`. A
solid between step and head blocks a move. So does a ceiling too low over the
new support, or a missing floor. A drop past the step limit falls. `build.rs`
runs the validator on every map, so a bad map fails `npm run build` and a direct
`cargo build`. Diagnostics are rewritten to the source file and field like
every other map error.

Checks, in order:

1. **Graph.** A connected doorway more than a step above its room's floor needs
   a landing: without one it is a one-way drop. The spawn and exit are not
   secret, and no required room lies only beyond a secret one. Declared routes
   name known, connected rooms, share their first and last room, avoid secrets
   and share no connection or inner room.
2. **Spawn and gates.** The spawn's room centre has room to stand. Doors start
   closed. A door opens once a weapon in hand pierces its armor
   (2, or 3 if reinforced; [ADR-0072](0072-entity-table.md) lets maps state it). A weapon is in hand if it is in the
   map's `loadout` (default: the modes the weapon catalog equips) or lies in a
   room already reached. The
   search repeats until nothing more opens. Each pass is a state in the
   listing. Every room, secrets included, must be reached in the last state.
   Otherwise the validator names the door that stays shut and the weapon that
   would open it, if that weapon lies beyond.
3. **No one-way connections.** From where the spawn's search reached each room,
   every other room is reached on foot.
4. **Leaks and obstructions.** Each connection is closed in turn by a thin
   solid across its first doorway. On foot, each remaining part of the graph
   must reach exactly its own rooms. Reaching more is a leak, an implied
   connection through a wall or floor. The leak is reported at the first point
   outside the part's rooms and connectors. Reaching fewer is an obstruction.
5. **Routes.** Each branch of a declared route is walked from its first room to
   its last and back, with every other branch closed.

An obstruction is explained by sampling the feet along the room centre, both
doorways and the next room's centre. The first stretch without a floor within a
step of the expected height, or with less than body height above it, is
reported:

```text
assets/maps/freight.json: routes[0].branches[1]: route `loop` branch 1 (fork → a → b → join)
fails with the other branches closed: `a` → `b` (a.n → b.s) is blocked: clearance 0 cm,
needs 180 cm, from (-1800,1160,400) to (-1800,1240,400)
```

Positions are feet positions, so a 20 cm blocker shows as 80 cm, widened by
the body's radius on each side.

### Sources

Version 1 gains optional fields (the version stays 1; older files are valid):

| Field | Meaning |
|---|---|
| map `loadout` | Weapon mode IDs held at the spawn. Default: the catalog's `base` and `equipped` modes. |
| map `routes` | `[{"id", "branches": [[room, …], …]}]`, independent routes |
| room `secret` | An optional detour, not needed for the exit or a route |
| object `{"kind":"weapon","weapon","room","at"}` | A mode pickup |

The weapon compiler writes `weapons.txt` beside its other outputs: each mode's
ID, its best piercing (charged shots included) and whether the game equips it.
It lists every catalog mode, so a map can place one the game does not equip.
The build hands it to the map catalog. A weapon pickup's object record keeps
the mode's catalog index in the last word.

### Movement in the compiled simulation

The development feature `map-walk` builds a wasm that includes each map's
lowered parts, written by `build.rs` as `<id>.parts`. Its `map_load` export
replaces the level's collision with them. `test/map-walk.test.mjs` then drives
`frame` with the forward key and yaw, as the browser does. It walks both freight
routes and the overpass in both directions and checks the feet halfway up each
flight of stairs and each ramp. Under and over the deck, the feet stay on their
own floor.

## Fixtures

| Mutation of `freight` | Result |
|---|---|
| Close `fork.n` | Reached through `fork`, `a`, `b`, `join` at up to 400 cm |
| Close `fork.w` | Reached through `fork`, `cargo`, `join`, all at Z=0 |
| Close both | The exit is unreachable |
| 19 steps instead of 20 | `fork.w → a.e: expected +400 cm, got +380 from 19 steps of 20 cm` |
| Ramp rise +400 | `b.e → join.w: a ramp rising +400 cm from Z=400 ends at Z=800, but join.w is at Z=0` |
| Blocker across the upper tunnel | The route's branch 1 fails at `a.n → b.s`, though the graph connects |
| Beam 150 cm over bend A's floor | `clearance 150 cm, needs 180 cm` from the stairs' head into the room |
| Openings 170 cm tall | `opening clearance 170 cm is below the 180 cm body height` |
| Template inheritance cycle | Rejected with the chain. The travel loop stays valid. |
| Reinforced doors on both routes, launcher beyond | The door stays shut, and the launcher lies beyond it in `cargo` |
| Launcher at the spawn instead | State 0 reaches `fork`; state 1 breaches both doors and reaches every room |
| A 100 cm sill under bend A's east doorway | A one-way drop with no landing |
| Crate on the spawn | The spawn is obstructed |
| Overpass deck without railings | With the stairs closed, the lower path is reached from the deck |

The `overpass` crosses its two decks and passes with no transfer. The `depot`
starts with Splitrail and Longrail, picks up the launcher in its upper bend and
then breaches its reinforced vault door. Its listing shows both states.

## Consequences

- Nothing reaches the page. The packed size changes only with the version
  string.
- The build script is now compiled with `opt-level = 2`
  (`[profile.release.build-override]`). Unoptimised, the few dozen grid
  searches per map took 2.6 s on every build; optimised, the whole script runs
  in under 0.5 s. The wasm is unaffected.
- The grid is 10 cm. A passage narrower than the body plus 10 cm may be
  reported as blocked. Openings are at least 70 cm wide; the shipped ones are
  300 cm.
- Cargo blocks as if it could not be destroyed, so no route depends on
  breaking a box.
- No operator declares an intentional drop yet; the operators of ADR-0046 add
  none. A drop is reported as one-way until one can declare it.
- The connected terminal is now loaded from `assets/maps/terminal.json`
  (#156), since [ADR-0078](0078-level-map-file.md) from `assets/maps/level.json`. Its breach door stays covered by `test/breach.test.mjs` and
  `test/connected.test.mjs`, before and after it breaks.

## Build performance (#190)

The host validator reuses dense generation-stamped visited slots by grid
column, with a separate height lookup for stacked surfaces. Parent steps are
saved only when a path is needed; a failed leak check repeats its search with
parents to keep the same deterministic diagnostic. The last gate search records
every legal directed edge. A reverse traversal from the exact spawn node
proves that each selected room position can return to it. When that proof
fails, the original per-room searches still run, including their obstruction
diagnostics. Static solids, supports and their column index are built once;
door and connector plug geometry is indexed as an overlay for each state.

Successful map outputs are cached under `OUT_DIR/map-cache-v1`. Each entry is
keyed by its map source, shared map inputs, weapon table, host Rust sources,
compiler and relevant Cargo settings. Build script rerun tracking still covers
the source inputs. Every build loads and checks the catalog first. A hit
regenerates all five outputs for that map. The connected terminal is resolved
on a cache hit to supply its parts to level generation, while its successful
walking check is reused. A missing, corrupt or old entry is compiled again.
Failed validations are never saved. Set `MAP_CACHE=0` to disable reuse
or `MAP_BENCH=1` for phase timings, search counts and cache hit reports in
`cargo build -vv`. Both settings are host only. See
[the measurements](../bench/map-validation.md) for reproduction and results.
