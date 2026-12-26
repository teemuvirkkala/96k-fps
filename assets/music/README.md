# Music

Each file here is a style: rules from which [src/applications/game/music.rs](../../src/applications/game/music.rs) writes music without an
end ([ADR-0105](../../docs/adr/0105-music-from-styles.md)). The build checks it
([src/music_source.rs](../../src/music_source.rs)) and names the file and the field of a mistake.

```json
{"version":1,"id":"terminal","area":"inside","bpm":80,"root":55,"seed":2412,
 "scale":[0,1,3,5,7,8,10],"chords":[0,0,5,1],"form":"AABA",
 "bass":{"hits":5,"steps":16,"turn":0},
 "pulse":{"hits":5,"steps":16,"turn":2},
 "lead":{"motif":4,"density":40}}
```

That is 16 bars, 48 seconds, before the form starts again.

| Field | Meaning |
|---|---|
| `id` | The file's name |
| `area` | Where it plays: `inside` or `island`. Each has one style. Without it the style is a draft and stays out of the page |
| `bpm` | Beats per minute, 60 to 120. A bar has four |
| `root` | The lowest note, 40 to 80 Hz. The drone holds it |
| `scale` | 5 to 8 semitones over the root, rising from 0. Every note comes from it |
| `chords` | One per bar of a section, as the place in `scale` that it stands on, from 0. A chord is every other note from there |
| `form` | Up to 8 sections. The same letter has the same motif, and a small one leaves out the lead |
| `seed` | 0 to 65535. It makes the motifs and how they vary |
| `bass`, `pulse` | `hits` spread evenly over `steps` sixteenths and moved by `turn`, 0 without it. 12 steps run on over the end of a bar, so the rhythm shifts |
| `lead` | `motif` is its number of notes, 1 to 8. `density` is how many of 100 are heard, and `octave` is 1 or 2, how far it lies over the root. 1 without it |

- **Bass:** the chord's root, and sometimes its fifth on weak beats.
- **Pulse:** runs up the chord. It has no hits at intensity 0, `hits` at 1 and twice as many at 2, which
  must fit `steps`. Without `pulse` only the drone gets rougher.
- **Lead:** the motif follows the chords. Each time a section comes back it is played forwards or
  backwards, higher or not, and drops other notes. On a beat it plays a note of the chord.

`Tension` in `src/applications/game/music.rs` has the rule for the intensity.

## Choosing a seed

```sh
npm run music -- terminal --seed 1 2 3 --level 2 --bars 32
```

This writes `dist/music/terminal-1-2.wav` and so on: the style, the seed and the intensity. **Listen to a
seed for some minutes, at every intensity, before it ships.** Numbers picked those in the files now:
of 5,000 seeds, ones whose lead has many different notes, few leaps and repeats, and no long rest.
