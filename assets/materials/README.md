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
- **`to` and `relief` replace their `in`.** Give the result a new `id` and use that from then on.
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

[tools/operators.mjs](../../tools/operators.mjs) describes every operator with its fields and
limits. The preview tool `list_operators` prints the same list. The page keeps only the operators
that some material uses, so an unused one costs nothing and a row that needs it brings it back.

## Files

[catalog.json](catalog.json) lists the materials by texture layer. The engine still knows the layers
by number, so a new material can only replace a listed one. Layer 6 is empty.

`wall-panels` also makes layers 8 and 9, the tall and the full wall plates. For those the engine
changes its 2 by 2 `brick` rows into larger plates, and `relief` sculpts each kind of face. A few of
its numbers depend on each other, in 1/256 of a tile:

- The seam is flat for 2 units, then a bevel of 1 + 1 rises to the face. A narrower floor flickers in
  motion at 3 m. Only the floor is darkened, so the bevels keep the paint and catch the light.
- `inside-lip` starts at 4, the top of that bevel, and `inside-centre-lip` at 24, the top of the
  centre's. Move them with the `inset` and `bevel` of `panel` and `centre`, so the paint chips off
  the raised edges.
- `relief` needs the `inset` 21 and `bevel` 2 of `centre`. A Rust test checks them.

[room.frag](../../src/shaders/room.frag) draws the plate seams and rivets of `dark-metal`, so that
material is flat ([ADR-0086](../../docs/adr/0086-sharp-rivets-and-seams.md)).
