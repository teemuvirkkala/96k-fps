// The only writer is weapon_generate. WebGL copies this scratch synchronously.
#![allow(unsafe_op_in_unsafe_fn)]
use crate::sqrtf as root;
include!(concat!(env!("OUT_DIR"), "/mesh.rs"));
// The page draws only RECIPE, which the host compiler validated. Tests and the
// preview API take other bytes.
const CHECK: bool = cfg!(any(test, feature = "preview-api"));
include!("wrc1.rs");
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
mod tests {
    use super::*;
    use std::sync::Mutex;

    // The tests share the scratch buffers.
    static SCRATCH: Mutex<()> = Mutex::new(());

    // WRC1 numbers: zigzag varints of 1e-5 units below a clear flag bit.
    fn q(out: &mut Vec<u8>, x: f32) {
        let n = (x * 100000.).round() as i32;
        let mut z = ((n << 1) ^ (n >> 31)) as u32 * 2;
        loop {
            out.push((z & 127) as u8 | if z > 127 { 128 } else { 0 });
            z >>= 7;
            if z == 0 {
                break;
            }
        }
    }
    // Emit one primitive and its normals as generate() does, without the
    // production vertex count.
    unsafe fn draw(body: &[u8]) -> Vec<[f32; 7]> {
        let mut bytes = vec![0x57, 0x52, 0x43, 0x31, VERSION, MAX_DEPTH, 0, 0, MATERIAL];
        bytes.extend_from_slice(body);
        bytes.push(END);
        let length = (bytes.len() - 8) as u16;
        bytes[6..8].copy_from_slice(&length.to_le_bytes());
        COUNT = 0;
        PRIM = 0.;
        assert!(run(&bytes, 0, true).is_ok());
        normals(0, COUNT);
        (0..COUNT).map(|i| OUT[i]).collect()
    }
    fn face(v: &[[f32; 7]]) -> [f32; 3] {
        let (a, b, c) = (v[0], v[1], v[2]);
        unit3([
            (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
            (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
        ])
    }
    fn normal(v: [f32; 7]) -> [f32; 3] {
        [v[3], v[4], v[5]]
    }
    fn unit(n: [f32; 3]) -> bool {
        n.iter().all(|x| x.is_finite()) && (dot(n, n) - 1.).abs() < 1e-5
    }

    #[test]
    fn housing_keeps_flat_faces_and_rolls_its_chamfers() {
        let _lock = SCRATCH.lock().unwrap_or_else(|e| e.into_inner());
        // A 1 x 0.5 x 0.8 block with a 0.05 chamfer at both caps.
        let mut body = vec![BLOCK];
        for x in [0., 0., 0., 1., 0.5, 0.8, 0.05] {
            q(&mut body, x);
        }
        let v = unsafe { draw(&body) };
        assert_eq!(v.len(), plate_vertices(4, true, false));
        let walls = 4 * 6;
        let chamfers = walls..walls + 2 * (4 * 6 + 2 * 3);
        for (t, tri) in v.chunks(3).enumerate() {
            let f = face(tri);
            for &p in tri {
                let n = normal(p);
                assert!(unit(n), "{n:?}");
                assert!(dot(n, f) > 0.44, "normal faces its triangle");
                let edge = (p[2].abs() - 0.4).abs() < 1e-5;
                if t * 3 < walls {
                    // The flat centre: every wall vertex keeps the wall normal.
                    assert!(dot(n, f) > 0.99999, "{n:?} {f:?}");
                    assert!(n[2].abs() < 1e-6);
                } else if chamfers.contains(&(t * 3)) && !tri.iter().all(|p| (p[2].abs() - 0.4).abs() < 1e-5) {
                    // Chamfer quads run from the wall normal to the cap normal,
                    // so a narrow highlight travels across them.
                    if edge {
                        assert!(n[2].abs() > 0.99999, "cap edge {n:?}");
                    } else {
                        assert!(n[2].abs() < 1e-6 && (n[0].abs() > 0.99999 || n[1].abs() > 0.99999), "wall edge {n:?}");
                    }
                } else {
                    assert!(n[2].abs() > 0.99999, "cap {n:?}");
                }
            }
        }
    }

    #[test]
    fn tube_walls_are_round_and_rims_chamfered() {
        let _lock = SCRATCH.lock().unwrap_or_else(|e| e.into_inner());
        let mut body = vec![TUBE];
        for x in [0., 0., 0., 0.2, 0.6] {
            q(&mut body, x);
        }
        body.extend_from_slice(&[0, 24 | 128]);
        q(&mut body, 0.02);
        let v = unsafe { draw(&body) };
        assert_eq!(v.len(), plate_vertices(24, true, false));
        for p in &v[..24 * 6] {
            let n = normal(*p);
            let r = unit3([0., p[1], p[2]]);
            assert!(unit(n) && dot(n, r).abs() > 0.999, "radial {n:?}");
        }
        for tri in v.chunks(3) {
            let f = face(tri);
            assert!(tri.iter().all(|p| unit(normal(*p)) && dot(normal(*p), f) > 0.44));
        }
    }

    #[test]
    fn bored_tube_opens_its_caps_and_lines_the_bore() {
        let _lock = SCRATCH.lock().unwrap_or_else(|e| e.into_inner());
        let mut body = vec![TUBE];
        for x in [0., 0., 0., 0.2, 0.06] {
            q(&mut body, x);
        }
        body.extend_from_slice(&[4, 24 | 128]);
        q(&mut body, 0.01);
        q(&mut body, 0.15);
        let v = unsafe { draw(&body) };
        assert_eq!(v.len(), plate_vertices(24, true, true));
        // Nothing covers the bore: every vertex lies on or outside it.
        assert!(v.iter().all(|p| (p[1] * p[1] + p[2] * p[2]).sqrt() > 0.1495));
        // The last 24 quads line the bore with radial normals.
        for p in &v[v.len() - 24 * 6..] {
            let r = unit3([0., p[1], p[2]]);
            assert!((p[1] * p[1] + p[2] * p[2]).sqrt() < 0.1505);
            assert!(unit(normal(*p)) && dot(normal(*p), r).abs() > 0.999);
        }
        for tri in v.chunks(3) {
            let f = face(tri);
            assert!(tri.iter().all(|p| unit(normal(*p)) && dot(normal(*p), f) > 0.44));
        }
        // A bore must stay inside the chamfered rim.
        let mut wide = vec![TUBE];
        for x in [0., 0., 0., 0.2, 0.06] {
            q(&mut wide, x);
        }
        wide.extend_from_slice(&[4, 24 | 128]);
        q(&mut wide, 0.01);
        q(&mut wide, 0.19);
        let mut bytes = vec![0x57, 0x52, 0x43, 0x31, VERSION, MAX_DEPTH, 0, 0, MATERIAL];
        bytes.extend_from_slice(&wide);
        bytes.push(END);
        let length = (bytes.len() - 8) as u16;
        bytes[6..8].copy_from_slice(&length.to_le_bytes());
        assert!(unsafe { run(&bytes, 0, false) }.is_err());
    }

    #[test]
    fn every_slot_has_unit_normals_and_matching_counts() {
        let _lock = SCRATCH.lock().unwrap_or_else(|e| e.into_inner());
        for slot in 0..SLOTS {
            let first = unsafe { generate(RECIPE, slot) };
            assert_eq!(first, VERTICES);
            let a: Vec<[f32; 7]> = unsafe { (0..first).map(|i| OUT[i]).collect() };
            assert_eq!(unsafe { generate(RECIPE, slot) }, first);
            for (i, tri) in a.chunks(3).enumerate() {
                assert!(tri.iter().all(|p| p.iter().all(|x| x.is_finite())));
                assert!(tri.iter().all(|p| unit(normal(*p))), "slot {slot} triangle {i}");
                let f = face(tri);
                if dot(f, f) > 0. {
                    assert!(tri.iter().all(|p| dot(normal(*p), f) > 0.44), "slot {slot} triangle {i}");
                }
                // Deterministic: the second run writes the same bits.
                for (k, p) in tri.iter().enumerate() {
                    let again = unsafe { OUT[i * 3 + k] };
                    assert!(p.iter().zip(again).all(|(x, y)| x.to_bits() == y.to_bits()));
                }
            }
        }
    }

    #[test]
    fn reject_before_writing_scratch() {
        let _lock = SCRATCH.lock().unwrap_or_else(|e| e.into_inner());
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
