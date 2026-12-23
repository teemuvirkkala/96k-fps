# ADR-0012: Bloom from a linear scene target

**Status:** Accepted, 2026-12-18.

## Context

The light panels and strips are the brightest things in the corridor, but after tone mapping
they end at a hard edge: nothing suggests the glare of a bright source. The concept's lighting
plan ([item 4](../spec/concept.md#lighting)) calls for bloom on the panels. Bloom needs the
light before tone mapping, while `room.frag` used to tone map into the canvas directly.

## Decision

- **The scene is drawn into its own target:** a 4x multisampled RGBA16F renderbuffer with a
  24-bit depth renderbuffer. `room.frag` writes linear colour (after the haze, before
  exposure) when the uniform `X` is 1. The canvas is created without antialiasing or depth.
- **Passes** (`src/game.js`, `src/shaders/post.frag`), after the scene:
  1. resolve the samples into a full-size RGBA16F texture (`blitFramebuffer`), then drop the
     samples and their depth (`invalidateFramebuffer`), so that a phone need not store them;
  2. extract at a quarter of the width and height: each pixel reads its 4 x 4 block with
     `texelFetch` and keeps `c · max(peak − 1.2, 0) / peak` per pixel, so a strip one pixel
     wide still blooms;
  3. blur horizontally, then vertically, five taps [1 4 6 4 1] / 16, edges clamped, ping-pong
     between two quarter-size textures;
  4. composite to the canvas: scene + 0.08 × glow, then exposure 1.8, ACES and gamma, once.
- **Fallback:** without `EXT_color_buffer_float` or `EXT_color_buffer_half_float`, or if a
  target is incomplete, the scene target is RGBA8, `room.frag` tone maps as before and the
  resolve goes straight to the canvas: no bloom, same image otherwise. `#ldr` in the address
  forces this path for testing.
- Targets are reallocated whenever the canvas size changes (resize, phone rotation).

## Alternatives

- **A mip chain of downsamples and upsamples** gives wider, softer halos at more passes and
  more code. The halo here stays local (about 8 pixels), which suits a restrained look.
- **Thresholding after a bilinear downsample** is cheaper but averages narrow strips below
  the threshold, so they would not bloom.
- **Keeping the canvas multisampled and drawing post on top** is impossible: bloom needs the
  linear scene as a texture.

## Consequences

- Memory at 1280 x 720: about 52 MB of targets (scene colour 29.5 MB, depth 14.7 MB,
  resolve 7.4 MB, two quarter textures 0.5 MB each) plus a 3.7 MB canvas without
  multisampling, against about 37 MB for the old multisampled canvas with depth. The
  fallback uses about the same memory as before.
- Per frame: one resolve and four full-screen triangles (three at a quarter size).
- In the CPU renderer (headless Chromium, 1280 x 720) a frame takes about 440 ms against
  376 ms on the fallback path. To check on a real phone with the HUD.
- +905 packed bytes.
