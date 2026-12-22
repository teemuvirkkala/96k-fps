# ADR-0066 — Offer 2048² maps as ETC2 or BC blocks

Accepted (#200). Real phones and GPUs are still to be measured (see below).
Extends [ADR-0044](0044-progressive-maps.md) and the worker of
[ADR-0056](0056-material-worker.md). Keeps
[ADR-0004](0004-deterministic-generation.md), [ADR-0013](0013-texture-filtering.md)
and [ADR-0001](0001-phones-are-a-target.md): 2048² is opt-in and 512² stays the default.

## Context

At 1 m a 1440p screen shows about 2 pixels per texel with 1024² maps. As RGBA8,
2048² maps would take 427 MiB of textures, and `generate_layer` would need about
256 MiB for one layer's planes. GPUs sample blocks of 4 x 4 texels at one byte
per texel, but a browser cannot compress them for us.

## Decision

1. **Where it is offered.** The menu lists 2048 when `navigator.deviceMemory` is
   at least 8 and the device has `WEBGL_compressed_texture_etc` (ETC2, most
   phones), or else `WEBGL_compressed_texture_s3tc_srgb` with
   `EXT_texture_compression_rgtc` (BC, most desktops). Otherwise About says what
   is missing and a saved 2048 loads 1024. Firefox, Safari and pages on plain
   HTTP report no memory size, so they do not offer it.
2. **Three arrays.** Both families have a format for colour with alpha and one
   for two channels:

   | Array | Side | ETC2 | BC | Ten layers with mips |
   |---|---|---|---|---:|
   | albedo + gloss | 2048 | `SRGB8_ALPHA8_ETC2_EAC` | BC3 sRGB | 53.3 MiB |
   | normal x, y | 2048 | `RG11_EAC` | BC5 | 53.3 MiB |
   | metalness, emission | 1024 | `RG11_EAC` | BC5 | 13.3 MiB |

   That is 120 MiB, against 106.7 MiB for 1024² as RGBA8. `room.frag` reads the
   third array from unit 12. With RGBA8 maps that unit repeats the normals and
   the shader skips it, because both have the same side.
3. **Rust encodes** (`src/encode.rs`). `encode_layer(side, layer, etc)` returns
   the byte length of one layer at `ptr(PTR_BLOCKS)`: the three maps, each from
   its largest mip to 1 x 1. Compressed textures cannot use `generateMipmap`, so
   Rust makes the mips, averaging colour as linear light.
4. **Bands.** The generator runs a layer in bands of 64 rows, plus one on each
   side for the normals' height differences. The texels equal those of whole
   planes, which host tests check at 256² and 512².
5. **A small encoder.** Colour uses ETC1's two modes, which are valid ETC2, or
   BC1. Single channels use four of EAC's 16 tables, or BC4. T, H and planar
   blocks are left out.
6. **Hue.** Bases have 5 or 6 bits a channel. In the first version the flat teal
   paint rounded the same way everywhere and turned blue-grey in ETC2. Now each
   block passes the colour it fell short of to the next one, and ETC tries three
   base brightnesses. A test limits the shift of each channel's average.
7. **Messages and failures** follow ADR-0044. A request adds `etc` and the reply
   has one transferred buffer:

   ```js
   {job: 1, side: 2048, layer: 8, etc: true}     // main → worker
   {job: 1, side: 2048, layer: 8, blocks}        // 12 MiB, see blockLayout
   ```

   Uploads run in bands of up to 256 rows until 4 ms of a frame are spent. A
   failure keeps the 256² maps, with no retry at another side.

## Measurements

Node 22 and headless Chromium with SwiftShader on a 4-core VM, no GPU.

| | 1024² RGBA8 | 2048² ETC2 | 2048² BC |
|---|---:|---:|---:|
| Worker's Wasm memory | 69.8 MiB | 34.1 MiB | 34.1 MiB |
| One reply | 8 MiB | 12 MiB | 12 MiB |
| Textures after the swap | 106.7 MiB | 120 MiB | 120 MiB |
| Sum during the job, with the live instance and 256² pair | 204 MiB | 186 MiB | 186 MiB |
| Nine layers in Node | 1.6–2.1 s | 19–20 s | 14 s |

The sums add Wasm memory, buffers and texture storage. They are not a measurement
of the browser's or driver's total.

`npm run test:blocks` decodes every layer with the browser's own WebGL2 driver and
compares it with the RGBA8 maps, at 1024². Host tests do the same with decoders
written from the format specifications. The RMS error of colour is 2–4 of 255
levels, of gloss and normals 0–3. The LED strip (layer 7) reaches 11 in its
smaller mips, where one block spans dark housing and saturated LEDs. Every
channel's average stays within 1 level in mips of 128² and up.

## Consequences

- A 2048² job holds less memory than a 1024² job, but takes about ten times as
  long, not the four times #200 expected: generation takes four times as long
  and encoding about as long again. Play goes on meanwhile, at 256².
- A phone will take longer still, on one core, once per load. If that heats
  phones, the SIMD kernels of [ADR-0054](0054-wasm-simd-materials.md) are the
  next step.
- Up close, metalness and emission are filtered bilinearly at half the side,
  without ADR-0055's cubic magnification. The third array costs one more
  `textureGrad` per pixel at 2048² only.
- The page grows by 4,572 bytes to 59,998, above the 2–4 KB estimate: about
  4.0 KB of Wasm and 0.6 KB of JS and GLSL. `game.js` now imports `refine.js`
  first, to keep both copies of `light.glsl` within deflate's 32 KiB window.
  That saved 1.1 KB before ADR-0065's minifier and saves 87 bytes with it.
- **Not measured:** any real GPU or phone. Before recommending 2048², check on an
  8 GB Android phone that the tab survives the job, how long it takes, and frame
  time against 1024². Check on a 4 GB phone that the menu does not list it.
