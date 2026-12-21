# GPU-generated deck results (#170)

Reports from [`tools/gpu-deck.mjs`](../../tools/gpu-deck.mjs) (`npm run bench:gpu-deck`),
discussed in [ADR-0058](../../docs/adr/0058-gpu-material-prototype.md).

- [`chromium-swiftshader.txt`](chromium-swiftshader.txt): `npm run build && node tools/gpu-deck.mjs --runs 5 --reloads 5`.
  Compiler check, per-channel comparisons of all six variants at 256², 512² and
  1024², means, faults, timing of Rust against `native-float` and `exact-uint`, and packed sizes.
- [`ablation-512.txt`](ablation-512.txt): which exact correction removes which native mismatch.
- `512-gpu-albedo.png`, `512-gpu-normals.png`: layer 0 from `exact-uint`, byte for byte Rust's.
  Texture row 0 is at the bottom, as GL draws it. Gloss and metalness are not shown.
- `512-native-albedo-diff.png`, `512-native-oblique-diff.png`: where `native-float` differs
  from Rust, in the map and in the oblique view (red: any channel differs).

All runs used commit 83c00ad plus the #170 changes, Rust 1.97.0, binaryen 132, Node 22.23.5
and headless Chromium 158.0.8127.88 on a 4-core Intel Xeon 2.1 GHz Linux cloud container.
WebGL2 ran on ANGLE over SwiftShader (Subzero), a CPU renderer, without
`EXT_disjoint_timer_query_webgl2` or `KHR_parallel_shader_compile`. The timings are
therefore CPU timings and do not predict a phone GPU. **Nothing was measured on Android
or on a hardware GPU**: no device was available.

## Reproduce

```sh
npm ci
npm run build                       # the size estimate splices into dist/index.html
node tools/gpu-deck.mjs --runs 5 --reloads 5 --json /tmp/gpu-deck.json
```

The tool writes the maps, diff images and fixed views of every variant to
`dist/shots/gpu-deck/<side>/<variant>/` (diffs only where something differs). Use
`--sizes`, `--variants`, `--time-variants`, `--no-time` and `--json` to narrow a run.

On a phone, connect it over USB, then:

```sh
adb reverse tcp:8000 tcp:8000
node tools/gpu-deck.mjs --android --runs 5 --reloads 5 --json /tmp/gpu-deck-android.json
```

`--android` uses Playwright's experimental Android support. Each "fresh browser" is a
new context in the running Chrome, not a new process. Record the phone, Chrome version,
temperature and charging state, and alternate with a desktop run. This mode has not
been run yet.
