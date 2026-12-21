// The only writer is weapon_generate. WebGL copies this scratch synchronously.
#![allow(unsafe_op_in_unsafe_fn)]
use crate::sqrtf as root;
include!(concat!(env!("OUT_DIR"), "/mesh.rs"));
include!("wrc1.rs");
const RECIPE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/weapons.bin"));

#[unsafe(no_mangle)]
pub extern "C" fn weapon_generate(slot: usize) -> usize {
    // SAFETY: single-threaded, import-free Wasm, no live references to OUT.
    unsafe { generate(RECIPE, slot) }
}

#[cfg(feature = "preview-api")]
pub(super) unsafe fn preview_generate(bytes: &[u8], slot: usize, omit: &[(usize, usize, usize)]) -> usize {
    generate_with_omit(bytes, slot, omit)
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_ptr() -> *const f32 {
    (&raw const OUT).cast()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_before_writing_scratch() {
        let mut malformed = RECIPE.to_vec();
        // Keep a valid header and every original primitive, then append an
        // invalid op or an extra valid copy of the complete payload.
        for extra in [&[255u8][..], &RECIPE[8..RECIPE.len() - 1]] {
            malformed.truncate(RECIPE.len() - 1);
            malformed.extend_from_slice(extra);
            malformed.push(END);
            let length = (malformed.len() - 8) as u16;
            malformed[6..8].copy_from_slice(&length.to_le_bytes());
            // Only this test accesses the native module's scratch.
            unsafe {
                OUT[0][0] = 1234.;
                assert_eq!(generate(&malformed, 0), 0);
                let first = OUT[0][0];
                assert_eq!(first, 1234.);
            }
        }
        // Cut the payload anywhere, including inside numbers and bodies.
        for cut in 9..RECIPE.len() - 1 {
            let mut truncated = RECIPE[..cut].to_vec();
            truncated.push(END);
            let length = (truncated.len() - 8) as u16;
            truncated[6..8].copy_from_slice(&length.to_le_bytes());
            unsafe {
                OUT[0][0] = 1234.;
                assert_eq!(generate(&truncated, 0), 0, "cut at {cut}");
                let first = OUT[0][0];
                assert_eq!(first, 1234.);
            }
        }
        let mut bad = RECIPE.to_vec();
        bad[4] += 1;
        assert!(validate(&bad).is_err());
        assert_eq!(validate(RECIPE), Ok(VERTICES));
    }
}
