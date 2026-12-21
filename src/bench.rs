//! Benchmark-only exports (#167). Built with `--features bench` by
//! tools/material-bench.mjs, never into the page. They run the shipping
//! generator routines one layer at a time and expose the material means.
use crate::{material_program, DEFAULT_SIZE, NMAT, STATE};

fn materials() -> &'static mut crate::Materials {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { &mut (*(&raw mut STATE)).materials }
}

// Reserves the maps for a side of 256, 512 or 1024 texels (else the default).
// Returns 0, or -1 when the memory cannot grow.
#[unsafe(no_mangle)]
pub extern "C" fn bench_allocate(size: i32) -> i32 {
    let side = match size {
        256 | 512 | 1024 => size as usize,
        _ => DEFAULT_SIZE,
    };
    if materials().allocate(side) { 0 } else { -1 }
}

// Runs logical layer m as init does. Layers must be run in init's order for
// their outputs to match (the wall layers share scratch state).
#[unsafe(no_mangle)]
pub extern "C" fn bench_layer(m: i32) -> i32 {
    let m = m as usize;
    if m >= NMAT || materials().ts == 0 {
        return -1;
    }
    materials().run(m, material_program(m));
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn bench_detail() {
    materials().make_detail();
}

// Every material and the detail tile, exactly as init generates them.
#[unsafe(no_mangle)]
pub extern "C" fn bench_materials() {
    materials().generate();
}

// NMAT x 6 f32: diffuse and emitted means per layer.
#[unsafe(no_mangle)]
pub extern "C" fn bench_mean_ptr() -> *const f32 {
    materials().mean.as_ptr().cast()
}
