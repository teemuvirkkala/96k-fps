# ADR-0059: Shade the weapon's display as a lit screen and carve detail in the shader

## Status

Accepted. The frame cost on a real phone is open. Since
[ADR-0067](0067-weapon-data-on-the-host.md) the cuts are recipe data and the
build takes the screen centres from the display blocks.

## Context

The display faces the player all the time. The overlay painted it as a flat
2D rectangle over the finished gun, so it had no frame, reflections or depth,
and lit nothing. The housing around it was blank, and only 208 of 100,000
vertices were left for geometry.

## Decision

Two chamferless blocks in the `display` assembly carry a new material 9: the
rear screen and the one on the left flank, 72 vertices together. Rust generates
them like every other part, so they are occluded and morph with the gun.

`src/overlay.js` draws the readout into a 448 x 192 canvas and uploads it with
mipmaps only when its content changes. Its inputs are the values the old readout
already used. They stay presentation only. The last fifth of the shots turns the
count red.

`gun.frag` maps the image to both blocks from the model position. The rest of
each block is a polymer bezel. The glass is slightly convex, has roughness 0.06
and reflects the corridor. The image is encoded so that the overlay's display
curve returns its authored colours. The smallest mip level, the image's mean
colour, lights the housing around the rear screen.

`cut()` carves a groove along a rounded box by tilting the normal and darkening.
`screw()` builds a slotted head from two cuts. Cuts are placed by hand on flat,
axis-aligned faces and fade out with `detailVisibility` before they reach the
pixel size. There is no noise, as #177 and #183 ask.

## Consequences

The flank screen is now visible while aiming too, not only while inspecting.
Its text is foreshortened there. Carved detail has no silhouette or parallax.
A cut is tied to model coordinates: moving a part means moving its cuts, and a
test checks the screen centres against the recipe.

The fragment shader does more work per weapon pixel: two texture reads and up to
three cuts on the carved faces. 136 vertices remain.
