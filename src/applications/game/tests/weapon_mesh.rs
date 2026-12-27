use super::*;
use std::sync::Mutex;

// The tests share the scratch buffers.
static SCRATCH: Mutex<()> = Mutex::new(());

/// Where the vertices of weapon mode `slot` are, in its own axes and units of 10 cm.
pub(crate) fn places(slot: usize) -> Vec<[f32; 3]> {
    let _lock = SCRATCH.lock().unwrap_or_else(|e| e.into_inner());
    let n = weapon_generate(slot);
    // SAFETY: the lock is held.
    unsafe { (0..n).map(|i| [OUT[i][0], OUT[i][1], OUT[i][2]]).collect() }
}

// Numbers of the stream: zigzag varints of 1e-5 units below a clear flag bit.
fn q(out: &mut Vec<u8>, x: f32) {
    let n = (x * 100000.).round() as i32;
    int(out, n);
}
fn int(out: &mut Vec<u8>, n: i32) {
    let mut z = ((n << 1) ^ (n >> 31)) as u32 * 2;
    loop {
        out.push((z & 127) as u8 | if z > 127 { 128 } else { 0 });
        z >>= 7;
        if z == 0 {
            break;
        }
    }
}
// A row of the base with material 0. plain: whole numbers after the others, as a tube's axis and sides.
fn row(kind: u8, sizes: &[f32], plain: &[i32], edges: &[f32]) -> Vec<u8> {
    let mut out = vec![kind | COPY, 0, (sizes.len() + plain.len() + edges.len()) as u8];
    sizes.iter().for_each(|&x| q(&mut out, x));
    plain.iter().for_each(|&n| int(&mut out, n));
    edges.iter().for_each(|&x| q(&mut out, x));
    out
}
// Draw rows and their normals as generate() does, without the production vertex count.
unsafe fn drawn(bytes: &[u8]) -> Vec<[f32; 7]> {
    COUNT = 0;
    PRIM = 0.;
    let mut r = Stream { bytes, at: 0, bad: false };
    while r.at < bytes.len() {
        draw(&r.row(), [0.; 3], 1.);
    }
    assert!(!r.bad);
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
    let v = unsafe { drawn(&row(BLOCK, &[0., 0., 0., 1., 0.5, 0.8, 0.05], &[], &[])) };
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
    let v = unsafe { drawn(&row(TUBE, &[0., 0., 0., 0.2, 0.6], &[0, 24], &[0.02])) };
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
    let v = unsafe { drawn(&row(TUBE, &[0., 0., 0., 0.2, 0.06], &[0, 24], &[0.01, 0.15])) };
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
}

#[test]
fn every_slot_has_unit_normals_and_matching_counts() {
    let _lock = SCRATCH.lock().unwrap_or_else(|e| e.into_inner());
    for slot in 0..SLOTS {
        let first = unsafe { generate(RECIPE, slot, OMIT) };
        assert_eq!(first, VERTICES);
        let a: Vec<[f32; 7]> = unsafe { (0..first).map(|i| OUT[i]).collect() };
        assert_eq!(unsafe { generate(RECIPE, slot, OMIT) }, first);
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
fn a_row_draws_its_copies_and_mirror_images() {
    let _lock = SCRATCH.lock().unwrap_or_else(|e| e.into_inner());
    // A block at z = 0.3 with a step of (0.5, 0, 0.1), three times on both sides.
    let mut bytes = row(BLOCK, &[0., 0., 0.3, 0.1, 0.1, 0.1, 0.], &[], &[]);
    bytes[0] = BLOCK | TWIN | 3 * COPY;
    [0.5, 0., 0.1].iter().for_each(|&x| q(&mut bytes, x));
    let read = Stream { bytes: &bytes, at: 0, bad: false }.row();
    assert!(read.twin && read.copies == 3 && read.n == 7);
    assert!(read.step.iter().zip([0.5, 0., 0.1]).all(|(a, b)| (a - b).abs() < 1e-6));
    unsafe {
        COUNT = 0;
        for (i, side) in [(0., 1.), (2., -1.)] {
            draw(&read, [0.5 * i, 0., 0.1 * i * side], side);
        }
        let middle = |from: usize| [0, 2].map(|k| OUT[from..from + 36].iter().map(|p| p[k]).sum::<f32>() / 36.);
        for (found, wanted) in [(middle(0), [0., 0.3]), (middle(36), [1., -0.5])] {
            assert!(found.iter().zip(wanted).all(|(a, b)| (a - b).abs() < 1e-5), "{found:?} {wanted:?}");
        }
    }
}

#[test]
fn reject_before_writing_scratch() {
    let _lock = SCRATCH.lock().unwrap_or_else(|e| e.into_inner());
    // Only this test accesses the native module's scratch.
    let refused = |bytes: &[u8]| unsafe {
        OUT[0][0] = 1234.;
        let count = generate(bytes, 0, OMIT);
        let first = OUT[0][0];
        count == 0 && first == 1234.
    };
    // Every valid row, and then an unfinished one or all of them again.
    for extra in [&[255u8][..], RECIPE] {
        assert!(refused(&[RECIPE, extra].concat()));
    }
    // Cut anywhere, including inside numbers. Between two rows the vertex count is wrong.
    for cut in 0..RECIPE.len() {
        assert!(refused(&RECIPE[..cut]), "cut at {cut}");
    }
    for omit in [(0, 5, 5), (0, 0, VERTICES + 1)] {
        assert_eq!(unsafe { generate(RECIPE, 0, &[omit]) }, 0);
    }
    assert_eq!(validate(RECIPE), Ok(VERTICES));
}

#[test]
fn reject_rows_that_cannot_be_drawn() {
    // Alone, without the count of the whole recipe.
    let fits = |bytes: &[u8]| {
        let mut r = Stream { bytes, at: 0, bad: false };
        fit(&r.row(), 0).is_some() && !r.bad
    };
    let block = |sizes: [f32; 7]| row(BLOCK, &sizes, &[], &[]);
    let tube = |plain: [i32; 2], edges: &[f32]| row(TUBE, &[0., 0., 0., 0.2, 0.06], &plain, edges);
    let warp = |owner: u8, ints: [i32; 6]| {
        let mut out = vec![WARP, owner * 40, 6];
        ints.iter().for_each(|&n| int(&mut out, n));
        out
    };
    for (what, bytes, good) in [
        ("block", block([0., 0., 0., 1., 1., 1., 0.]), true),
        ("flat block", block([0., 0., 0., 1., 1., 0., 0.]), false),
        ("bevel inside out", block([0., 0., 0., 1., 1., 1., -0.1]), false),
        ("short block", row(BLOCK, &[0., 0., 0., 1., 1., 1.], &[], &[]), false),
        ("unknown operator", row(5, &[1.; 7], &[], &[]), false),
        ("triangle", row(PLATE, &[0., 1., 0., 0., 0., 1., 0., 0., 1.], &[], &[]), true),
        ("line", row(PLATE, &[0., 1., 0., 0., 0., 1., 0.], &[], &[]), false),
        ("half a point", row(PLATE, &[0., 1., 0., 0., 0., 1., 0., 0., 1., 1.], &[], &[]), false),
        ("bored tube", tube([0, 24], &[0.01, 0.15]), true),
        ("bore in the rim", tube([0, 24], &[0.01, 0.19]), false),
        ("fourth axis", tube([3, 24], &[]), false),
        ("two sides", tube([0, 2], &[]), false),
        ("65 sides", tube([0, 65], &[]), false),
        ("cable", row(CABLE, &[0.1; 13], &[], &[]), true),
        ("thin cable", row(CABLE, &[0.; 13], &[], &[]), false),
        ("warp", warp(1, [1, 0, 2, 0, 1, 5]), true),
        ("warp of the base", warp(0, [1, 0, 2, 0, 1, 5]), false),
        ("warp of no length", warp(1, [1, 0, 2, 1, 1, 5]), false),
        ("warp along a fourth axis", warp(1, [1, 0, 3, 0, 1, 5]), false),
        ("owner past the last", warp(SLOTS as u8 + 1, [1, 0, 2, 0, 1, 5]), false),
        ("too many numbers", [&[BLOCK | COPY, 0, 255][..], &[0; 255]].concat(), false),
        ("number out of range", row(CABLE, &[8.1; 13], &[], &[]), false),
    ] {
        assert_eq!(fits(&bytes), good, "{what}");
    }
    // The base comes first and ends before any part.
    let base = Stream { bytes: &block([0., 0., 0., 1., 1., 1., 0.]), at: 0, bad: false }.row();
    assert!(fit(&base, 0).is_some() && fit(&base, 1).is_none());
}
