# ADR-0026 Render a bounded score and lift cues in Wasm

Accepted. Extends ADR-0023.

The first user gesture unlocks Web Audio. Rust renders five mono effects
and one four-bar loop at 16 kHz. JavaScript copies each buffer before
reusing the same scratch space. One looping source plays independently
of four effect slots. The audio clock advances the score without frame
timers or a queue of future notes. Frames detect changes in lift direction
and start a motor cue once per movement. Weapon timing stays in gameplay.

The drone combines two roots beating once every twelve seconds, a fifth
and a slowly modulated octave. Each oscillator completes whole cycles at
the seam. Two monophonic tracks add a short bass pulse and a slower,
detuned upper voice. At 80 BPM each sixteenth spans 3,000 samples.
In src/audio.rs each note gives instrument (0 or 1), Hz (0 for a rest,
32–255 otherwise) and duration in sixteenths. The compile-time check
requires positive durations and exactly 64 ticks including repetitions
per track. New timbres still require a synthesis change.

## Recipe examples and measurements

Run `node tools/build.mjs` after each edit and compare dist/index.html.
With the lift direction handling fixed, give closing its own sound by
changing the second motor record. Fields are milliseconds, start and end
Hz, attack and release milliseconds, gain and noise fraction.

```diff
-    (670, 48., 113., 85., 160., 0.15, 0.48),
+    (670, 98., 38., 60., 110., 0.16, 0.56),
```

With the music renderer fixed, lower the long note in LINE for a more
dissonant answer. Both patterns keep their original length.

```diff
-    [1,0,8], [1,165,6], [1,175,2], [1,131,8], [1,0,4], [1,110,4],
+    [1,0,8], [1,165,6], [1,175,2], [1,117,8], [1,0,4], [1,110,4],
```

Production builds from a3c455b with Node 24.22.3, Rust 1.97.0 and locked
dependencies, using the default release flags.

| Stage | HTML bytes | Adjacent change |
|---|---:|---:|
| Original | 35,118 | |
| Softer rifle and same motor in both slots | 35,213 | +95 |
| Separate closing recipe | 35,231 | +18 |
| Drone and first sequence | 35,744 | +513 |
| Lower answer | 35,744 | 0 |

With the final renderer frozen, using the opening recipe in both slots
produced 35,726 bytes. Restoring the closing recipe gave 35,744 (+18).
Switching between 131 Hz and 117 Hz gave 35,744 in both cases.

Forcing a shared non-inlined sine wrapper saved 0 bytes. Moving the pitch
multiplication outside the sample loop and simplifying the focus guard
together cost 2 extra bytes, so we kept the original. Compression can
hide data changes.

The two lift buffers add 85,760 bytes of browser PCM. The rifle durations
and Wasm memory size stay fixed at this stage. Music adds 768,000 bytes
of browser PCM. Reusing the 192,000-byte scratch array and expanding it
to 768,000 bytes increases allocated Wasm memory from 34,865,152 to
35,389,440 bytes (+524,288 with page rounding). Browser figures exclude
implementation-specific node and resampling overhead.

## Listening check

Run `npm run serve`. On desktop click the canvas. On Android open the
served page in landscape and tap Resume or the canvas. Wait at least
25 seconds for two seams. Listen for a steady low drone without a click.
Fire rapidly and charge for three seconds. The drone should continue
under both shots. Operate the lift in both directions and listen for a
rising motor on opening and a falling one on closing. Pause and resume
several times. The loop fades out and restarts once from the beginning.
Choose **Mute sound** and resume to silence the score, lift and weapons.
Unmute and resume to restore all three.

Headless Chromium checks playback lifecycle only. Physical desktop and
Android listening checks remain outstanding.
