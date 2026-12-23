#![no_std]
#![allow(unsafe_op_in_unsafe_fn)]
use core::slice;
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

const MAX_VERTICES: usize = 100_000;
const VERTICES: usize = 0;
const SLOTS: usize = 2;
const OMIT: &[(usize, usize, usize)] = &[];
unsafe extern "C" {
    safe fn sqrtf(x: f32) -> f32;
}
const CHECK: bool = true;
fn root(x: f32) -> f32 {
    sqrtf(x)
}
include!("../../../../src/wrc1.rs");
// Weapons only: no level to add enemies to.
const LEVEL: bool = false;
unsafe fn level(_: usize) {}
unsafe fn around(_: u8, _: usize) {}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn weapon_validate(ptr: *const u8, len: usize) -> i32 {
    validate(slice::from_raw_parts(ptr, len)).is_ok() as i32
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn weapon_generate(ptr: *const u8, len: usize, config: u32) -> i32 {
    match generate(slice::from_raw_parts(ptr, len), config as usize) {
        0 => -1,
        n => n as i32,
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn weapon_ptr() -> *const f32 {
    (&raw const OUT).cast()
}
#[unsafe(no_mangle)]
pub extern "C" fn weapon_count() -> usize {
    unsafe { COUNT }
}
