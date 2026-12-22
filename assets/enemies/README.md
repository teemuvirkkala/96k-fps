# Enemies

One JSON file per enemy, named after its `id`. Maps place it with the object kind
[`enemy`](../maps/README.md#objects-and-seeds). Lengths are in centimetres, times in milliseconds
and multiples of 25. The build checks every field and names the file and field that is wrong.
Why it works this way is in [ADR-0088](../../docs/adr/0088-simulated-enemies.md).

| Field | Meaning |
|---|---|
| `size` | Width, length and height of the box that shots, walls and crates meet |
| `hp`, `armor` | Hit points, and the piercing a shot needs to do damage |
| `sensor` | A second box: `at` is the middle of its base, right, ahead and up of the body's. It must stand partly out of the body. A hit on it counts as a head hit against its own `armor` |
| `warning` | How many `pulses`, and the time from one to the next (`every`). The last one locks the heading, and the charge starts one step later |
| `attack` | `damage` per charge, `speed` in cm/s and `reach`, the longest charge |
| `recover` | How long it stands still after a charge |
| `forget` | How long it looks for a player it no longer sees |

The model, springs and grip are constants in `src/enemy.rs`. After a change, `npm test` replays the
fight in `test/replay.test.mjs`, and `npm run shot -- --crawler` shows each state.
