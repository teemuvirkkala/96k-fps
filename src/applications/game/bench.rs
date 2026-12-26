//! Benchmark-only exports (#167). Built with `--features bench` by
//! tools/material-bench.mjs, never into the page. They run the shipping
//! generator routines one layer at a time and expose the material means.
use crate::materials::{material_program, Materials, DEFAULT_SIZE, END, NMAT};
use crate::STATE;

fn materials() -> &'static mut Materials {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { &mut (*(&raw mut STATE)).core.materials }
}

// Reserves the maps for a side of up to 1024 texels (else the default).
// Returns 0, or -1 when the memory cannot grow.
#[unsafe(no_mangle)]
pub extern "C" fn bench_allocate(size: i32) -> i32 {
    // Any side up to 1024 (#168 runs 37² for the scalar tails); the page
    // offers 256, 512 and 1024.
    let side = match size {
        1..=1024 => size as usize,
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
    materials().layer(m);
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

const STAGE_CAPACITY: usize = 4096;
static mut STAGE: [u8; STAGE_CAPACITY] = [0; STAGE_CAPACITY];

#[unsafe(no_mangle)]
pub extern "C" fn bench_stage_ptr() -> *mut u8 {
    (&raw mut STAGE).cast()
}

// Runs the staged program of len bytes as layer m, to time single
// instructions. The program must end with END.
#[unsafe(no_mangle)]
pub extern "C" fn bench_program(m: i32, len: usize) -> i32 {
    // SAFETY: single-threaded; STAGE is only read here.
    let bytes = unsafe { &(&*(&raw const STAGE))[..len.min(STAGE_CAPACITY)] };
    if m as usize >= NMAT || materials().ts == 0 || bytes.last() != Some(&END) {
        return -1;
    }
    materials().run(m as usize, bytes);
    0
}

// The program of logical layer m, END included, for single-instruction timing.
#[unsafe(no_mangle)]
pub extern "C" fn bench_program_ptr(m: i32) -> *const u8 {
    material_program(m as usize).as_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn bench_program_len(m: i32) -> usize {
    material_program(m as usize).len()
}

// Register plane k (0..8) of the current side, to stage operands (#168).
#[unsafe(no_mangle)]
pub extern "C" fn bench_reg_ptr(k: i32) -> *mut f32 {
    materials().reg.ptr().cast::<f32>().wrapping_add((k as usize & 7) * materials().ts * materials().ts)
}

// The colour plane: ts² texels of [r, g, b] f32 from the last program (#168).
#[unsafe(no_mangle)]
pub extern "C" fn bench_col_ptr() -> *const f32 {
    materials().col.ptr().cast()
}
