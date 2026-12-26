# The detail tile drawn on the GPU (#385)

Can a fragment shader make the 256² detail tile faster than Rust, or in fewer bytes?
`npm run bench:gpu-detail` ([`tools/gpu-detail.mjs`](../../tools/gpu-detail.mjs)) compares three ways:

| Variant | Heights | Slopes and bytes |
|---|---|---|
| `rust` | `Materials::detail_tile` in Rust, as the game ships | Rust, then an upload |
| `upload` | Rust, uploaded as the bits of floats (R32UI) | A fragment shader |
| `height` | A triangle for the noise and a point for each texel of a pit or scored line. The depth test keeps the deepest | A fragment shader |

[`gpu-detail.js`](../../src/applications/game/gpu-detail.js) and the shaders `detail*` beside it are
the experiment. `node tools/build.mjs --gpu-detail upload` (or `height`) builds a playable page with
them in `dist/gpu-detail/`, which falls back to Rust's tile where a program or a target fails.
`--no-fallback` leaves that out, for its size. The game's page holds nothing of it.

## Reproduce

```sh
npm ci
npm run bench:gpu-detail -- --runs 5 --reloads 5 --json /tmp/gpu-detail.json
```

`--only size,parity,pages` runs the checks without the timings, in about a minute. Run nothing else
during `time` and `start`. On a phone, connect it over USB, then:

```sh
adb reverse tcp:8000 tcp:8000
npm run bench:gpu-detail -- --android --json /tmp/gpu-detail-android.json
```

This mode has not run yet: no phone was available.
