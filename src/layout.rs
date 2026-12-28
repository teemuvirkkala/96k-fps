// Values shared by Rust, JavaScript, GLSL and the tests. tools/layout.mjs reads
// these literals; keep each definition on one line.
//
// The core's come first, then those of each module and the game's, each after a line
// that says so (ADR-0111). test/boundary.test.mjs compiles src/core/ with its own alone.

// What a page asks `ptr` for: its vertices, and what it writes for each frame, the camera's
// view-projection first, then the eye and the time.
pub const PTR_VERTICES: usize = 2;
pub const PTR_FRAME: usize = 3;
pub const FRAME_VIEW_START: usize = 0;
pub const FRAME_VIEW_LEN: usize = 16;
pub const FRAME_EYE_START: usize = 16;
pub const FRAME_EYE_LEN: usize = 4;
pub const VERTEX_STRIDE: usize = 9;
// The camera's focal length over half the screen's short edge.
pub const FOCAL: f32 = 1.43;

// The materials module's.
pub const PTR_ALBEDO: usize = 0;
pub const PTR_NORMALS: usize = 1;
pub const PTR_DETAIL: usize = 5;
pub const PTR_HEIGHT: usize = 7;
pub const PTR_BLOCKS: usize = 10;

// The lighting module's.
pub const PTR_PROBES: usize = 4;
pub const PTR_CONTACT: usize = 6;
pub const PTR_LAMPS: usize = 8; // the uniform buffer of src/modules/lighting/lamps.glsl
pub const PTR_FILL: usize = 9;
pub const PTR_STALE: usize = 21; // a bit per lamp whose shadow map is out of date, for this frame
// How far to look for what may shade a lamp's light, in radii of that light. Where the light is
// flat, light.glsl looks up a point lower down, and it looks beside each point too.
pub const SHADOW_REACH: f32 = 1.06;
pub const LAYER_SPAN: usize = 128; // a vertex's last value: its material layer plus this times the rooms it faces (src/modules/lighting/lighting.rs)

// Bounce light: probes along each axis. The build places them (rooms.rs).
pub const PROBE_X: usize = 9;
pub const PROBE_Y: usize = 6;
pub const PROBE_Z: usize = 13;

// Contact map in texels of 5 cm.
pub const CONTACT_W: usize = 256;
pub const CONTACT_H: usize = 512;

// The level module's.
// Memory layout. The slots of a frame and the pointers left out here are the core's or the game's.
pub const FRAME_LEN: usize = 50;
pub const FRAME_ROW_STRIDE: usize = 4;
pub const DOOR_HEIGHT: usize = 20;
pub const WORLD_CHANGES: usize = 25;
pub const ROOM_START: usize = 42; // the player's room: low, then high corner in render metres
pub const ROOM: usize = 48; // the room the eye is in, by its number among the lists of lamps
pub const LIFT_MOVED: usize = 1;
pub const WORLD_REBUILT: usize = 2;
pub const PROBES_CHANGED: usize = 4;
pub const CONTACT_CHANGED: usize = 8;
pub const RESTARTED: usize = 16; // the level started again, all of the above included
pub const LAMPS_CHANGED: usize = 32; // the live power of a lamp, or whether it is broken
pub const ROOM_RELIT: usize = 64; // and it shines in the room the eye is in
pub const MAX_VERTICES: usize = 49152;
pub const GLASS: usize = 15; // the material layer of windows, whose triangles come first in the mesh
pub const PTR_BOUNDS: usize = 22; // low and high corner of each group of triangles, with doors open or shut
pub const PTR_SEEN: usize = 30; // a byte for each of those groups: whether the player can see something of it (src/modules/level/visible.rs)
pub const GROUP_VERTICES: usize = 192; // 64 triangles that follow each other, which are mostly neighbours in space

// The audio module's.
pub const CUE_RATE: usize = 32000; // samples of a sound effect per second

// The game's.
pub const BUILD_STEPS: usize = 50; // of `build` after `raise` (lib.rs): the ten materials, the detail tile and the light
pub const DOOR_ACTION: usize = 21;
pub const HIT_X: usize = 22;
pub const HIT_Y: usize = 23;
pub const HIT_Z: usize = 24;
pub const DOOR_DAMAGE: usize = 26;
pub const DOOR_ORIGINS: usize = 28;
pub const HEALTH: usize = 32; // hit points left; 0 while the suit is down
pub const SHIELD: usize = 33; // charge from 0 to 1, ready at 1
pub const SUIT_EVENTS: usize = 34; // SHIELD_* and HEALTH_* since the last frame
pub const HURT_RIGHT: usize = 35; // where the last hit came from, against the view
pub const HURT_AHEAD: usize = 36;
pub const DOWN: usize = 37; // progress from 0 HP to the restart
pub const ENEMY_EVENTS: usize = 38; // CRAWLER_* since the last frame
pub const PLACE: usize = 39; // PLACE_*: how far the player is on the way outside (src/applications/game/airlock.rs)
pub const HACK_EVENTS: usize = 40; // HACK_* since the last frame
pub const INTENSITY: usize = 41; // how tense the music is, 0 to 2 (src/applications/game/music.rs)
pub const PART_COUNT: usize = 49; // how many rows of PTR_PARTS to draw: moving parts leave with the level
pub const SHIELD_BROKEN: usize = 1; // the page plays one cue per bit, in this order
pub const SHIELD_READY: usize = 2;
pub const HEALTH_LOST: usize = 4;
pub const HEALTH_RESTORED: usize = 8;
pub const CRAWLER_WARNS: usize = 1; // one cue per bit here too
pub const CRAWLER_CHARGES: usize = 2;
pub const CRAWLER_STOPS: usize = 4;
pub const CRAWLER_DIES: usize = 8;
pub const PLACE_LEVEL: usize = 0; // inside, with the whole level loaded
pub const PLACE_SEALED: usize = 1; // in the airlock, without the level; the island grows
pub const PLACE_GROWN: usize = 2; // the page can read the island
pub const PLACE_OPEN: usize = 3; // the outer door works
pub const HACK_TOOK: usize = 1; // one cue per bit here too
pub const HACK_TRACED: usize = 2;
pub const HACK_FAILED: usize = 4;
pub const HACK_SOLVED: usize = 8;
pub const HACK_COLS: usize = 5; // the lock's net of nodes (src/applications/game/hack.rs)
pub const HACK_ROWS: usize = 3;
pub const HACK_RIGHT: usize = 1; // bits of a node: linked to the next one to the right and down, and held
pub const HACK_DOWN: usize = 2;
pub const HACK_HELD: usize = 4;
pub const PTR_PARTS: usize = 11; // a row per moving part: transform (12), first vertex, vertices, glow, heat. Then each part's room
pub const PTR_PART_MESH: usize = 12; // the vertices those rows draw
pub const PTR_ISLAND: usize = 13; // see src/applications/game/island.rs
pub const PTR_ISLAND_COVER: usize = 14;
pub const PTR_ISLAND_PLANTS: usize = 15;
pub const PTR_HACK: usize = 16; // see src/applications/game/hack.rs
pub const PTR_ISLAND_VIEW: usize = 17; // what to draw and to load of the island: the slots VIEW_*, all of them floats
pub const PTR_MODELS: usize = 18; // see src/applications/game/plant.rs
pub const PTR_MODEL_INDICES: usize = 19;
pub const PTR_MODEL_TABLE: usize = 20;
pub const PART_VERTICES: usize = 0; // of all moving parts; build.rs counts them

pub const MUSIC_RATE: usize = 16000; // samples of the music per second
pub const MUSIC_STEP: usize = 4000; // the most samples in a sixteenth of the music
pub const MUSIC_STEPS: usize = 17; // sixteenths made of a bar: the last fades out under the next bar

// The island's grid (src/applications/game/island.rs): vertices along a side, the first row in front of the exit, metres
// between rows and between that row and the one behind it, the sea's height over the exit's sill, and the
// mountain's over the sea. Plants are listed by blocks of this many cells along a side.
pub const ISLAND_SIDE: usize = 512;
pub const ISLAND_ROW: usize = 420;
pub const ISLAND_STEP: f32 = 5.0;
pub const ISLAND_SEAM: f32 = 0.1;
pub const ISLAND_SEA: f32 = -26.0;
pub const ISLAND_PEAK: f32 = 900.0;
pub const ISLAND_BLOCK: usize = 16;
// The models of its plants (src/applications/game/plant.rs), and what a plant's number is per kind on top of its height.
pub const MODEL_CORNERS: usize = 12288;
pub const MODEL_INDICES: usize = 65536;
pub const PLANT_KIND: f32 = 100.0;
// Metres from the eye by which the low plants, every second tall tree and three in four of them have shrunk
// to nothing (island.vert). No row of blocks that src/applications/game/island_view.rs draws without them is nearer.
pub const THIN_LOW: f32 = 232.0;
pub const THIN_HALF: f32 = 312.0;
pub const THIN_MOST: f32 = 712.0;
// Slots of what src/applications/game/island_view.rs lists for each frame.
pub const VIEW_DRAWN: usize = 0; // how many draws
pub const VIEW_ROWS: usize = 1; // how many rows
pub const VIEW_LOAD: usize = 2; // the piece to load next, LOAD_* or 0, and which slice of it
pub const VIEW_COUNTS: usize = 4; // plants, and corners and indices of their models, once grown
pub const VIEW_SUN: usize = 8; // middle of the sun's shadow map in use, and its layer
pub const VIEW_NEXT: usize = 12; // and of the one being drawn
pub const VIEW_LIGHT: usize = 16; // sun and sky that reach the gun, then the wall around the exit
pub const VIEW_DRAWS: usize = 20; // the first draw: program, mesh, first index, indices, first row, instances, rows per instance, clear, and 4 numbers for the shader
pub const VIEW_DRAW: usize = 12; // numbers of a draw
pub const VIEW_FIRST_ROW: usize = 980; // the first row, of 4 numbers each
pub const MESH_PATCH: usize = 0; // a patch of ground
pub const MESH_MODELS: usize = 1; // the models of the plants
pub const MESH_PICTURE: usize = 2; // a picture of a tree. Its rows are PTR_ISLAND_PLANTS
pub const MESH_NONE: usize = 3; // a triangle over the screen, without rows
// The pieces the page loads of the island, in this order, each in slices of a frame.
pub const LOAD_CHECK: usize = 1; // wait for a program, which compiles since the page started
pub const LOAD_GROUND: usize = 2; // a band of the heights
pub const LOAD_COVER: usize = 3; // the shade of the trees
pub const LOAD_PAINT: usize = 4; // a layer of the textures
pub const LOAD_MIPS: usize = 5;
pub const LOAD_PICTURE: usize = 6; // a picture of a tree, which the draws hold
pub const LOAD_OUTLINES: usize = 7; // the outlines of all pictures
pub const LOAD_SHADOW: usize = 8; // part of the first shadow map, as in every frame later
pub const LOAD_SHOW: usize = 9; // draw it all once
pub const GROUND_BANDS: usize = 8;
pub const PAINT_LAYERS: usize = 10;
pub const PATCH_CELLS: usize = 16; // cells along a side of a patch of ground, as in island.vert
pub const JOLT: f32 = 0.05; // how far a hit knocks the view at most, in half screens
// Direction to the sun in render space.
pub const SUN_X: f32 = -0.5;
pub const SUN_Y: f32 = 0.74;
pub const SUN_Z: f32 = 0.45;
// How hard the wind presses, in Pa along render x and z: a breeze of 2 m/s. A storm can take its place.
pub const WIND_X: f32 = 1.6;
pub const WIND_Z: f32 = 1.9;

// The gun at rest, in model units of 10 cm, and its own projection in overlay units (600 on the short edge).
pub const GUN_TURN: f32 = -0.983; // sine of its heading
pub const GUN_TILT: f32 = 0.29; // rise per unit of depth
pub const GUN_DEPTH: f32 = 4.7;
pub const GUN_FOCAL: f32 = 435.0;
pub const GUN_RIGHT: f32 = 1.72;
pub const GUN_RIGHT_NARROW: f32 = 0.84;
pub const GUN_DOWN: f32 = 2.18;
pub const GUN_SCOPE_DROP: f32 = 3.0; // further down at full scope
pub const GUN_LIFT: f32 = 41.0; // narrow screens raise it by this over the aspect ratio
pub const GUN_LIFT_MAX: f32 = 72.0;

// weapon_event kinds. The first three are bits: a press or release (without PRESS) of the
// primary or secondary trigger, and a release that cancels the charge.
pub const EVENT_PRESS: usize = 1;
pub const EVENT_SECONDARY: usize = 2;
pub const EVENT_CANCEL: usize = 4;
pub const EVENT_RESET: usize = 8; // focus lost, paused or inspecting
pub const EVENT_RELOAD: usize = 16;
pub const EVENT_SCOPE: usize = 128; // toggles the Scope switch
pub const EVENT_INSPECT: usize = 256;
pub const EVENT_AIM: usize = 512; // ends inspect

// weapon_event answers.
pub const ANSWER_IGNORED: usize = 0;
pub const ANSWER_ACCEPTED: usize = 1;
pub const ANSWER_CHARGING: usize = 2;
pub const ANSWER_CANCELLED: usize = 3;
pub const ANSWER_INSUFFICIENT: usize = 4;

// frame returns the weapon's state, from bit 0: charge or remaining cooldown, then from these bits: reloading,
// the last shot's power, a shot since the last frame, energy and slot. Fractions are 10-bit thousandths.
pub const STATE_RELOADING: usize = 10;
pub const STATE_POWER: usize = 11;
pub const STATE_SHOT: usize = 21;
pub const STATE_ENERGY: usize = 22;
pub const STATE_SLOT: usize = 29;
pub const STATE_FRACTION_MASK: usize = 1023;
pub const STATE_FRACTION_ONE: usize = 1000;

// The interior page's.
// What it asks `ptr` for: what a pass of light found, the light that the next one reads, the sun's on finer points, both as atlases, a texture, the values for the shader, the waves, and what the shore has (shore.rs).
pub const PTR_FOUND: usize = 23;
pub const PTR_LIGHT: usize = 24;
pub const PTR_SUN: usize = 25;
pub const PTR_LIT: usize = 26;
pub const PTR_SUNLIT: usize = 27;
pub const PTR_TEXTURE: usize = 28;
pub const PTR_CONSTANTS: usize = 29;
pub const PTR_SEA: usize = 31;
pub const PTR_GROUND: usize = 32;
pub const PTR_SHAPES: usize = 33;
pub const PTR_STONES: usize = 34;
pub const PTR_TUFTS: usize = 35;
pub const PTR_LISTS: usize = 36;
pub const PTR_KNOWN: usize = 37; // what all passes of light found, LIGHT_FOUND floats for a point
pub const PTR_DRAPE: usize = 38; // how the curtains hang: src/applications/interior/drape.rs
pub const PTR_CAST: usize = 39; // the sun around the star, as its texture
pub const PTR_AIR: usize = 40; // the clear sky (src/applications/interior/air.rs)
pub const PTR_SHOWN: usize = 41; // the rocks and tufts in view, and how many and which parts of the grids: src/applications/interior/sight.rs
pub const PTR_COUNTS: usize = 42;
pub const PTR_DIAL: usize = 43; // how the star is turned and how far the niche is open: src/applications/interior/dial.rs and panel.rs
pub const DIAL_FLOATS: usize = 4;
pub const PTR_LENS: usize = 44; // how a camera would take the view: four floats, src/applications/interior/eye.rs
pub const PTR_PIECES: usize = 45; // how the puzzle lies: four floats for each piece and four more, src/applications/interior/puzzle.rs
pub const PTR_BOAT: usize = 46; // how the boat floats, and whether it is there: src/applications/interior/boat.rs
pub const BOAT_FLOATS: usize = 12;
pub const PTR_PRINT: usize = 47; // the view and the eye that the puzzle's picture is taken with, as those of a frame
pub const PTR_GLASS: usize = 48; // the drops on the window's outer pane: src/applications/interior/glass.rs
pub const GLASS_DROPS: usize = 12000; // the most of them, four floats each
pub const LIGHTS: usize = 3; // the lights of the room that are traced apart: of a clear day, of the lamp at night, and of an overcast day
pub const LIGHT_FOUND: usize = 19; // floats that a pass finds for a point: six for each of those, and 1
pub const LIGHT_SIDE: usize = 512; // points of light in a row of the atlas
pub const LIGHT_FINE: usize = 3; // points of sunlight along one of light
pub const LIGHT_CONSTANTS: usize = 15; // rows of four floats, in the order that page.rs writes them
pub const DRAPE_WIDE: usize = 129; // points along a curtain, two rows of four floats for each
pub const DRAPE_HIGH: usize = 25; // and from its hem to its head
pub const DRAPE_FOLD: usize = 16; // points from one ring to the next
pub const DRAPE_EDGES: usize = 51600; // floats before the curtains' edges: four for each row
pub const DRAPE_FLOATS: usize = 90100; // all of it
// Its textures come in several sizes, each named by the boards' texels along the grain, over 2 m. The boards
// have twice as many across all of them, and the tile is half as wide and as high.
pub const WOOD_LONG: usize = 1024; // the size that the page starts with
pub const WOOD_MOST: usize = 2048; // and the largest
pub const WOOD_LANES: usize = 8; // the boards beside each other
pub const PAINT_ROWS: usize = 64; // the rows of a texture that a worker paints at a time
// Its materials, as each vertex has them. The table's wood is there with its grain in three directions.
pub const MAT_WALL: usize = 0;
pub const MAT_CEILING: usize = 1;
pub const MAT_FLOOR: usize = 2;
pub const MAT_TABLE: usize = 3;
pub const MAT_TABLE_UP: usize = 4;
pub const MAT_TABLE_ACROSS: usize = 5;
pub const MAT_TRIM: usize = 6;
pub const MAT_CURTAIN: usize = 7;
pub const MAT_BRASS: usize = 8;
pub const MAT_ENAMEL: usize = 9;
pub const MAT_BULB: usize = 10;
pub const MAT_CABLE: usize = 11;
pub const MAT_OUTSIDE: usize = 12;
// Those of the pier outside: boards across it, timber, round piles and posts, iron and lamp glass.
pub const MAT_DECK: usize = 13;
pub const MAT_TIMBER: usize = 14;
pub const MAT_PILE: usize = 15;
pub const MAT_IRON: usize = 16;
pub const MAT_LANTERN: usize = 17;
pub const MAT_RING: usize = 18; // brass that a curtain carries along
// The window's insulated glass, the metal bar around it between its panes, and the glass star.
pub const MAT_PANE: usize = 19;
pub const MAT_SPACER: usize = 20;
pub const MAT_STAR: usize = 21;
pub const MAT_ROCKER: usize = 22; // the light switch's, which interior.vert tilts
// The panel of the right wall that hides a niche, and the oak that lines it.
pub const MAT_PANEL: usize = 23;
pub const MAT_NICHE: usize = 24;
// A piece of the puzzle, and the one in the hand, which only interior.vert tells apart.
pub const MAT_PIECE: usize = 25;
pub const MAT_LIFTED: usize = 26;
// The boat's: painted outside, bare wood, and the ropes that hold it.
pub const MAT_HULL: usize = 27;
pub const MAT_BARE: usize = 28;
pub const MAT_ROPE: usize = 29;
// The mirror ball in the niche with its rod, which interior.vert lowers and interior.frag tells apart, and the lamps above it.
pub const MAT_BALL: usize = 30;
pub const MAT_SPOT: usize = 31;
// The niche in the right wall, in metres: where the wall is, the lowest Y and Z of the opening, and how wide, tall and deep it is. Its middle is as high as the player's eyes.
pub const NICHE_X: f32 = 2.0;
pub const NICHE_Y: f32 = 0.9;
pub const NICHE_Z: f32 = 1.45;
pub const NICHE_WIDE: f32 = 0.6;
pub const NICHE_TALL: f32 = 0.4;
pub const NICHE_DEEP: f32 = 0.25;
// The mirror ball, in metres: its middle once it is down, its radius, and how much higher it waits above the niche's ceiling.
pub const BALL_X: f32 = 2.125;
pub const BALL_Y: f32 = 1.2;
pub const BALL_Z: f32 = 1.79;
pub const BALL_R: f32 = 0.04;
pub const BALL_UP: f32 = 0.105;
// How far a light switch's plate stands out of its wall.
pub const PLATE_DEEP: f32 = 0.008;
// The outer face of the window's outer pane, as Y in metres.
pub const GLASS_Y: f32 = 2.747;
// The star on the table, in metres: its middle in the room, how far each point reaches, half its width at the widest, how high its upright rim is and how high its middle stands over that. Then the square of the table that has a texture of the sun: its middle, how wide it is, and its texels. Below it in the same texture is what the star leaves of all other light, by day, by night and under an overcast sky, beside each other: squares around its middle.
pub const STAR_X: f32 = -0.3;
pub const STAR_Y: f32 = 0.7;
pub const STAR_LONG: f32 = 0.14;
pub const STAR_WIDE: f32 = 0.034;
pub const STAR_RIM: f32 = 0.014;
pub const STAR_HIGH: f32 = 0.056;
pub const CAST_Y: f32 = 0.6;
pub const CAST_WIDE: f32 = 0.6;
pub const CAST_SIDE: usize = 256;
pub const SOFT_WIDE: f32 = 0.48;
pub const SOFT_SIDE: usize = 48;
// The puzzle on the table: how many pieces across and up, where the lower left corner of the finished one is in the room, from which it goes on right to the window and up to the left wall, how wide and tall a piece is without its tabs, and how thick.
pub const PUZZLE_ACROSS: usize = 8;
pub const PUZZLE_UP: usize = 4;
pub const PIECES: usize = 32;
pub const PUZZLE_X: f32 = 0.39;
pub const PUZZLE_Y: f32 = -0.86;
pub const PIECE_WIDE: f32 = 0.09;
pub const PIECE_TALL: f32 = 0.1;
pub const PIECE_THICK: f32 = 0.0025;
// How high over the table the picture of the pieces from above can tell.
pub const PIECES_HIGH: f32 = 0.03;
// The clear sky's table: heights above the horizon, and rows of four floats for each.
pub const AIR_SIDE: usize = 64;
pub const AIR_ROWS: usize = 3;
// The sea, in metres: how many waves it adds up, and how high it stands when it is calm. The room's floor is at 0.
pub const SWELLS: usize = 8;
pub const SEA_LEVEL: f32 = -8.0;
// The grid that the sea and the shore are drawn on: points around the window, and rows of them outwards. A u16 counts them all.
pub const GRID_ACROSS: usize = 180;
pub const GRID_OUT: usize = 340;
// Its cells are drawn in strips outwards, so many cells wide each but the last. Then how far around the window it goes in radians, how far behind the wall its middle is, and for the ground and the sea how far away the first row is and how much further each next one.
pub const GRID_STRIP: usize = 12;
pub const GRID_STRIPS: usize = 15;
pub const GRID_TURN: f32 = 3.3;
pub const GRID_BACK: f32 = 2.6;
pub const LAND_FIRST: f32 = 1.2;
pub const LAND_GROW: f32 = 1.0152;
pub const SEA_FIRST: f32 = 8.0;
pub const SEA_GROW: f32 = 1.0208;
// The water before the window whose foam and small waves are kept: metres along a side, and texels.
pub const STIRRED: f32 = 96.0;
pub const STIRRED_SIDE: usize = 512;
// How much sharper than round the waves' crests are.
pub const SEA_SHARP: f32 = 2.3;
// The ground as Rust makes it: points to the right and outwards, and the metres between them.
pub const GROUND_ACROSS: usize = 640;
pub const GROUND_OUT: usize = 160;
pub const GROUND_STEP: f32 = 0.25;
// The rocks' shapes, cells along a side of the cube that each is made of, and how many details they are drawn in, each with half the cells of the one before.
pub const STONE_SHAPES: usize = 11;
// The first of the shapes that are not rocks but what the sea threw between them: two of driftwood, then weed.
pub const STONE_LOGS: usize = 8;
pub const STONE_CELLS: usize = 24;
pub const STONE_DETAILS: usize = 4;
// The pier: where it starts and the sine and cosine of its turn, its deck's height, half its width, how long its way is and half the platform at its end. Then the metres from one pair of piles to the next, and from its middle to a pile.
pub const PIER_X: f32 = 10.0;
pub const PIER_Z: f32 = -6.0;
pub const PIER_SIN: f32 = 0.155;
pub const PIER_COS: f32 = 0.98791;
pub const PIER_DECK: f32 = -2.3;
pub const PIER_HALF: f32 = 1.7;
pub const PIER_LONG: f32 = 80.0;
pub const PIER_HEAD: f32 = 4.5;
pub const PIER_BENT: f32 = 5.0;
pub const PIER_PILE: f32 = 1.4;
// How far apart the boards of its deck are.
pub const PIER_BOARD: f32 = 0.19;
// The boat beside it, in metres: how long it is and half its width. The last of its triangles close it from above, for page.js to keep the sea out: so many pairs along it.
pub const BOAT_LONG: f32 = 5.0;
pub const BOAT_HALF: f32 = 0.8;
pub const BOAT_LIDS: usize = 20;
