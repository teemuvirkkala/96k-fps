//! The interior page's Wasm module (INTERIOR=1): one furnished room to walk around, with curtains
//! to draw, a star to turn, a puzzle to finish and a light switch, whose light this module traces. As in src/applications/walkable/page.rs, which it began as, the instance is
//! single-threaded and has no imports. The page runs one instance to walk in and to move the
//! curtains and the switch, and one in each worker (rays.js) that traces the light and paints the textures.
#![no_std]
#![allow(non_snake_case)]
// Parts of the core and the modules that only a page with more in it calls.
#![allow(dead_code)]

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

mod air;
mod boat;
#[path = "../../core/camera.rs"]
mod camera;
mod charts;
#[path = "../../modules/movement/clock.rs"]
mod clock;
mod cloth;
#[path = "../../modules/collision/collision.rs"]
mod collision;
mod dial;
mod dimmer;
mod disco;
mod drape;
mod eye;
#[path = "../../core/geometry.rs"]
mod geometry;
mod glass;
#[path = "../../core/layout.rs"]
mod layout;
mod light;
mod lightning;
#[path = "../../core/math.rs"]
mod math;
#[path = "../../modules/movement/movement.rs"]
mod movement;
mod outside;
mod paint;
mod panel;
mod puzzle;
mod scene;
mod shore;
mod sight;
mod star;
mod story;
mod switch;
mod weather;

use charts::{Atlas, CLOTH, CLOTH_SIZE, DOMES, FINE, POINTS, SIDE, VEIL};
use clock::{Clock, DT};
use cloth::{Curtain, Hand};
use collision::EYE_HEIGHT;
use dial::Dial;
use dimmer::Dimmer;
use disco::Disco;
use eye::Eye;
use geometry::{to_render, Triangles, Vertex};
use glass::Glass;
use layout::*;
use light::{Light, Lights, FOUND};
use lightning::Lightning;
use math::{cs, mn, mx, sn, Vec3};
use movement::Player;
use panel::Panel;
use puzzle::Puzzle;
use scene::*;
use shore::Shore;
use sight::Sight;
use story::{Facts, Surprise, Wishes};
use switch::Rocker;
use weather::Weather;

const VERTICES: usize = 200_000;
/// How far the cloth moves before the light has to follow, and at least when it comes to rest.
const MOVED: f32 = 0.006;
const SETTLED: f32 = 0.002;
/// Ticks in which the curtains come to rest before anybody sees them.
const HANGING: usize = 300;

/// What the player's hand holds.
#[derive(Clone, Copy, PartialEq)]
enum Held {
    Nothing,
    Cloth,
    Switch,
    /// One of those in the niche.
    Secret(usize),
    Star,
    Piece,
}

struct Room {
    player: Player,
    clock: Clock,
    // What the player holds: movement bits and the stick, right and forward.
    keys: u32,
    stick: [f32; 2],
    // The feet one tick ago. Frames draw between them and the present.
    before: Vec3,
    // The view-projection, the eye, and the seconds that the sea has moved.
    frame: [f32; FRAME_EYE_START + FRAME_EYE_LEN],
    // Across over up, for the pointer.
    aspect: f32,
    count: usize,
    sea: [[f32; 4]; SWELLS],
    shore: Shore,
    sight: Sight,
    eye: Eye,
    vertices: [Vertex; VERTICES],
    curtains: [Curtain; 2],
    hand: Hand,
    // The light switch, and the four in the niche.
    switch: Rocker,
    secrets: [Rocker; 4],
    night: Dimmer,
    lamp: Dimmer,
    weather: Weather,
    glass: Glass,
    lightning: Lightning,
    disco: Disco,
    // Whether a rocker, the time of day, the weather, a flash or the mirror ball changed since the last frame.
    turned: bool,
    // What the hand holds, how far away it took it and at which Y, and where on the
    // screen it is.
    holds: Held,
    far: f32,
    plane: f32,
    point: [f32; 2],
    // How far beside the star's middle the hand took it, from -1 for its left side to 1.
    beside: f32,
    // What the things do to each other, as of the last tick.
    wishes: Wishes,
    // The star, the panel before the niche, and whether the light has heard that it is open.
    dial: Dial,
    panel: Panel,
    opened: bool,
    // The puzzle, its pieces as the shader reads them, the boat likewise, and whether that has come.
    puzzle: Puzzle,
    pieces: [[f32; 4]; PIECES + 1],
    boat: [f32; BOAT_FLOATS],
    landed: Surprise,
    // What the puzzle's picture is taken with: a view and an eye, as in `frame`.
    print: [f32; FRAME_EYE_START + FRAME_EYE_LEN],
    // Which curtains moved since the last frame, and how they hung when the light last
    // heard of them.
    moved: [bool; 2],
    told: [cloth::Grid; 2],
    atlas: Atlas,
    light: Light,
    // What a pass found, the sum of the passes, and where each point's light comes from.
    found: [[f32; FOUND]; POINTS],
    known: [[f32; FOUND]; POINTS],
    from: [Lights; POINTS],
    // The atlases as the shader reads them, and some rows of a texture. Each light and where it comes from: by day, by night, then without sun.
    lit: [[[u16; 4]; SIDE * SIDE]; 2 * LIGHTS],
    sunlit: [u8; SIDE * SIDE * FINE * FINE],
    texture: [[u8; 4]; WOOD_MOST * PAINT_ROWS],
    cast: star::Cast,
    constants: [[f32; 4]; LIGHT_CONSTANTS],
}

// Zeros, so that the file holds none of it.
static mut ROOM_STATE: Room = Room {
    player: Player { pos: [0.; 3], vz: 0., airborne: false, yaw: 0., pitch: 0. },
    clock: Clock::NEW,
    keys: 0,
    stick: [0.; 2],
    before: [0.; 3],
    frame: [0.; FRAME_EYE_START + FRAME_EYE_LEN],
    aspect: 0.,
    count: 0,
    sea: [[0.; 4]; SWELLS],
    shore: Shore::NEW,
    sight: Sight::NEW,
    eye: Eye::NEW,
    vertices: [[0.; VERTEX_STRIDE]; VERTICES],
    curtains: [Curtain::NEW, Curtain::NEW],
    hand: Hand::NEW,
    switch: Rocker::NEW,
    secrets: [Rocker::NEW; 4],
    night: Dimmer::NEW,
    lamp: Dimmer::NEW,
    weather: Weather::NEW,
    glass: Glass::NEW,
    lightning: Lightning::NEW,
    disco: Disco::NEW,
    turned: false,
    holds: Held::Nothing,
    far: 0.,
    plane: 0.,
    point: [0.; 2],
    beside: 0.,
    wishes: Wishes::NONE,
    dial: Dial::NEW,
    panel: Panel::NEW,
    opened: false,
    puzzle: Puzzle::NEW,
    pieces: [[0.; 4]; PIECES + 1],
    boat: [0.; BOAT_FLOATS],
    landed: Surprise::NEW,
    print: [0.; FRAME_EYE_START + FRAME_EYE_LEN],
    moved: [false; 2],
    told: [[[[0.; 3]; cloth::COLS]; cloth::ROWS]; 2],
    atlas: Atlas::NEW,
    light: Light::NEW,
    found: [[0.; FOUND]; POINTS],
    known: [[0.; FOUND]; POINTS],
    from: [[[0.; 3]; LIGHTS]; POINTS],
    lit: [[[0; 4]; SIDE * SIDE]; 2 * LIGHTS],
    sunlit: [0; SIDE * SIDE * FINE * FINE],
    texture: [[0; 4]; WOOD_MOST * PAINT_ROWS],
    cast: [[0.; 4]; CAST_SIDE * (CAST_SIDE + SOFT_SIDE)],
    constants: [[0.; 4]; LIGHT_CONSTANTS],
};

fn room() -> &'static mut Room {
    // SAFETY: single-threaded, non-reentrant wasm instance. Each export takes it once.
    unsafe { &mut *(&raw mut ROOM_STATE) }
}

struct Mesh<'a>(&'a mut [Vertex; VERTICES], usize);

impl Triangles for Mesh<'_> {
    fn vertex(&mut self, v: Vertex) {
        self.0[self.1] = v;
        self.1 += 1;
    }
}

/// Bring the room to `at`, a time of the page's clock in milliseconds, tick by tick.
fn advance_to(at: f64) -> &'static mut Room {
    let s = room();
    s.clock.pass(at);
    while s.clock.due() {
        s.before = s.player.pos;
        let d = s.player.stride(s.keys, s.stick, PACE);
        s.player.walk(&SOLIDS, &[], d, DT);
        s.tick();
    }
    s
}

impl Room {
    /// One tick of the curtains, the star, the panel, the puzzle, the switches, the weather, the lightning, the mirror ball and the hand.
    fn tick(&mut self) {
        if self.holds == Held::Star && !self.by_star(HOLD) {
            self.drop();
        }
        self.dial.tick(self.holds == Held::Star);
        self.slide();
        self.puzzle.tick(self.ray([0.; 2]).0);
        if self.holds == Held::Cloth {
            let (eye, d) = self.ray(self.point);
            // The hand slides along the curtains, and no farther away than an arm can.
            let k = (self.plane - eye[1]) / d[1];
            self.hand.to = along(eye, d, if d[1] > 0. && k * flat(d) < HOLD { k } else { self.far });
            self.hand.to[1] = mn(self.hand.to[1], self.plane);
            // Whoever walks off lets go.
            let [x, _, z] = self.hand.at;
            let gone = along([x, HANG, z], eye, -1.);
            if flat(gone) >= HOLD {
                self.holds = Held::Nothing;
            }
        }
        self.flick();
        self.turned |= self.switch.tick();
        for rocker in &mut self.secrets {
            self.turned |= rocker.tick();
        }
        self.wishes = Wishes::of(&self.facts());
        self.panel.tick(self.wishes.niche);
        self.turned |= self.night.tick(self.wishes.night);
        self.turned |= self.lamp.tick(self.wishes.lamp);
        self.turned |= self.weather.tick(self.wishes.rain);
        self.glass.tick(self.weather.falls());
        let [x, y, z] = self.player.pos;
        let (eye, drape) = ([x, y, z + EYE_HEIGHT], &self.light.drape);
        self.turned |= self.lightning.tick(self.wishes.strikes, eye, |x| {
            let to = along([x, PANES[0], eye[2]], eye, -1.);
            let hung = along(eye, to, (HANG - eye[1]) / to[1]);
            eye[1] > HANG || (0..2).all(|which| drape.spot(which, hung, 0.03).is_none())
        });
        self.turned |= self.disco.tick(self.wishes.disco);
        for (which, curtain) in self.curtains.iter_mut().enumerate() {
            let hand = if self.holds == Held::Cloth && self.hand.which == which { Some(&mut self.hand) } else { None };
            self.moved[which] |= curtain.tick(which, hand, self.player.pos);
        }
    }

    fn facts(&self) -> Facts {
        Facts { switch: self.switch.flips, secrets: [0, 1, 2, 3].map(|i| self.secrets[i].flips), unlocked: self.dial.unlocked, whole: self.puzzle.whole() }
    }

    /// The rocker follows the hand that holds it, up and down. Every event asks for this as well as every tick, as a
    /// quick swipe can be over within one.
    fn flick(&mut self) {
        let (eye, d) = self.ray(self.point);
        let (rocker, place, a) = match self.holds {
            Held::Switch => (&mut self.switch, SWITCH, 1),
            Held::Secret(which) => (&mut self.secrets[which], SECRETS[which], 0),
            _ => return,
        };
        if flat(along(place, eye, -1.)) >= HOLD {
            self.drop();
        } else if (place[a] - eye[a]) * d[a] > 0. {
            rocker.lead(eye[2] + d[2] * (place[a] - eye[a]) / d[a]);
        }
    }

    /// The piece in the hand goes where that points on the table. As with the rocker, every event asks for this too.
    fn slide(&mut self) {
        if self.holds != Held::Piece {
            return;
        }
        if flat(along(self.puzzle.place(), self.player.pos, -1.)) >= HOLD {
            self.drop();
        } else if let Some(p) = self.on_table(self.point) {
            self.puzzle.lead(p);
        }
    }

    fn drop(&mut self) {
        match core::mem::replace(&mut self.holds, Held::Nothing) {
            Held::Star => self.dial.release(),
            Held::Piece => self.puzzle.put(),
            _ => {}
        }
        self.switch.let_go();
        for rocker in &mut self.secrets {
            rocker.let_go();
        }
    }

    /// Whether the player is within `reach` of the star.
    fn by_star(&self, reach: f32) -> bool {
        flat(along([STAR_X, STAR_Y, 0.], self.player.pos, -1.)) < reach
    }

    /// If the star is at a point of the screen and near enough to take, how far beside its middle that is, from -1 for its left
    /// side to 1. A little beside it counts too, and so does all that a finger covers, `finger` halves of the screen's shorter side to each
    /// side: from a step away the star is smaller than that.
    fn at_star(&self, at: [f32; 2], finger: f32) -> Option<f32> {
        let (eye, d) = self.ray(at);
        let middle = [STAR_X, STAR_Y, TOP + 0.5 * STAR_HIGH];
        let k = (middle[2] - eye[2]) / d[2];
        let [x, y, _] = along(along(eye, d, k), middle, -1.);
        const WIDE: f32 = STAR_LONG + 0.04;
        // The star's middle on the screen.
        let to = along(middle, eye, -1.);
        let [ahead, right, up] = self.axes().map(|axis| dot(axis, to));
        let ([px, py], size) = (self.even(at), FOCAL / ahead);
        let (aside, above) = (px - right * size, py - up * size);
        let on = k > 0. && x * x + y * y < WIDE * WIDE || aside * aside + above * above < finger * finger;
        if on && ahead > 0. && self.by_star(REACH) { Some(mx(-1., mn(1., aside / mx(STAR_LONG * size, finger)))) } else { None }
    }

    /// The same, but a piece of the puzzle right under a finger beside the star is what it wants.
    fn found_star(&self, at: [f32; 2], finger: f32) -> Option<f32> {
        self.at_star(at, if self.pointed(at).is_some() { 0. } else { finger })
    }

    /// Where a point of the screen meets the plane of the table's top.
    fn on_table(&self, at: [f32; 2]) -> Option<[f32; 2]> {
        let (eye, d) = self.ray(at);
        let k = (TOP - eye[2]) / d[2];
        let [x, y, _] = along(eye, d, k);
        if k > 0. { Some([x, y]) } else { None }
    }

    /// The loose piece of the puzzle at a point of the screen, near enough to take, and where the hand meets the table.
    fn pointed(&self, at: [f32; 2]) -> Option<(usize, [f32; 2])> {
        let p = self.on_table(at)?;
        let i = self.puzzle.find(p)?;
        if flat(along([p[0], p[1], 0.], self.player.pos, -1.)) < REACH { Some((i, p)) } else { None }
    }

    /// A point of the screen in halves of its shorter side, from the middle.
    fn even(&self, [x, y]: [f32; 2]) -> [f32; 2] {
        if self.aspect < 1. { [x, y / self.aspect] } else { [x * self.aspect, y] }
    }

    /// Which switch a hand at a point of the screen finds, near enough to take, and where. Those in the niche only once it is open.
    fn pressed(&self, at: [f32; 2]) -> Option<(Held, Vec3)> {
        let (eye, d) = self.ray(at);
        let (which, p) = if let Some(p) = switch::beside(eye, d) {
            (Held::Switch, p)
        } else {
            let (which, p) = switch::inside(eye, d).filter(|_| self.panel.open())?;
            (Held::Secret(which), p)
        };
        if flat(along(p, eye, -1.)) < REACH { Some((which, p)) } else { None }
    }

    /// What the shader needs to know of the time of day, the weather, a flash, the mirror ball and the rockers, and the light that the page shows.
    fn turn(&mut self) {
        let (night, grey) = (self.night.share(), self.weather.grey());
        let clear = (1. - night) * (1. - grey);
        self.constants[1] = [SUN[0] * clear, SUN[1] * clear, SUN[2] * clear, HANG];
        // Of the inverse, so that what is left of the day never dazzles an eye that is used to the night.
        let [r, g, b] = [0, 1, 2].map(|i| 1. / (clear / EXPOSURE[0][i] + night / EXPOSURE[1][i] + (1. - night) * grey / EXPOSURE[2][i]));
        self.constants[9] = [r, g, b, night];
        self.constants[10] = [sn(self.switch.lean()), cs(self.switch.lean()), SWITCH[2], -SWITCH[1]];
        self.constants[11] = [grey, self.weather.falls(), self.weather.wet(), self.lamp.share()];
        for (lean, rocker) in self.constants[12].iter_mut().zip(&self.secrets) {
            *lean = sn(rocker.lean());
        }
        // Both are as bright in the picture by day as by night, or the day would drown them: less where the camera lets more in.
        let [flash, right, strike] = self.lightning.state();
        self.constants[13] = [flash, right, strike, FLASH * flash / g];
        let [shines, turn, high] = self.disco.state();
        self.constants[14] = [SPOTS * shines / g, turn, high, 0.];
    }

    /// Which way is ahead, right and up for the player's eyes, as camera.rs sees it.
    fn axes(&self) -> [Vec3; 3] {
        let (sy, cy, sp, cp) = (sn(self.player.yaw), cs(self.player.yaw), sn(self.player.pitch), cs(self.player.pitch));
        [[sy * cp, cy * cp, sp], [cy, -sy, 0.], [-sy * sp, -cy * sp, cp]]
    }

    /// The player's eyes, and the way from there to a point of the screen: right and up, each
    /// from -1 to 1.
    fn ray(&self, at: [f32; 2]) -> (Vec3, Vec3) {
        let ([ahead, right, up], [x, y]) = (self.axes(), self.even(at));
        let [px, py, pz] = self.player.pos;
        ([px, py, pz + EYE_HEIGHT], unit(along(along(ahead, right, x / FOCAL), up, y / FOCAL)))
    }

    /// The curtain at a point of the screen, near enough to take: which, where, and how far away.
    fn aimed(&self, at: [f32; 2]) -> Option<(usize, Vec3, f32)> {
        let (eye, d) = self.ray(at);
        let k = (HANG - eye[1]) / d[1];
        if !(k > 0. && k * flat(d) < REACH) {
            return None;
        }
        let p = along(eye, d, k);
        // First what is right there, then an edge beside it.
        [0., 0.06].iter().find_map(|&beside| {
            (0..2).find_map(|which| {
                let spot = self.light.drape.spot(which, p, beside)?;
                let (at, _) = self.light.drape.cloth(which, spot.at[0], spot.at[1]);
                Some((which, at, k))
            })
        })
    }
}

/// How far `v` goes along the floor.
fn flat([x, y, _]: Vec3) -> f32 {
    math::sqr(x * x + y * y)
}

/// The chart of a point of light, and which of its points that is.
fn chart_of(atlas: &Atlas, point: usize) -> (usize, usize) {
    let c = atlas.charts.partition_point(|chart| chart.start <= point) - 1;
    (c, point - atlas.charts[c].start)
}

// ---------------------------------------------------------------- walking

/// Lay out the room, with the player at their start. Returns its vertex count. The curtains come
/// first and the window's panes last, six vertices for each and the outermost first. The drape needs `hang` or another instance's.
#[unsafe(no_mangle)]
pub extern "C" fn init() -> usize {
    let s = room();
    s.clock = Clock::NEW;
    s.player = Player { pos: SPAWN, vz: 0., airborne: false, yaw: SPAWN_YAW, pitch: SPAWN_PITCH };
    s.before = SPAWN;
    s.light.dial = dial::CLOSED;
    s.atlas.build();
    air::build(&mut s.light.air);
    let mut mesh = Mesh(&mut s.vertices, 0);
    s.atlas.draw(&s.light.drape, &mut mesh);
    s.count = mesh.1;
    let point = |p: Vec3, w: f32| {
        let [x, y, z] = to_render(p);
        [x, y, z, w]
    };
    let colour = |[r, g, b]: Vec3, w: f32| [r, g, b, w];
    // Where the curtains' plane has x = 0 and z = 0 in the atlas, and how far a metre is.
    let veil = &s.atlas.charts[VEIL];
    let [[x0, _], [_, x1]] = DRAWN;
    let ([z, x], [Z, X]) = (veil.place([0.; 2], s.atlas.rows), veil.place([1.; 2], s.atlas.rows));
    let (up, right) = ((Z - z) / (HEAD - HEM), (X - x) / (x1 - x0));
    let [a, b] = [CLOTH, CLOTH + 2].map(|c| {
        let [front, back] = [c, c + 1].map(|c| s.atlas.charts[c].place([0.; 2], s.atlas.rows));
        [back[0] - front[0], back[1] - front[1]]
    });
    s.constants = [
        point(SUN_AT, SUN_R),
        [0.; 4], // this one and the last six change: Room::turn
        colour(THROUGH, HEM),
        colour(STRAIGHT, HEAD),
        point(ROOM[1], CLOTH_WIDE / (CLOTH_SIZE[0] - 1) as f32),
        colour(BLOCKS[0].hi, (HEAD - HEM) / (CLOTH_SIZE[1] - 1) as f32),
        [z - HEM * up, x - x0 * right, up, right],
        [a[0], a[1], b[0], b[1]],
        s.atlas.across_top(),
        [0.; 4],
        [0.; 4],
        [0.; 4],
        [0.; 4],
        [0.; 4],
        [0.; 4],
    ];
    s.switch = Rocker::DOWN;
    s.secrets = [Rocker::DOWN; 4];
    (s.night, s.lamp) = (Dimmer::NEW, Dimmer::NEW);
    s.weather = Weather::NEW;
    s.glass.wipe();
    (s.lightning, s.disco) = (Lightning::NEW, Disco::NEW);
    s.puzzle.scatter();
    s.landed = Surprise::NEW;
    s.turn();
    s.count
}

/// Hang the curtains and let them come to rest. Only the instance that the player walks in does.
#[unsafe(no_mangle)]
pub extern "C" fn hang() {
    let s = room();
    s.holds = Held::Nothing;
    for (which, curtain) in s.curtains.iter_mut().enumerate() {
        curtain.hang(which);
        for _ in 0..HANGING {
            curtain.tick(which, None, SPAWN);
        }
        s.light.drape.take(which, curtain, 1.);
        s.told[which] = curtain.at;
    }
}

/// Lay out the pier behind the room's vertices. Returns its vertex count.
#[unsafe(no_mangle)]
pub extern "C" fn pier() -> usize {
    let s = room();
    let mut mesh = Mesh(&mut s.vertices, s.count);
    outside::pier(&mut mesh);
    mesh.1 - s.count
}

/// Lay out the boat behind the pier, whose vertices are `pier` many. Returns its vertex count, those of the lid
/// included: 6 * BOAT_LIDS at the end.
#[unsafe(no_mangle)]
pub extern "C" fn boat(pier: usize) -> usize {
    let s = room();
    let from = s.count + pier;
    let mut mesh = Mesh(&mut s.vertices, from);
    boat::draw(&mut mesh);
    mesh.1 - from
}

/// Get ready to take the puzzle's picture: the view at ptr(PTR_PRINT), and for the time `seconds` of the sea the waves at ptr(PTR_SEA) and
/// the boat on them at ptr(PTR_BOAT). The next frame brings back what those two were.
#[unsafe(no_mangle)]
pub extern "C" fn print(seconds: f32) {
    let s = room();
    // Where someone at the window stands. The page draws nothing of the room, so nothing is in the way.
    const EYE: Vec3 = [0., 1.9, 1.65];
    const WIDE: f32 = PUZZLE_ACROSS as f32 * PIECE_WIDE / (PUZZLE_UP as f32 * PIECE_TALL);
    // How much closer it is than what the player sees, and which way it looks.
    const ZOOM: f32 = 1.35;
    let eye = to_render(EYE);
    let mut view = camera::camera(0.17, -0.3, eye, WIDE, FAR);
    for column in view.chunks_exact_mut(4) {
        (column[0], column[1]) = (column[0] * ZOOM, column[1] * ZOOM);
    }
    s.print[..FRAME_VIEW_LEN].copy_from_slice(&view);
    s.print[FRAME_EYE_START..FRAME_EYE_START + 3].copy_from_slice(&eye);
    s.print[FRAME_EYE_START + 3] = seconds;
    outside::sea(seconds as f64, &mut s.sea);
    s.boat = boat::float(&s.sea, true);
}

/// Lay out the shore: its ground, rocks and grass, for PTR_GROUND to PTR_LISTS. Only once.
#[unsafe(no_mangle)]
pub extern "C" fn shore() {
    let s = room();
    s.shore.build();
    s.sight.build(&s.shore);
}

/// Find what of the outside the last frame's view shows through the window, with `lush` of the grass. Returns 0 for
/// nothing, 1 for the same as the last time, or 3: the page must read PTR_SHOWN and PTR_COUNTS again.
#[unsafe(no_mangle)]
pub extern "C" fn sight(lush: f32) -> usize {
    let s = room();
    s.sight.look(&s.shore, &s.frame[FRAME_VIEW_START..FRAME_VIEW_START + FRAME_VIEW_LEN], lush)
}

/// Where the page reads the lists of src/layout.rs.
#[unsafe(no_mangle)]
pub extern "C" fn ptr(i: usize) -> *const f32 {
    let s = room();
    match i {
        PTR_VERTICES => s.vertices.as_ptr().cast(),
        PTR_FRAME => s.frame.as_ptr(),
        PTR_FOUND => s.found.as_ptr().cast(),
        PTR_LIGHT => s.light.light.as_ptr().cast(),
        PTR_SUN => s.light.sun.as_ptr().cast(),
        PTR_LIT => s.lit.as_ptr().cast(),
        PTR_SUNLIT => s.sunlit.as_ptr().cast(),
        PTR_SEA => s.sea.as_ptr().cast(),
        PTR_GROUND => s.shore.ground.as_ptr().cast(),
        PTR_SHAPES => s.shore.shapes.as_ptr().cast(),
        PTR_STONES => s.shore.stones.as_ptr().cast(),
        PTR_TUFTS => s.shore.tufts.as_ptr().cast(),
        PTR_LISTS => s.shore.counts.as_ptr(),
        PTR_SHOWN => s.sight.shown.as_ptr().cast(),
        PTR_COUNTS => s.sight.counts.as_ptr(),
        PTR_LENS => s.eye.lens.as_ptr(),
        PTR_AIR => s.light.air.as_ptr().cast(),
        PTR_CAST => s.cast.as_ptr().cast(),
        PTR_DIAL => s.light.dial.as_ptr(),
        PTR_GLASS => s.glass.shown.as_ptr().cast(),
        PTR_TEXTURE => s.texture.as_ptr().cast(),
        PTR_KNOWN => s.known.as_ptr().cast(),
        PTR_DRAPE => (&raw const s.light.drape).cast(),
        PTR_PIECES => s.pieces.as_ptr().cast(),
        PTR_BOAT => s.boat.as_ptr(),
        PTR_PRINT => s.print.as_ptr(),
        _ => s.constants.as_ptr().cast(),
    }
}

/// Turn by a look delta in radians, received at `at`. While the player holds the star, it turns instead of them.
#[unsafe(no_mangle)]
pub extern "C" fn look(dyaw: f32, dpitch: f32, at: f64) {
    let s = advance_to(at);
    if s.holds == Held::Star { s.dial.drag(dyaw) } else { s.player.turn(dyaw, dpitch) }
}

/// What the player holds from `at` on: right, left, forward and back in the low bits
/// of `keys`, and the stick's deflection right and forward.
#[unsafe(no_mangle)]
pub extern "C" fn walk(keys: u32, x: f32, y: f32, at: f64) {
    let s = advance_to(at);
    s.keys = keys;
    s.stick = [x, y];
}

#[unsafe(no_mangle)]
pub extern "C" fn pause(at: f64) {
    advance_to(at).clock.paused = true;
}

#[unsafe(no_mangle)]
pub extern "C" fn resume(at: f64) {
    advance_to(at).clock.paused = false;
}

/// What is near enough to take at a point of the screen, right and up from its middle, each from -1 to 1: 0 for
/// nothing, 1 for a curtain, a piece of the puzzle or a switch, and 2 for the star. `finger`: how far to each side a finger covers the screen,
/// in halves of its shorter side, or 0 for a mouse.
#[unsafe(no_mangle)]
pub extern "C" fn near(x: f32, y: f32, finger: f32) -> usize {
    let s = room();
    if s.found_star([x, y], finger).is_some() { 2 } else { (s.pointed([x, y]).is_some() || s.aimed([x, y]).is_some() || s.pressed([x, y]).is_some()) as usize }
}

/// Take hold of what `near` finds at a point of the screen. Returns whether there is anything.
/// From then on the cloth, the piece or the rocker follows that point, also when the player turns or walks, and the star turns with it.
#[unsafe(no_mangle)]
pub extern "C" fn grab(x: f32, y: f32, finger: f32, at: f64) -> bool {
    let s = advance_to(at);
    if let Some(beside) = s.found_star([x, y], finger) {
        s.dial.take();
        s.beside = beside;
        (s.holds, s.point) = (Held::Star, [x, y]);
        return true;
    }
    if let Some((i, p)) = s.pointed([x, y]) {
        s.puzzle.take(i, p);
        (s.holds, s.point) = (Held::Piece, [x, y]);
        return true;
    }
    if let Some((which, p)) = s.pressed([x, y]) {
        match which {
            Held::Secret(which) => s.secrets[which].take(p[2]),
            _ => s.switch.take(p[2]),
        }
        (s.holds, s.point) = (which, [x, y]);
        return true;
    }
    // As they hang now, not in the last frame, whose time depends on the frame rate.
    for (which, curtain) in s.curtains.iter().enumerate().filter(|&(which, _)| s.moved[which]) {
        s.light.drape.take(which, curtain, s.clock.part());
    }
    let Some((which, p, far)) = s.aimed([x, y]) else { return false };
    s.hand.take(which, &s.curtains[which], p);
    s.curtains[which].wake();
    (s.holds, s.far, s.plane, s.point) = (Held::Cloth, far, p[1], [x, y]);
    true
}

/// The hand is at another point of the screen.
#[unsafe(no_mangle)]
pub extern "C" fn drag(x: f32, y: f32, at: f64) {
    let s = advance_to(at);
    let before = core::mem::replace(&mut s.point, [x, y]);
    if s.holds == Held::Star {
        let ([x, y], [x0, y0]) = (s.even([x, y]), s.even(before));
        // Its near side goes to the right with the hand, and so it does when the right side goes away from the player or the left one comes.
        s.dial.drag(x - x0 + (y - y0) * s.beside);
    }
    s.flick();
    s.slide();
}

#[unsafe(no_mangle)]
pub extern "C" fn letGo(at: f64) {
    let s = advance_to(at);
    s.flick();
    s.slide();
    s.drop();
}

/// Bring the room to `now` and write what to draw then to ptr(PTR_FRAME). Returns, in bits,
/// whether the drape at ptr(PTR_DRAPE) is new, whether that or the niche changes the light, whether the
/// player holds something, whether the time of day, the weather, a flash, the mirror ball or a switch changed ptr(PTR_CONSTANTS), whether the
/// star at ptr(PTR_DIAL) is turned, and whether some piece at ptr(PTR_PIECES) moved. The boat at ptr(PTR_BOAT) moves with every wave.
#[unsafe(no_mangle)]
pub extern "C" fn frame(now: f64, aspect: f32) -> usize {
    let s = advance_to(now);
    s.aspect = aspect;
    let mut news = ((s.holds != Held::Nothing) as usize) << 2;
    if core::mem::take(&mut s.turned) {
        s.turn();
        news |= 8;
    }
    let (star, panel) = (s.dial.state(s.clock.part()), s.panel.state(s.clock.part()));
    let dial = [star[0], star[1], panel[0], panel[1]];
    news |= ((dial[..2] != s.light.dial[..2]) as usize) << 4;
    s.light.dial = dial;
    if core::mem::take(&mut s.puzzle.moved) {
        s.puzzle.state(s.clock.part(), &mut s.pieces);
        news |= 32;
    }
    // The niche knows its light ahead, and what it changes in the room is little: once is enough.
    if s.panel.open() && !core::mem::replace(&mut s.opened, true) {
        news |= 2;
    }
    for (which, curtain) in s.curtains.iter().enumerate() {
        if !core::mem::take(&mut s.moved[which]) {
            continue;
        }
        news |= 1;
        s.light.drape.take(which, curtain, s.clock.part());
        let least = if curtain.resting() { SETTLED } else { MOVED };
        let far = |(a, b): (&Vec3, &Vec3)| {
            let d = along(*a, *b, -1.);
            dot(d, d) > least * least
        };
        if curtain.at.iter().flatten().zip(s.told[which].iter().flatten()).any(far) {
            s.told[which] = curtain.at;
            news |= 2;
        }
    }
    let mut feet = s.player.pos;
    for (p, before) in feet.iter_mut().zip(s.before) {
        *p = before + (*p - before) * s.clock.part();
    }
    let at = [feet[0], feet[1], feet[2] + EYE_HEIGHT];
    let eye = to_render(at);
    s.frame[..FRAME_VIEW_LEN].copy_from_slice(&camera::camera(s.player.yaw, s.player.pitch, eye, aspect, FAR));
    s.frame[FRAME_EYE_START..FRAME_EYE_START + 3].copy_from_slice(&eye);
    // The sea stands still while the page is paused, as the player does.
    let seconds = s.clock.ms() / 1000.;
    s.frame[FRAME_EYE_START + 3] = seconds as f32;
    s.eye.look(at, &s.frame[FRAME_VIEW_START..FRAME_VIEW_START + FRAME_VIEW_LEN], &s.light.drape, [s.constants[9][3], s.constants[11][0]], s.panel.open(), seconds);
    outside::sea(seconds, &mut s.sea);
    // Nobody sees the boat come: not while any part of the window is in the picture.
    let there = s.landed.there(s.wishes.boat, Sight::faces(&s.frame[FRAME_VIEW_START..FRAME_VIEW_START + FRAME_VIEW_LEN]));
    s.boat = boat::float(&s.sea, there);
    news
}

// ---------------------------------------------------------------- light

/// Write the drops on the window at the time of the last frame to ptr(PTR_GLASS). Returns how many there are.
#[unsafe(no_mangle)]
pub extern "C" fn drops() -> usize {
    let s = room();
    s.glass.show(s.clock.part())
}

/// How many points of light there are, and rows of them in the atlas.
#[unsafe(no_mangle)]
pub extern "C" fn points() -> usize {
    room().atlas.points
}
#[unsafe(no_mangle)]
pub extern "C" fn rows() -> usize {
    room().atlas.rows
}

/// Find the sun's light on the points from `from` to `to` without the curtains, FINE * FINE for
/// each of them, in ptr(PTR_SUN). Both are where a row of a chart starts, as `row` gives them.
#[unsafe(no_mangle)]
pub extern "C" fn sun(from: usize, to: usize) {
    let s = room();
    let mut at = from;
    while at < to {
        let (c, i) = chart_of(&s.atlas, at);
        let w = s.atlas.charts[c].size[0];
        for j in 0..FINE {
            s.light.shine(&s.atlas, c, i / w * FINE + j);
        }
        at += w;
    }
}

/// Find the sun on the table around the star, as the star bends it, and what it leaves of other light, for ptr(PTR_CAST), with the turn at ptr(PTR_DIAL) and
/// `rays` along each side of a texel. `first`: what is there does not have the sun without the star yet.
#[unsafe(no_mangle)]
pub extern "C" fn cast(rays: usize, first: bool) {
    let s = room();
    if first {
        star::bare(&mut s.cast);
    }
    star::cast(&mut s.cast, [s.light.dial[0], s.light.dial[1]], rays);
}

/// The start of the row that `point` is in.
#[unsafe(no_mangle)]
pub extern "C" fn row(point: usize) -> usize {
    let s = room();
    if point >= s.atlas.points {
        return s.atlas.points;
    }
    let (c, i) = chart_of(&s.atlas, point);
    point - i % s.atlas.charts[c].size[0]
}

/// Trace pass `pass`, from 1, for the points from `from` to `to`, from the light at
/// ptr(PTR_LIGHT) and the drape at ptr(PTR_DRAPE) to ptr(PTR_FOUND).
#[unsafe(no_mangle)]
pub extern "C" fn trace(pass: usize, from: usize, to: usize) {
    let s = room();
    for point in from..to {
        let (c, i) = chart_of(&s.atlas, point);
        s.found[point] = s.light.gather(&s.atlas, c, i, pass);
    }
}

/// Take in a whole pass from ptr(PTR_FOUND), with all before it, at ptr(PTR_KNOWN), counting for
/// `most` passes at most. The light for the next one goes to ptr(PTR_LIGHT) and the picture's, in half floats, to ptr(PTR_LIT): the day's, where it comes from,
/// then both for the night and for the day without sun.
#[unsafe(no_mangle)]
pub extern "C" fn settle(most: f32) {
    let s = room();
    let n = s.atlas.points;
    light::settle(&s.atlas, most, &s.found[..n], &mut s.known[..n], &mut s.light.light[..n], &mut s.from[..n]);
    for (c, chart) in s.atlas.charts.iter().enumerate() {
        let [w, h] = chart.size;
        for i in 0..w * h {
            let at = chart.start + i;
            let texel = (chart.at[1] + i / w) * SIDE + chart.at[0] + i % w;
            for n in 0..LIGHTS {
                let mut light = s.light.light[at][n];
                if (CLOTH..DOMES).contains(&c) {
                    // Cloth shows both sides at once. The shader adds the sun.
                    let far = s.light.light[s.atlas.charts[c ^ 1].start + i][n];
                    light = [0, 1, 2].map(|k| ALBEDO[MAT_CURTAIN][k] * light[k] + THROUGH[k] * far[k]);
                }
                let [x, y, z] = to_render(s.from[at][n]);
                s.lit[2 * n][texel] = [light[0], light[1], light[2], 1.].map(half);
                s.lit[2 * n + 1][texel] = [x, y, z, 1.].map(half);
            }
        }
    }
}

/// A number as a half float, without those too small for one.
fn half(x: f32) -> u16 {
    let bits = x.to_bits();
    let size = ((bits >> 13) & 0x3ffff) as i32 - (112 << 10);
    ((bits >> 16) & 0x8000) as u16 | if size < 1 << 10 { 0 } else { size.min(0x7bff) as u16 }
}

/// Lay the sun's light at ptr(PTR_SUN) out for the picture, in ptr(PTR_SUNLIT).
#[unsafe(no_mangle)]
pub extern "C" fn dawn() {
    let s = room();
    for chart in &s.atlas.charts {
        let [w, h] = chart.size.map(|n| n * FINE);
        for j in 0..h {
            let from = chart.start * FINE * FINE + j * w;
            let to = (chart.at[1] * FINE + j) * SIDE * FINE + chart.at[0] * FINE;
            s.sunlit[to..to + w].copy_from_slice(&s.light.sun[from..from + w]);
        }
    }
}

/// Paint rows of the boards, or of the tile, `wide` texels each, at the start of ptr(PTR_TEXTURE):
/// PAINT_ROWS of WOOD_MOST at most.
#[unsafe(no_mangle)]
pub extern "C" fn paint(tile: usize, wide: usize, from: usize, to: usize) {
    let s = room();
    for (y, row) in (from..to).zip(s.texture.chunks_exact_mut(wide)) {
        if tile == 0 { paint::boards(y, row) } else { paint::tile(y, row) }
    }
}
