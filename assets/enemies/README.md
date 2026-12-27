# Enemies

One JSON file per enemy, named after its `id`. Maps place it with the object kind
[`enemy`](../maps/README.md#objects-and-seeds). Lengths are in centimetres, times in milliseconds
and multiples of 25. The build checks every field and names the file and field that is wrong.
Why it works this way is in [ADR-0090](../../docs/adr/0090-simulated-enemies.md) and
[ADR-0097](../../docs/adr/0097-enemy-shapes-as-rows.md).

| Field | Meaning |
|---|---|
| `size` | Width, length and height of the box that shots, walls and crates meet |
| `hp`, `armor` | Hit points, and the piercing a shot needs to do damage |
| `sensor` | A second box: `at` is the middle of its base, right, ahead and up of the body's. It must stand partly out of the body. A hit on it counts as a head hit against its own `armor` |
| `warning` | How many `pulses`, and the time from one to the next (`every`). The last one locks the heading, and the charge starts one step later |
| `attack` | `damage` per charge, `speed` in cm/s and `reach`, the longest charge |
| `recover` | How long it stands still after a charge |
| `forget` | How long it looks for a player it no longer sees |
| `body` | How it drives: `grip` is the most it speeds up or brakes in cm/s², and `turn` the fastest it turns in degrees a second. `bounce` is the share of its speed that a collision gives back and `scrape` the friction along a wall, both in percent. `push` is the speed in cm/s that a bolt of 1 damage gives it, which grows with the root of the damage |

## Shapes, parts and poses

An enemy without legs also says what it looks like. [crawler.json](crawler.json) is the example.
Lengths are right, ahead and up, in whole centimetres from -127 to 127.

`parts` are the rigid pieces that move, 1 to 8:

| Field | Meaning |
|---|---|
| `id` | The name that shapes use |
| `moves` | What turns it about its joint: `fixed`, `lamp`, `arm` or `spin` (the blade) |
| `at` | Its joint, from the origin of the part it is on. A `fixed` part may leave it out |
| `on` | An earlier part that carries it. Without this it is on the body |
| `detail` | How much of the rooms' scuffs and stains it keeps ([below](#surface-detail)). Without this it keeps all |

`shapes` are measured from the joint of their `part`:

| Field | Meaning |
|---|---|
| `op` | `hull`, a block between two level rectangles, `drum`, a cylinder across, or `mesh`, one of the [meshes](../meshes/README.md) |
| `part`, `material` | Its part, and `dark-metal`, `pipe`, `cargo-container` or `lens`, which glows as the pose says. A mesh has its own materials |
| `bottom`, `top` | Of a hull: `[x0, x1, y0, y1, z]` of each rectangle |
| `across`, `at`, `radius` | Of a drum: `[x0, x1]`, and `[y, z]` of its axis. Its ends are `dark-metal` |
| `mesh`, `at` | Of a mesh: its ID, and where its origin goes. Without `at` that is the joint |
| `mirror` | `true` adds its mirror image on the left |
| `repeat` | 2 to 12 copies, evenly around the part's joint, such as a blade's teeth |

The first mesh in an enemy of the game costs far more bytes than the next ones
([ADR-0099](../../docs/adr/0099-sculpted-meshes.md)). A hull with vertical sides, within 63 cm of its joint, may have half centimetres.

`poses` has every state: `repair`, `search`, `warning`, `charge`, `recover` and `dead`. Each gives the
angles of the `lamp` and the `arm` in degrees up, the `blade`'s turns per minute, and the lens's
`glow` and how `red` it is in percent. Springs carry the parts from one pose to the next.

Shots and sight use only `size` and `sensor`, never the shapes. The states themselves are code.

## Surface detail

Every surface of a room has fine scuffs and stains from one detail map, and so do the parts of an enemy.
A part may keep only some of them, such as a clean lamp on a worn body:

```json
{"id": "lamp", "moves": "lamp", "at": [0, 58, 55], "detail": {"source": "room-detail", "strength": 35}}
```

- `source` is the map's name. `room-detail` is the only one, and the build refuses others.
- `strength` is a whole percent from 0, which is clean, to 100, the same as leaving `detail` out.
- The brushed streaks and scratches of `dark-metal` and `pipe` are not in the map, so they stay at 0. The
  lens has no detail at any strength.
- The marks are fixed to the part, so they turn with it.
- It adds no texture and no texture read. Rust sends the strength with the part's glow, and
  [tools/detail.mjs](../../tools/detail.mjs) adds the code that takes it apart only if an enemy of the level
  asks for less than 100. The crawler does not, so the page has none of it. `measure_cost` says what a
  first use costs.
- `preview_enemy` checks it but draws each material in one flat colour. To see it, save the recipe and
  use `view_level` near the enemy, with `revision` for the picture before.

A walker's model follows from its sizes, so it takes no `detail`.

## Legs

An enemy with `legs` walks the `route` its map gives it, and does nothing else yet. It takes no
`warning`, `attack`, `recover` or `forget`, and no `parts`, `shapes` or `poses`: its model follows from
its sizes, in `src/applications/game/walker.rs`. [strider.json](strider.json) is one, and
[ADR-0093](../../docs/adr/0093-walkers.md) says how it works.

| Field | Meaning |
|---|---|
| `legs` | 2 to 8 legs |
| `legs[].hip` | Right, ahead and up of the middle of the body's base |
| `legs[].upper`, `legs[].lower` | Lengths of the two limbs. The lower one ends 5 cm above the ground |
| `legs[].group` | 0 to 3. Legs of one group step together, and the other groups stand meanwhile |
| `step.speed` | Walking speed in cm/s |
| `step.trigger` | How far a foot may be from below its hip before it steps |
| `step.height`, `step.ms` | How high and how long it steps |

The build refuses legs too short for their steps on a level floor, and steps too slow for the speed.
Leave some length to spare for stairs.

`preview_enemy` shows a recipe in any state before it is saved
([Preview recipes with Claude](../../docs/wasm-preview.md#preview-recipes-with-claude)).
The springs are constants in `src/applications/game/enemy.rs`. After a change, `npm test` replays the
fight in `test/replay.test.mjs`, and `npm run shot -- --crawler` shows each state.
`WALKER=1 npm run build` and then `npm run shot -- --walker` show the strider.
