# The interior page

A furnished room to walk around, drawn as true to life as a phone can draw it, for looking at rather than for
playing. **[Open it](https://teemuvirkkala.github.io/96k-fps/interior/)** in a desktop browser or on an Android phone.

It is a demo beside the game of this repository, built from the same
[core and modules](../../../docs/spec/concept.md#the-boundary), with a version and [a changelog](CHANGELOG.md) of its own.
It shows how far the picture goes when the size does not count, so it has **no size limit**. It is still
generated: it has no image, model or recipe.

The room is 4 by 5 metres and 2.6 metres tall, with white walls, a wooden floor, a window of 2 by 1.8 metres half a
metre above the floor, red curtains that cover part of it, and a dining table under the only lamp.

## Controls

- **Phone:** drag on the left to walk and on the right to look.
- **Desktop:** walk with W A S D or the arrow keys. Click to look with the mouse.
- **Options:** tap or click the top-left corner, or press Esc.

The line in that corner shows the frames per second, the average and the worst frame time, and the GPU's time per
frame where the browser can measure it.

## Options

As in the game without its HUD, nothing on show marks the corner that opens them. The room stands still behind
them, but shows at once what an option does. The browser remembers them.

- **Textures** is the number of texels along 2 metres of a board. The workers paint the new ones while the old
  ones are still on show. It shows mostly close to the wood, and with every pixel drawn.
- **Full resolution (slower)** draws every pixel of a sharp screen, as in the game. It is listed only where it makes
  a difference.
- **Reflections (slower)** draws the room twice more in each frame, for the floor and the table top. Without it they
  mirror the cube map, as everything else does, which is less exact.

## How it works

- `scene.rs` has the room, the sun, the sky and the lamp, and what each material does to light
- `charts.rs` makes the triangles, and gives every surface its points of light in one atlas
- `light.rs` traces the light, and `paint.rs` paints the boards, the plaster and the weave
- `page.rs` is its crate root, `page.js` draws the frame, `rays.js` runs the workers, `stats.js` shows the
  frame rate and times as the game does, and `menu.js` has the options
- `interior.vert`, `interior.frag` and `lens.frag` are its shaders

### Light

Nothing in the room moves, so Rust traces the light once and a frame only looks it up. Workers
with an instance of the module each trace rays from every point of the atlas, pass after pass, while the
room is already on show, so the picture gets cleaner over the first seconds. A pass reads only the light of the pass
before it, so the result does not depend on how many workers share it. The sun, seen through the window, has
an atlas of its own with finer points, for sharp edges. The curtains scatter some of the light that falls on one side
to the other and let a little of the sun straight through, which makes them glow and tints the floor.

### Surfaces

Shading is physically based, with a colour, a roughness and a metalness for each material.
The floor and the table top mirror the room as drawn from below them, smeared by their roughness. Everything else mirrors
a cube map of the room. The picture is finished with [the post module](../../../docs/spec/concept.md#the-boundary) and a film curve in `lens.frag`.

## Build and test

From the root of the repository, after `npm install`:

```sh
npm run build:interior # writes dist/interior/index.html and prints its size
npm run shot:interior  # opens it as a desktop and a phone, and saves screenshots to dist/shots/
npm run serve          # then open http://localhost:8000/interior/
```

- `test/interior.test.mjs` measures the room, walks in it, lights it and tries the options.
- `npm run shot:interior` waits until the light has settled, walks into a wall, turns around and tries the options.
  Add `-- --only desktop` or `-- --only phone` for one.
- The Rust is compiled for speed, not for size. CI still shows a table of the page's size, so that growth is seen.
- [Development](../../../docs/development.md) has the rest, which it shares with the game.

## Versions

The newest version in [the changelog](CHANGELOG.md) is the page's, and has no other place. A pull request that changes
what this page shows or does adds an entry there. It leaves the version and the changelog of the game alone,
unless the game changes too.
