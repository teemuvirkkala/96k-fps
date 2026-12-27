# Material recipes

Each material is a JSON document with `version` 1: a list of steps that make its colour, gloss,
relief, metalness and emission when the page loads. Edit a file and run `npm run build`, or try
the change first with [Claude's preview tool](../../docs/wasm-preview.md#preview-recipes-with-claude).
`npm run fit` [searches for numbers](../../docs/recipe-fitting.md) that match a target picture.

```json
{"version":1,"id":"light-panel","rows":[
  {"id":"panel","op":"brick","columns":1,"rows":1,"inset":14,"bevel":18},
  {"op":"color","in":"panel","from":[40,42,46],"to":[255,255,255]},
  {"op":"emit","in":"panel"},
  {"id":"half","op":"sb","in":"panel","scale":0,"bias":0.5},
  {"op":"gloss","in":"half"},
  {"op":"normal","in":"panel","strength":12}
]}
```

## Rows

- **A row with an `id` makes a value**, a grey image of one tile. Later rows name it as an input.
  Each `id` is used once in a file and follows the same rules as in [maps](../maps/README.md#units-and-axes).
- **Rows run in order**, and the build does not move them.
- **At most eight values can be live**, from the row that makes them to the last row that uses them.
  If there is a ninth, use a value sooner or make it later.
- **`to` replaces its `in`.** Give the result a new `id` and use that from then on.
- `scale`, `bias` and `roughness` take decimals. The build cuts `scale` to steps of 1/8 and `bias`
  to steps of 1/32. `color` and `paint` take `[r,g,b]` from 0 to 255. Other numbers are whole.
- **`warp` bends a pattern.** The operators without an input (`noise`, `brick` and so on) take
  `"warp":["dx","dy",amount]`: the pattern is read at `x + (dx - 0.5) * amount`, and the same for `y`.
  `dx` and `dy` are earlier values and `amount` is in tiles. The tile still has no seam. Warped noise
  takes seven times as long as plain noise, so a material may warp four octaves of it.
- **`blur` softens a value**, for example the shadow in a recess. All blurs of a material together
  reach at most 4/256 of a tile. The largest maps are made in bands, and that doubles the rows of each.
- Every material needs a `normal`, with `strength` 0 if it is flat.

Grime that streaks, a little out of focus:

```json
{"id":"drift","op":"noise","cells":4,"octaves":2,"seed":11},
{"id":"streak","op":"noise","cells":16,"octaves":3,"seed":12,"warp":["drift","drift",0.1]},
{"id":"soft","op":"blur","in":"streak","radius":3}
```

## Fragments

A fragment in [fragments/](fragments/) holds rows that several materials use. This one makes plates, as
many side by side as the material asks for:

```json
{
  "version": 1,
  "id": "plate-pair",
  "parameters": { "columns": "integer", "wear": "value" },
  "exports": ["face"],
  "rows": [
    { "id": "face", "op": "brick", "columns": "$columns", "rows": 1, "inset": 2, "bevel": 1 },
    { "id": "worn", "op": "mul", "a": "face", "b": "$wear" },
    { "op": "color", "in": "worn", "from": [84, 98, 116], "to": [132, 148, 166] }
  ]
}
```

A row with `use` puts them in a material:

```json
{ "id": "grain", "op": "noise", "cells": 8, "octaves": 4, "seed": 1 },
{ "use": "plate-pair", "args": { "columns": 2, "wear": "grain" } },
{ "op": "normal", "in": "face", "strength": 10 }
```

- **`parameters` names each parameter and its type:** `integer`, `number`, `color` (`[r,g,b]`) or `value`,
  the `id` of an earlier row. `"$columns"` stands for its argument, in place of a number, a colour, an
  input or one entry of a list. Every parameter needs an argument.
- **`exports` lists the values that the material can read** after the row with `use`. All other names
  stay inside, so both files can have a `panel`. A fragment reads nothing of the material but its arguments.
- **`as` gives an export another name**, which a second use of the same fragment needs:
  `{ "use": "plate-pair", "args": { … }, "as": { "face": "small-face" } }`.
- **Fragments can use fragments**, but not themselves.
- **The rows count as if they were written in the material**, in the same place. So the limits cover both
  together: rows, live values, warped octaves and blurs. An export that nothing reads takes no register.
- **They save no bytes.** The build puts the rows in before it compiles, and the page holds each
  material in full. Storing shared rows once makes the page larger
  ([measured](../../bench/shared-rows/README.md)).

A mistake names both places: `tall-wall-plates.json: rows[0] → …/fragments/plate-base.json: rows[2] sb: …`.

[tools/operators.mjs](../../tools/operators.mjs) describes every operator with its fields and
limits. The preview tool `list_operators` prints the same list. The page keeps only the operators
that some material uses, so an unused one costs nothing and a row that needs it brings it back.
The core page also leaves out the materials that its room does not show
([how](../../docs/size.md#what-each-page-keeps)).

## Files

[catalog.json](catalog.json) lists the materials by texture layer. The engine still knows the layers
by number, so a new material can only replace a listed one. The build checks a file that is not listed, and
leaves it out. [Layer 6](station.json) holds the station finishes.
The mesh still uses number 6 for moving lift doors, which sample steel.

The station texture uses four equal regions in recipe coordinates. The first
row holds concrete and rock with wire mesh. The second holds hazard stripes
and two depth boards, −840 then −836 in recipe order. Each board uses
rectangle masks for its digits. The shader leaves two recipe units on
each edge to reduce bleeding between regions. Use the
[fixture materials](../maps/README.md) to place them.

The walls are three materials: `wall-panels` with four square plates, `tall-wall-plates` with two and
`full-wall-plate` with one ([ADR-0100](../../docs/adr/0100-wall-relief-from-rows.md)). The last two
share [plate-base](fragments/plate-base.json): the plate, its raised centre and the wear. The ribs, the
handle and the braces are their own. `wall-panels` has the same wear in rows of its own, so change it in
both places, and keep the `cells`, `octaves` and `seed` of their noise alike:
the engine then makes it once for all of them.

- **A plate's shapes** are `rect`, `disc` and `stripe` masks. A mask times a `scale` is added to the
  height, and one that starts at 1 and goes down (`sb` with `scale` -0.75, `bias` 1) darkens it as `shade`.
- **A height can start anywhere.** Only its slopes show, so what sinks is written as what stays above it.
- **`normal` has a low `strength`**, 10, and the heights are large to match. That makes the steps of
  `scale` finer: at 20 with half the heights, each step would bend the light twice as much.

A few of the numbers depend on each other, in 1/256 of a tile:

- The seam is flat for 2 units, then a bevel of 1 + 1 rises to the face. A narrower floor flickers in
  motion at 3 m. Only the floor is darkened, so the bevels keep the paint and catch the light.
- `inside-lip` starts at 4, the top of that bevel, and `inside-centre-lip` at 24, the top of the
  centre's. Move them with the `inset` and `bevel` of `panel` and `centre`, so the paint chips off
  the raised edges.
- `vent`, `recess`, `shallow` and `left-plate` cover the `centre` of one plate: 21 in from its edges,
  with the same `bevel`.

[room.frag](../../src/modules/level/room.frag) draws the plate seams and rivets of `dark-metal`, so that
material is flat ([ADR-0086](../../docs/adr/0086-sharp-rivets-and-seams.md)).
