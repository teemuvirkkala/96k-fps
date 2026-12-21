# Wasm SIMD benchmark results (#168)

Reports from [`tools/simd-bench.mjs`](../../tools/simd-bench.mjs), discussed in
[ADR-0053](../../docs/adr/0053-wasm-simd-materials.md). Each report lists sizes,
checks against variant A, the vector loops of every module, and timings as
median [min, max] of 5 fresh engines.

- [`node-x86.txt`](node-x86.txt): `npm run build && node tools/simd-bench.mjs --runs 5`
- [`chromium-x86.txt`](chromium-x86.txt): `node tools/simd-bench.mjs --runs 5 --browser --variants A,C,D,E,F`

Both runs used commit f7070db plus the #168 changes, Rust 1.97.0, binaryen 132,
Node 22.23.5 and headless Chromium 158 on a 4-core Intel Xeon 2.1 GHz Linux
cloud container. Nothing was measured on Android: no phone was available.

Add `--json out.json` for machine-readable results and `--wat dir` to keep
the disassembly of the symbolised companion builds. The built modules stay in
`target/simd-bench/` (`<variant>.page.wasm`, `.bench.wasm`, `.names.wasm`).
