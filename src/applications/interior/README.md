# The interior page

A furnished room to walk around, drawn as true to life as a phone can draw it, for looking at rather than for
playing. **[Open it](https://teemuvirkkala.github.io/96k-fps/interior/)** in a desktop browser or on an Android phone.

It is a demo beside the game of this repository, built from the same
[core and modules](../../../docs/spec/concept.md#the-boundary), with a version and [a changelog](CHANGELOG.md) of its own.
It shows how far the picture goes when the size does not count, so it has **no size limit**. It is still
generated: it has no image, model or recipe.

The room is 4 by 5 metres and 2.6 metres tall, with white walls, a wooden floor, a window of 2 by 1.8 metres half a
metre above the floor, red curtains to draw in front of it, and a dining table under the only lamp. A switch on the opposite wall turns the lamp on, and the day into night. On the table
lies a star of red, green, blue and yellow glass, whose green point points at the window until one turns it, and beside it a jigsaw puzzle that somebody has begun. Through the window one sees grass, a rocky shore,
an old timber pier and a rough sea under a sky of fair-weather clouds.

## Controls

- **Phone:** drag on the left to walk and on the right to look.
- **Desktop:** walk with W A S D or the arrow keys. Click to look with the mouse.
- **Curtains:** within 1 metre, drag them open or shut, with a finger or with the mouse button held. While the mouse looks
  around, a ring in the middle of the picture shows that one is in reach, and looking drags it. The lowest 30% of a touch screen
  always walks and looks, also in front of a closed curtain.
- **Star:** within 1 metre, drag it sideways to turn it, with a finger or with the mouse button held. Dragging its left or right side up or down turns it too.
  A finger need not hit it exactly: a little beside it is enough. While the mouse looks around, the same ring
  shows that the star is in reach, and moving the mouse then turns it instead of the player. When let go, it falls into place with the nearest point at
  the window. It is also [a lock](#the-hidden-niche).
- **Puzzle:** within 1 metre, drag a piece over the table, with a finger or with the mouse button held. While the mouse looks around, the same ring shows that a piece is in reach,
  and looking drags it. It turns upright in the hand, and falls into its place when it is let go within 3 cm of it. The picture is upright from the right side of the table.
  On a touch screen look down, so that the pieces are above the lowest 30%.
- **Light switch:** turn around at the start and walk up to it. Within 1 metre, swipe it up for the lamp and the night, and down for the day, as you drag a curtain.
- **Options:** tap or click the gear in the top-left corner, or press Esc.

A distance counts along the floor, from the player to the thing. What one holds slips out of the hand at 1.5 metres.

The line beside the gear shows the frames per second, the average and the worst frame time, and the GPU's time per
frame where the browser can measure it. The options can hide it, and the line at the bottom that explains the controls.

## Options

The room stands still behind them, but shows at once what an option does. The browser remembers all but fullscreen.

- **Textures** is the number of texels along 2 metres of a board. The workers paint the new ones while the old
  ones are still on show. It shows mostly close to the wood, and with every pixel drawn.
- **Full resolution (slower)** draws every pixel of a sharp screen, as in the game. It is listed only where it makes
  a difference.
- **Reflections (slower)** draws the room twice more in each frame, for the floor and the table top. Without it they
  mirror the cube map, as everything else does, which is less exact.
- **Show FPS** is the line of frame times. Without it the corner still says that the page loads, and shows errors.
- **Show HUD** is the gear that opens the options. As in the game, the corner still opens them when it is hidden.
- **Show help** is the line that explains the controls.
- **Fullscreen** fills the screen until it is turned off or the browser leaves it, as on Esc. A browser enters it only
  when asked, so each visit starts without it. It is not listed where the browser has none, as on an iPhone.

A touch screen draws half of the grass outside. `#grass=0.2` in the address draws a fifth of it, and `#grass=0` none.

## How it works

- `scene.rs` has the room, the sun, the sky and the lamp, and what each material does to light
- `cloth.rs` moves the curtains, and `drape.rs` keeps how they hang for the shader, the light and the player's hand
- `star.rs` has the glass star on the table, and bends the sunlight that passes through it
- `story.rs` has [what the things do to each other](#what-one-thing-does-to-another)
- `dial.rs` turns the star and knows its combination, and `panel.rs` opens the niche in the wall
- `puzzle.rs` has the jigsaw puzzle: what its pieces look like, where they lie and what the hand does to them
- `boat.rs` has the rowing boat, and lets it float on the waves
- `switch.rs` is the light switch and those in the niche, and `dimmer.rs` lets the night and the lamp come and go
- `lightning.rs` lets [lightning](#the-lightning) wait and strike, and `disco.rs` moves [the mirror ball](#the-mirror-ball)
- `weather.rs` closes the sky and makes everything wet, and `glass.rs` moves the drops on the window
- `charts.rs` makes the triangles, and gives every surface its points of light in one atlas
- `light.rs` traces the light, and `paint.rs` paints the boards, the plaster and the weave
- `air.rs` finds the colours of the clear sky, and `sky.glsl` looks them up
- `clouds.js` keeps the picture of the clouds, `clouds.frag` draws it, and `clouds.glsl` says where they are
- `outside.rs` has the waves and the pier, and `shore.rs` the ground, the rocks and where grass grows
- `sight.rs` finds what of that shows through the window, and `eye.rs` how a camera would take the view
- `outside.js` draws what is outside, and `outside.vert`, `outside.frag` and `outside.glsl` are its shaders
- `page.rs` is its crate root, `page.js` draws the frame, `hand.js` passes on where the pointer drags a curtain, the star, a piece or the switch,
  `rays.js` runs the workers, `stats.js` shows the frame rate and times as the game does, and `menu.js` has the options
- `interior.vert`, `interior.frag` and `fade.frag` are the room's shaders. `lens.js` and `lens.frag` turn the picture into a photograph

### What one thing does to another

The star, the puzzle, the switches and the weather each know only themselves. What one does to another is a rule in `story.rs`:

```
things -- Facts --> story.rs -- Wishes --> night, lamp, weather, lightning, mirror ball, panel, boat
```

In every tick the things say what is true of them, the rules make wishes of that, and what a wish is for moves there at its own pace. A new rule keeps to these:

- **There is no number for how far the player has come.** A rule reads only the facts that it depends on, so nothing else can hold it up. What needs an order has
  that order to itself, in its own rule.
- **Every wish is found in one place, anew in each tick.** So two rules never pull at the same thing, and which one wins stands in one expression.
- **`story.rs` remembers only what the facts do not tell.** So far that is nothing.
- **An effect is live or lasting.** Rain and the mirror ball are live: they stop with their switch. The niche and the boat last, as the star stays unlocked and a piece stays in its place. A lasting effect
  whose facts can change back needs a memory of its own.
- **A condition is read as it is now,** not as it was when a switch was flipped. If the star decided what a switch does, turning the star would change that at once.
- **What wears out is counted where it happens.** Every switch says how often it was flipped, so that no quick swipe is missed, and a rule compares that with a number: `>=`, not `==`.
  Where each flip counts, up or down, the wish is a number too, as for the lightning. What a wish is for keeps its own time, also if that is 20 seconds.
- **What the player does too early counts later.** A rule asks whether something is so, not whether it just happened. Only where the order is the riddle, as with the star, does it matter.
- **To come true and to show are two steps.** A `Surprise` waits until nobody sees its place, as [the boat](#the-boat) does.

### Curtains

Each is cloth: a grid of points under gravity whose distances hold, hung from rings that slide on the rod with
friction. Rust decides what is in reach, moves the hand no farther than an arm, and lets go when the player walks off.
The rings give way to the hand, push each other and are pulled along by taut cloth. Cloth that is taut slips
through the hand. The player's body pushes the cloth too. A curtain at rest costs nothing.

### The light switch

It is held as a curtain is, by the same hand and with the same ring for a locked mouse. Rust follows the hand's height on the
wall: after 5 cm the rocker snaps over, so a tap does not flip it, and a swipe that is over within a tick does. Down is day
with the lamp off, where the page starts. Up is night with the lamp on. One turns into the other in a third of a second. The night and the lamp are
two wishes of [`story.rs`](#what-one-thing-does-to-another) that both follow this switch, so a rule can part them. A night without the lamp would be all but black, as nothing traces the moon's light in the room.

### Light

Only the curtains, the star, one panel and the light switch move, so Rust traces the light ahead and a frame looks it up. Workers
with an instance of the module each trace rays from every point of the atlas, pass after pass, while the
room is already on show, so the picture gets cleaner over the first seconds. A pass reads only the light of the pass
before it, so the result does not depend on how many workers share it. The sun, seen through the window without the curtains, has
an atlas of its own with finer points, for sharp edges. The shader works out from the curtains' edges in every frame what they
cover of it, so the sun on the floor follows them at once. The rest of the light follows within seconds: the passes go on
with the curtains as they hang then, older passes count less, and the light on show glides to what the last one
found (`fade.frag`). The workers stop once the light is found, and start again when a curtain moves. The curtains scatter some of the light that falls on one side
to the other and let a little of the sun straight through, which makes them glow and tints the floor.

Every ray finds three lights, which never mix: that of a clear day, that of the lamp, and that of [an overcast day](#the-rain). So all are ready when the player flips
the switch, also after a curtain moved: the page only shows another one, and no worker starts. The moon would add
too little beside the lamp to see. The inside of the lamp's shade is as bright as it is small, so some rays go straight to its opening.
The camera takes in more light at night, and sees less yellow in the lamp than there is.

### Surfaces

Shading is physically based, with a colour, a roughness and a metalness for each material.
The floor and the table top mirror the room as drawn from below them, smeared by their roughness. Everything else mirrors
a cube map of the room. `lens.js` finishes the picture as [the post module](../../../docs/spec/concept.md#the-boundary) does, with a glow and
a film curve in `lens.frag`. It is a file of its own because its picture takes half the memory: each colour is kept as the root of `c / (1 + max)`, for
which 10 bits are enough. The other 2 bits say how sharp a pixel is ([the camera](#the-camera)).

Code costs a phone time even where it does not run. So `interior.frag` is compiled once for each `PART`: paint and metal, cloth, the star, the panes
and wood. `PASS` leaves out what a mirror does not show. A mirror is not drawn at all while its floor or table is out of view.

### The glass star

Each of its four points is cast in one colour, and its foot is ground. `interior.frag` follows the eye's ray through
the planes that it is made of: the ray bends where it enters and leaves, turns back where glass mirrors all of it, and
loses more colour the farther it goes. Rust sends the sun's rays through the same planes
and gathers where they land in a texture of the table around the star. So its shadow holds coloured light, sharper than
the points of light could show it. All other light that passes through takes the colour but goes straight on. What is left of that is in the same
texture, once for each of the three lights, as if it came from about where it does in the room. The room's own light is traced without the star. The glass does
not split white light into its colours, and bent sunlight that misses the table is lost. The texture is without the
curtains: the shader takes away what they keep from the place where the light lands.

While the star turns, a worker of its own finds that texture again and again with fewer rays, and once more with all of them when the star rests.
That is always a little behind, the more so the slower the device. An old shadow beside the glass would look like a second star, so the shader turns
the texture along by as much as the star has turned since. What the worker then corrects is small: how the shadow falls away from the sun.

### The hidden niche

The star works like the dial of a safe. A colour counts when the star is let go with it nearest the window, or held still there for half a second. What
only passes the window does not count. The right colours, one after the other, open a niche of 60 by 40 cm in the right
wall, at eye level. A wrong one spoils nothing but the order: start again. The niche stays open until the page is loaded again.

The combination is a secret. `dial.rs` has only a hash of it, and neither the documentation nor the tests say it. That keeps it from whoever reads
the code, but not from whoever tries every order: there are too few of them, and the tests do just that. Keep it out of commits, issues and pull requests.

Its panel has the wall's corners, paint and light, so nothing shows while it is shut. It sinks 24 mm into the wall and slides
towards the window. The light in the niche is traced from the start as if it were open, and the shader
lets in as much of it as the panel does. So it is there at once, and only what the opening changes in the room follows.

### The puzzle

It has 32 pieces. Its picture is the view from the window by day, with one thing that is not there: a rowing boat at the pier. The page takes the picture itself while it loads,
once the first clouds are drawn, with the shaders that draw the real view. So the two always agree.

At first only the lower left corner is laid, three pieces. The others lie about the table, turned any way, always the same. The picture's top is to the left of the window. Every cut between two pieces is a curve of its own,
so each piece fits in one place only. Rust keeps the pieces, as it does the curtains: the hand takes the topmost, which rises a little on the way to the player's eye, so that it shows right over where it would fall.
Let go elsewhere, it lies on what is there. No piece goes over the table's edge or into the star. A piece in its place stays there. Whoever walks off lets go. A reload scatters them again.

The picture of a piece and its light are looked up where it lies. What the pieces shade on the table and on each other comes from one small picture of them from above, how high they lie, which is only drawn anew while one moves.
The mirrors do not show the puzzle.

### The boat

When the last piece is in its place, the boat of the picture lies at the pier outside, too, 5 metres long and tied to two piles. Nobody sees it come: it waits for a frame that shows no part of
the window, whether a curtain covers it or not. From then on it stays until the page is loaded again. [Rain](#the-rain) wets it like the pier.

It goes up and down and leans with the waves that Rust moves, by how high the water stands at its bow, its stern and its sides. The sea knows of no boat, so a lid that is drawn only in depth keeps the water out of it.

### The window

It is triple glazed: the inner sashes hold an insulated glass, two panes with a metal bar between them along the edge, and
the outer ones a single pane. Each mirrors the room with both its sides. `interior.frag` works out all three at once on the innermost one, as the eye's ray crosses them one after
the other, so a pixel is blended once.
The panes of an insulated glass are never quite flat, so each shows the lamp in another place, and the thin film of
metal on one of them colours what it mirrors.

The outer pane is dirty: salt from the sea in thin clouds, streaks where rain ran down, and dust along the frame. It is faint, takes
a little of the view away, and lights up towards the sun.

### The sky

Rust works out how air, haze and ozone scatter sunlight, once and many times over, for a sun that stands still. That is
one small table by height above the horizon. The view, the haze over the sea, the mirrors and the traced light of
the room all read it, so they agree. For the room, clouds are only an average part of that sky.

The clouds are volumes: domes on flat undersides, broken up by three sizes of round bumps. `clouds.frag` follows a ray through
them, and from each place on it another one towards the sun. That is far too slow for a frame. But the player never leaves
the room, and a cloud more than a kilometre away looks the same from all of it. So a frame draws only one small square of
a picture of the whole sky before the window. When the picture is whole, the view goes over to it from the one before while the next is drawn, and
the wind carries both, which hides the change. The first picture is drawn while the page loads. A touch screen has a smaller one.

The sea mirrors the same picture, more blurred the rougher it is, and the clouds' shadows drift over it. For that the sky is kept once more, small and
in one piece, and a frame renews an eighth of it. No cloud passes in front
of the sun as seen from the house, since the traced sunlight on the floor would not follow it. The clouds stand still while the
window is out of sight. Threads of ice high above them are a flat layer.

### The sea

A grid that eight waves move up, down and towards their crests. The heights of the eight add up to 5 m, so no
wave is higher than that from trough to crest, and the largest four fall in and out of step, so that waves of 1
to 5 m come in groups. Rust moves them by the page's clock, and `test/interior.test.mjs` measures them.
Ripples too small for the grid are drawn into a texture that repeats, anew some 30 times a second. Its
mipmaps also say how rough the sea is where they average it, which makes the path of the sun's light right far
away. The smaller ones lie there in two sizes that take turns, and gusts of wind make them stronger in some places than in others, which hides that they repeat.
Real sun on water is far brighter than a screen, so its light is squeezed with a soft shoulder: the path is bright, but
its waves still differ. Seen flat, waves hide each other, which keeps the horizon from turning white.

The foam is not painted on but kept, in a picture of the 96 by 96 metres of water before the window. `stir()` in `outside.frag` moves it on some 30 times a
second. Foam is made where a crest breaks, where water meets rock and where it swirls around a pile. It drifts with the wind, gathers in streaks
along it, is torn by eddies, and is gone after some seconds, but leaves bubbles below the surface that make the water paler. The same picture holds small waves. Water that streams past
a pile starts them, so rings and wakes spread from every pile, and rocks throw the swell back. What foam looks like is a surface as
those of the shore are: lace, whose holes grow as it thins out. Further out than the picture there are only whitecaps, and streaks along the wind.

A chart, drawn once, says how deep the water is, how close land is, how much sky it sees and where the pier and the rocks shade it. Near rocks
the water is dark and murky with sand and weed, and only a thin crest with the sun behind it is still green.

### The shore

Rust makes a few shapes of rock, each a ball broken along planes, worn and cracked. It drops them on the
slope, the largest first, and each comes to rest between those that lie there already. How many points a
rock is drawn with depends on how large it looks from the window, settled once, as the player never leaves the room. In the same way Rust finds which rocks
nobody ever sees, since others or the bank stand before them: only the sun's picture and the one from above have those.
Grass grows where no rock lies. A tuft is one instance, and the vertex shader makes up its blades and bends them with the
wind. The tufts of each list are in no order, so any first part of it is the same lawn, only thinner: a touch screen draws
half, and `#grass=0.2` in the address draws a fifth. As nothing on land moves but the grass, two pictures are
taken once. One is what the sun sees, for the shadows. The other is how high everything stands, seen from above: its mipmaps
say how much of the sky the rocks around a place hide, which darkens gaps and the foot of the grass. That takes a dozen lookups, so the page works it
out once for every place over the shore and keeps it in a volume, which a frame looks up once. The grass takes shadows but casts none.
The surfaces of stone, gravel, lichen and the pier's timber are drawn once into a texture that repeats, with how the surface leans as well as its
colour, so that a frame only looks them up. A rock takes them from three sides, shifted by a number of its own, so no two rocks look the same.

How high above the sea a place is decides what the water did to it. Lowest is a dark, slippery band with weed. Above it the rock is damp in patches, as high
as spray gets, and shines there. Lichen only grows where it is dry. Between the rocks lie logs that the sea has worn and the sun has bleached, sticks and heaps of weed.
Rust strews them where the highest waves leave such things. They are drawn as the rocks are, with three shapes of their own.

### The pier

Its shapes are plain boxes and tubes (`outside.rs`), but none is quite like the next. Each board of the deck is cut and nailed a little differently and some
have warped, posts lean, the railing sags between them and has lost the nails of one board, piles are as thick and as straight as the trees that
they were, and the wind has tilted the lamps. Then `pier()` in `outside.frag` makes them old. The grain, cracks and knots of weathered
timber are a fourth surface beside those of the shore. Each board, post, beam, brace and pile
looks it up along its own grain, from a place and with a tone of its own. Nails, screws and the rust below them lie where the timbers
meet, by the measures in `outside.rs`, and fade where they are smaller than a pixel. Towards the water the piles turn dark, then green with slime, then white with barnacles, with
weed below them. The deck is worn pale along its middle, with a few new boards, a few rotten ones, puddles, and what gulls leave. The paint of the lamps has come off
in flakes, with rust below it.

### The view

What is outside is drawn into the picture after the room and behind it in depth, so only the
pixels of the panes are shaded, and nothing is drawn while the pane is out of sight. Of the rest Rust picks what may show
through the window whenever the view changes: each rock and tuft by a ball around it, and the grids of the ground and the sea in strips
that lead away from the house, each as far as it shows. What the lowest wave still hides is left out too. This does not change the picture. The sea is
drawn before the ground, which it hides most of. Haze from the surf makes what is far away paler, up to the horizon. The mirrors and the traced light see a
clear sky with an even veil of cloud over a plain sea instead.

At night the moon stands where the sun was, so the shadows stay as they are. Its light scatters in the air and the clouds as the
sun's does, so the night is the same view, dimmer and bluer, and mixes with the day while one turns into the other. To that come the moon's
disc, stars where no cloud hides them, and the lamps along the pier, which light its deck and the water.

### The rain

Rain is seen mostly by what it does to everything else, so that is where the work goes. `weather.rs` closes the sky within seconds, and then it falls:

- **The light:** the sun and its shadows go. The sky is one grey sheet, brightest straight up, with torn clouds below it. The room has
  a traced light of its own for that, without any sun.
- **The air:** `outside.vert` lets thousands of drops fall before the window, each as fast as one of its size does. They pass behind and in front of
  the pier as anything there does. Those too far off to be seen one by one are a haze, which hides what is more than a kilometre or two away.
- **What it hits:** wood, stone and grass turn darker and shine, and take a minute to dry. Drops splash on the deck and the rocks, and draw rings in
  the puddles and on the sea.
- **The window:** it is the closest to the eye, so its drops are not painted on but moved one by one (`glass.rs`), up to 12,000 of them. Each sticks to the glass,
  grows with every one that hits it, and runs down once it is too heavy: in fits and starts, taking along what is in its way and leaving beads behind.
  Each is drawn as a lens, which shows the view upside down as a real drop does. It looks up the sky, the colours of the sea and the shore and the pier's lamps, not the picture itself,
  so there is no pier in it.

A touch screen draws half of the drops in the air, but all of those on the window. All of it follows the page's clock and not the frame rate.

### The lightning

It strikes 20 seconds after it is wished for, far out at sea, whatever the weather. `lightning.rs` picks a place that shows between the curtains from where the player stands just then,
unless they are drawn. A strike flashes twice and lasts a little over a second, and the next one waits for it, so there are never more than three flashes in a second: more could bring on a seizure.

`outside.frag` draws it as a jagged line with branches, another one each time, and lights the sky around it, the clouds, the sea and the shore. The room needs no light of
its own for that: that of [an overcast day](#the-rain) comes from the sky alone too, so a flash lends it some of that (`fade.frag`). There is no thunder, as the page has no sound.

### The mirror ball

It is 8 cm wide and comes down through the ceiling of [the niche](#the-hidden-niche). Then four lamps in the colours of the star light up around it, and it turns once in 26 seconds. No light is traced for it. `spots()` in
`interior.frag` follows the way from each place back to the ball instead, and finds which of its mirrors looks there and in which colour. That way has to lead through the niche's opening and past the table's top,
so the spots end where those are in the way, but the lamp and the curtains cast no shadow in them. The colours are those of the star's glass.

Its spots and the flash are as bright in the picture by day as by night. The cube map that metal mirrors shows neither, as it stands still.

### The camera

The day outside is far brighter than the room, and a camera has to choose. `eye.rs` sends a few rays through the picture in every frame to find how much of it
is window that no curtain covers. The more it is, the darker the room gets, so right behind the glass the window's frame stands dark before the bright sea. From deep inside the room
the view is a little too bright instead. It takes about a second to follow, as an eye does. At night both are equally bright.

The ray through the middle of the picture says what the camera focuses on. What is much closer than that is blurred: the frame and the curtains, while one
looks out to sea. `lens.frag` blurs only where something out of focus is near, which the small picture of the glow tells it. The corners of the picture are a little
darker than its middle.

## Build and test

From the root of the repository, after `npm install`:

```sh
npm run build:interior # writes dist/interior/index.html and prints its size
npm run shot:interior  # opens it as a desktop and a phone, and saves screenshots to dist/shots/
npm run serve          # then open http://localhost:8000/interior/
```

- `test/interior.test.mjs` measures the room, the panes, the star and its light, the puzzle, the pier, the boat, the rocks, the waves and the camera, walks in it, drags the curtains, turns the star, opens the niche, finishes the puzzle, flips the switches, lets it rain, waits for lightning, lets the mirror ball down, lights it by day and by night and tries the options.
- `npm run shot:interior` waits until the light has settled, finishes the puzzle and looks out at the boat, walks into a wall, draws the curtains, opens the niche with the star, lets the mirror ball down, turns around, flips the light switch and tries the options.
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
- **Foam's update** and **Ripples' update** leave the water as it was. Each is drawn in every other frame at 60 frames per second.
- **2 of the 4 samples** fails on a device that has no 2 samples.

The light is found once, in the first run, and nothing works on it while frames are timed. So the test does not show what the first
seconds of the page cost. `npm run build:interior` writes the page to `dist/interior/bench/`, and the interior itself holds no code for it. To add a run,
extend `INTERIOR_RUNS` in `bench/frame/interior-runs.js`. The arithmetic is that of [the game's test](../../../docs/development.md#where-the-time-goes).

## Versions

The newest version in [the changelog](CHANGELOG.md) is the page's, and has no other place. A pull request that changes
what this page shows or does adds an entry there. It leaves the version and the changelog of the game alone,
unless the game changes too.
