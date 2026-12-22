# ADR-0081 — Dress every terminal room in the starting room's style

Accepted (issue #221); not measured on a real phone. Uses
[ADR-0076](0076-fill-walls-by-room-size.md), [ADR-0079](0079-fixture-parts.md) and
[ADR-0080](0080-theme-inheritance.md).

## Decision

A map can name a **default theme**. The nearest theme wins: the room or corridor, the
room's template, then the map. The default covers enclosed rooms and corridors.
Platforms, stairs, ramps, bridges and catwalks ignore it.

The terminal has six themes. `echo-base` holds the structure every room shares: a cyan
lamp, ribs, beams, light strips and two pipes along each side.

| Theme | Adds | Used by |
|---|---|---|
| `echo-cargo` | Orange-red lamp | The level's default: main corridors |
| `echo-hall` | A cyan and an orange-red lamp on opposite sides | `cargo` |
| `echo-vault` | An orange-red lamp and a cyan one behind it | `vault` |
| `echo-service` | Blue-teal strip light | `a`, `b`, `node`, `store`, both upper corridors |
| `echo-junction` | Small lamps over the doorways: blue west, orange-red north and south | `fork`, `join` |

The **light matches the starting corridor's**, not only the parts. The first version was
brighter, greyer and flooded with one colour per room, for two reasons:

- **Bounce light.** The terminal returned 13% of every channel and rested on a near-grey
  glow. The corridor's baked probes, fitted against their direct light, return 1.2% of
  red, 4.9% of green and 4.0% of blue over a teal glow from the light strips. The
  terminal now uses those numbers in place of the ones in
  [ADR-0064](0064-one-light-table.md).
- **Lamp power.** A small room had several times the corridor's power per floor area. Its
  lamps now have 30 to 80% of a standard panel, and the 6 m high hall's 120 and 170%.

Cyan and teal light every room, as in the corridor, and the route's colour is an accent:
orange-red on the main route, blue on the upper one.

| View, 0-255 | Mean red, green, blue | Median | Brightest tenth |
|---|---|---:|---:|
| Corridor | 12, 29, 30 | 20 | 43 |
| `fork`, first version | 32, 40, 42 | 33 | 67 |
| `fork` | 13, 27, 27 | 21 | 38 |
| `cargo` | 15, 27, 27 | 20 | 39 |
| `vault` | 18, 23, 21 | 18 | 29 |
| Upper tunnel | 7, 28, 36 | 21 | 36 |

Defaults:

- In a small room the lamp takes the centre of the ceiling, and `skip` drops the beam
  that would cross it.
- The doorway lamps have 30% of a panel's power, reach 3 m and cast no shadows. More reach
  would light the corridors behind them and pass six lights in a room.
- A pipe takes `"caps": true` to close its ends, for 48 more vertices. `pipe-run` sets
  it: its pipes stop short of each doorway, where an open end showed the missing inside
  of the pipe. Pipes stay open by default, as in ADR-0079.

## Consequences

- The runtime holds 256 solids (was 208) and a map 24 lights (was 16). The level uses 224
  solids and 23 map lights, 20 of them in the terminal. At most 6 lights and 3 shadow maps reach a room.
- The fork and the join now need all six light slots of
  [ADR-0064](0064-one-light-table.md). Walking in, one light waits for the lamp left
  behind to fade out before it fades in: up to 0.7 s on the main route, and 1.05 s for
  the first upper bend's lamp at the foot of the stairs. Nothing switches abruptly.
- The terminal has 17,064 vertices (was 4,608). Its 60 capped pipes take 6,480 of the
  increase. The scene has 30,204 of 32,768, so the next large room needs a bigger buffer.
- Every vertex is drawn again in each shadow pass. The frame time on a real phone is
  still to be measured.
- The walk report is the same as before: reachable rooms, routes and closed connections.
