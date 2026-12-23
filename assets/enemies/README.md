# Enemies

One JSON file per enemy, named after its `id`. Maps place it with the object kind
[`enemy`](../maps/README.md#objects-and-seeds). Lengths are in centimetres, times in milliseconds
and multiples of 25. The build checks every field and names the file and field that is wrong.
Why it works this way is in [ADR-0090](../../docs/adr/0090-simulated-enemies.md).

| Field | Meaning |
|---|---|
| `size` | Width, length and height of the box that shots, walls and crates meet |
| `hp`, `armor` | Hit points, and the piercing a shot needs to do damage |
| `sensor` | A second box: `at` is the middle of its base, right, ahead and up of the body's. It must stand partly out of the body. A hit on it counts as a head hit against its own `armor` |
| `warning` | How many `pulses`, and the time from one to the next (`every`). The last one locks the heading, and the charge starts one step later |
| `attack` | `damage` per charge, `speed` in cm/s and `reach`, the longest charge |
| `recover` | How long it stands still after a charge |
| `forget` | How long it looks for a player it no longer sees |

## Legs

An enemy with `legs` walks the `route` its map gives it, and does nothing else yet. It takes no
`warning`, `attack`, `recover` or `forget`. [strider.json](strider.json) is one, and
[ADR-0092](../../docs/adr/0092-walkers.md) says how it works.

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

The crawler's model, the springs and the grip are constants in `src/enemy.rs`. A walker's model
follows from its recipe's sizes, in `src/walker.rs`. After a change, `npm test` replays the
fight in `test/replay.test.mjs`, and `npm run shot -- --crawler` shows each state.
`WALKER=1 npm run build` and then `npm run shot -- --walker` show the strider.
