//! The minimal page's Wasm module (MINIMAL=1, #361): one solid and a fixed camera, made of
//! src/core/ alone, without any module. As in src/applications/game/lib.rs, the instance is single-threaded
//! and has no imports, so no call can re-enter an export.
#![no_std]
#![allow(non_snake_case)]
// Parts of the core that only a page with more in it calls.
#![allow(dead_code)]

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[path = "../../core/camera.rs"]
mod camera;
#[path = "../../core/geometry.rs"]
mod geometry;
#[path = "../../core/layout.rs"]
mod layout;
#[path = "../../core/math.rs"]
mod math;
mod scene;

use geometry::{Triangles, Vertex};
use layout::{FRAME_VIEW_LEN, PTR_VERTICES, VERTEX_STRIDE};
use scene::*;

struct Scene {
    view: [f32; FRAME_VIEW_LEN],
    count: usize,
    vertices: [Vertex; VERTICES],
}

impl Triangles for Scene {
    fn vertex(&mut self, v: Vertex) {
        self.vertices[self.count] = v;
        self.count += 1;
    }
}

// Zeros, so that the file holds none of it.
static mut SCENE: Scene = Scene { view: [0.; FRAME_VIEW_LEN], count: 0, vertices: [[0.; VERTEX_STRIDE]; VERTICES] };

fn scene() -> &'static mut Scene {
    // SAFETY: single-threaded, non-reentrant wasm instance. Each export takes it once.
    unsafe { &mut *(&raw mut SCENE) }
}

/// Build the scene. Returns its vertex count.
#[unsafe(no_mangle)]
pub extern "C" fn init() -> usize {
    let s = scene();
    s.count = 0;
    let ([x, y, z], [X, Y, Z]) = BOX;
    s.cuboid(x, y, z, X, Y, Z, 0, 0, 0, CHAMFER << 4);
    s.count
}

/// Where the page reads PTR_VERTICES and PTR_FRAME.
#[unsafe(no_mangle)]
pub extern "C" fn ptr(i: usize) -> *const f32 {
    let s = scene();
    if i == PTR_VERTICES { s.vertices.as_flattened().as_ptr() } else { s.view.as_ptr() }
}

/// Write the view for a screen of this shape to ptr(PTR_FRAME).
#[unsafe(no_mangle)]
pub extern "C" fn frame(aspect: f32) {
    scene().view = camera::camera(YAW, PITCH, EYE, aspect, FAR);
}
