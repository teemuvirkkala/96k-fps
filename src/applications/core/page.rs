//! The core page's Wasm module (CORE=1, #339): one room to walk around, made of
//! src/core/ and modules of src/modules/ alone. src/applications/game/lib.rs is the game's. As there, the instance is
//! single-threaded and has no imports, so no call can re-enter an export.
#![no_std]
#![allow(non_snake_case)]
// Parts of both that only a game with more in it calls.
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
#[path = "../../modules/lighting/contact.rs"]
mod contact;
#[path = "../../modules/animation/door.rs"]
mod door;
#[path = "../../modules/materials/encode.rs"]
mod encode;
#[path = "../../core/geometry.rs"]
mod geometry;
#[path = "../../core/layout.rs"]
mod layout;
#[path = "../../modules/level/level.rs"]
mod level;
#[path = "../../modules/lighting/light_pack.rs"]
mod light_pack;
#[path = "../../modules/lighting/lighting.rs"]
mod lighting;
#[path = "../../modules/lighting/lights.rs"]
mod lights;
#[path = "../../modules/materials/materials.rs"]
mod materials;
#[path = "../../modules/environment/map.rs"]
mod map;
#[path = "../../core/math.rs"]
mod math;
#[path = "../../modules/level/mesh.rs"]
mod mesh;
#[path = "../../modules/movement/movement.rs"]
mod movement;
#[path = "../../modules/environment/part_pack.rs"]
mod part_pack;
#[path = "../../modules/level/ray.rs"]
mod ray;
#[path = "../../modules/environment/scatter.rs"]
mod scatter;
#[path = "../../modules/environment/shapes.rs"]
mod shapes;
#[path = "../../modules/materials/simd.rs"]
mod simd;
#[path = "../../modules/level/state.rs"]
mod state;
#[path = "../../modules/level/store.rs"]
mod store;
#[path = "../../modules/environment/structure.rs"]
mod structure;
#[path = "../../modules/level/visible.rs"]
mod visible;

use collision::EYE_HEIGHT;
use movement::WALK;
use state::Core;

static mut STATE: Core = Core::NEW;

fn state() -> &'static mut Core {
    // SAFETY: single-threaded, non-reentrant wasm instance. Each export takes the
    // state once, or again only after the last use of the reference before.
    unsafe { &mut *(&raw mut STATE) }
}

/// Bring the room to `at`, a time of the page's clock in milliseconds, tick by tick.
fn advance_to(at: f64) -> &'static mut Core {
    let s = state();
    s.pass(at);
    while s.clock.due() {
        let d = s.step(true, WALK, |_| true);
        s.walk(d, None);
    }
    s
}

// ---------------------------------------------------------------- exports

/// Make the room, with maps of `size`² texels (see `Core::load`). Returns the vertex
/// count, or 0 when memory cannot grow. It takes the game's seed so that both modules
/// start alike, and packs smaller than without it.
#[unsafe(no_mangle)]
pub extern "C" fn init(size: i32, _seed: u32) -> i32 {
    let s = state();
    if !s.load(size) {
        return 0;
    }
    s.start();
    s.rebuild(0, true, |p| Some(*p), |_| {});
    s.lighting.bake(&s.materials.mean);
    s.mesh.nv as i32
}

#[unsafe(no_mangle)]
pub extern "C" fn generate_layer(size: i32, layer: i32) -> i32 {
    state().materials.generate_layer(size, layer)
}

#[unsafe(no_mangle)]
pub extern "C" fn encode_layer(size: i32, layer: i32, etc: bool) -> i32 {
    state().materials.encode_layer(size, layer, etc)
}

#[unsafe(no_mangle)]
pub extern "C" fn ptr(i: i32) -> *mut u8 {
    // SAFETY: the state is a static.
    unsafe { Core::ptr(&raw mut STATE, i as usize) }
}

/// Turn by a look delta in radians, received at `at`.
#[unsafe(no_mangle)]
pub extern "C" fn look(dyaw: f32, dpitch: f32, at: f64) {
    advance_to(at).turn(dyaw, dpitch);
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

/// Bring the room to `now` and write what to draw then to ptr(PTR_FRAME) and
/// ptr(PTR_LAMPS).
#[unsafe(no_mangle)]
pub extern "C" fn frame(now: f64, aspect: f32) {
    let s = advance_to(now);
    let now = s.clock.ms();
    s.view(now, aspect, EYE_HEIGHT, true, |_, _| (false, false));
    s.frame.read = true;
}
