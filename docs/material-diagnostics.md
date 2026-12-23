# Fixed-camera material comparisons

Use the normal build dependencies (Node 22+, npm, rustup and the pinned Rust target)
in a Git checkout. Install Playwright locally with `npm install --no-save playwright`
and its browser with `npx playwright install chromium`. Use a recent Chromium with
WebGL2, 16× anisotropic filtering (AF), float colour targets and
`Uint8Array.toBase64`. Headless Chromium may use software rendering.

Run **`npm run diagnostics`** from the repository root. This builds its own pages in
`dist/diagnostics/`, serves them on loopback and writes `dist/shots/materials/`.
It leaves the production page and the desktop and Pixel 7 walks (`npm run shot`)
alone. A full pass can take several minutes on a software renderer.

The build injects a compile-time `DIAGNOSTICS` flag into the shared renderer. The
diagnostic build keeps the capture hooks and lets `capture.draw` request fixed-camera
frames; the production build removes those hooks and schedules its animation loop itself.

## Reading the results

Use only a completed run with a fresh `manifest.json`. It records the Git revision
and dirty flag, Chromium version, renderer, lights, views, crop rectangles, render
resolution, map size, HDR status, AF read back from WebGL (albedo, normals, detail)
and SHA-256 of each full comparison PNG. Use a clean checkout to identify the
exact sources. The command checks dimensions, nonblank crops, distinct views,
identical light uniforms, GL errors and the HDR and AF paths. A fresh page repeats
the baseline and must produce byte-identical PNGs. Each experiment must change
at least one view. Compare results on the same renderer and browser version.

Each folder has corridor, floor, cargo and wall canvas PNGs at 1280 × 720, with
no overlays. The diagnostic camera bypasses collision, sets the eye to 1.65 m
and freezes time at zero. Positive pitch looks up. Each view has a 616 × 330 crop
and a 3× nearest-neighbour enlargement. Coordinates in the manifest start at the
top left. The wall crop starts at (332, 182). Compare the cargo face in particular
between baseline and unlit to see what the shadows hide.

| Folder | Change from baseline |
|---|---|
| baseline, repeat | 512² generator, 8× AF on the two arrays, trilinear detail without AF, RGBA16F and bloom |
| unlit | Sampled albedo with panel tint and detail, gamma encoded for viewing without lighting, haze, bloom, exposure or tone mapping |
| roughness | Perceptual roughness `1 - 0.92 * gloss` from the sampled gloss and detail, before specular anti-aliasing, shown linearly without lighting or tone mapping |
| fine-only | Keep fine detail while disabling the intermediate slopes (0.3.16-alpha shading) |
| no-detail | Zero both detail layers, including height |
| linear, nearest | Base arrays and detail locked to mip zero, AF off, matching minification and magnification filters |
| af16 | 16× AF on both arrays and detail |
| bias | −0.5 mip bias on both arrays, including seam gradients scaled by 2⁻⁰·⁵ |
| no-bloom | Zero bloom weight in the HDR composite |
| 2x | 2560 × 1440 originals retained, Canvas 2D smoothed reduction to 1280 × 720 before cropping |
| large | Separate 1024² generator build with eleven mip levels and unchanged recipe scale |
| large-fine-only | Same 1024² build with only fine detail. Compare with fine-only to isolate base resolution, and baseline to compare the two approaches in [ADR-0014](adr/0014-material-detail.md). |

## Texture filtering and mip bias

**`npm run filtering`** writes `dist/shots/filtering/`: for each setting in
`tools/filtering.mjs` (0.3.15 nearest-texel detail as `baseline`, trilinear detail as shipped,
detail AF 4× and 8×, 16× on all, bias −0.25 and −0.5), the deck view from (0, 10) at pitch
−0.47 and the wall control at (5.5, 2) facing +X, the share of pixels changed against
`baseline`, and the temporal instability of a 2 cm-a-frame walk and 0.002 rad-a-frame pans:
the mean second difference of luma between frames, the share of pixels above 0.1 (flashes) and
a map of each pixel's largest second difference (`*-peak.png`, white at 0.25). It also times
the deck view after warm-up, and loads the production page with and without
`EXT_texture_filter_anisotropic`, failing on page or GL errors. `report.json` holds the
results, the renderer and the extension limit. Software frame times only compare settings on
one machine. Results and the decision are in [ADR-0013](adr/0013-texture-filtering.md).

## Source maps

`maps-512/` and `maps-1024/` contain snapshots taken after generation and before
texture upload. Rows follow wasm memory order. Layers 0–7 are deck, wall, dark
steel, pipe, panel light, cargo, hazard and light strip. Each PNG uses opaque
8-bit channels. Divide bytes by 255 for normalized values.

- Albedo keeps the original sRGB bytes. Gloss is the linear alpha of array 0.
  Roughness is `1 - 0.92 * gloss`, before detail and specular anti-aliasing.
- Normal RGB encodes signed XYZ as `0.5 + 0.5 * n`. XY comes from array 1,
  Z is `sqrt(max(0, 1 - x*x - y*y))`. Metalness and emission are its B and A.
- Height is the register read by NORMAL before reuse. The raw `.f32` file is
  row-major little-endian float32 in recipe units. The preview maps 0 to
  the layer's highest value, at least 1.5, to 0–255. Compare layers in the raw file. The generator multiplies central differences by
  `-(opcode strength / 8) * side / 256` before normalizing with Z = 1.
- The shared 256² detail PNG preserves RGB from pointer 5. Subtract 0.5 from
  normalized RG for slopes and from B for the height variation used in shading.

## Wall relief comparison (issue #91)

![Close and oblique wall details before and after the relief change](wall-relief.webp)

Rows from top to bottom show d4759e0 and the revised program at 512²,
then the same pair at 1024². Column pairs show chipped seams and braces,
ribs, then vents. The sheet is reduced for display. Compare the original
1280 × 720 PNGs before resizing. All six views matched byte for byte
between revisions at each resolution in Chromium 156.0.8078.79 on
SwiftShader. The seams stay aligned and the rib pitch stays at 12.5 cm
(32 texels at 512², 64 at 1024²).
A five-frame pan from the oblique rib view, adding 0.002 radians of yaw
per frame, also matched at both resolutions. This rules out a change in
mip shimmer along that path. It does not measure other GPUs or angles.

To reproduce the extra views, use these camera tuples in the diagnostics
runner with the wall crop and set the distinct-view count to the number
of cameras. Angles are in radians.

| View | X | Z | Yaw | Pitch |
|---|---:|---:|---:|---:|
| Seam | 5.5 | 2 | π/2 | 0 |
| Brace | 5.5 | 2 | 0.85 | 0 |
| Ribs | 5.2 | 2.5 | π/2 | 0 |
| Ribs oblique | 5.2 | 3.5 | 0.68 | 0 |
| Vent | 5.15 | 4.5 | π/2 | 0.85 |
| Vent oblique | 5.2 | 5.5 | 0.68 | 0.68 |

For each resolution, compare all ten layers of albedo/gloss, normal
XY/metalness/emission and diagnostic f32 height, plus the shared detail
tile. To include lighting inputs, expose the address of Materials.mean
in a temporary diagnostic build and compare 10 × 6 little-endian f32
values after init. All bytes matched, including the unused layer.
The lighting pass receives identical diffuse and emission means.
See [ADR-0021](adr/0021-wall-relief.md) for the recipe and byte costs of then, and
[ADR-0099](adr/0099-wall-relief-from-rows.md) for what replaced it.
