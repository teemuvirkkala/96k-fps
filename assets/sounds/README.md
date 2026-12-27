# Sound effects

[cues.json](cues.json) holds every sound effect, with `version` 1. The [music](../music/README.md) is apart. The build checks
the numbers and [synth.rs](../../src/modules/audio/synth.rs) makes the samples from them at the first touch or
click ([ADR-0101](../../docs/adr/0101-struck-sounds.md)). Edit the file and run `npm run build`.
`npm run fit -- sound crash --target clank.wav` [searches for numbers](../../docs/recipe-fitting.md)
that match a target sound.

```json
{"id":"shot","ms":600,"gain":0.3,"drive":2.2,"echo":0.35,"tail":600,"layers":[
  {"kind":"noise","from":7500,"to":350,"drop":180,"decay":130,"gain":1.6},
  {"kind":"noise","from":7000,"to":3000,"drop":40,"decay":28,"low":1800,"gain":1.2},
  {"kind":"thump","from":230,"to":52,"drop":70,"decay":210,"gain":0.9},
  {"kind":"ring","hz":910,"count":6,"decay":90,"bright":0.8,"gain":0.045}]}
```

The layers add up. Then `drive`, the echo and `gain` work on the whole cue, in that order.

| Field of a cue | Meaning |
|---|---|
| `ms` | Length in whole milliseconds, with the echo. The last 30 fade out |
| `gain` | The loudest sample, up to 1, however loud the layers are |
| `drive` | Soft clipping: 0 for none, 2 for a dense, heavy sound. 0 without it |
| `echo` | Loudness of the echo of a metal hall. 0 without it |
| `tail` | How long the echo lasts, in milliseconds. 1000 without it |
| `layers` | 1 to 12 of the kinds below |

| `kind` | Sounds like | Fields |
|---|---|---|
| `noise` | A bang, a hiss, debris | `from` and `to`: how bright it is at first and at last, in Hz. `low` takes out what is below it, 0 without it |
| `thump` | The weight of a hit | `from` and `to`: its pitch at first and at last, in Hz |
| `ring` | Struck metal | `hz`, the lowest tone, and `count`, up to 10 uneven tones above it. `bright` is how loud each is against the one below it. High tones die first |
| `slide` | A motor, a breath, a signal | `ms`, `from` and `to` in Hz, `attack` and `release` in milliseconds, and `noise`, the share of noise from 0 to 1. An attack under 10 slides fast at first |

- `decay` is the time to fall by 60 dB, to silence, in milliseconds. In `drop` milliseconds a `noise`
  or `thump` gets from `from` to `to`.
- `gain` is how loud a layer is against the others in its cue.
- Any layer can start later, with `at` in whole milliseconds.

To make a sound heavier, give the `thump` more `gain` or a lower `to`. For a sharper one, give a short
`noise` more `gain`. For a smaller room, lower `echo` and `tail`. [cues.js](../../src/modules/audio/cues.js)
has the limits, and the build names the cue and the field of a mistake.

## Order

**Keep the order of the cues, and add new ones at the end.** The game plays them by number, from 0:

| Cues | Played by |
|---|---|
| `shot`, `sniper`, `launch` | A weapon mode's `cue`, by name |
| `charged` | [src/applications/game/game.js](../../src/applications/game/game.js) for a charged shot, by the number 2 |
| `charge`, `open`, `close`, `breath` | [src/applications/game/audio.js](../../src/applications/game/audio.js), by the numbers 1, 3, 4 and 11. `breath` loops while health is low |
| `crack`, `hum`, `impact`, `restore` | The suit's events, in the order of their bits from `SHIELD_BROKEN` in [src/layout.rs](../../src/layout.rs) |
| `warning`, `rush`, `crash`, `wreck` | The crawler's events, in the order of their bits from `CRAWLER_WARNS` |
| `blip`, `warning`, `crash`, `restore` | The lock's events, by number in [src/applications/game/game.js](../../src/applications/game/game.js), in the order of their bits from `HACK_TOOK` |

When too many play at once, `src/applications/game/audio.js` cuts off cues below 7 first.
