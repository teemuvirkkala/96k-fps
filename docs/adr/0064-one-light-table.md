# ADR-0064: Light every room from one table of authored lights

## Status

Accepted (#217). Extends [ADR-0047](0047-decoration-themes.md), whose map
lights now reach the page, and replaces the terminal lighting of
[ADR-0050](0050-freight-terminal-map.md). Extends
[ADR-0006](0006-shadow-maps.md) and [ADR-0007](0007-shadow-maps-on-demand.md)
with shadow layers that change owner, and keeps the corridor's bounce bake of
[ADR-0061](0061-live-bounce-light.md) as it is.

## Context

The map compiler already worked out every light of the freight terminal: its
place, colour, power, radius, shadow flag and the rooms it reaches. The page
used none of it. It shaded eight fixed lights, all in the corridor, the bay and
the chain, and gave the terminal a constant teal ambient. Its lamps glowed
white and lit nothing.

## Decision

### One table

`src/lamps.rs` runs in the build. It joins the corridor's four panels, the
bay's, the chain's and the attached map's lights into one table, `LIGHTS`, with
the rooms and connectors ("hosts") they reach. The page has 19 lights and 21
hosts. The first eight are the breakable ones; their colours, places and powers
are unchanged.

### Six slots a frame, picked by Rust

A frame shades six lights, the most the compiler lets reach one host.
`Lighting::select` picks them:

1. every light that reaches the player's host;
2. then lights that reach a host within two doorways, ranked by power over
   squared distance. One more than 4 m behind the player counts a tenth.

A light fades in and out over 0.4 s as it takes and leaves a slot, so a doorway
never switches one on or off. A held slot scores 1.5 times, so two close scores
do not trade it. The fades are skipped on the first frame of a game.

JS and GLSL do not decide which light is on: the frame carries the six rows,
each with its light's index, shadow flag and broken flag.

### Lights stay in their rooms

Coverage is per host, but a pixel does not know its host. The build therefore
gives each light up to two boxes that hold all the hosts it reaches and no
other host within its radius. A box stops hard inside a wall and fades over 1 m
past an open doorway. The shader takes the larger of the two boxes. A light on
the lower floor never lights the tunnel above it, or the reverse.

### One shadow layer per slot

Each slot owns a 1024 x 1024 layer, drawn when the slot takes another light and
when a door or a crate changes. The old page had eight layers. The map limit of
four shadow-casting lights per host stays, but the corridor itself needs five
(four panels and the bay's), so four layers would drop a shadow that ships
today.

### Lamps glow in their own colour

A diffuser's vertices carry `16 + light` as their material. `room.vert` looks
up that light's colour and live power, so a lamp on the wall and the light it
casts agree, also when it flickers or breaks.

### Bounce light

The terminal's bounce comes from the probe planes of ADR-0047, one per floor,
baked at load from the map's own lights: 20 x 25 probes on 2 floors, times 0.13
for what the surfaces return, plus a small constant for the light left after
many bounces. Probes in walls take the value beside them. `light.glsl` blends
the floors over the last metre below the upper one, and blends from the
corridor's probes over 4 m past the terminal's entry.

The boxes and these probes sit in `light.glsl`, so the weapon takes them too
([ADR-0063](0063-weapon-in-the-room-pass.md)).

These probes ignore walls inside a host and do not follow a broken lamp. No
terminal lamp can break yet.

## Consequences

- The corridor looks as it did. Its probes, textures and contact map are byte
  for byte the same; the mesh differs only in the material index of 114
  diffuser vertices. `GOLDEN` is updated and now covers the terminal's probes.
- A light more than two doorways away is dark, although its lamp still glows.
  The corridor seen from the first chain room, with the doors open, is lit only
  by the lights that fit the six slots.
- A shot lamp in the corridor is still the only kind that breaks.
- Shadow maps take 24 MiB, down from 32. A doorway can redraw one or two layers
  in a frame. The fragment loop runs six times instead of eight but tests up to
  two boxes per light. In software rendering, which is noisy, a corridor
  frame took about 10% longer; frame time on a phone is not measured yet.
- The page grows by 3,233 bytes to 56,012 (57.0% of the budget).
- A theme or a map file is now enough to relight a room. The remaining rooms
  can follow the starting room's look without code (#218 to #224).

## Tests

- `src/lamps.rs`, `src/lighting.rs`: the boxes hold every host a light reaches
  and nothing further than a metre outside; the slots fade over the walk to the
  vault and back; the bounce light takes each floor's colour.
- `rooms.rs`: the light table is the same for the map turned four ways.
- `test/lights.test.mjs`: the packed page, walked through every terminal room,
  shades the expected lights, changes no light by more than a fade step, and
  darkens only the lamp that is shot.
