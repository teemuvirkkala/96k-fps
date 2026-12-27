//! Exports of the page that draws the detail tile on the GPU (#385), an experiment that
//! `node tools/build.mjs --gpu-detail` builds. Never in the game's page.
use crate::STATE;

// The tile's 256 x 256 heights, for gpu-detail.js to upload.
#[cfg(feature = "detail-heights")]
#[unsafe(no_mangle)]
pub extern "C" fn detail_heights() -> *const f32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let materials = unsafe { &mut (*(&raw mut STATE)).core.materials };
    materials.detail_tile(true);
    materials.reg.ptr().cast()
}

// The whole tile as init makes it in the game's page, for a device that cannot draw it.
#[cfg(feature = "detail-fallback")]
#[unsafe(no_mangle)]
pub extern "C" fn detail_make() -> *const u8 {
    // SAFETY: as above.
    let materials = unsafe { &mut (*(&raw mut STATE)).core.materials };
    materials.make_detail();
    materials.detail.as_ptr().cast()
}
