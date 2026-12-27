//! The walkable page's Wasm module (WALKABLE=1, #380): one room to walk around, with the
//! movement and the collision of the game and none of its rendering. It takes src/core/ and
//! modules of src/modules/ that need no level. As in src/applications/game/lib.rs, the
//! instance is single-threaded and has no imports, so no call can re-enter an export.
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
#[path = "../../modules/movement/clock.rs"]
mod clock;
#[path = "../../modules/collision/collision.rs"]
mod collision;
#[path = "../../core/geometry.rs"]
mod geometry;
#[path = "../../core/layout.rs"]
mod layout;
#[path = "../../core/math.rs"]
mod math;
#[path = "../../modules/movement/movement.rs"]
mod movement;
mod scene;
#[path = "../../modules/environment/shapes.rs"]
mod shapes;
#[path = "../../modules/environment/structure.rs"]
mod structure;

use clock::{Clock, DT};
use collision::{Solid, Support, EYE_HEIGHT};
use geometry::{to_render, Triangles, Vertex};
use layout::*;
use math::Vec3;
use movement::{Player, WALK};
use scene::*;
use shapes::render_box;
use structure::{Sink, SOLID};

struct Room {
    player: Player,
    clock: Clock,
    // What the player holds: movement bits and the stick, right and forward.
    keys: u32,
    stick: [f32; 2],
    // The feet one tick ago. Frames draw between them and the present.
    before: Vec3,
    // The view-projection, the eye and the time.
    frame: [f32; FRAME_EYE_START + FRAME_EYE_LEN],
    nsolid: usize,
    nsupport: usize,
    count: usize,
    solids: [Solid; SOLIDS],
    supports: [Support; SUPPORTS],
    vertices: [Vertex; VERTICES],
}

// Zeros, so that the file holds none of it.
static mut ROOM: Room = Room {
    player: Player { pos: [0.; 3], vz: 0., airborne: false, yaw: 0., pitch: 0. },
    clock: Clock::NEW,
    keys: 0,
    stick: [0.; 2],
    before: [0.; 3],
    frame: [0.; FRAME_EYE_START + FRAME_EYE_LEN],
    nsolid: 0,
    nsupport: 0,
    count: 0,
    solids: [[0.; 6]; SOLIDS],
    supports: [[0.; 7]; SUPPORTS],
    vertices: [[0.; VERTEX_STRIDE]; VERTICES],
};

fn room() -> &'static mut Room {
    // SAFETY: single-threaded, non-reentrant wasm instance. Each export takes it once.
    unsafe { &mut *(&raw mut ROOM) }
}

impl Triangles for Room {
    fn vertex(&mut self, v: Vertex) {
        self.vertices[self.count] = v;
        self.count += 1;
    }
}

/// A record becomes triangles and what stops and carries the player.
impl Sink for Room {
    const KINDS: u32 = structure::kinds(&PARTS);

    fn block(&mut self, lo: [i32; 3], hi: [i32; 3], mat: [i8; 3], flags: u8) {
        let [side, bottom, top] = mat.map(i32::from);
        let [x, y, z, X, Y, Z] = render_box(lo, hi);
        if flags & SOLID != 0 {
            self.solids[self.nsolid] = collision::solid(x, y, z, X, Y, Z);
            self.nsolid += 1;
        }
        self.cuboid(x, y, z, X, Y, Z, side, bottom, top, flags as i32);
    }

    fn support(&mut self, lo: [i32; 2], hi: [i32; 2], z: [i32; 2], axis: usize) {
        self.supports[self.nsupport] = collision::support(lo, hi, z, axis);
        self.nsupport += 1;
    }

    // The scene has no record of these kinds.
    fn quad(&mut self, _: [[i32; 3]; 4], _: i8) {}
    fn pipe(&mut self, _: [i32; 3], _: [i32; 3], _: bool, _: i8, _: i8) {}
    fn vault(&mut self, _: [i32; 3], _: [i32; 3], _: bool, _: i32, _: i32, _: i32, _: [i8; 3]) {}
    fn mesh(&mut self, _: usize, _: usize, _: [i32; 3], _: u8) {}
}

/// Bring the room to `at`, a time of the page's clock in milliseconds, tick by tick.
fn advance_to(at: f64) -> &'static mut Room {
    let s = room();
    s.clock.pass(at);
    while s.clock.due() {
        s.before = s.player.pos;
        let d = s.player.stride(s.keys, s.stick, WALK);
        s.player.walk(&s.solids[..s.nsolid], &s.supports[..s.nsupport], d, DT);
    }
    s
}

// ---------------------------------------------------------------- exports

/// Build the room, with the player at its start. Returns the vertex count.
#[unsafe(no_mangle)]
pub extern "C" fn init() -> usize {
    let s = room();
    s.clock = Clock::NEW;
    s.player.pos = SPAWN;
    s.before = SPAWN;
    (s.count, s.nsolid, s.nsupport) = (0, 0, 0);
    for p in &PARTS {
        structure::expand(p, s);
    }
    s.count
}

/// Where the page reads PTR_VERTICES and PTR_FRAME.
#[unsafe(no_mangle)]
pub extern "C" fn ptr(i: usize) -> *const f32 {
    let s = room();
    if i == PTR_VERTICES { s.vertices.as_flattened().as_ptr() } else { s.frame.as_ptr() }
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

/// Bring the room to `now` and write what to draw then to ptr(PTR_FRAME).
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
}
