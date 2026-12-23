// The only writer is weapon_generate. WebGL copies this scratch synchronously.
#![allow(unsafe_op_in_unsafe_fn)]
use crate::{sqrtf as root, Mesh};
include!(concat!(env!("OUT_DIR"), "/mesh.rs"));
// The page draws only RECIPE, which the host compiler validated. Tests and the
// preview API take other bytes.
const CHECK: bool = cfg!(any(test, feature = "preview-api"));
include!("wrc1.rs");

// Set while an enemy's model is read: its shapes go to the level's mesh, one at
// a time, and OUT is only their scratch.
static mut LEVEL: bool = false;
static mut MESH: *mut Mesh = core::ptr::null_mut();

/// The vertices of a model's stream.
#[cfg(any(test, feature = "preview-api"))]
pub(super) fn model_vertices(bytes: &[u8]) -> Result<usize, ()> {
    // SAFETY: draw=false never touches the scratch.
    unsafe {
        LEVEL = true;
        let count = stream(bytes, false);
        LEVEL = false;
        count
    }
}

/// Add a model to the level's mesh.
pub(super) fn model(mesh: &mut Mesh, bytes: &[u8]) {
    // SAFETY: single-threaded, and nothing else uses the mesh meanwhile.
    unsafe {
        LEVEL = true;
        MESH = mesh;
        COUNT = 0;
        _ = stream(bytes, true);
        LEVEL = false;
    }
}

unsafe fn stream(bytes: &[u8], draw: bool) -> Result<usize, ()> {
    let mut pass = Pass { draw, config: 0, vertices: 0, operations: 0, transforms: 0, warps: [NO_WARP; MAX_TRANSFORMS] };
    walk(bytes, 0, bytes.len(), 0, START, &mut pass)?;
    Ok(pass.vertices)
}

/// Turn the shape in OUT, whose axes are up, back and right, into the level's
/// vertices. Its walls come first, `n` of them. Every two triangles are a quad.
unsafe fn level(n: usize) {
    let mesh = &mut *MESH;
    let corner = |i: usize| [OUT[i][2], OUT[i][0], OUT[i][1]];
    let mut middle = [0.; 3];
    for i in 0..6 * n {
        for k in 0..3 {
            middle[k] += corner(i)[k] / (6 * n) as f32;
        }
    }
    let drum = OUT[0][5] == SMOOTH as f32;
    let m = OUT[0][6];
    for q in 0..COUNT / 6 {
        let p = [0, 1, 2, 5].map(|k| corner(q * 6 + k));
        if drum && q < n {
            mesh.quad(&[0, 1, 2, 3].map(|k| {
                let [x, y, z] = p[k];
                let [ny, nz, _] = unit3([y - middle[1], z - middle[2], 0.]);
                let turn = q + (k == 1 || k == 2) as usize;
                [x, y, z, 0., ny, nz, x * 0.5, turn as f32 / n as f32, m]
            }));
        } else {
            mesh.face(p, middle, true, if drum { 2. } else { m });
            if drum {
                for v in &mut mesh.verts[mesh.nv - 6..mesh.nv] {
                    v[6] = -v[6];
                }
            }
        }
    }
    COUNT = 0;
}

/// Make the last `n` vertices one of several copies around the part's axis.
unsafe fn around(copies: u8, n: usize) {
    let mesh = &mut *MESH;
    for i in n..n * copies as usize {
        let angle = (i / n) as f32 * 2. * PI / copies as f32;
        let (s, c) = (crate::sn(angle), crate::cs(angle));
        let mut v = mesh.verts[mesh.nv - i / n * n];
        for k in [1, 4] {
            (v[k], v[k + 1]) = (v[k] * c - v[k + 1] * s, v[k] * s + v[k + 1] * c);
        }
        mesh.verts[mesh.nv] = v;
        mesh.nv += 1;
    }
}
const RECIPE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/weapons.bin"));

#[unsafe(no_mangle)]
pub extern "C" fn weapon_generate(slot: usize) -> usize {
    // SAFETY: single-threaded, import-free Wasm, no live references to OUT.
    unsafe { generate(RECIPE, slot) }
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
