# ADR-0078: Author the level as one map file, moved over in steps

**Status:** Accepted (#234). This describes step 1.
[ADR-0085](0085-level-from-map-recipes.md) did steps 2 to 5 and removed `entry` and `attach()`.
Not checked on a real phone.

## Context

The level came from three places: hand-written calls for the corridor and service bay, `Run`
records in `src/connected.rs` for the two passages and the first bay, and a map recipe for the
terminal. The build walks only map recipes on foot, so its checks skipped the first half of the
level. Changing a passage meant editing Rust.

## Decision

**[assets/maps/level.json](../../assets/maps/level.json) is the level.** The hand-written part shrinks
one step at a time until the file holds all of it. The page works after every step.

| Step | What moves | Needs |
|---|---|---|
| 1, done | Passages and first bay. The terminal becomes an [assembly](../../assets/maps/assemblies/terminal.json) in the level | |
| 2 | Service bay and lift | |
| 3 | Corridor | #218, #222, #227 |
| 4 | Bounds of the probe grid and contact map, from the host | 3 |
| 5 | Delete the hand-written builders, `Section`, `Placements` and `attach()` | 4 |

The map's origin is the corridor's, so its coordinates are the page's gameplay coordinates. Until
step 3 the map starts at its `entry`, where `attach()` in `rooms.rs` joins it to the service bay's
far doorway. `attach()` still adds that doorway's wall and the status lamp over the bay door.

### Fields the first rooms needed

| Field | Meaning |
|---|---|
| Port `wall`: `"wall"` or `"trim"` | Material of the wall around a connected doorway. Two joined ports must agree |
| Template `probes` (default true) | Whether its rooms take bounce probes of their own. The passages and first bay keep the corridor's |
| Light `breakable` (default false) | A shot can break the lamp |
| Door `hp` (1–300, default 300) | The bay door starts at 200 |
| Cargo `bevel`: 0 or 2 | Chamfers the crate's vertical edges, in centimetres |

The decor records are version 2: a light's shadow word now holds flags, 1 for shadows and 2 for
breakable.

The shader changes from the corridor's bounce light to the map's probes across one plane. So every
room without probes must lie before every room that has them. The build checks this.

### Entity order

Fixed cargo, the map's breakable cargo, the breakable lamps, the lift, the map's door, then boosts.
This is the order the page had, so the entity table is unchanged. The page draws exactly one map
door and refuses weapon pickups. The build names the object.

### Test map

[breach.json](../../assets/maps/breach.json) holds the same first rooms behind a fresh reinforced
door, without the terminal. `BREACH=1` builds the page with it. `CONNECTED=0` is gone: one map file
replaces the choice.

### Proposed for step 2, not used

The lift is a door that moves instead of breaking open. A door object could take a `motion`:

```json
{"id":"lift","kind":"door","port":"service-bay.s","motion":"lift"}
```

The on-foot check would treat it as open, since anyone can raise it.

## Consequences

- The build now walks the passages, the bay door and the first bay on foot, with the terminal.
- Entities, light positions and clip boxes are the same as before. The terminal's views are the
  same but for faint light at its joins.
- Small differences in the picture:
  - The doorway walls around the passages and first bay are 20 cm thick instead of 40. The first
    bay is 10 cm longer inside at each end, and the bay door sits flush in its frame.
  - The three lamps' tint is rounded to 8 bits per channel.
- Side walls used to run 10 cm past a shared doorway into a wider room. They now stop at the
  doorway's plane, in every map.
- The mesh grows from 17,424 to 17,748 vertices (1.9%), because map rooms have closed slabs.
- Those slabs also take 13 more solids. The runtime now holds 208 instead of 192, which keeps the
  room for decoration that the terminal had.
- The page grows by 89 bytes to 61,488.
- The breach map needs the launcher. It names its `loadout`, so a catalog that does not equip the
  launcher still builds.
