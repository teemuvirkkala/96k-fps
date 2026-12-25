# Plants

`plants.json` holds the plants of the [island](../../docs/spec/concept.md#the-island). Each entry
grows one model, and the wood of its limbs decides how they hang and swing. The build checks the
file (`tools/plant-rows.mjs`) and names the plant and field of a mistake. `src/plant.rs` grows the models.

List the plants from the top layer down: `emergent`, `canopy`, `understory`, `floor`. The palms are
the ones in the understory, and the forest grows them in stands of one kind. One of each stands in
the clearing by the island's door, to compare them, and two shorter ones of `huasai-solitary`.

Lengths are metres and angles radians.

| Field | Meaning |
|---|---|
| `id`, `layer` | Its name and where it grows |
| `height` | Of a tree. For a palm, of its stems up to the leaves |
| `range` | The smallest and the largest that grow, as shares of `height` |
| `crown` | How much of a change of height the crown and the stem's thickness follow. `1`, as without it: a small one is the same plant scaled down. `0`: only the stem gets shorter |
| `trunk` | Radius at the foot |
| `roots` | Height, reach and number: stilts of a palm, buttresses of a tree |
| `shaft` | The green sleeve under a palm's leaves |
| `stems`, `spread` | Stems of a clump and how far apart they stand |
| `limbs` | Fronds or branches of a stem |
| `from` | Where they start, as a share of `height` |
| `length`, `thick` | Of a limb: its length and its radius at the foot |
| `low`, `high` | How steep it grows over the horizon, from the oldest limb to the youngest |
| `load` | Its leaves in kg per metre |
| `leaf` | Length of a leaflet, or side of a card of twigs |
| `hang` | How far leaflets droop |
| `cards` | Cards of twigs per branch. Without any, the limb is a frond |
| `vines` | Vines on the branches |
| `blade` | `true` for one broad leaf in place of a frond |

## How limbs bend

A limb is a chain of eight stiff rods. The spring at each joint is as strong as wood of that radius,
and each rod is as heavy as its wood and leaves. Gravity bends the chain before the model is built,
so a longer frond or a heavier `load` hangs lower without another number. The same springs say how
far a wind moves each point and how fast the limb swings. The model stores both, and `island.vert`
moves the leaves with a steady wind, `WIND_X` and `WIND_Z` in `src/layout.rs`. A storm only has to
change the wind. `src/tests/plant.rs` compares the chain with the textbook formulas for a beam.

## The three huasai

| `id` | What it is |
|---|---|
| `huasai-solitary` | *Euterpe precatoria*, grown: one thin stem of 9 to 20 m with a small crown and drooping leaflets |
| `huasai-clump` | *Euterpe oleracea*: six stems of up to 15 m from one foot |
| `huasai-palmito` | A young palm of 8 m with a large, upright crown, as it is cut for its heart |

To add another palm, such as the barrigona, the walking palm or the palla, add an entry to the
understory. No code changes. Each palm and tree takes a column in the atlas of pictures for afar
([ADR-0103](../../docs/adr/0103-trees-near-and-far.md)), and the build fails when it is full. The other
layers hold the kinds they have now: `src/island.rs` places one kind of each tree, and `src/island.js`
two on the floor. A second kind of tree needs a rule for where it grows.

## Try a change

Ask Claude for a change, such as "let the fronds of the solitary huasai hang lower". Its tool
`preview_plant` grows the plant and draws it with the game's shaders, next to the one in the file,
before the file changes ([previews](../../docs/wasm-preview.md)):

```json
{"plant": "huasai-solitary", "views": ["side", "crown"], "before": true,
 "changes": [{"op": "replace", "path": "/plants/plants/2/low", "value": -0.8}]}
```

Then look at a forest of them with `npm run shot -- --island`.
