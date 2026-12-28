# Changelog of the interior page

All notable changes of [the interior page](README.md), which has versions of its own. They follow
[Semantic Versioning](https://semver.org/). The newest one here is what the build puts in the page's title.
The game has [its own changelog](../../../CHANGELOG.md).

## 0.16.0-alpha

- The page can show lightning ([how](README.md#the-lightning)): a flash far out at sea that lights up the clouds, the water and the room. It takes its time.
- It can show a small mirror ball too ([how](README.md#the-mirror-ball)), whose spots in the colours of the glass star wander over the walls, the floor, the table and the curtains.
- No phone has measured either yet.
- The page grows by 2,281 bytes to 106,802.

## 0.15.1-alpha

- What one thing in the room does to another now stands in one file ([how](README.md#what-one-thing-does-to-another)). Nothing looks or works differently, but for the panel of the niche, which stirs one tick later.
- The night and the lamp are two things that both follow the light switch, so that one can come without the other. Every switch counts how often it is flipped. Nothing uses either yet.
- The page grows by 125 bytes to 104,521.

## 0.15.0-alpha

- The glass star no longer leaves copies of itself on the table while it turns. Its coloured shadow stayed behind until a worker had found it anew, most of all in the sun. It now turns with the glass at once ([how](README.md#the-glass-star)).
- The star is easier to turn on a touch screen. A finger may miss it by 48 pixels, and dragging its left or right side up or down turns it too, not only sideways. A piece of the puzzle right under the finger goes first.
- The shadow below the star in the light of the sky, of the rain and of the lamp is sharper, and turning the star no longer starts the workers that trace the room.
- No phone has tried this yet.
- The page grows by 680 bytes to 104,396.

## 0.14.0-alpha

- A gear in the top-left corner shows where the options are. The new option Show HUD hides it, and the corner works without it too.
- Curtains, the star, the pieces of the puzzle and the light switch are in reach from 1 metre in place of 2, measured along the floor. What one holds slips out of the hand at 1.5 metres in place of 2.8.
- The hidden niche is at eye level.
- The page can show rain ([how](README.md#the-rain)): a closed sky with a traced light of its own, drops that fall, splash and draw rings, wet wood and stone, and drops on the window that join, run down and bend the view. No phone has measured it yet.
- The page grows by 6,286 bytes to 103,716.

## 0.13.0-alpha

- A jigsaw puzzle of 32 pieces lies on the table, with three of them laid in its lower left corner. Within 2 metres, drag the others with a finger or with the mouse button held ([how](README.md#controls)). A piece falls into its place from 3 cm away and stays there.
- Its picture is the view from the window by day, but for a rowing boat at the pier. Once the puzzle is whole the boat is there, but it only comes [while the window is out of sight](README.md#the-boat).
- Looking exactly along a wall no longer blurs the picture. The camera took the wall beside the player for what they look at.
- On a cloud machine the page takes some 3 seconds longer to load, for the puzzle's picture. No phone or graphics card has measured any of this yet.
- The page grows by 11,191 bytes to 97,430.

## 0.12.0-alpha

- A frame takes less work. The rocks that nobody can see from the room are left out, those further off have fewer points, and how much of the sky a place on the shore sees is worked out once instead of in every pixel.
- The room's shader is split by material, the three panes of glass are drawn as one, and a mirror is only drawn while its floor or table is in view. The picture takes half the memory.
- Foam gathers where it is made: where waves break, against the rocks and around the piles. From there it drifts in streaks along the wind and thins out to lace. Every pile has its wake, and rings that spread from it ([how](README.md#the-sea)).
- The sea no longer looks tiled. Gusts darken it in large patches, and near the rocks it is dark and murky in place of turquoise.
- The pier is worn: uneven boards, some new and some rotten, leaning posts, a sagging railing, stains and puddles, rust on the lamps, and slime, barnacles and weed on the piles.
- The rocks have a wet line, damp patches where spray hits them, and driftwood, sticks and weed between them.
- The sun counts for more: darker shadows and undersides of clouds, a sharper path of light on the water, and haze near the horizon.
- The picture is taken as by a camera ([how](README.md#the-camera)). The room and the window's frame darken as the view fills the picture, what is close blurs while one looks out to sea, the outer pane has salt and dust on it, and the corners are a little darker.
- With software WebGL a frame right behind the window takes about a third less time than before, all of this included. No phone has measured any of it yet.
- The page grows by 7,412 bytes to 86,239.

## 0.11.0-alpha

- The glass star on the table turns. Within 2 metres, drag it sideways with a finger or with the mouse button held ([how](README.md#controls)). It falls into place with a point at the window, and its coloured shadow turns with it.
- It is the dial of [a hidden niche](README.md#the-hidden-niche) of 60 by 40 cm in the wall: the right colours towards the window, one after the other, open it. Which ones is a secret.
- The star can also be taken in the lowest part of a touch screen, which otherwise only walks and looks.
- No phone or graphics card has measured the turning star yet. On a cloud machine its shadow takes about 20 ms to find while it turns, in a worker of its own.
- The page grows by 1,903 bytes to 78,827.

## 0.10.0-alpha

- The page draws only those rocks, blades of grass and parts of the ground and the sea that show through the window. From where the player starts these are about an eighth of the triangles, and right behind the window about two thirds.
- The sea is drawn before the ground, so that the sea floor below it is no longer shaded.
- The pier casts its shadow on the sea, as it always should have. Until now its shadow map was drawn from the grass by mistake.
- [A test page](README.md#where-the-time-goes) times the page on a phone with one thing switched off at a time.
- No phone has measured any of this yet.
- The page grows by 2,829 bytes to 76,924.

## 0.9.0-alpha

- A light switch, a white rocker on the wall opposite the window. Swipe it up and down as you drag a curtain ([how](README.md#controls)). Down is day with the lamp off, up is night with the lamp on. The page starts with it down, so the lamp is off by day now.
- Night outside has a moon among moonlit clouds, with its path on the sea, stars, and light from the lamps along the pier.
- The light of the day and that of the lamp are traced apart, so the switch shows at once and the curtains count for both. A pass takes a worker about a tenth longer than before.
- The light from the inside of the lamp's shade is found evenly, where it was in blotches.
- No phone or graphics card has measured the night yet.
- The page grows by 3,590 bytes to 74,095.

## 0.8.0-alpha

- The sea looks like water in the sun from where the player starts: blue-grey, with a bright, broken path of light. It used to be nearly white there.
- The pier's reflection in the waves no longer has thin dark outlines.
- The pier is of weathered timber: grain, cracks and knots, boards that differ from each other, nails and screws with rust below them, and a deck worn pale along its middle. Its piles go from dry wood to a dark wet foot with weed and shells.
- The pier takes about 5.6 MB more graphics memory. No phone or graphics card has measured the new view yet: with software WebGL, and before the new sky, a frame at the glass took about 4% longer.
- The page grows by 1,033 bytes to 70,505.

## 0.7.0-alpha

- The window shows a [realistic sky](README.md#the-sky). Its blue, the pale horizon and the glow around the sun come from how air, haze and ozone scatter light.
- The clouds have volume: heaps with flat, shaded undersides and bright rims against the sun, under thin threads of ice. They drift and slowly change.
- The sea mirrors the clouds, and their shadows drift over it. Its glitter no longer turns to an even glare towards the horizon.
- The light in the room comes from the same sky. The view outside is brighter, and white in it looks white.
- The page draws the first clouds while it loads, which can make it start later on a slow graphics card.
- No phone or graphics card has measured the sky yet. On a cloud machine without one, a frame at the window takes about a sixth longer.
- The page grows by 4,585 bytes to 69,472.

## 0.6.0-alpha

- [The options](README.md#options) can hide the line of frame times and the line that explains the controls. The browser remembers both.
- Fullscreen is an option too, where the browser has it.
- On a low screen the options stand in two columns, so that they fit.
- The page grows by 263 bytes to 64,887.

## 0.5.0-alpha

- A star of cast glass lies on the table, with a red, a green, a blue and a yellow point. The green one points at the window. It bends what one sees through it, and the sun shines through it onto the table in its colours.
- The window is triple glazed: an insulated glass of two panes in the inner sashes, with a metal bar around its edge, and a single pane in new outer sashes. Each pane mirrors the room a little, so the lamp shows more than once, and the view is a little dimmer.
- The table top mirrors the room as exactly as the floor does. Until now only its documentation said so.
- No phone or graphics card has measured the star or the panes yet.
- The page grows by 6,355 bytes to 64,624.

## 0.4.0-alpha

- The curtains are cloth that moves. Close to one, hold the mouse button and drag it open or shut, or drag it with a finger ([how](README.md#controls)). The rings slide along the rod, the folds bunch and stretch, and the cloth sways when you let go or brush past it.
- The sun on the floor and the table follows the curtains at once, and the rest of the room's light within seconds.
- On a touch screen the lowest part always walks and looks, also in front of a closed curtain.
- No phone or graphics card has measured the moving curtains yet. On a cloud machine they take about 1.5 ms of a frame while they move, and nothing at rest.
- The page grows by 9,827 bytes to 58,269.

## 0.3.0-alpha

- The window shows a sharp view in place of a blurred garden: grass, a rocky shore, a timber pier with lamps, a cloudy sky and the open sea.
- The sea has real waves, 1 to 5 metres from trough to crest. They come in groups, break into foam and wash around the rocks and the piles.
- The shore is of separate rocks, from small stones to boulders, that lie in each other's gaps. The stone has grain, pits, cracks and lichen, and is dark and wet near the water. Blades of grass grow between the rocks and sway in the wind.
- A touch screen draws half of the grass, and [the address](README.md#options) can ask for less.
- The sun stands further to the right, so that it glitters on the sea behind the pier. The player starts a metre closer to the window.
- No phone or graphics card has measured the new view yet. It costs nothing while the window is out of sight.
- The page grows by 16,860 bytes to 48,442.

## 0.2.0-alpha

- The page has [options](README.md#options): how fine the textures are, full resolution on a sharp screen, and reflections. Tap the top-left corner, which nothing marks, or press Esc. The picture behind them shows at once what each one does, and the browser remembers them.
- It starts as it did, with the same picture.
- The page has a version, a changelog and documentation of its own.

## 0.1.0-alpha

Published with version 0.74.0-alpha of the game, whose version it had.

- A room of 4 by 5 metres to walk around, with white walls, a wooden floor, a window behind red curtains, and a dining table under the only lamp.
- Its light is traced while the room is already on show, so the picture clears over the first seconds. The sun shines through the curtains and tints the floor.
- It shows the frame rate and the frame times, and has no size limit.
