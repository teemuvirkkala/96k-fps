//! The interior page's Wasm module (INTERIOR=1): one furnished room to walk around, whose light
//! this module traces. As in src/applications/walkable/page.rs, which it began as, the instance is
//! single-threaded and has no imports. The page runs one instance to walk in and to gather the
//! light, and one in each worker (rays.js) that traces it and paints the textures.
#![no_std]
#![allow(non_snake_case)]
// Parts of the core and the modules that only a page with more in it calls.
#![allow(dead_code)]

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[path = "../../core/camera.rs"]
mod camera;
mod charts;
#[path = "../../modules/movement/clock.rs"]
mod clock;
#[path = "../../modules/collision/collision.rs"]
mod collision;
#[path = "../../core/geometry.rs"]
mod geometry;
#[path = "../../core/layout.rs"]
mod layout;
mod light;
#[path = "../../core/math.rs"]
mod math;
#[path = "../../modules/movement/movement.rs"]
mod movement;
mod outside;
mod paint;
mod scene;
mod shore;
mod star;

use charts::{Atlas, CLOTH, DOMES, FINE, POINTS, SIDE};
use clock::{Clock, DT};
use collision::EYE_HEIGHT;
use geometry::{to_render, Triangles, Vertex};
use layout::*;
use light::{Light, FOUND};
use math::Vec3;
use movement::Player;
use scene::*;
use shore::Shore;

const VERTICES: usize = 90_000;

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
    count: usize,
    sea: [[f32; 4]; SWELLS],
    shore: Shore,
    vertices: [Vertex; VERTICES],
    atlas: Atlas,
    light: Light,
    // What a pass found, the sum of the passes, and where each point's light comes from.
    found: [[f32; FOUND]; POINTS],
    known: [[f32; FOUND]; POINTS],
    from: [Vec3; POINTS],
    // The atlases as the shader reads them, and some rows of a texture.
    lit: [[[f32; 4]; SIDE * SIDE]; 2],
    sunlit: [[u8; 2]; SIDE * SIDE * FINE * FINE],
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
    count: 0,
    sea: [[0.; 4]; SWELLS],
    shore: Shore::NEW,
    vertices: [[0.; VERTEX_STRIDE]; VERTICES],
    atlas: Atlas::NEW,
    light: Light::NEW,
    found: [[0.; FOUND]; POINTS],
    known: [[0.; FOUND]; POINTS],
    from: [[0.; 3]; POINTS],
    lit: [[[0.; 4]; SIDE * SIDE]; 2],
    sunlit: [[0; 2]; SIDE * SIDE * FINE * FINE],
    texture: [[0; 4]; WOOD_MOST * PAINT_ROWS],
    cast: [[0.; 4]; CAST_SIDE * CAST_SIDE],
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
    }
    s
}

/// The chart of a point of light, and which of its points that is.
fn chart_of(atlas: &Atlas, point: usize) -> (usize, usize) {
    let c = atlas.charts.partition_point(|chart| chart.start <= point) - 1;
    (c, point - atlas.charts[c].start)
}

// ---------------------------------------------------------------- walking

/// Lay out the room, with the player at their start. Returns its vertex count. The last are the
/// window's panes, six for each and the outermost first: page.js counts them.
#[unsafe(no_mangle)]
pub extern "C" fn init() -> usize {
    let s = room();
    s.clock = Clock::NEW;
    s.player = Player { pos: SPAWN, vz: 0., airborne: false, yaw: SPAWN_YAW, pitch: SPAWN_PITCH };
    s.before = SPAWN;
    s.atlas.build();
    let mut mesh = Mesh(&mut s.vertices, 0);
    s.atlas.draw(&mut mesh);
    s.count = mesh.1;
    let point = |p: Vec3, w: f32| {
        let [x, y, z] = to_render(p);
        [x, y, z, w]
    };
    let colour = |[r, g, b]: Vec3, w: f32| [r, g, b, w];
    s.constants = [
        point(SUN_AT, 0.),
        colour(SUN, 0.),
        colour(THROUGH, 0.),
        colour(STRAIGHT, 0.),
        point(ROOM[1], 0.),
        colour(BLOCKS[0].hi, 0.),
        s.atlas.across_top(),
    ];
    s.count
}

/// Lay out the pier behind the room's vertices. Returns its vertex count.
#[unsafe(no_mangle)]
pub extern "C" fn pier() -> usize {
    let s = room();
    let mut mesh = Mesh(&mut s.vertices, s.count);
    outside::pier(&mut mesh);
    mesh.1 - s.count
}

/// Lay out the shore: its ground, rocks and grass, for PTR_GROUND to PTR_LISTS. Only once.
#[unsafe(no_mangle)]
pub extern "C" fn shore() {
    room().shore.build();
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
        PTR_CAST => s.cast.as_ptr().cast(),
        PTR_TEXTURE => s.texture.as_ptr().cast(),
        _ => s.constants.as_ptr().cast(),
    }
}

/// Turn by a look delta in radians, received at `at`.
#[unsafe(no_mangle)]
pub extern "C" fn look(dyaw: f32, dpitch: f32, at: f64) {
    advance_to(at).player.turn(dyaw, dpitch);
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

/// Bring the room to `now` and write what to draw then to ptr(PTR_FRAME) and ptr(PTR_SEA).
#[unsafe(no_mangle)]
pub extern "C" fn frame(now: f64, aspect: f32) {
    let s = advance_to(now);
    let mut feet = s.player.pos;
    for (p, before) in feet.iter_mut().zip(s.before) {
        *p = before + (*p - before) * s.clock.part();
    }
    let eye = to_render([feet[0], feet[1], feet[2] + EYE_HEIGHT]);
    s.frame[..FRAME_VIEW_LEN].copy_from_slice(&camera::camera(s.player.yaw, s.player.pitch, eye, aspect, FAR));
    s.frame[FRAME_EYE_START..FRAME_EYE_START + 3].copy_from_slice(&eye);
    // The sea stands still while the page is paused, as the player does.
    let seconds = s.clock.ms() / 1000.;
    s.frame[FRAME_EYE_START + 3] = seconds as f32;
    outside::sea(seconds, &mut s.sea);
}

// ---------------------------------------------------------------- light

/// How many points of light there are, and rows of them in the atlas.
#[unsafe(no_mangle)]
pub extern "C" fn points() -> usize {
    room().atlas.points
}
#[unsafe(no_mangle)]
pub extern "C" fn rows() -> usize {
    room().atlas.rows
}

/// Find the sun's light on the points from `from` to `to`, FINE * FINE for each of them, in
/// ptr(PTR_SUN). Both are where a row of a chart starts, as `row` gives them.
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

/// Find the sun on the table around the star, as the star bends it, for ptr(PTR_CAST).
#[unsafe(no_mangle)]
pub extern "C" fn cast() {
    star::cast(&mut room().cast);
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
/// ptr(PTR_LIGHT) to ptr(PTR_FOUND).
#[unsafe(no_mangle)]
pub extern "C" fn trace(pass: usize, from: usize, to: usize) {
    let s = room();
    for point in from..to {
        let (c, i) = chart_of(&s.atlas, point);
        s.found[point] = s.light.gather(&s.atlas, c, i, pass);
    }
}

/// Take in a whole pass from ptr(PTR_FOUND): the light for the next one goes to ptr(PTR_LIGHT) and
/// the picture's to ptr(PTR_LIT).
#[unsafe(no_mangle)]
pub extern "C" fn settle(pass: usize) {
    let s = room();
    let n = s.atlas.points;
    light::settle(&s.atlas, pass, &s.found[..n], &mut s.known[..n], &mut s.light.light[..n], &mut s.from[..n]);
    for (c, chart) in s.atlas.charts.iter().enumerate() {
        let [w, h] = chart.size;
        for i in 0..w * h {
            let at = chart.start + i;
            let mut light = s.light.light[at];
            if (CLOTH..DOMES).contains(&c) {
                // Cloth shows both sides at once. The shader adds the sun.
                let far = s.light.light[s.atlas.charts[c ^ 1].start + i];
                light = [0, 1, 2].map(|k| ALBEDO[MAT_CURTAIN][k] * light[k] + THROUGH[k] * far[k]);
            }
            let texel = (chart.at[1] + i / w) * SIDE + chart.at[0] + i % w;
            let [x, y, z] = to_render(s.from[at]);
            s.lit[0][texel] = [light[0], light[1], light[2], 1.];
            s.lit[1][texel] = [x, y, z, 1.];
        }
    }
}

/// Lay the sun's light at ptr(PTR_SUN) out for the picture, in ptr(PTR_SUNLIT).
#[unsafe(no_mangle)]
pub extern "C" fn dawn() {
    let s = room();
    for (c, chart) in s.atlas.charts.iter().enumerate() {
        let [w, h] = chart.size.map(|n| n * FINE);
        // A curtain's front holds what falls on its back.
        let start = s.atlas.charts[if (CLOTH..DOMES).contains(&c) { c & !1 } else { c }].start;
        for j in 0..h {
            let from = start * FINE * FINE + j * w;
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
