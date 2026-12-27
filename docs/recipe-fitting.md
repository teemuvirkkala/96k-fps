# Fitting recipes to a target

`npm run fit` changes the numbers of a material or a sound again and again and keeps what comes
closer to a target picture or sound. It writes the best few recipes for a person to choose from. It
changes no source file and never ships. [ADR-0094](adr/0094-recipe-fitting.md) has the reasons.

```sh
npm run fit -- material deck --target photo.png --keep plate,plate-id,dots
npm run fit -- sound crash --target clank.wav
```

The start is the recipe in `assets/materials/` or the cue in `assets/sounds/cues.json`. The target
is a file, or the id of another material or cue. Without more options three searches of 60 seconds
run side by side. `npm run fit` alone lists every option.

| Option | Use it to |
|---|---|
| `--keep plate,dots` | Leave these rows alone. Name the ones that set the layout, or the search moves plates and seams to match the statistics |
| `--roughness`, `--metalness`, `--emission` | Give more maps of the target. What it does not show keeps the look of the start |
| `--operators` | Also add, remove, swap and connect rows |
| `--start candidate-1.json` | Go on from an earlier result |
| `--seed 3 --steps 5000 --candidates 1` | Repeat a candidate exactly: the table names its seed and steps |
| `--no-page` | Skip building the page with each candidate, about 20 seconds for each |

Pictures are square PNG files with a side of 512 or a multiple. Sounds are WAV files of up to 6 seconds.
Use only targets you made or that are in the public domain (CC0), and write down where they come from.

## Results

They go to `target/fit/<id>/`: each recipe, a picture or WAV file of each, `report.json`, and
`compare.png` with the target, the start and the candidates from left to right. For a sound that is
its spectrum over time. The table shows:

- **difference**, from 0 to 1, at 512². Only compare it within one target.
- **recipe bytes** and **page change**, the second measured on the complete page.
- **operators** and **ms**, the time to generate it in Node. Compare it with the start. No
  phone was measured. More noise octaves are the usual reason for a slow one.
- **seed**, **steps** and **refused**, the recipes that broke a rule and were never run.

To adopt a material, copy the candidate over its file in `assets/materials/`, rename rows that changed
their meaning and check it with `npm run shot`. For a cue, copy the
candidate over its entry in [assets/sounds/cues.json](../assets/sounds/README.md). The search
changes the numbers that a cue names and keeps its layers: to try another layer, add it to an earlier
result and give that to `--start`.
The candidate of a material that uses [fragments](../assets/materials/README.md#fragments) has all rows
written out: move the numbers that changed back by hand, and look at the other materials with that fragment.
The walls have [numbers that depend on each other](../assets/materials/README.md#files): keep those rows.

## How it compares

The score is the difference plus a small price for each packed byte (`--byte-cost`).

- **Materials** by how brightness, hue, gloss, metalness, emission and relief are spread, alone and
  in pairs, and by the steps between neighbours at several scales. Positions do not count, since
  noise never lines up with the target.
- **Sounds** by their loudness over time and their spectrum with a short and a long window. What is
  silent in both does not count.

## First results

`node tools/fit/targets.mjs target/fit/targets` makes two targets with methods the generators lack: a
tile of rusted steel plates and a struck beam. They are self-made and CC0.

![The rusted target, the hand-made deck and the fitted one; below, both decks in the game](fitted-deck.webp)

| Recipe | Difference | Recipe bytes | Page change | Generation |
|---|---|---|---|---|
| Hand-made `deck` | 0.288 | 178 | 0 | 56 ms |
| Fitted, layout kept | 0.198 | 178 | −1 | 89 ms |
| Hand-made `crash` | 0.475 | 28 | 0 | 0.15 ms |
| Fitted | 0.316 | 28 | 0 | 0.11 ms |

The deck took 4,630 steps with seed 3 and every row of the plates and bumps kept: `plate`,
`plate-id`, `dots`, `wide-plate`, `near-bump`, `all-bumps`, `near-seam`, `bumps`, `low-bumps`, `height`
and `seam-shade`. The sound took 13,937 steps with seed 2. Times are from one computer. Neither recipe is
in the game. The deck they start from is the one before 0.51.1-alpha, and the crash the one
before 0.54.0-alpha, which had a single sliding tone at 16 kHz.

### Trimming a recipe

The search can also look for a shorter recipe with the same look: use a recipe as its own target, with
`--operators` and a higher byte cost. The deck lost its rows for walked-on patches that way in
0.51.1-alpha. The search also made the seams shine, which was taken out by hand.

```sh
npm run fit -- material deck --target deck --operators --byte-cost 0.002 --keep plate,plate-id,dots
```
