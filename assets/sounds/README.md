# Sound effects

[cues.json](cues.json) holds every sound effect but the music, with `version` 1. The build checks
the numbers and [src/audio.rs](../../src/audio.rs) makes the samples from them at the first touch or
click. Edit the file and run `npm run build`. `npm run fit -- sound crash --target clank.wav`
[searches for numbers](../../docs/recipe-fitting.md) that match a target sound.

```json
{"id":"crash","layers":[
  {"ms":190,"from":130,"to":40,"attack":1,"release":186,"gain":0.42,"noise":0.75},
  {"ms":430,"from":172,"to":168,"attack":1,"release":426,"gain":0.13,"noise":0},
  {"ms":340,"from":474,"to":466,"attack":1,"release":337,"gain":0.12,"noise":0}]}
```

A cue has 1 to 4 layers. They start together and add up, and the cue is as long as the longest. A
struck object needs a short noisy layer for the hit and longer ones without noise for its ring.
Each layer is a tone that slides from one pitch to another, mixed with noise:

| Field | Meaning |
|---|---|
| `ms` | Length in whole milliseconds |
| `from`, `to` | Pitch at the start and the end, in Hz |
| `attack`, `release` | Milliseconds to fade in and out, each no longer than the layer. An attack under 10 slides fast at first, like a shot |
| `gain` | Loudness. All layers of a cue together have at most 1, so that the sum never clips |
| `noise` | Share of noise, from 0 for only the tone to 1 for only noise |

[src/weapon-data.js](../../src/weapon-data.js) has the limits. The build names the cue and the field
of a mistake.

## Order

**Keep the order of the cues, and add new ones at the end.** The game plays them by number, from 0:

| Cues | Played by |
|---|---|
| `shot`, `sniper`, `launch` | A weapon mode's `cue`, by name |
| `charged` | [src/game.js](../../src/game.js) for a charged shot, by the number 2 |
| `charge`, `open`, `close`, `breath` | [src/audio.js](../../src/audio.js), by the numbers 1, 3, 4 and 11. `breath` loops while health is low |
| `crack`, `hum`, `impact`, `restore` | The suit's events, in the order of their bits from `SHIELD_BROKEN` in [src/layout.rs](../../src/layout.rs) |
| `warning`, `rush`, `crash`, `wreck` | The crawler's events, in the order of their bits from `CRAWLER_WARNS` |

When too many play at once, `src/audio.js` cuts off cues below 7 first.
