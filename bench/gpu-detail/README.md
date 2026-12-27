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

## Answer

**Keep Rust's tile.** Neither speed nor size gives a reason to draw it on the GPU.

- **Speed: no.** Rust makes the tile in 3.0 ms in a fresh browser and 0.9 ms after a reload. That is 0.4%
  and 0.2% of the time until the page is ready, so no GPU could make the start noticeably faster. On this
  software renderer both variants take longer.
- **Size: no.** Every variant makes the page larger, even without the fallback.
- **Bytes: yes, here.** Both variants give Rust's bytes on this renderer. No other GPU has been checked,
  and [ADR-0004](../../docs/adr/0004-deterministic-generation.md) asks for the same on all of them.

| Device | Variant | Bytes that differ | Tile done, fresh / reload (ms) | Page ready, fresh / again (ms) | Page (bytes) | Change | Left of 98,304 |
|---|---|---:|---:|---:|---:|---:|---:|
| Desktop Chromium, SwiftShader | `rust` | reference | 4.8 / 2.5 | 800 / 467 | 97,323 | | 981 |
| | `upload` | 0 | 49.5 / 40.0 | 785 / 465 | 97,880 | +557 | 424 |
| | `height` | 0 | 95.6 / 89.7 | 841 / 478 | 98,341 | +1,018 | **37 over** |
| Desktop GPU | all | not measured | | | | | |
| Chrome on Android | all | not measured | | | | | |

Medians of five fresh browsers, and of 25 reloads (tile) or five second starts (page), at 256²
textures. The Rust work alone is less than "tile done", which waits for the GPU.

## What the numbers say

- **Startup does not get faster.** The medians of "ready" differ by up to 6%, in both directions and
  within the ranges of all three (641 to 947 ms in fresh browsers). The same holds with 512² and 1024² textures, since
  every start makes 256² first and the tile keeps its size. One difference is steady: the first frame's
  `Draw` takes 3 to 11 ms more with either variant.
- **Where the GPU's time goes.** `upload` still needs 2.1 ms of Rust for the heights in a fresh browser.
  In `height`, 13 of the 20 ms until submission are the check of its framebuffer, which waits
  for the GPU process. A page that skips the check cannot fall back.
- **Replacement alone.** Without the fallback, `upload` adds 316 bytes and `height` 591. Rust's part saves
  only 152 and 331 packed bytes, and the shaders and their set-up cost more. `make_detail` shares
  `rnd`, `sn` and `cs` with the rest of the generator, so those stay.
- **Exact roundings.** `height-native` leaves them to the GPU, and it matches here too. That proves
  nothing for other GPUs: the deck's native shader differs on this one.
- **Limits.** SwiftShader is a CPU renderer without a timer query, so its GPU times say nothing about a
  phone. A phone could change the times but not the size, nor how little there is to save.

## The deck

The tile is a small part of the materials: 1.0 of 112 ms at 256², 1.1 of 431 ms at 512² and 0.9 of 1,646 ms at 1024²
([`control-materials.json`](control-materials.json), Node). So the deck of
[ADR-0058](../../docs/adr/0058-gpu-material-prototype.md) was measured again, as a control
([`control-gpu-deck.txt`](control-gpu-deck.txt)). Until the GPU is done, in fresh browsers:

| Side | Rust (ms) | `native-float` (ms) | Texels that differ | `exact-uint` (ms) | Texels that differ |
|---|---:|---:|---:|---:|---:|
| 256² | 55 | 184 | 92 | 997 | 0 |
| 512² | 128 | 235 | 346 | 1,122 | 0 |
| 1024² | 423 | 436 | 1,457 | 1,403 | 0 |

- **Speed: not on this renderer.** Only a phone or a desktop GPU can tell more, which stays open as in ADR-0058.
- **Size: no.** The deck adds about 5,390 bytes, and the page has 981 left.
- The lighting still needs the means from Rust, as ADR-0058 explains.

## Checks

- Each byte of the tile and its mips is compared, wrapped edges included, five times over.
- The packed pages draw the same pictures as the game's, pixel for pixel, on a desktop and a Pixel 7
  viewport. A tile made flat on purpose changes them, so they do show it.
- Rust's tile comes back after a shader that does not compile, a framebuffer that is refused and a
  format that cannot be drawn into. A lost context was not tried: the game does not recover from one either.
- `test/gpu-detail.test.mjs` repeats the arithmetic of the shaders in float32 without a GPU.

![The floor on a desktop, drawn by `height`](desktop-floor-height.jpg)
![The floor on a Pixel 7 viewport, drawn by `height`](phone-floor-height.jpg)

## Files

[`chromium-swiftshader.txt`](chromium-swiftshader.txt) and [`.json`](chromium-swiftshader.json) are the
report, with the ranges, versions and extensions. Commit 0775279, Rust 1.97.0, Node 22.24.0, headless
Chromium 159.0.8154.112, ANGLE on SwiftShader, Linux, a 4-core Intel Xeon at 2.1 GHz. The controls
come from its parent 5011d2d, with `npm run bench:materials -- --runs 5` and
`npm run bench:gpu-deck -- --runs 5 --reloads 5`.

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
