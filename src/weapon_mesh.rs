// The only writer is weapon_generate. WebGL copies this scratch synchronously.
#![allow(unsafe_op_in_unsafe_fn)]
use crate::sqrtf as root;
include!(concat!(env!("OUT_DIR"), "/mesh.rs"));
// The page draws only RECIPE, which the host compiler validated. Tests and the
// preview API take other bytes.
const CHECK: bool = cfg!(any(test, feature = "preview-api"));
include!("wrc1.rs");
const RECIPE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/weapons.bin"));

#[path = "shapes.rs"]
pub(super) mod shapes;

#[unsafe(no_mangle)]
pub extern "C" fn weapon_generate(slot: usize) -> usize {
    // SAFETY: single-threaded, import-free Wasm, no live references to OUT.
    unsafe { if SHAPES > 0 { shapes::build(RECIPE, slot, &raw mut crate::STATE) } else { generate(RECIPE, slot) } }
}

#[cfg(any(test, feature = "preview-api"))]
pub(super) unsafe fn preview_generate(bytes: &[u8], slot: usize, omit: &[(usize, usize, usize)]) -> usize {
    generate_with_omit(bytes, slot, omit)
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_ptr() -> *const f32 {
    (&raw const OUT).cast()
}

#[cfg(test)]
#[path = "tests/weapon_mesh.rs"]
mod tests;
