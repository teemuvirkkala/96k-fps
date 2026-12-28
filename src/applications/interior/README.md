# The interior page

A furnished room to walk around, drawn as true to life as a phone can draw it, for looking at rather than for
playing. **[Open it](https://teemuvirkkala.github.io/96k-fps/interior/)** in a desktop browser or on an Android phone.

It is a demo beside the game of this repository, built from the same
[core and modules](../../../docs/spec/concept.md#the-boundary), with a version and [a changelog](CHANGELOG.md) of its own.
It shows how far the picture goes when the size does not count, so it has **no size limit**. It is still
generated: it has no image, model or recipe.

The room is 4 by 5 metres and 2.6 metres tall, with white walls, a wooden floor, a window of 2 by 1.8 metres half a
metre above the floor, red curtains to draw in front of it, and a dining table under the only lamp. A switch on the opposite wall turns the lamp on, and the day into night. On the table
lies a star of red, green, blue and yellow glass, whose green point points at the window until one turns it. Through the window one sees grass, a rocky shore,
a timber pier and a rough sea under a sky of fair-weather clouds.

## Controls

- **Phone:** drag on the left to walk and on the right to look.
- **Desktop:** walk with W A S D or the arrow keys. Click to look with the mouse.
- **Curtains:** within 2 metres, drag them open or shut, with a finger or with the mouse button held. While the mouse looks
  around, a ring in the middle of the picture shows that one is in reach, and looking drags it. The lowest 30% of a touch screen
  always walks and looks, also in front of a closed curtain.
- **Star:** within 2 metres, drag it sideways to turn it, with a finger or with the mouse button held. While the mouse looks around, the same ring
  shows that the star is in reach, and moving the mouse then turns it instead of the player. When let go, it falls into place with the nearest point at
  the window. It is also [a lock](#the-hidden-niche).
- **Light switch:** turn around at the start. Within 2 metres, swipe it up for the lamp and the night, and down for the day, as you drag a curtain.
- **Options:** tap or click the top-left corner, or press Esc.

The line in that corner shows the frames per second, the average and the worst frame time, and the GPU's time per
frame where the browser can measure it. The options can hide it, and the line at the bottom that explains the controls.

## Options

As in the game without its HUD, nothing on show marks the corner that opens them. The room stands still behind
them, but shows at once what an option does. The browser remembers all but fullscreen.

- **Textures** is the number of texels along 2 metres of a board. The workers paint the new ones while the old
  ones are still on show. It shows mostly close to the wood, and with every pixel drawn.
- **Full resolution (slower)** draws every pixel of a sharp screen, as in the game. It is listed only where it makes
  a difference.
- **Reflections (slower)** draws the room twice more in each frame, for the floor and the table top. Without it they
  mirror the cube map, as everything else does, which is less exact.
- **Show FPS** is the line of frame times. Without it the corner still says that the page loads, and shows errors.
- **Show help** is the line that explains the controls. The corner and Esc open the options without it too.
- **Fullscreen** fills the screen until it is turned off or the browser leaves it, as on Esc. A browser enters it only
  when asked, so each visit starts without it. It is not listed where the browser has none, as on an iPhone.

A touch screen draws half of the grass outside. `#grass=0.2` in the address draws a fifth of it, and `#grass=0` none.

## How it works

- `scene.rs` has the room, the sun, the sky and the lamp, and what each material does to light
- `cloth.rs` moves the curtains, and `drape.rs` keeps how they hang for the shader, the light and the player's hand
- `star.rs` has the glass star on the table, and bends the sunlight that passes through it
- `dial.rs` turns the star, knows its combination and opens the niche in the wall
- `switch.rs` is the light switch, and how far the night has come
- `charts.rs` makes the triangles, and gives every surface its points of light in one atlas
- `light.rs` traces the light, and `paint.rs` paints the boards, the plaster and the weave
- `air.rs` finds the colours of the clear sky, and `sky.glsl` looks them up
- `clouds.js` keeps the picture of the clouds, `clouds.frag` draws it, and `clouds.glsl` says where they are
- `outside.rs` has the waves and the pier, and `shore.rs` the ground, the rocks and where grass grows
- `sight.rs` finds what of that shows through the window
- `outside.js` draws what is outside, and `outside.vert`, `outside.frag` and `outside.glsl` are its shaders
- `page.rs` is its crate root, `page.js` draws the frame, `hand.js` passes on where the pointer drags a curtain, the star or the switch,
  `rays.js` runs the workers, `stats.js` shows the frame rate and times as the game does, and `menu.js` has the options
- `interior.vert`, `interior.frag`, `fade.frag` and `lens.frag` are its shaders

### Curtains

Each is cloth: a grid of points under gravity whose distances hold, hung from rings that slide on the rod with
friction. Rust decides what is in reach, moves the hand no farther than an arm, and lets go when the player walks off.
The rings give way to the hand, push each other and are pulled along by taut cloth. Cloth that is taut slips
through the hand. The player's body pushes the cloth too. A curtain at rest costs nothing.

### The light switch

It is held as a curtain is, by the same hand and with the same ring for a locked mouse. Rust follows the hand's height on the
wall: after 5 cm the rocker snaps over, so a tap does not flip it, and a swipe that is over within a tick does. Down is day
with the lamp off, where the page starts. Up is night with the lamp on. One turns into the other in a third of a second.

### Light

Only the curtains, the star, one panel and the light switch move, so Rust traces the light ahead and a frame looks it up. Workers
with an instance of the module each trace rays from every point of the atlas, pass after pass, while the
room is already on show, so the picture gets cleaner over the first seconds. A pass reads only the light of the pass
before it, so the result does not depend on how many workers share it. The sun, seen through the window without the curtains, has
an atlas of its own with finer points, for sharp edges. The shader works out from the curtains' edges in every frame what they
cover of it, so the sun on the floor follows them at once. The rest of the light follows within seconds: the passes go on
with the curtains as they hang then, older passes count less, and the light on show glides to what the last one
found (`fade.frag`). The workers stop once the light is found, and start again when a curtain or the star moves. The curtains scatter some of the light that falls on one side
to the other and let a little of the sun straight through, which makes them glow and tints the floor.

Every ray finds two lights, one of the sun and the sky and one of the lamp, which never mix. So both are ready when the player flips
the switch, also after a curtain moved: the page only shows the other one, and no worker starts. The moon would add
too little beside the lamp to see. The inside of the lamp's shade is as bright as it is small, so some rays go straight to its opening.
The camera takes in more light at night, and sees less yellow in the lamp than there is.

### Surfaces

Shading is physically based, with a colour, a roughness and a metalness for each material.
The floor and the table top mirror the room as drawn from below them, smeared by their roughness. Everything else mirrors
a cube map of the room. The picture is finished with [the post module](../../../docs/spec/concept.md#the-boundary) and a film curve in `lens.frag`.

### The glass star

Each of its four points is cast in one colour, and its foot is ground. `interior.frag` follows the eye's ray through
the planes that it is made of: the ray bends where it enters and leaves, turns back where glass mirrors all of it, and
loses more colour the farther it goes. Rust sends the sun's rays through the same planes
and gathers where they land in a texture of the table around the star. So its shadow holds coloured light, sharper than
the points of light could show it. All other light that passes through takes the colour but goes straight on. The glass does
not split white light into its colours, and bent sunlight that misses the table is lost. The texture is without the
curtains: the shader takes away what they keep from the place where the light lands.

While the star turns, a worker of its own finds that texture again and again with fewer rays, and once more with all of them when the star rests.
The shadow is therefore a little behind the glass, the more so the slower the device. The table's top is traced anew too, but nothing else in the room, where the star changes too little to see.

### The hidden niche

The star works like the dial of a safe. A colour counts when the star is let go with it nearest the window, or held still there for half a second. What
only passes the window does not count. The right colours, one after the other, open a niche of 60 by 40 cm in the right
wall. A wrong one spoils nothing but the order: start again. The niche stays open until the page is loaded again.

The combination is a secret. `dial.rs` has only a hash of it, and neither the documentation nor the tests say it. That keeps it from whoever reads
the code, but not from whoever tries every order: there are too few of them, and the tests do just that. Keep it out of commits, issues and pull requests.

Its panel has the wall's corners, paint and light, so nothing shows while it is shut. It sinks 24 mm into the wall and slides
towards the window. The light in the niche is traced from the start as if it were open, and the shader
lets in as much of it as the panel does. So it is there at once, and only what the opening changes in the room follows.

### The window

It is triple glazed: the inner sashes hold an insulated glass, two panes with a metal bar between them along the edge, and
the outer ones a single pane. Each pane is blended over what is behind it, the outer one first, and mirrors the room with both its sides.
The panes of an insulated glass are never quite flat, so each shows the lamp in another place, and the thin film of
metal on one of them colours what it mirrors.

### The sky

Rust works out how air, haze and ozone scatter sunlight, once and many times over, for a sun that stands still. That is
one small table by height above the horizon. The view, the haze over the sea, the mirrors and the traced light of
the room all read it, so they agree. For the room, clouds are only an average part of that sky.

The clouds are volumes: domes on flat undersides, broken up by three sizes of round bumps. `clouds.frag` follows a ray through
them, and from each place on it another one towards the sun. That is far too slow for a frame. But the player never leaves
the room, and a cloud more than a kilometre away looks the same from all of it. So a frame draws only one small square of
a picture of the whole sky before the window. When the picture is whole, the view goes over to it from the one before while the next is drawn, and
the wind carries both, which hides the change. The first picture is drawn while the page loads. A touch screen has a smaller one.

The sea mirrors the same picture, more blurred the rougher it is, and the clouds' shadows drift over it. No cloud passes in front
of the sun as seen from the house, since the traced sunlight on the floor would not follow it. The clouds stand still while the
window is out of sight. Threads of ice high above them are a flat layer.

### The sea

A grid that eight waves move up, down and towards their crests. The heights of the eight add up to 5 m, so no
wave is higher than that from trough to crest, and the largest four fall in and out of step, so that waves of 1
to 5 m come in groups. Rust moves them by the page's clock, and `test/interior.test.mjs` measures them.
Ripples too small for the grid are drawn into a texture that repeats, anew for each frame. Its
mipmaps also say how rough the sea is where they average it, which makes the path of the sun's light right far
away. Real sun on water is far brighter than a screen, so its light is squeezed with a soft shoulder: the path is bright, but
its waves still differ. Seen flat, waves hide each other, which keeps the horizon from turning white. Foam lies where crests are steep, behind them, and around rocks and piles.

### The shore

Rust makes a few shapes of rock, each a ball broken along planes, worn and cracked. It drops them on the
slope, the largest first, and each comes to rest between those that lie there already. How many points a
rock is drawn with depends on how large it looks from the window, settled once, as the player never leaves the room.
Grass grows where no rock lies. A tuft is one instance, and the vertex shader makes up its blades and bends them with the
wind. The tufts of each list are in no order, so any first part of it is the same lawn, only thinner: a touch screen draws
half, and `#grass=0.2` in the address draws a fifth. As nothing on land moves but the grass, two pictures are
taken once. One is what the sun sees, for the shadows. The other is how high everything stands, seen from above: its mipmaps
say how much of the sky the rocks around a place hide, which darkens gaps and the foot of the grass. The grass takes
shadows but casts none.
The surfaces of stone, gravel, lichen and the pier's timber are drawn once into a texture that repeats, with how the surface leans as well as its
colour, so that a frame only looks them up. A rock takes them from three sides, shifted by a number of its own, so no two rocks look the same.

### The pier

Its shapes are plain boxes and tubes (`outside.rs`), and `pier()` in `outside.frag` makes them old. The grain, cracks and knots of weathered
timber are a fourth surface beside those of the shore. Each board, post, beam, brace and pile
looks it up along its own grain, from a place and with a tone of its own. Nails, screws and the rust below them lie where the timbers
meet, by the measures in `outside.rs`, and fade where they are smaller than a pixel. Towards the water the piles turn dark, then green with weed, with
shells among it. The deck is worn pale along its middle.

### The view

What is outside is drawn into the picture after the room and behind it in depth, so only the
pixels of the panes are shaded, and nothing is drawn while the pane is out of sight. Of the rest Rust picks what may show
through the window whenever the view changes: each rock and tuft by a ball around it, and the grids of the ground and the sea in strips
that lead away from the house, each as far as it shows. What the lowest wave still hides is left out too. This does not change the picture. The sea is
drawn before the ground, which it hides most of. The view has an exposure of
its own, as the eye takes a bright day and a dim room each by itself. The mirrors and the traced light see a
clear sky with an even veil of cloud over a plain sea instead.

At night the moon stands where the sun was, so the shadows stay as they are. Its light scatters in the air and the clouds as the
sun's does, so the night is the same view, dimmer and bluer, and mixes with the day while one turns into the other. To that come the moon's
disc, stars where no cloud hides them, and the lamps along the pier, which light its deck and the water.

## Build and test

From the root of the repository, after `npm install`:

```sh
npm run build:interior # writes dist/interior/index.html and prints its size
npm run shot:interior  # opens it as a desktop and a phone, and saves screenshots to dist/shots/
npm run serve          # then open http://localhost:8000/interior/
```

- `test/interior.test.mjs` measures the room, the panes, the star and its light, the pier, the rocks and the waves, walks in it, drags the curtains, turns the star, opens the niche, flips the switch, lights it by day and by night and tries the options.
- `npm run shot:interior` waits until the light has settled, walks into a wall, draws the curtains, opens the niche with the star, turns around, flips the light switch and tries the options.
  Add `-- --only desktop` or `-- --only phone` for one.
- `npm run test:frame-bench -- --interior` runs every step of the [test page](#where-the-time-goes) briefly. Add `--place=Window` or `--place=Room` for one place, or `--short` for [what CI runs](../../../docs/development.md#what-ci-runs).
- The Rust is compiled for speed, not for size. CI still shows a table of the page's size, so that growth is seen.
- [Development](../../../docs/development.md) has the rest, which it shares with the game.

### Where the time goes

A slow frame is the graphics card's, and software rendering does not predict what is slow on a phone. To measure one, open the
[test page](https://teemuvirkkala.github.io/96k-fps/interior/bench/) on it, tap **Start**, and copy the table. It runs the published page for
some seconds with one thing switched off at a time, right behind the window and where the player starts, so a minus is what that thing costs.

- **Rocks**, **Grass** and **All of the outside** are not drawn. What is behind them then shows and is shaded, so they cost a little more than the row says.
- The rows on **shading** draw one flat colour in place of what the shader works out. What is left is the cost of the triangles.
- **Leaving out what is not in view** and **Drawing the sea before the ground** undo what the page does to save time, so a plus is what they save.
- **2 of the 4 samples** fails on a device that has no 2 samples.

The light is found once, in the first run, and nothing works on it while frames are timed. So the test does not show what the first
seconds of the page cost. `npm run build:interior` writes the page to `dist/interior/bench/`, and the interior itself holds no code for it. To add a run,
extend `INTERIOR_RUNS` in `bench/frame/interior-runs.js`. The arithmetic is that of [the game's test](../../../docs/development.md#where-the-time-goes).

## Versions

The newest version in [the changelog](CHANGELOG.md) is the page's, and has no other place. A pull request that changes
what this page shows or does adds an entry there. It leaves the version and the changelog of the game alone,
unless the game changes too.
