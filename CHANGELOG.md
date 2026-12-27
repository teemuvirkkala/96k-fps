# Changelog

All notable changes. Versions follow [Semantic Versioning](https://semver.org/).

## 0.75.0-alpha

- The window of [the interior page](docs/spec/concept.md#the-interior-page) shows a sharp view in place of a blurred garden: grass, a rocky shore, a timber pier with lamps, a cloudy sky and the open sea.
- The sea has real waves, 1 to 5 metres from trough to crest. They come in groups, break into foam and wash around the rocks and the piles.
- The shore is of separate rocks, from pebbles to boulders, that lie in each other's gaps. Blades of grass grow between them and sway in the wind. Rocks shade each other and the grass, and the gaps between them are dark.
- The stone has grain, pits, cracks and stains, with crusts of lichen above the spray and a dark, wet foot below it.
- A touch screen draws half of the grass. `#grass=0.2` in the address draws a fifth of it.
- The sun stands further to the right, so that it glitters on the sea behind the pier. The player starts a metre closer to the window.
- No phone or graphics card has measured the new view yet. It costs nothing while the window is out of sight.
- The interior page grows by 16,944 bytes to 47,190. The game and the other pages do not change.

## 0.74.0-alpha

- A new page apart from the game, [the interior page](docs/spec/concept.md#the-interior-page): a room of 4 by 5 metres to walk around, with white walls, a wooden floor, a window behind red curtains, and a dining table under the only lamp. It is published at `interior/`, and `npm run build:interior` builds it.
- Its light is traced while the room is already on show, so the picture clears over the first seconds. The sun shines through the curtains and tints the floor.
- It shows the frame rate and the frame times as the game does, and has no size limit. No phone or graphics card has measured it yet.
- The game and the other pages do not change.

## 0.73.0-alpha

- The game loads as a simulation that comes up: a grid, then the level's wires, then each material as it is made, then the light, until the real picture spreads from the player outwards. It ends with "LOADING COMPLETED", and then the player can move ([how](docs/spec/concept.md#loading-screen)). Each step shows what is really there.
- The game starts straight in the level. The menu no longer opens at the first visit on a phone.
- The page unpacks its script and its Wasm side by side in two workers, and stays free meanwhile. In Chromium on a cloud machine this took 0.38 s in place of 0.51 s. The last steps of the loading screen add about 1.1 s before the player can move. No phone has timed either.
- The frame test of a moving door also works on a device that draws only a few frames per second.
- The pause menu's start-up times say when the game was playable.
- The game grows by 2,383 bytes to 84,071, and the core page by 60 to 32,354. The other pages do not change.

## 0.72.0-alpha

- The windows of the service bay and the cargo hall show real rooms: a lab each, with a lamp, a bench, screens and cabinets. They used to be a picture painted on the wall. The glass is bulletproof, so nothing breaks it and nobody gets in.
- Maps have [windows](assets/maps/README.md#windows): a connection `{"op":"window"}` that light passes and bodies and shots do not. A room that only windows join lies behind glass, and the checks refuse anything in it that a player must reach. The material `observation` is gone.
- A level can have 48,000 vertices in place of 36,000, and a map 48 fixtures in place of 32.
- The game draws two more lamps. No phone has measured them yet.
- The game grows by 269 bytes to 81,688. The core page grows by 30 bytes to 32,294, the walkable page by 16 to 7,641, and the minimal page does not change.

## 0.71.5-alpha

- A moving door costs less. Only the lamps whose light gets as far as the door draw their shadow maps again, and each map takes only what lies within its lamp's reach, not the whole level. The first lift works through 37,000 vertices per frame in place of 250,000, and the airlock's inner door, which shuts just before the island loads, through 17,000 in place of 178,000. The picture stays the same to the pixel. No phone has measured it.
- The phone's frame test times a moving door on a [page of its own](docs/development.md#where-the-time-goes), `?door`.
- The island behind the airlock loads with fewer dropped frames. Its programs compile right after the game's first frame, on a phone behind the menu, and no longer in the airlock. The rest is spread over about 10 s from the moment the inner door shuts, up from about 6 s ([how](docs/spec/concept.md#the-island)). Who solves the lock sooner waits for the outer door.
- The game grows by 278 bytes to 81,419, and the core page by 161 to 32,264.

## 0.71.4-alpha

- The glow around bright light is weaker. A lamp's highlight on the gun no longer glows more than the lamp itself, which covered the muzzle in a square haze. The glow of lamps fades sooner with distance.
- The game grows by 6 bytes to 81,141, and the core page by 7 to 32,103.

## 0.71.3-alpha

- A page without code of the game leaves out the materials that its level cannot draw (#392). The core page drops the pipe, the cargo container and the station finishes, and shrinks by 473 bytes to 32,096. Its room looks as before.
- The game draws all ten materials, so its page does not change. Its unused operators, meshes, enemies and maps were already left out.
- `npm run live-assets` lists what each page keeps of the recipes and why ([how](docs/size.md#what-each-page-keeps)).
- The build refuses a mistake in a material that no layer names, too.

## 0.71.2-alpha

- The page packs each shape of the weapons as one flat row with its mirror image and copies, in place of nested blocks ([ADR-0120](docs/adr/0120-flat-weapon-rows.md)). The weapons look as before.
- The game shrinks by 129 bytes to 81,135. The other pages do not change.

## 0.71.1-alpha

- A part of an enemy can keep less of the rooms' scuffs and stains: `detail` names the detail map and a strength in percent ([how](assets/enemies/README.md#surface-detail), #396). It adds no texture and no texture read.
- No enemy uses it yet, so the game looks as before and its page does not grow.

## 0.71.0-alpha

- Fixtures of a map that differ in a few numbers can share a [template](assets/maps/README.md#fixture-templates) ([ADR-0118](docs/adr/0118-fixture-templates.md), #393). The two vents of the starting corridor do. Parameters are written as in the fragments of materials. A mistake names the argument, or the variant and the template's field.
- The maps and the level do not change.

## 0.70.1-alpha

- Materials can share rows as [fragments](assets/materials/README.md#fragments), with typed parameters and a list of the values that they give (#391). The build puts the rows in before it compiles. `tall-wall-plates` and `full-wall-plate` take the plate, its raised centre and the wear from `plate-base`.
- `check_recipes`, `preview_material`, `measure_cost`, `describe_recipe` and `npm run fit` know them. A mistake in a fragment names the material and the row that uses it.
- `check_recipes` also gives the change behind a mistake if that change is to what leads there, such as an argument.
- The page does not change.

## 0.70.0-alpha

- The game is packed with its own context-mixing packer in place of deflate ([ADR-0117](docs/adr/0117-ship-the-packer.md)), which was due from 90% of the budget. The page shrinks by 16,269 bytes to 81,264. The script and the Wasm inside do not change, so the game plays and looks as before. The other pages stay on deflate.
- The game starts later, since the page unpacks itself in JavaScript: by about 0.35 s in Chromium on a cloud machine. No phone has timed this page. An older and smaller one took 0.4 s on a phone, so expect more than that.
- The size table of the build and of CI gives the packed bytes of each part of the game, which add up to its page. `npm run system-size` shares them out by the bits that the packer spends on each byte.
- `npm run bench:cm-pack` still compares the packer with deflate and tunes its settings ([how](tools/cm/README.md)).

## 0.69.3-alpha

- When the browser loses the graphics device, the game says so with the times of its start, and loads itself again once the browser can draw. The picture used to stay blank, white on Windows, with the HUD still over it. A page that loses it again within a minute stays on the message. What makes a laptop lose it is not known yet.
- The game grows by 114 bytes to 97,533. The other pages do not change.

## 0.69.2-alpha

- No strip of ground hangs in the open door to the island any more. It was the skirt that hides gaps between two patches of the hill, which reached down into the airlock.
- The frame rate should no longer drop as the airlock shuts behind the player. The island grew by five rows per tick, and on a slow phone a tick of the heaviest rows could take longer than it lasts, so each frame had more to catch up on than the last. Now every tick takes an even share, and the needless part of the work is gone. It takes as long as before. No phone has measured it.
- Points of the island move by less than 0.1 mm.
- The game grows by 81 bytes to 97,367. The other pages do not change.

## 0.69.1-alpha

- The recipe server checks changes to any recipes before a file changes ([ADR-0115](docs/adr/0115-one-patch-for-checks-and-previews.md), #365). `check_recipes` takes materials, meshes, enemies, weapons, maps, plants and sounds in one call and runs the build's compilers on them and on what uses them. It returns every mistake with a code, the path of the field and the change behind it, or the compiled sizes and what is used of the limits.
- Every preview takes the same `changes`, with paths that start with the kind, and `before` for a picture of the files on disk from the same place. `preview_material` takes a material by its name. `baseHashes` refuses changes written for a file that is another one by now. The older arguments still work.
- `measure_cost` can remove a whole recipe.
- The page does not change.

## 0.69.0-alpha

- Maps can place the meshes of `assets/meshes`, as a fixture or as a crate (#272). The mesh is drawn and shots meet its triangles, while the box around it blocks the body and leaves the contact shadow ([ADR-0116](docs/adr/0116-meshes-in-maps.md)). A crate with a mesh breaks as a box of its size does. A room or connection takes at most 2,400 vertices of meshes.
- `preview_map` shows them, and the listing of a map names the meshes in use.
- No level uses one yet, so the page does not change. The first would cost about 890 bytes and the next ones about 30 each.

## 0.68.2-alpha

- A fourth page, [the walkable page](docs/spec/concept.md#the-walkable-page), is one room to walk around with the movement, collision and controls of the game, and none of its rendering (#380). `npm run build:walkable` builds it, and it takes 7,606 bytes.
- The level module is split into [modules by concern](docs/spec/concept.md#the-boundary): collision, movement, environment, materials, lighting, shadows, post, input and animation ([ADR-0114](docs/adr/0114-modules-by-concern.md)). A page can leave out shadows or post with their shaders and targets. Each page has a folder in `src/applications/`.
- `npm run module-size` measures [what each module costs](docs/size.md#the-optional-modules).
- The game and the core page look and play as before. The game grows by 106 bytes to 97,323 and the core page by 110 to 32,542, for the boundaries between the modules. The minimal page does not change.

## 0.68.1-alpha

- The core gets a page's WebGL2 context, or stops with the reason, and sizes its canvas (`openGl` and `fitCanvas` in `src/core/render.js`). Each of the three pages had its own copy.
- The core has unit tests of its own in `src/core/tests/`: the error of the fast sine, boxes without a chamfer, faces left out, and fitted tiles.
- The pages look as before. The game grows by 23 bytes to 97,217, the core page by 27 to 32,432 and the minimal page by 45 to 3,370.

## 0.68.0-alpha

- The corridor, service bay and terminal share a research station design with staggered plates, amber lamps, instruments and observation windows.
- Map recipes place depth signs, exposed rock, concrete and hazard stripes from one shared material. Themes can now have up to 20 items.

## 0.67.9-alpha

- The recipe server finds recipes and says how they are written ([ADR-0113](docs/adr/0113-recipe-formats-as-data.md), #364). `list_recipes` lists the documents of a kind, `get_recipe` returns one whole, and `describe_recipe` gives its fields, limits, defaults and rules with a small example of each operation. They cover materials, weapons, enemies, meshes, plants, maps and sounds, and need no build.
- Two rooms with one ID in a map are a proper error. The map compiler used to crash.
- A weapon recipe with a size of 0, a coordinate over 8 or a mount with a third number is refused with the name of its field.
- The page does not change.

## 0.67.8-alpha

- The core page and the minimal page build without the files of the game and of the modules they do not use (#361, stage 3). The build picks its inputs first: the minimal page needs no map compiler, and the core page reads no enemy, mesh, plant or music and has its map in `assets/core-page/`. Each page gets only the shared values of its own layers. [What each page needs](docs/development.md#what-each-page-needs) lists the files, and a test builds both pages from those alone.
- The three pages have the same sizes as before: 96,447, 32,021 and 3,325 bytes. The README has a new picture, with reflections.

## 0.67.7-alpha

- Plants on the island no longer pop in as you walk. Ferns and herbs grow out of the ground from 21 m to 16 m away, where a line of them used to appear at full size every 1.5 m. Trees far off shrink away or grow one by one, by their own distance, where a whole row of blocks used to change every 80 m, which reshaped the mountain's ridge.
- Trees thin out up to 80 m closer than before, and no more of them are drawn. No phone has measured it.
- The page grows by 126 bytes to 96,447. The core page does not change.

## 0.67.6-alpha

- A third page, [the minimal page](docs/spec/concept.md#the-minimal-page), draws one solid in perspective with the game's own geometry and WebGL code (#361, stage 2). `npm run build:minimal` builds it, and it takes 3,325 bytes with its loader.
- `src/core/` holds only what that page needs too: maths, boxes, the camera's projection and WebGL helpers. Walking, collision, the level's records, light, materials and the renderer are [the level module](docs/spec/concept.md#the-level-module), `src/modules/level/`, which the game and the core page take in.
- The game and the core page look and play as before, with the same shaders. The game shrinks by 16 bytes to 96,321, and the core page by 9 to 32,021.

## 0.67.5-alpha

- Audio is the first optional module (#361, stage 1). The synth, the playback of cues and the compiler of cues lie in `src/modules/audio/`, which uses the core and nothing of the game ([ADR-0111](docs/adr/0111-optional-modules.md)). The core page builds without them, and without reading a weapon or a cue.
- The game looks, plays and sounds as before, with the same page of 96,337 bytes. The core page has the same code too, and shrinks by 3 bytes to 32,030.

## 0.67.4-alpha

- The core page has a crate root of its own, `src/core_page.rs`, with a state of its own and only its exports (#359, stage 4). `src/lib.rs` is the game's alone, and the Cargo feature `game` is gone. What both roots need, such as the checks of a material layer, is in `src/core/`.
- The game looks and plays as before. Its page grows by 1 byte to 96,337, and the core page shrinks by 31 bytes to 32,033.

## 0.67.3-alpha

- The renderer lies in `src/core/` (#359). What the game draws around the level, such as the gun, moving parts, bolts, the island and the reflections, is in `src/passes.js` and comes in through [four places in a frame](docs/spec/concept.md#the-boundary). The switch `FULL` is gone.
- The game looks and plays as before, with the same shaders. Its page grows by 26 bytes to 96,336, and the core page shrinks by 250 bytes to 32,064.

## 0.67.2-alpha

- The synth and the playback of its cues lie in `src/core/`, so another game can bring its own sounds (#359, stage 3). What is left in `src/audio.js` is when the game's sounds play.
- Every sound has the same samples and plays as before. The page grows by 26 bytes to 96,310, and the core page, which is silent, stays at 32,314.

## 0.67.1-alpha

- The shaders of the level, its lamps' shadows and the post passes lie in `src/core/shaders/` (#359). What the game adds, such as daylight, reflections, the ripple of a broken shield and the weapon's contact shade, comes in through named slots from `src/shaders/slots/`.
- The game's shaders are the same as before, byte for byte, and its page stays at 96,284 bytes. The core page shrinks by 749 bytes to 32,314, because its shaders no longer hold any of that.

## 0.67.0-alpha

- The weapons look used. Scuffs and stains break up plates that were one flat colour, and metal is rubbed bare along its edges. The marks come from the detail map that the room already uses ([ADR-0110](docs/adr/0110-worn-weapons.md)), and `wear` in the finishes says how much each material takes.
- The orange and red lights on the weapons look like small lenses, darker towards the rim, in place of flat discs.
- The weapon's display has faint scan lines over its digits and bars, and its big number glows.
- Each pixel of the weapon costs two more texture reads. No phone has measured it.
- The page grows by 189 bytes to 96,284. The core page does not change.

## 0.66.5-alpha

- Movement, look, touch and pause are one file in `src/core/`, used by the game and the core page (#339). They were written twice, once between the weapon's controls.
- The game plays as before. Its page grows by 97 bytes to 96,095, and the core page by 144 bytes to 33,063: the shared file has names and hooks that neither needed alone.

## 0.66.4-alpha

- Rust decides what the page draws of the island and what it loads next (#339). Each frame it lists the draws in memory, and JS carries them out. Rules of distance, view, order and detail now have tests that need no browser.
- Ferns and herbs grow where Rust says (#332), so they stand in other places than before, as dense and by the same rules. Of the trees far off, the same ones are drawn whichever way the player looks. Else the island looks and loads as before. No phone has measured it.
- The page grows by 1,437 bytes to 95,998: the rules take 3,364 bytes more as Wasm, and JS and shaders 2,007 less. The core page grows by 1 byte to 32,919.

## 0.66.3-alpha

- Red digits and bars on the weapon's display no longer repeat faintly around it while it cools, charges or runs low. The composite spread red light over the weapon with 24 samples a pixel, too few for thin digits, and only the display was bright enough to feed it. That glow is gone, so red now looks like the display's other colours.
- `npm run shot:weapon-light` also draws a red display, and fails if light spills from it.
- The page shrinks by 28 bytes to 94,561, and the core page shrinks by 36 bytes to 32,918.

## 0.66.2-alpha

- The state and the code of a start, a tick and a frame are split into the core's and the game's (#339). Doors, collision, geometry, baked light, rays and the building of a level now lie in `src/core/`, and [the concept](docs/spec/concept.md#the-boundary) says what is left.
- The game plays and looks as before. Its page grows by 40 bytes to 94,589, because the core's work now runs in steps of its own, and the core page shrinks by 426 bytes to 32,954: it no longer contains rules of the game that it never used.

## 0.66.1-alpha

- What any game could use has a folder of its own, `src/core/`: maths, clock, movement, structural records, lights and materials so far (#339). Nothing in it names the game ([ADR-0109](docs/adr/0109-core-boundary.md)), and a test compiles it alone to check that.
- The game plays and looks as before. Its page grows by 11 bytes to 94,549, because the compiler orders its functions differently, and the core page shrinks by 7 bytes to 33,380.

## 0.66.0-alpha

- The stairs up to the maintenance route and the ramp back down have ribs, beams and light strips like the rooms they join, and a lamp each (#223). The strips climb with the slope.
- A map theme works on stairs and ramps, and a map's default theme covers them ([ADR-0107](docs/adr/0107-themes-on-slopes.md)). Pipes do not climb yet: the build leaves them out and lists them.
- The level has 1,272 more vertices, 4%. No phone has measured it. Only the two shafts have one more lamp, seven in place of six.
- The page grows by 201 bytes to 94,538.

## 0.65.1-alpha

- Enemies are drawn as general moving parts (#339). Rust says how many to draw, none once the airlock is sealed, and the renderer no longer knows about enemies.
- The game plays and looks as before. Its page grows by 11 bytes to 94,337, and the core page shrinks by 1 byte to 33,382.

## 0.65.0-alpha

- A second, small page shows what the game stands on: [one plain room](https://teemuvirkkala.github.io/96k-fps/core/) to walk around with keys or touch, without weapons, enemies, music or the island (#339). It takes 33,383 bytes and has [a budget of its own](docs/size.md#the-core-page). It is silent.
- `npm run system-size` says whose each part is, core, module or game, and prints the three sums. The texture encoder, the music, the enemies and the functions that mix core and game have rows of their own, and a Wasm function without a rule stops the report.
- A map of a single room needs no lift.
- The game plays and looks as before. Its page shrinks by 1 byte to 94,326, because esbuild picked other short names.

## 0.64.0-alpha

- Lamps no longer fade in and out as you walk or turn. Each room now has its own list of the lamps that shine in it, where a frame used to choose six for the whole view ([ADR-0106](docs/adr/0106-lamps-per-room.md)).
- A room of a map may hold any number of lamps. `npm run maps` lists the lamps and shadow maps of each room and warns above six, where the build used to stop.
- Shadow edges are slightly softer. Every lamp keeps a shadow map of its own at half the old size, and only those that light a moving door or a vanished crate are drawn again.
- No phone has measured it. More than six lamps now shine in two rooms, so the [frame test](https://teemuvirkkala.github.io/96k-fps/bench/) stands in one of them for its last rows, **Fork: …**.
- The Rust tests check that the lists leave no lamp out: on every surface, the lifts, the crawler and the gun. `npm run shot -- --lamps` compares pictures too.
- The page grows by 383 bytes to 94,327.

## 0.63.1-alpha

- The level's structural records are packed into short numbers, and Wasm unpacks them one at a time (#333). The level is the same to the byte. In Node, building it takes about 2% longer, 1.81 ms in place of 1.78 ms. Phones are not measured.
- Stored copies of a detail now cost so little that seeded runs of them ([ADR-0092](docs/adr/0092-scatter-runs.md)) pay from about 120 copies in place of 40. No level has as many.
- The page shrinks by 2,006 bytes to 93,944.

## 0.63.0-alpha

- The music no longer repeats every 12 seconds. The game writes it as you play, from a scale, chords and a rhythm: 48 seconds of form inside the facility, whose melody changes each time it comes back ([ADR-0105](docs/adr/0105-music-from-styles.md)).
- The island has music of its own, in another scale and slower. It starts at the next bar when the outer door opens.
- The music follows the danger. A pulse joins in while the shield is down or your health is low, and a faster one when the crawler hunts you or something hits you. It calms down in two steps of eight seconds.
- After a pause the music comes back about a second later and goes on where it was, instead of from its beginning.
- Styles are recipes in [assets/music](assets/music/README.md), and `npm run music` writes them to WAV files. Nobody has listened to the shipped seeds for long yet, and no phone has timed them.
- The page grows by 885 bytes to 95,950.

## 0.62.0-alpha

- Edges are smoother. FXAA now follows the 4x multisampling, so bright lamps have no steps against dark walls, and seams, grilles and highlights flicker less as you move: 13% to 22% fewer flashing pixels in three slow camera moves, with the flashlight on or off. Fine detail gets a little softer ([how](docs/spec/concept.md#lighting)).
- No phone has measured it. The [frame test](https://teemuvirkkala.github.io/96k-fps/bench/) has new rows: **FXAA**, **FXAA and 4x multisampling**, and **Flashlight added**. Its row **4x multisampling** now shows the game with FXAA alone.
- The page grows by 221 bytes to 95,065.

## 0.61.0-alpha

- The picture looks more like film. Light too bright for it turns pale instead of staying pure cyan or red, the corners are a little darker, and fine grain hides the steps in dark gradients. With reduced motion the grain stands still.
- **Reflections (slower)** in the pause menu mirrors the room in its metal, the gun and the deck, which then lies under patches of water. It is off by default and then takes no time on the GPU ([how](docs/spec/concept.md#lighting)).
- No phone has measured either. The [frame test](https://teemuvirkkala.github.io/96k-fps/bench/) has a new row for the setting, **Reflections added**.
- `npm run view -- --mirror` draws a place with reflections.
- The page grows by 1,144 bytes to 94,844.

## 0.60.0-alpha

- The whole level is brighter. Most lamps run at two to four and a half times their old power, and all keep their colours. Most of the cool ones gain more than the orange-red ones, so walls, pipes and floors show their materials and the level stays cool.
- Lamps and light strips glow into the air around them. Before, the glow ended after about 8 pixels ([ADR-0104](docs/adr/0104-wide-bloom.md)).
- No phone has measured the glow. The [frame test](https://teemuvirkkala.github.io/96k-fps/bench/) has a new row for it, **Wide glow**.
- The page grows by 86 bytes to 93,700.

## 0.59.0-alpha

- **Full resolution (slower)** in the pause menu draws every pixel of a phone's sharp screen. It is off by default, so the frame rate target still holds for the default. On a screen with three pixels per CSS pixel it draws 2.25 times as many. No phone has measured it.
- The game fills the screen beside a phone's camera cutout, where there was a black strip. Buttons and text keep clear of the cutout.
- The page grows by 127 bytes to 93,614.

## 0.58.0-alpha

- The forest grows right up to the door on the island and hides it. The bare strip from the door to the beach is gone, the wall around the door is smaller and stands in the shade of the trees, and a thicket grows in front of it.
- Of the three huasai only the solitary one is left, now called `huasai`, with stems of 9 to 20 m.
- The pictures of far trees are drawn inside a traced outline instead of a full square. That is about 45% fewer pixels to look at, under the canopy and at the mountain. The island's colours are worked out in 16 bits, and far leaves have no highlights. How much faster a phone gets is not measured yet: 0.57.0-alpha took 20 ms per frame on one ([numbers](docs/development.md#the-island)).
- Single pixels on leaves seen from their edge no longer flash.
- The [frame test](https://teemuvirkkala.github.io/96k-fps/bench/?island) of the island also walks, and draws twice the pixels to show how much time is left.
- The page grows by 193 bytes to 93,487.

## 0.57.1-alpha

- Claude can show a plant while it changes: `preview_plant` grows it from its recipe and draws it with the game's own shaders, from the side, as the player sees it, of the crown, the foot or from above, at any height and in any wind, next to the one in the file ([how](assets/plants/README.md#try-a-change)). It needs Playwright.
- A new palm no longer breaks the pictures of far trees and rocks. Only what stands above the floor takes a column of their atlas, so there is room for two more, and the build fails when it is full or when a layer has a kind that would never grow.
- `npm run system-size` counts the plant builder as **Plant models**, 5,019 bytes, and all of the island's code as **Island**. Most of both hid in the shared code.
- The page shrinks by 35 bytes to 93,294.

## 0.57.0-alpha

- The island is new (#157). One mountain rises 900 m over the sea. The forest has four layers: emergent trees of 40 to 50 m, a canopy at 30 m that closes over most of the sky, palms and young trees under it, and ferns and herbs on the floor. Sun comes through in flecks, leaves let light through, and the weapon is shaded where you stand.
- The huasai is the first real species, in three versions to choose from: `huasai-solitary` with a stem of 9 to 20 m, `huasai-clump` and `huasai-palmito`. A short solitary one keeps most of the size of its crown. All three stand in the clearing by the door and grow in stands in the forest. Plants are recipes in `assets/plants/plants.json` ([fields](assets/plants/README.md)).
- Limbs are rods on springs that hang under their own weight. The same springs say how a wind moves them, so a storm only has to change the wind.
- Trees nearby are models and the rest are pictures of them ([ADR-0103](docs/adr/0103-trees-near-and-far.md)). Seen from the beach, the view at the mountain draws about 200,000 vertices of the island instead of 711,000. Under the canopy it draws about 575,000 instead of 310,000, because there was no canopy before. Each pixel does more work than before.
- No phone has measured it. In software rendering, which does not predict a phone, a frame of the new island takes two to six times as long as the old one. The [frame test](https://teemuvirkkala.github.io/96k-fps/bench/?island) now times both places and each part of the island.
- The island takes about 5 seconds to grow behind the airlock's lock.
- The page grows by 11,834 bytes to 93,329.

## 0.56.0-alpha

- An airlock stands between the level and the island. The lift at the end of the vault leads into a small room and locks behind you. The way out has a lock to hack: take nodes from the port to the core before a trace gets back to you ([how to play](docs/playing.md#the-lock)). The weapon buttons of a touch screen are hidden meanwhile.
- While you are in there, the level is unloaded and the island is made and loaded in small steps ([ADR-0102](docs/adr/0102-places-behind-airlocks.md)). So the start of the game makes, uploads and compiles nothing of it. There is no way back into the level but a restart.
- The daylight code has left the shaders that draw the level and the weapon. Since 0.55.0-alpha every pixel indoors had carried it. What that saves on a phone is not measured: the [frame test](https://teemuvirkkala.github.io/96k-fps/bench/) has a new row for it, **Separate programs for daylight**.
- The airlock is a map assembly, so another level can end with it ([how](assets/maps/README.md#the-shipped-level)).
- The page grows by 3,132 bytes to 81,495.

## 0.55.0-alpha

- A second lift, at the end of the vault, opens onto a jungle island (#157, prototype): mountains, beaches, a sea and clouds, giant trees with vines, palms, tiered trees, ferns and bushes ([how it works](docs/spec/concept.md#the-island)). You can walk almost everywhere but into deep water or up steep rock. Nothing lives there yet, and bolts fly through the plants.
- It grows from a seed in the map recipe. `?seed=7` in the address gives another island.
- `npm run island -- 1 2 3` draws the islands of these seeds from above, and `npm run shot -- --island` shows one from the ground. The frame test has a [page for the island](https://teemuvirkkala.github.io/96k-fps/bench/?island). No phone has measured it yet.
- Without its plants the page would be about 1,460 bytes smaller, and without the sea about 210. Generation takes about a quarter longer in Node on a cloud machine.
- The page grows by 5,154 bytes to 78,363.

## 0.54.1-alpha

- Lamps down a corridor light it from farther away. A frame still shades six lamps, but one behind the player no longer keeps its place when one ahead adds more to the view. Walking north, the red lamp past the fork comes on at 13.7 m instead of 10.6 m. Looking back from the fork, the passage is lit.
- In 150 random views the average difference from shading every lamp falls from 0.17 to 0.10 of 255, and the largest from 2.8 to 1.1. 29 views are closer and 7 are farther off. The small blue lamp on the fork's west side is among the losses: from the corridor it now comes on later.
- When several lamps wait for a place, the one that adds most goes first.
- The page grows by 21 bytes to 73,209.

## 0.54.0-alpha

- Shots, hits, crashes and the breaking shield have new sounds, built like struck objects: a bright noise that gets duller, a thump, uneven metal tones and the echo of a hall ([ADR-0101](docs/adr/0101-struck-sounds.md), #311). They are louder than before. The lift, the charge, the breath and the other signals sound the same, and every sound plays when it did.
- Sound effects are made at 32 kHz instead of 16. They take 2.5 MB instead of 0.9, and the first tap takes longer: about 30 ms instead of 10 in Chromium on a cloud machine. Phones are not measured.
- Sound effects are recipes in `assets/sounds/cues.json` ([fields](assets/sounds/README.md)). The build names the cue and field of a mistake, and `npm run fit` works on every kind of layer.
- The page grows by 1,613 bytes to 73,188.

## 0.53.0-alpha

- The wall plates are JSON alone, so their ribs, hatch, bolts, braces and frames can change without touching Rust (#269, [ADR-0100](docs/adr/0100-wall-relief-from-rows.md)). The tall and the full plates have their own files, and the new operators `rect` and `disc` replace `relief`.
- The plates look the same. No colour differs by more than 8 of 255, and slopes differ by 0.4 of 255 at most on average. The largest difference is where the braces cross, a few texels wide.
- A material's pattern can be warped, so its edges wander and its grime streaks, and a value can be blurred, for soft shadows ([how](assets/materials/README.md#rows)). No shipped material uses either yet.
- The bands that make 2048² maps are as much wider as a material's blurs need. Without a blur they are as before.
- The three wall layers take as long to make as before in Node, 148 ms at 512². Phones are not measured.
- The page grows by 15 bytes to 71,575.

## 0.52.8-alpha

- Meshes can be sculpted in JSON (#271): start with a block, select faces, inset and extrude them ([how](assets/meshes/README.md)). An enemy's shape can name one, and `preview_mesh` shows it.
- The game looks as before. In the trial that #271 asked for, a sculpted cover for the crawler added 757 bytes to the page and one from plain blocks 145, with nearly the same picture. So no enemy uses a mesh yet, and the page leaves the code out ([ADR-0099](docs/adr/0099-sculpted-meshes.md)).
- The page shrinks by 16 bytes to 71,560.

## 0.52.7-alpha

- The bloom and the gun's contact shade read the bright scene in full precision. Their shader named none, and GLSL then promises only values up to 2. No phone is known to have shown a fault.
- The page grows by 6 bytes to 71,576.

## 0.52.6-alpha

- The shaders skip work that never reached the screen:
  - The metal finish's program no longer holds the code of walls, lamps and indicators, which it never draws.
  - The terminal and the rooms before it no longer read bounce light or contact shade that they then replace.
  - The flashlight, the shield's ripple and the lamps on glowing parts of the gun are worked out only where they show.
- Repeated work is gone too. The gun's axes are worked out once per frame, not at each of its 99,660 vertices. The bloom blurs with three texture reads instead of five, and the lamps' highlights take fewer steps.
- 50 compared frames differ from before by at most 1 of 255 in Chromium. The gain on a phone is not measured yet: the [frame test](https://teemuvirkkala.github.io/96k-fps/bench/) has two new rows, **Other surfaces' code out of metal** and **Flashlight skipped while off**.
- The page grows by 121 bytes to 71,570.

## 0.52.5-alpha

- Lighting, colours and surface detail are marked for 16-bit arithmetic, which phones may run faster ([what stays in 32](src/modules/lighting/light.glsl)). The highlight is worked out another way, because the old form does not fit in 16 bits. With every such step rounded to 16 bits, 14 views at 1532 x 720 differ from before by 0.1 to 0.4 of 255 on average. `npm run test:precision` makes that comparison ([how](docs/development.md#16-bit-arithmetic)). The gain on a phone is not measured yet: the [frame test](https://teemuvirkkala.github.io/96k-fps/bench/) has a row for it, **16-bit lighting**.
- The shaders start compiling before the level is generated and side by side, not one after another. In Chromium on a cloud machine the page is ready no sooner. Phones are not measured.
- The page grows by 185 bytes to 71,449.

## 0.52.4-alpha

- The room is drawn with two programs, and only the one for dark steel and pipes holds the code of the metal finish (#293). On a OnePlus 8T that code took about 9 of 31 ms, mostly in pixels that never ran it ([numbers](docs/development.md#where-the-time-goes)). What the split saves there is not measured yet. It costs 192 bytes.
- The page holds each shader once, all side by side. The vertex shaders of the room and the gun were in it twice (#211).
- `room.frag` and `gun.frag` lose code that repeated itself or had no effect. The cubic filter's blend no longer relies on a `smoothstep` with its edges reversed, which GLSL leaves undefined. The compared frames are the same to the byte in Chromium. Phones are not measured.
- The page shrinks by 64 bytes to 71,264.

## 0.52.3-alpha

- Weapon shapes are named JSON rows, like those of enemies (#292, [ADR-0098](docs/adr/0098-one-mesh-builder.md)). One row can add its mirror image, and the build names the file, row and field of a mistake ([fields](assets/weapons/README.md#rows)).
- The generated content is byte for byte the same, and so is the page apart from its version.

## 0.52.2-alpha

- The page holds only the material operators that some material uses (#268). `cells` is the one left out, and a row that uses it brings it back. The maps are the same to the byte.
- The page shrinks by 308 bytes to 71,328.

## 0.52.1-alpha

- The gun has one screen, the one that faces the player. The second one on its left side is gone, and both sides now match.
- The page shrinks by 22 bytes to 71,636.

## 0.52.0-alpha

- Enemy recipes hold shapes, moving parts, poses and driving, so a new kind of machine is JSON alone (#277, [ADR-0097](docs/adr/0097-enemy-shapes-as-rows.md)). The build names the file and field of a mistake.
- The crawler's mesh is the same to the byte. Its poses and turning are now in whole degrees, less than half a degree from before.
- `preview_enemy` in the recipe server shows an enemy in any state, also from a recipe that is not saved, and `check_maps` tries changed enemies ([how](docs/wasm-preview.md)).
- The page shrinks by 30 bytes to 71,658. Another crawler adds about 180. A test's enemy of another shape adds about 450, and a second one of it about 50.

## 0.51.1-alpha

- The deck is a little grimier: dirt reaches further in from the seams and has crisper edges. The smooth walked-on patches are gone (#213, [ADR-0094](docs/adr/0094-recipe-fitting.md)). Phones are not measured.
- The page shrinks by 13 bytes to 71,688.

## 0.51.0-alpha

- Enemies can have legs: planted feet that step over floors, stairs and ramps, bent by inverse kinematics (#215, [ADR-0093](docs/adr/0093-walkers.md)). They walk a route through several rooms, and their boxes for shots follow the ground. They do not attack yet.
- No level has one yet, so play is unchanged. `WALKER=1 npm run build` builds the level with the first, a strider, and `npm run shot -- --walker` shows it.
- Enemy recipes take `legs` and `step`, and maps a `route`. The build refuses legs that cannot reach, steps that are too slow and routes through rooms that are not connected.
- A map can extend another with more objects and another start.
- The page shrinks by 4 bytes to 71,701. A walker would add about 3,900, and a second next to nothing.

## 0.50.2-alpha

- The page tells the GPU that it can drop the multisampled picture and its depth once each frame is resolved. A phone may otherwise write both to memory every frame. The picture is the same. Phones are not measured.
- The page grows by 58 bytes to 71,706.

## 0.50.1-alpha

- Only what shows is shaded. The level and the gun lay down their depth first, so rooms behind walls and the gun's hidden parts no longer cost pixels ([ADR-0091](docs/adr/0091-depth-first.md)). In software rendering a frame takes 31 to 48% less time. Phones are not measured; `#nodepth` in the address turns it off to compare.
- The door and lift indicators keep their colour under a lamp. The damaged bay door's red strip turned white as the player came closer.
- The page grows by 213 bytes to 71,648.

## 0.50.0-alpha

- The first enemy: a cable crawler in the cargo hall that warns with three pulses, charges in a straight line and then stands still (#273, [ADR-0090](docs/adr/0090-simulated-enemies.md)). How to fight it is in [docs/playing.md](docs/playing.md#the-cable-crawler).
- It is simulated as a rigid body: it skids to a stop, bounces off walls and crates, and bolts push and turn it.
- Enemies are recipes in `assets/enemies`, and maps place them with the object kind `enemy`. The build refuses a bad recipe and an enemy in a doorway, a wall or cargo.
- Four new sounds. Rapid fire no longer cuts off the sounds of the crawler and the suit.
- `npm run shot -- --crawler` shows each state.
- The page grows by 5,920 bytes to 71,435. A second crawler would add about 240.

## 0.49.0-alpha

- The player has 100 hit points and a shield that absorbs one hit and recharges in eight seconds (#273, [ADR-0089](docs/adr/0089-diegetic-health.md)). The gun's display and the lens show both. Nothing in the level hurts the player yet.
- At 0 HP the level starts again from its beginning, without generating the textures again.
- A blue cross at the end of the maintenance route restores 50 hit points, once. Maps place it with the object kind `health`.
- The build refuses a boost or health pickup in a doorway or on cargo.
- Five new sounds: the shield breaking and recharging, health lost and restored, and breathing at low health.
- The page grows by 1,499 bytes.

## 0.48.1-alpha

- Materials are JSON recipes in `assets/materials`, with named steps instead of registers and bytes (#267, [ADR-0088](docs/adr/0088-material-rows.md)). The build reports a mistake with its file and row, and `preview_material` takes the same rows.
- The generated content is byte for byte the same.
- The page shrinks by 27 bytes to 64,016.

## 0.48.0-alpha

- The rivets and plate seams on the dark steel are drawn per pixel and are equally sharp at every texture setting (#245, [ADR-0086](docs/adr/0086-sharp-rivets-and-seams.md)).
- The page grows by 344 bytes to 64,043.

## 0.47.0-alpha

- The whole level is map recipes (#234, [ADR-0085](docs/adr/0085-level-from-map-recipes.md)). The starting corridor, lift and service bay moved from Rust into `assets/maps/assemblies/start.json`, so any part of the level can be changed by editing JSON. They look and play as before, but for the small roundings the ADR lists: thin rails and cables, the turned texture of the corridor's deck and the service bay's far wall, 10 cm nearer.
- Connections can be a lift. Vaults can have ribs, and fixtures can repeat a part, leave out hidden faces and be solid in part.
- The build works out where the bounce light's probes and the contact map lie, and walks the level on foot from the spawn to the vault.
- `entry` in a map and `lights/start.json` are gone, with the hand-written builders and their recipe formats.
- The level has 30,360 vertices, 0.5% more. The page shrinks by 493 bytes to 63,699.

## 0.46.1-alpha

- Each level's lights ship as one packed stream that Rust unpacks at load (#227, [ADR-0083](docs/adr/0083-lights-as-recipes.md)). The page still has one level. The build names the level that has too many lights.
- The generated content is byte for byte the same, and so are the lights in every frame.
- The page grows by 120 bytes to 64,192.

## 0.46.0-alpha

- The starting corridor's four lamps and the service bay's are a recipe, `assets/maps/lights/start.json` (#227, [ADR-0083](docs/adr/0083-lights-as-recipes.md)). Every lamp of the level can now be edited in JSON.
- A light can state a linear `tint` instead of `rgb`. The build reports a mistake in either with its file and field.
- The lights and the picture are the same. Rounding moves some of the terminal's probes by at most 4 billionths.
- The page shrinks by 43 bytes to 64,072.

## 0.45.0-alpha

- Room templates can have the starting corridor's arched ceiling and sloping lower walls (#222, [ADR-0082](docs/adr/0082-vaulted-rooms.md)). `shell` sets where the arch starts, how far the walls slope out and whether they have light strips. Themes, lights and the checks on foot follow the shape. `vault-hall` is an example that no shipped map uses yet.
- The generated content is byte for byte the same.
- The page grows by 34 bytes to 64,115.

## 0.44.0-alpha

- Every terminal room and corridor has the starting corridor's ribs, beams, light strips and pipes (#221, [ADR-0081](docs/adr/0081-dress-the-terminal.md)). Orange-red lamps mark the main route and blue ones the upper route, and the fork and the join show each route's colour over its doorway. Rooms, routes and movement are the same.
- The terminal is lit like the starting corridor: its bounce light returns the same dark teal, measured from the corridor's bake, and its lamps are dimmer. Cyan lamps light every main room, with the route's colour as an accent.
- A map can name a default `theme` for the rooms and corridors that have none.
- Themes can extend a base, replace or remove its named items and set its two colours (#220, [ADR-0080](docs/adr/0080-theme-inheritance.md)).
- Fixtures can have round pipes, with open or closed ends, light strips and bevelled boxes (#218, [ADR-0079](docs/adr/0079-fixture-parts.md)). The `steel` material is now `trim`, so the supports and pipe collars no longer use the breach door's texture layer.
- The runtime holds 256 solids and a map 24 lights. The scene grows from 17,748 to 30,204 vertices. Phones are not measured.
- The page grows by 2,593 bytes to 64,081.

## 0.43.0-alpha

- The two passages, the bay door, the first bay and the terminal are now one map file, `assets/maps/level.json` (#234 step 1, [ADR-0078](docs/adr/0078-level-map-file.md)). The build walks all of it on foot. The starting corridor and service bay are still built in Rust.
- Maps gain a doorway `wall` material, template `probes`, `breakable` lights, door `hp` and cargo `bevel`.
- The level plays the same. The first bay is 10 cm longer inside at each end, its door sits flush in its frame, and the tint of three lamps is rounded to 8 bits.
- Side walls no longer stick out 10 cm beside a doorway into a wider room.
- `CONNECTED=0` is gone. `BREACH=1` builds the small test map `breach.json`.
- The page grows by 89 bytes to 61,488.

## 0.42.0-alpha

- The game plays the same at every frame rate (#231, [ADR-0077](docs/adr/0077-game-clock.md)). Rust keeps one clock and moves the player, the lift, bolts and the speed boost in ticks of 1/120 s. Walks end in the same place, bit for bit.
- Pausing stops everything: reloads, charges and cooldowns no longer go on behind the menu. Losing focus, hiding the page and turning a phone to portrait pause the game too, and it goes on when you return.
- After a hitch every system catches up by the same 250 ms. Bolts and reloads no longer run ahead of the player.
- Movement, the stick and doors reach Rust when they change, with their own times.
- The generated content is byte for byte the same.
- The page grows by 668 bytes to 61,399.

## 0.41.0-alpha

- Themes can fill walls and ceilings with repeated parts that fit any room size (#219, [ADR-0076](docs/adr/0076-fill-walls-by-room-size.md)). `fill` spaces copies evenly, fills the gaps between them or covers each stretch free of doorways, and fixture boxes can `"span"` the space they are given. `npm run maps` lists every copy left out and why.
- Add the `rib`, `beam` and `wall-strip` fixtures. No shipped room uses them yet.
- The generated content is byte for byte the same, and the page stays at 60,731 bytes.

## 0.40.2-alpha

- Split `src/game.js` (#235, [ADR-0075](docs/adr/0075-split-page-module.md)): `src/renderer.js` draws and `src/effects.js` holds the state of the short effects. Nothing changes on screen or in play, and the Wasm is byte for byte the same.
- The page grows by 8 bytes to 60,731.

## 0.40.1-alpha

- Share the probe grid, contact map size, vertex limit, focal length, resting gun pose, weapon event codes and packed state bits through `src/layout.rs` (#235, [ADR-0074](docs/adr/0074-shared-constants.md)). The build writes them into Rust, JS and GLSL, so a change can no longer reach one language and miss another.
- A test compares the muzzle Rust fires from with the one the overlay draws, for every weapon on wide and narrow screens.
- Nothing changes on screen or in play, and the Wasm is byte for byte the same.
- The page grows by 3 bytes to 60,723.

## 0.40.0-alpha

- Dark steel and pipes show brushed streaks, scratches and hard-edged wear instead of cloudy reflections ([ADR-0073](docs/adr/0073-sharp-metal-finish.md)). `room.frag` works them out per pixel, so they are equally sharp at every texture size. Phones are not measured.
- The generated content is byte for byte the same.
- The page grows by 477 bytes to 60,720.

## 0.39.0-alpha

- Maps can hold several speed boosts and breakable cargo with its own hit points and armor (#232, [ADR-0072](docs/adr/0072-entity-table.md)). Cargo takes `"breakable": true` with optional `hp` and `armor`, and doors take `armor` in place of `reinforced`. Bad values, and crates that no weapon in reach can break, fail the build with file and field.
- Crates, lamps, doors and boosts share one table in Rust, which is their only state. No rule reads the frame output back any more.
- The shipped level plays the same.
- The page grows by 309 bytes to 60,243.

## 0.38.5-alpha

- Shrink the Wasm ([ADR-0071](docs/adr/0071-smaller-wasm.md)): flatten it before `wasm-opt -Oz` and give its exports one-letter names in the page. `dist/game.wasm` and the diagnostics build keep the readable names.
- Fix `npm run asset-size`, which did not copy the recipes in `assets/`. A test now builds the page from its copy.
- The generated content is byte for byte the same.
- The page shrinks by 756 bytes to 59,934.

## 0.38.4-alpha

- Shots in flight and the scope's range readout cost less (#233, [ADR-0070](docs/adr/0070-ray-groups.md)). Rust bounds every 64 triangles at each rebuild, and a ray skips the groups it cannot hit. A fixed set of rays tests 9.5% of the triangles, and one ray takes about 0.02 ms instead of 0.25 ms in Node on x86. Phones are not measured. Every ray hits what it hit before.
- Add a sight check against solids and supports for later enemies. Nothing calls it yet, so it adds no bytes.
- The page grows by 390 bytes to 60,690.

## 0.38.3-alpha

- A shot goes where the crosshair was when you fired, at any frame rate (#230, [ADR-0069](docs/adr/0069-shots-leave-at-the-press.md)). Rust launches the bolt when it accepts the input instead of in the next frame.
- Cooldowns and reloads run from the shot, so weapons recover equally fast on every device. A press just after a reload ends is no longer refused.
- Two quick Splitrail taps within one frame fire two bolts.
- Switching, reloading or losing focus still cancels a charge, but no longer a shot that has been fired.
- The page grows by 288 bytes to 60,300.

## 0.38.2-alpha

- Breaking a crate, lamp or door, or picking up the speed boost, no longer makes the game stutter (#229, [ADR-0068](docs/adr/0068-partial-contact-bake.md)). Rust bakes the contact map again only around footprints that changed, and JS uploads it only then. Destroying a crate takes about 1.2 ms instead of 52 ms in Node on x86. Phones are not measured.
- The contact map is byte for byte the same.
- The page grows by 350 bytes to 60,012.

## 0.38.1-alpha

- Move the weapon's finishes, grooves and carved screws from `gun.frag` to `assets/weapons/finishes.json` (#208, [ADR-0067](docs/adr/0067-weapon-data-on-the-host.md)). The build checks them, names the bad file and field, and takes the screens' centres from the display blocks. The gun's pixels are unchanged.
- Skip the runtime checks of the embedded weapon recipe in the page. Tests and the preview API keep them.
- Add a `screw` row for the three tubes of each modelled screw, and share the shader's stripe filter.
- Remove a block that was listed twice on each side: 99,696 of 100,000 vertices.
- The page shrinks by 336 bytes to 59,662.

## 0.38.0-alpha

- Offer 2048² material maps on devices that report 8 GB of memory and support ETC2 or BC textures (#200, [ADR-0066](docs/adr/0066-compressed-maps.md)). Close walls and decks show finer paint, seams and bevels. Elsewhere the menu does not list 2048 and About says what it needs. The default stays 512².
- Rust generates each 2048² layer in bands and encodes it with its mips in the worker, which peaks at 34 MiB instead of 70 MiB at 1024². The compressed textures take 120 MiB, against 427 MiB uncompressed. A 2048² set takes about ten times as long as a 1024² one to arrive.
- `npm run test:blocks` compares the compressed maps, as the browser decodes them, with the RGBA8 maps. `npm run test:worker` and `tools/refine-timing.mjs` cover 2048².
- Maps up to 1024² are byte for byte the same.
- The page grows by 4,572 bytes to 59,998.

## 0.37.1-alpha

- Minify the shaders in the build with the in-repo `tools/glsl-min.mjs` (#210, [ADR-0065](docs/adr/0065-glsl-minifier.md)). It renames everything the page does not look up, respells numbers, folds exact constants, removes unused code and merges declarations. It never regroups arithmetic. This replaces part 1 of #208.
- `npm run shader-compare` draws the same frames with the readable and the minified shaders in headless Chromium and fails on any different pixel.
- The page shrinks by 586 bytes to 55,426.

## 0.37.0-alpha

- Light the terminal with the lamps its map authors (#217, [ADR-0064](docs/adr/0064-one-light-table.md)): amber floods in the cargo hall, blue strips in the tunnel, neutral lamps elsewhere. The build joins them with the corridor's, bay's and chain's lamps in one table of 19.
- Rust picks six lights a frame, those of the player's room first, and fades them over 0.4 s, so doorways never switch one on or off. Each slot has its own shadow map, redrawn when it takes another light.
- Lights stop at the walls of the rooms they reach, so the tunnel and the hall below it do not light each other.
- Lamps glow in their own colour and power, and the terminal's bounce light and the weapon follow the map's lamps.
- The corridor looks the same. Its lamp vertices carry a new material index and the generated bytes now include the terminal's bounce light (`GOLDEN` updated).
- The page grows by 3,233 bytes to 56,012.

## 0.36.0-alpha

- Draw the weapon in the room's own pass with the room's lighting ([ADR-0063](docs/adr/0063-weapon-in-the-room-pass.md), #205). It falls into the shadow of crates and buttresses, takes the room's bounce light, and shares its exposure, tone mapping and bloom. `light.glsl` is inserted into both `room.frag` and `gun.frag`, so they cannot drift apart.
- Weapon reflections follow the player's heading. They followed the position in the room before, with left and right swapped.
- The second WebGL context, the analytic reflections and the separate contact pass are gone. The weapon is now drawn every frame; its cost on a real phone is not measured yet.
- `npm run shot:weapon-light` checks that a crate shades the weapon, that walls never cover it, and that both share one tone curve.
- The page shrinks by 959 bytes to 52,779.

## 0.35.0-alpha

- Light the weapon from the room ([ADR-0060](docs/adr/0060-room-lit-weapon.md)). `gun.frag` takes the same light rows and live power as `room.frag`, with area highlights from each 1.2 x 0.6 m panel, and the room's bounce-light probes at the weapon in place of a constant ambient. The gun takes the panels' tint and dims in dark stretches.
- Bounce light follows live power ([ADR-0061](docs/adr/0061-live-bounce-light.md)). The probes are baked per panel and summed again when a panel flickers off, breaks or comes back, so the room's bounce light and the weapon's reflections dim with it. Under the failing tube the probes fall by 14-19% when it goes dark. The bake takes about 15% longer at load, and the probes' bytes change slightly (`GOLDEN` updated).
- The overlay redraws when a panel's live power changes or the player moves 10 cm.
- `npm run shot:materials` lights its sweep with one distant reference panel and reference probes.
- The page grows by 1,229 bytes to 53,738.

## 0.34.0-alpha

- Turn the weapon's display into a lit screen in the gun's own scene ([ADR-0059](docs/adr/0059-weapon-screen.md)). It has a bezel, convex glass that reflects the corridor, a segmented bar, and a glow on the housing around it. The count turns red in the last fifth of the shots. The left flank's screen now shows while aiming too.
- Carve grooves, slots and screws around it in the shader, without extra geometry or noise.
- The weapon mesh grows by 72 vertices, to 99,864 of 100,000. The page grows by 990 bytes to 52,509.

## 0.33.0-alpha

- Recess the Longrail scope glass in its rims (#182, [ADR-0057](docs/adr/0057-recessed-scope-glass.md)). The eyecup and objective ring are hollow, chamfered rubber, and each glass sits a few millimetres inside. Tube rows accept a `bore` radius.
- Shade the glass as coated optics: a dark interior that lightens towards the rim, the shared environment reflection with a blue-violet tint, brighter at grazing angles. The lamp adds a soft glint instead of whitening the disk.
- The Longrail mesh grows by 984 vertices, to 99,792 of 100,000. The page grows by 321 bytes to 51,519.

## 0.32.1-alpha

- Generate 512² and 1024² materials in the worker one layer at a time (#169, [ADR-0056](docs/adr/0056-material-worker.md)). The new Rust export `generate_layer(side, layer)` runs only that layer's recipe into one shared output slot, without the world, lighting or weapon setup of `init`. The worker's peak memory falls from 129.5 to 69.5 MiB at 1024² and from 36.5 to 21.5 MiB at 512², and at 512² the last layer arrives in 719 ms instead of 1094 ms in headless Chromium. The maps are byte for byte the same.
- A worker that cannot start or receive the module now releases its object URL too.
- `npm run test:worker` injects worker faults into the packed page in headless Chromium. `npm run bench:worker` compares main-thread, one-worker and two-worker production.

## 0.32.0-alpha

- Magnify the material maps with a cubic B-spline up close ([ADR-0055](docs/adr/0055-cubic-magnification.md)). Where one texel covers more than a pixel, walls and decks no longer show the bilinear texel grid, and normal-mapped highlights stop looking faceted. `#bilinear` in the address turns it off for comparison.
- `node tools/cubic-compare.mjs` renders close walls and the deck with and without it.
- **Show FPS** in the pause menu turns on the frame counter that used to need `?debug`.
- **Show HUD** hides the on-screen buttons, byte counter, status line, speed boost, stick and crosshair. The pause button stays tappable but transparent in the top-left corner, so touch players can still reach the menu. Both choices are saved.
- The page grows by 590 bytes to 50,975.

## 0.31.0-alpha

- Light surfaces with the flashlight using the room lights' metallic-roughness response: GGX highlights with height-correlated Smith visibility, specialized for a point at the eye (#191). Metal now catches a tinted highlight instead of staying dark, gloss tightens the highlight, and dielectrics keep their diffuse light. The cone, strength and falloff are unchanged, and frames with the flashlight off are identical.
- `npm run shot:flashlight` saves five fixed views with the flashlight off and on.

## 0.30.0-alpha

- Smooth the weapon's normals after its warps (#181, [ADR-0053](docs/adr/0053-smoothed-weapon-normals.md)). Tubes, the launcher barrel and cables shade round, flat faces and caps stay flat, and chamfers roll their highlight from the face to the cap.
- Tubes accept a rim chamfer. The scope bells, the brake and the launcher barrel use it, adding 1,056 vertices (98,808 of 100,000).
- The page grows by 1,204 bytes to 50,335.

## 0.29.1-alpha

- Generate materials about 3.8 times faster with the same bytes (#167, [ADR-0052](docs/adr/0052-material-interpreter-loops.md)). Each instruction runs its own loop, noise and bricks are evaluated a row at a time, and the three wall layers share their noise. In Node, materials at 512² take 272 ms, down from 1044 ms, and `init` takes 362 ms, down from 1144 ms. Peak memory is unchanged.
- `npm run bench:materials -- --base <rev>` times each layer, all materials and `init` at 256², 512² and 1024² against another revision.
- Tests compare the new interpreter with the previous one bit for bit and check content hashes at all three sizes.

## 0.29.0-alpha

- Separate anodized gunmetal, steel, copper, polymer and rubber with linear metallic-roughness shading. Preserve emission and glass as distinct finishes (#180).

## 0.28.0-alpha

- Rebuild the freight terminal from `assets/maps/terminal.json` (#156, [ADR-0050](docs/adr/0050-freight-terminal-map.md)). The maintenance route leaves the fork west up 20 steps and runs north through an enclosed tunnel 4 m up, 18 m from the cargo hall. It then descends a 12 m ramp east and rejoins before the vault. Both routes walk both ways.
- The hidden store opens off the tunnel. Its boost stands on that floor and is collected only by a body at that height.
- Maps can name an `entry` port left open to the attaching level. The page has no terminal-specific walls, movement bounds or pickup coordinates.
- Stair and ramp shafts are capped above the lower room's wall, closing a gap onto the void.
- The runtime holds 192 solids. `npm run plan` draws annotated plans, and `npm run shot -- --connected` adds views of both routes.

## 0.27.0-alpha

- Reflect analytic corridor ceiling and side-strip lighting across the weapon. Roughness broadens highlights and camera orientation keeps them in the room frame (#179).

## 0.26.2-alpha

- Filter subpixel weapon seams, braid and grip lines with derivative based coverage. Unresolved detail fades to its mean; procedural noise stays disabled (#178).

## 0.26.1-alpha

- Remove random grain, scratches and edge wear from all three weapon finishes while preserving seams, grip patterns and charge lighting (#177).

## 0.26.0-alpha

- The build walks every map on foot with the player's radius, height and step limit ([ADR-0048](docs/adr/0048-map-validation.md)). It reports unreachable rooms, invalid spawns, doorways without landings, leaks and obstructions with each connection closed, and doors no weapon in reach can breach. Each error names its source field, position and reason.
- Maps can declare independent `routes`, a `loadout`, `secret` rooms and `weapon` pickups. Freight and depot declare their two routes. The depot starts without the launcher and finds it in its upper bend.
- Stair and ramp errors give the expected and actual elevation, for example `fork.w → a.e: expected +400 cm, got +380`.
- A development build (`--features map-walk`) loads a map in the simulation, and a test walks the stairs, ramps and overpass both ways. The page does not change.

## 0.25.0-alpha

- Dress rooms and corridors with lighting and decoration themes from `assets/maps`: reusable fixtures (strips, floods, pipes, supports, panels, signs), anchors, repeats, seeded scatter and overrides ([ADR-0047](docs/adr/0047-decoration-themes.md)).
- The build keeps doorways, corridor ends and the walking space clear, gives each light the rooms and corridors it reaches, and checks the phone limits of 6 lights and 4 shadow maps per area. `npm run maps` lists the lights and a top-down view of the probes on each floor.
- The depot's routes read apart: amber floods on the lower cargo route, blue strips in the upper tunnel. Add the `crossing` map, where an enclosed corridor passes over another without sharing its light. The page does not change.

## 0.24.0-alpha

- Add open platforms and landings to map templates: a deck of chosen thickness and optional railings that break at connected openings ([ADR-0046](docs/adr/0046-structural-operators.md)).
- Add the `catwalk` preset, a narrow bridge with railings and a grating deck, and a `thickness` for bridges. Volume checks keep paths below clear of the deck.
- Repeat an assembly with `repeat: {count, offset, link}`. Copies are bounded before they are made.
- Reject stairs steeper than the walkable slope.
- Add the `gantry` map: stairs, a catwalk over the exit tunnel and a ramp, reused turned a quarter turn. The page does not change.
- Room graph records move to version 2 with deck thickness and railings.

## 0.23.0-alpha

- Play starts with 256² textures at every setting. The selected 512² or 1024² textures are generated in a background worker and swap in without a pause ([ADR-0044](docs/adr/0044-progressive-maps.md)). 1024² no longer generates 512² first, and a failure keeps the 256² textures.
- The pause menu reports when the selected textures arrived, or why they did not.

## 0.22.0-alpha

- Author maps as versioned JSON in `assets/maps`: room templates with inheritance, maps, reusable assemblies, doors, boosts, cargo and decoration seeds ([ADR-0043](docs/adr/0043-map-sources.md)).
- The build compiles every map in the catalog with host Rust and reports each error with its file and field. `npm run maps` prints the listings.
- Add the `depot` map: the freight loop with a wider cargo bay and the service route as an assembly. The page does not change.

## 0.21.0-alpha

- Build the connected rooms, their doorways, lamps and the breach door from structural records. The same expansion gives the mesh, the solids and the target ranges ([ADR-0042](docs/adr/0042-structural-records.md)).
- Walls alone confine the player: the hand-kept room bounds are gone. The lift door's solid rises with the slab, so you pass once it clears your head.
- Lower room graphs to the same records, with open bridges, smooth stairs, ramps, trim handrails and destructible doors. Count each map's solids, supports and vertices from the records and fail the build on overflow.

## 0.20.0-alpha

- Choose 256² textures for faster startup on phones. The default stays at 512² and existing 1024² choices carry over.
- See setup time, generation, uploads and first frame submission in the pause menu ([ADR-0041](docs/adr/0041-startup.md)).

## 0.19.0-alpha

- Rust owns the scope, its zoom and aim sensitivity ([ADR-0040](docs/adr/0040-rust-scope.md)). The same timed aim and fire actions give the same camera and hits with reduced motion on or off and at any frame rate.
- Tap arrow steps turn less through a scope, by its zoom, like mouse and touch aim.
- Under reduced motion only the gun overlay snaps to the scope; the view still zooms in over 1/7 s.

## 0.18.0-alpha

- Bring Hadal Echo’s teal lighting, rust-red service lamp and mint guide strips to the facility.
- Give the Splitrail a gunmetal and copper finish. Match the HUD and standard bolts in amber, with red-orange for High Power.

## 0.17.0-alpha

- Give each Splitrail mode its own energy cost, damage and piercing: Normal 1/3/0, High Power 10/100/2, Longrail 3/10 (50 on a head hit)/1 and Launcher 15/200/3.
- Give doors, cargo and light fixtures hit points and armor. Three High Power or two Launcher hits break a fresh door. Only the Launcher pierces a reinforced door. One Launcher hit still breaks the pre-damaged bay door.
- Count shots of the active mode on the rifle and in tap controls. Show Cooling only while reloading.
- Rust answers every trigger press and launches bolts itself, so recoil, reduced motion and frame rate never move a shot.
- List each mode's accessories in its recipe. Normal allows only the flashlight.

## 0.16.0-alpha

- Move the player in Z-up space with feet height and falling. It steps up to 30 cm, follows ramps and smoothed stairs, walks over or under a bridge, and stops where its head would not fit ([ADR-0037](docs/adr/0037-z-up-movement.md)).
- Check the door, its reach and the boost pickup at the player's height.

## 0.15.0-alpha

- Add a **1024 textures** option to the pause menu on every device, phones included. It reloads with 1024² material maps.
- Remove the dark grime speckles from the light gun hull.

## 0.14.0-alpha

- Add the Launcher, a third mode with a wide tube, bands, breech and hexagonal muzzle. Its heavy 9 cm bolts cost five energy units.
- Grade hits in Rust: a heavy hit breaks the bay door at once, and breaches a reinforced door that charged bolts cannot (`BREACH=1` fixture).
- Name the energy a shot needs when the shared pool is short.

## 0.13.0-alpha

- Build the Splitrail from a recipe of 15 assemblies.
- Share 30 energy units and one reload timer across the base gun and up to three attachments. Longrail is the first attachment.

## 0.12.0-alpha

- Add the Longrail, a 10-round weapon with a 10x scope and 250 m/s bolts, as recipe data over the rifle's mesh.
- Switch weapons with 1, 2, Q, the mouse wheel or the buttons above Fire. The rifle reshapes into the next weapon.

## 0.11.0-alpha

- Build a connected passage and storage room from repeated modules with lights and destructible cargo.

## 0.10.0-alpha

- Animate rifle recoil and rail spread from timed tracks.
- Synthesize firing and charging sounds. Toggle Mute sound in the pause menu.

## 0.9.0-alpha

- Show shattered diffusers and falling glass when a ceiling light breaks.
- Jam the lift and hide its controls when its indicators turn red.
- Retract the lift into a recessed slot above the doorway.

## 0.8.0-alpha

- Break ceiling lights with one Normal shot or vaporize them with one High Power shot.
- Add two visible damage stages before the third High Power hit vaporizes a door.
- Turn damaged door lights red and open lift lights green.
- Route the six corridor pipes clear of ribs and buttresses on dedicated brackets.

## 0.7.3-alpha

- Give Normal bolts a fixed 7.62 mm diameter and the rifle a light kick.
- Keep the High Power orb moving at full size and give charged shots stronger recoil.

## 0.7.2-alpha

- Add a left-thumb Normal/High Power switch, move the contextual door button above Fire,
  and let touch players aim while firing the selected shot.

## 0.7.1-alpha

- Vaporize cargo from the charged bolt's impact point with a glowing edge and rising steam.

## 0.7.0-alpha

- Replace the pulse rifle with Splitrail Overdrive. Standard and charged plasma bolts travel through the room before impact.
- Add a 30-shot capacity, three-second cooldown and three-second charge costing ten shots.
- Render beveled armor, copper coils and moving rail covers in 3D.
- Add a weapon display, inspection view and under-barrel flashlight on desktop and touch screens.

## 0.6.1-alpha

- Clear movement, camera input and weapon controls when the game loses focus.

## 0.6.0-alpha

- Add a pause menu with an About section explaining the 96 KiB limit.

## 0.5.0-alpha

- Add a pulse rifle with single and automatic fire, a charge ring and right-side touch controls.
- A one-second charge destroys cargo on release. The blast clears the box, its shadow,
  its collision and any box it supported. The lift door blocks shots while closed.

## 0.4.0-alpha

- Add a warm-lit service bay with cargo behind the door facing the player at spawn.
- Press E or tap the nearby Open or Close button to operate the lift door from either side.
  The door stays open while the player stands underneath.

## 0.3.22-alpha

- Add three short clamp collars to selected positive-X pipe supports and paired bolt heads
  on their mounting faces. The collars use the pipe's ten-segment profile and existing steel
  material; the player collision bounds are unchanged.
- Space the circumferential pipe joints at 2 m intervals instead of 1 m.
- 11,382 vertices (+756 from 10,626; +7,152 from the 4,230-vertex 0.3.13 baseline), leaving
  21,386 slots in the 32,768-vertex buffer. The page is 16,252 bytes (+318) of the 98,304-byte
  budget; its packed JS and wasm payload is 15,488 bytes.

## 0.3.21-alpha

- Repaint the cargo crates in a weathered, muted orange (#764A2E to #92603E, was #A04616 to
  #C4601E), so they stay a small warm accent in the cool corridor.
- 15,934 bytes of the 98,304-byte budget (unchanged).

## 0.3.20-alpha

- Remove the yellow and black hazard stripes. The deck plates now run to the base of
  each wall in whole 2 m tiles, door frames are dark metal, and the hazard texture is no
  longer generated (texture layer 6 stays empty).
- 15,934 bytes of the 98,304-byte budget (-44).

## 0.3.19-alpha

- Add a ladder cable tray above each row of lights, the length of the corridor: two
  steel side rails, rungs every 30 cm, three cables and trapeze supports every 4 m that
  share the fixtures' hangers or hang from the vault and ribs (+5,748 vertices).
- 15,978 bytes of the 98,304-byte budget (+319 vs 15,659 on `main`, which already
  included the wall plates and profiles merged after 0.3.18-alpha).

## 0.3.18-alpha

- Add two recessed service panels with stepped frames and three or five steel fins
  on opposite corridor walls (+648 vertices).
- 14,855 bytes of the 98,304-byte budget (+385).

## 0.3.17-alpha

- Reuse the detail tile at half frequency for larger scores on painted metal, with
  lighter marks on deck plates and lengthwise wear on pipes. Generated maps are
  unchanged ([ADR-0014](docs/adr/0014-material-detail.md)).
- 14,470 bytes of the 98,304-byte budget (+88).

## 0.3.16-alpha

- The detail map is filtered trilinearly (it took the nearest texel within a mip level), which
  reduces shimmer on walls seen at a slant. The arrays' 8x anisotropic filtering is clamped to
  what the device allows. AF on the detail map, 16x AF and a negative mip bias were measured
  alone and not adopted ([ADR-0013](docs/adr/0013-texture-filtering.md)). Generated content
  is unchanged.
- `npm run filtering` measures each filtering setting: still captures, shimmer over slow walks
  and pans, and frame time, plus the page with and without the AF extension.
- 14,382 bytes of the 98,304-byte budget (+28).

## 0.3.15-alpha

- Sharper wall panel seams at the same 512² resolution and sampling. The groove has a flat
  floor of 2 recipe units each side of the edge and a bevel of 2 units (`SEAM` 2,
  `SEAM_BEVEL` 1, were 4 and 2): 3 cm of floor between two 1.6 cm bevels, 6 cm in all
  instead of 11 cm. Only the floor is darkened, so the bevels keep the paint and catch the
  light instead of fading from dark to light. Heights, the raised centre, vents, mirroring
  and the normal strength are unchanged.
- A 1-unit floor flickered under sub-pixel motion at 3 m, and a 1-unit bevel is under 3
  pixels wide at 1.5 m, so neither shipped. The deck seams already read as a lit bevel and a
  dark floor, and the cargo border is a frame, not a seam: both are unchanged.
- Chips follow the new lip as before; bare steel covers 1.7% of a wall panel (was 1.4%).
  Grime is unchanged.
- 14,354 bytes of the 98,304-byte budget (+4).

## 0.3.14-alpha

- Wall grime stays near the seams: the seam term of the dirt mask fades over 11 recipe units
  (about 9 cm) instead of 41 (32 cm), with a smaller peak so noise breaks it into patches
  rather than a dark outline. The lower row, which the lowest wall panels use, keeps more
  dirt. Shade and gloss follow the same mask, so more clean paint (roughness 0.60) shows.
- The outer lip's chip band starts at the top of the seam bevel and has its own width
  (`LIP` in `src/lib.rs`), so chips stay on the raised edge when the seam changes. With a
  2,0 seam (tested, not shipped) bare steel covers 1.8% of a panel instead of 4.4%; the
  shipped seam is unchanged at 1.3%. Only the wall material changes; the deck is unchanged.
- `npm run diagnostics` adds a `roughness` view: perceptual roughness from the sampled gloss
  and detail, before specular anti-aliasing.
- 14,350 bytes of the 98,304-byte budget (+3).

## 0.3.13-alpha

- Chamfer the exposed vertical edges of the crates (2 cm) and buttresses (4 cm) at 45
  degrees, so their corners catch a thin highlight instead of a hard line. Outer bounds,
  texture scale, materials, collision and contact footprints are unchanged; the meshes stay
  closed. 4,230 vertices (+360).
- 14,347 bytes of the 98,304-byte budget (+346).

## 0.3.12-alpha

- Panel highlights on glossy surfaces take the shape of the 1.2 x 0.6 m diffuser: the
  specular half vector points at the point on the panel nearest the reflected ray, and the
  lobe is normalised so its energy stays within about 10% of a sampled panel at roughness
  0.22, 0.45 and 0.85 (the old point lobe was 15-40% too bright). Highlights on pipes
  stretch along the panel; sharp spots on the deck are a little dimmer and broader. Diffuse
  light, shadows, dimming and flicker are unchanged ([ADR-0005](docs/adr/0005-metallic-roughness-shading.md)).
- 14,001 bytes of the 98,304-byte budget (+66).

## 0.3.11-alpha

Restrained bloom on the light panels, strips and bright highlights
([ADR-0012](docs/adr/0012-bloom.md)).

- The scene is drawn with 4x multisampling into a linear RGBA16F target. Light above 1.2
  (before exposure) is extracted at a quarter of the size, pixel by pixel so thin strips
  keep it, blurred with five taps across and down, and added back at 0.08 before exposure,
  ACES and gamma, which now run once in the composite. Halos stay within about 8 pixels;
  dark areas are unchanged.
- Without float render targets the page falls back to the old direct path, without bloom.
  `#ldr` in the address forces it.
- About 52 MB of render targets at 1280 x 720 (the canvas no longer multisamples). In the
  CPU renderer a frame takes about 17% longer (440 ms against 376 ms).
- 13,935 bytes of the 98,304-byte budget (+905).

## 0.3.10-alpha

- Subtle distance haze: `room.frag` blends the lit colour towards a dim blue-grey
  (linear 0.035, 0.045, 0.055) before exposure, by 1 - exp(-0.012 d): about 2% at 2 m,
  13% at 12 m and 25% across the 24 m corridor. The far door and hazard stripes stay
  readable.
- 13,030 bytes of the 98,304-byte budget (+36).

## 0.3.9-alpha

- Shorten the corridor lights’ reach to 12 m and dim two fixtures to separate
  the pools of light. The bounce bake uses each lamp’s steady output.

## 0.3.8-alpha

- Port the WebAssembly generator from C to `no_std` Rust. Generated content and the
  JavaScript interface stay byte-compatible. Building now requires rustup.

## 0.3.7-alpha

Light colours come from a shared palette.

- A small palette in linear RGB: cool white, warm service white, warning amber, machinery
  cyan and emergency red. All four fixtures, the flickering one included, are cool white;
  the other colours are kept for later lights.
- Each fixture's light pool, metal highlights, baked bounce light and panel glow take their
  colour from the same lookup, also while it flickers. The glow is tinted by the colour
  squared so saturated colours keep their hue after tone mapping. The panel diffuser texture
  is now neutral white. Same four lights and shadow maps.
- 12,320 bytes of the 98,304-byte budget (+37).

## 0.3.6-alpha

Contact darkening where crates, buttresses, ribs and walls meet the surface below them.

- A 256 x 512 top-down contact map (5 cm texels) is baked at load from box footprints and the
  wall bases. `room.frag` scales the bounce light from 0.3 at a contact to 1 at 20 cm.
  Emission and direct light with its shadows are unchanged
  ([ADR-0010](docs/adr/0010-contact-map.md)).
- Covers crate bases, the stacked crate on the one below it, buttresses, ribs, doors, and
  the bases of the kick plates and end walls. Open deck is unchanged.
- No new vertices. The map takes 512 KiB of wasm memory and 512 KiB on the GPU. In the CPU
  renderer a frame takes about 5% longer (361 ms against 344 ms at 1280 x 720).
- 12,283 bytes of the 98,304-byte budget (+528).

## 0.3.5-alpha

Paint chips off raised edges.

- Wall panels: paint flakes off to steel along the lips of each panel and its raised centre,
  in clusters with long clean stretches (about 10% of a lip). Colour, metalness 1 and
  roughness 0.22 share one mask. Seams and vents stay painted.
- Cargo: chips on the corrugation crests, with matte rust (roughness 0.95, not metal) where
  the paint is dirtiest. The orange paint stays.
- 11,755 bytes of the 98,304-byte budget (+139).

## 0.3.4-alpha

Gloss varies with wear, dust and oil.

- Material programs set gloss from perceptual roughness: `G(r)` gives the byte the shader
  decodes, and the new `TO` operator blends a register towards it under a mask.
- Deck: paint at roughness 0.60, 0.35 where feet wear the plate faces, bare steel bumps
  0.22, grime 0.85, and now and then a fresh oil patch at 0.10. The deck is no longer
  near mirror-like everywhere.
- Pipes: worn steel at 0.45, polished to 0.22 in streaks, joints 0.60 and dust 0.85 on top.
  The pipe sweep starts on top so the texture knows which side faces up.
- Wall grime and worn hazard paint follow the same scale: paint 0.60, grime 0.85, bare
  steel 0.25. Colour and metalness are unchanged.
- 11,616 bytes of the 98,304-byte budget (+104).

## 0.3.3-alpha

The deck and walls no longer repeat every 2 m, and dirt gathers in the seams.

- Each 1 m wall and deck panel shows one of its tile's four panels, maybe mirrored, with its
  own tone and a broad wave of light and dark ([ADR-0009](docs/adr/0009-panel-shuffle.md)).
  Vents and stains no longer line up along the corridor. Seams stay aligned.
- Grime from broad and fine noise collects in the seams and around the deck's tread bumps,
  in patches; most of each panel stays clean. The lowest wall panels are dirtier. The old
  stains that covered whole panels are gone.
- In the CPU renderer a frame takes about 304 ms instead of 279 ms (1280 x 720).
- 11,512 bytes of the 98,304-byte budget (+424).

## 0.3.2-alpha

- Narrow the bevels on deck plates, wall panels, dark metal and cargo. Sharpen the paint
  masks around cargo frames and vents independently of the surface normals.
- Add one shared, mipmapped 256 x 256 detail texture for grain, scratches and pits.
- Raise the canvas pixel ratio cap from 1.5 to 2 on high-density screens.

## 0.3.1-alpha

- Generate all eight materials at 512 x 512 with ten mip levels. Keep panel seams, bevels
  and normal strength at the same scale. The two GPU texture arrays now use about 21.3 MiB
  including mipmaps, up from 5.3 MiB.

## 0.3.0-alpha

A sci-fi corridor instead of a brick room.

- Geometry from sweeps: a cross-section drawn along the corridor makes the vaulted walls, the
  ribs and the pipes. The room is a 24 m corridor with a vault, ribs on buttresses, two pipe
  runs on brackets, lights hung from the vault, doors at both ends and cargo containers.
- Eight sci-fi materials: deck plates with a tread, wall panels with vents, riveted dark metal,
  pipe steel, light panels, cargo containers, hazard stripes and light strips. New texture
  operators `STRIPE` and `DOTS`; `SB` takes larger scales and biases.
- Bounce light baked at load into a grid of probes, replacing the fixed fill light
  ([ADR-0008](docs/adr/0008-baked-bounce-light.md)). The vault is lit by light from the floor
  and walls, and the light strips tint what is near them.
- Neutral white lights instead of warm ones.
- The page shows its size in the top-right corner, as a link that downloads the unchanged
  file. A copy saved with the browser's *Save page as* is bigger and does not run.
- Generation takes about 110 ms longer. In the CPU renderer a frame takes 258 ms instead of
  178 ms (1280 x 720); to measure on real phones.
- 10,668 bytes of the 98,304-byte budget (+3,261).

## 0.2.3-alpha

Cheaper frames with the same image.

- The room shell is drawn after the objects, so the hidden parts of the walls, floor and
  ceiling are not lit and shaded. Frames took about 17% less time in a CPU renderer.
- The frame loop no longer creates objects (array views, query objects), so garbage
  collection cannot stall it: about 40 instead of 310 bytes per frame.
- The page asks for the fast GPU on laptops that have two.
- 7,407 bytes of the 98,304-byte budget (+18).

## 0.2.2-alpha

Steadier frame rate ([ADR-0007](docs/adr/0007-shadow-maps-on-demand.md)).

- Shadow maps are drawn once instead of every frame; `#shadows` in the address redraws them
  every frame for comparison.
- Lights skip their shadow lookups and highlight where no light arrives (the ceiling, faces
  turned away). The image is unchanged. Frames took about 25% less time in a CPU renderer.
- The HUD shows the average and worst frame time, and the GPU time where the browser offers a
  timer query.
- wasm SIMD was tried and not adopted: no effect on the frame rate, slower generation.
- 7,389 bytes of the 98,304-byte budget (+345).

## 0.2.1-alpha

- The failing ceiling light now visibly flickers: its panel goes dark together with the light
  it casts, in bursts of flicker between steady periods. Before, only the light in the room
  changed and the panel kept glowing.
- 7,044 bytes of the 98,304-byte budget (+45).

## 0.2.0-alpha

Physically based shading ([ADR-0005](docs/adr/0005-metallic-roughness-shading.md)) and
real-time shadows ([ADR-0006](docs/adr/0006-shadow-maps.md)).

- Shadow maps for all four lights, drawn every frame, with soft edges. Crates and pillars
  cast shadows, and normal maps no longer catch light from behind.

- GGX highlights with Fresnel and Smith visibility, and gloss as roughness.
- Metalness per pixel: bare ceiling metal and crate frames are metal, rust is not.
- Light panels shine downwards from the panel, and their highlights widen with their size.
- Fill light that comes mostly from below, standing in for bounce light.
- ACES tone mapping instead of Reinhard.
- 6,999 bytes of the 98,304-byte budget (+767).

## 0.1.0-alpha

Phase 0 prototype: one generated, lit room.

- Six procedural materials and the room geometry generated in wasm.
- WebGL2 lighting with four point lights, normal maps and specular.
- Keyboard and mouse, and touch controls for phones.
- One self-unpacking HTML page: 6,232 bytes of the 98,304-byte budget.
- Published to GitHub Pages from `main`.
