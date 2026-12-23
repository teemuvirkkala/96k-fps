use super::*;

// Consume exactly one program. Never rely on the runtime's zero padding
// or register masking when checking authored data.
fn scan(mut bytes: &[u8]) -> Option<&[u8]> {
    loop {
        let (&op, rest) = bytes.split_first()?;
        let n = *PARAM_COUNT.get(op as usize)? as usize;
        let (a, tail) = rest.split_at_checked(n)?;
        let registers = match op {
            END => return Some(tail),
            MIX => 4,
            ADD | MUL => 3,
            SB | PAINT | TO => 2,
            BLUR => 2,
            WARP if matches!(tail, [NOISE | CELLS | BRICK | STRIPE | DOTS | RECT | DISC, ..]) => 2,
            NOISE if a[1] > 0 && (1..=30).contains(&a[2])
                && (a[1] as i64) << a[2] <= i32::MAX as i64 => 1,
            CELLS if a[1] > 0 && a[2] <= 2 => 1,
            BRICK if a[1] > 0 && a[2] > 0 && a[6] <= 1 => 1,
            STRIPE if a[1] != 0 || a[2] != 0 => 1,
            DOTS if a[1] > 0 => 1,
            RECT | DISC if a[3] > 0 => 1,
            COLOR | SHADE | GLOSS | EMIT | NORMAL | METAL => 1,
            _ => return None,
        };
        if a[..registers].iter().any(|&r| r >= 8) {
            return None;
        }
        bytes = tail;
    }
}

pub(crate) fn fresh(ts: usize) -> Box<Materials> {
    let mut m = Box::new(Materials {
        ts: 0,
        rows: 0,
        top: 0,
        slots: 0,
        #[cfg(feature = "diagnostics")]
        height: Layers::EMPTY,
        albedo: Layers::EMPTY,
        normals: Layers::EMPTY,
        reg: Layers::EMPTY,
        col: Layers::EMPTY,
        mean: [[0.0; 6]; NMAT],
        memo: [None; MEMO_SLOTS],
        memo_on: false,
        blocks: core::ptr::null_mut(),
        detail: [[0; 4]; 256 * 256],
    });
    assert!(m.allocate(ts));
    m
}

// Everything a layer leaves behind: packed maps, means, scratch registers
// and colour, and diagnostic heights, as bits.
fn outputs(s: &Materials, m: usize) -> Vec<u32> {
    let mut v: Vec<u32> = s.albedo[m].iter().chain(&s.normals[m]).map(|t| u32::from_le_bytes(*t)).collect();
    v.extend(s.mean[m].iter().map(|x| x.to_bits()));
    for k in 0..8 {
        v.extend(s.reg[k].iter().map(|x| x.to_bits()));
    }
    v.extend(s.col[0].iter().flatten().map(|x| x.to_bits()));
    #[cfg(feature = "diagnostics")]
    v.extend(s.height[m].iter().map(|x| x.to_bits()));
    v
}

// Runs programs through run and run_reference on separate maps from the
// same state, repeating the sequence as a new game does.
fn differ(ts: usize, programs: &[(usize, &[u8])]) {
    let (mut a, mut b) = (fresh(ts), fresh(ts));
    for pass in 0..2 {
        for &(m, bytes) in programs {
            a.run(m, bytes);
            b.run_reference(m, bytes);
            assert!(outputs(&a, m) == outputs(&b, m), "layer {m} at {ts}, pass {pass}: {bytes:?}");
        }
    }
}

// Every layer as init generates it, with the wall NOISE planes shared,
// against the reference, then all maps once the sequence is done: the
// shared planes borrow the albedo of later layers.
#[test]
fn specialised_loops_match_reference() {
    for ts in [256, 512] {
        let (mut a, mut b) = (fresh(ts), fresh(ts));
        for pass in 0..2 {
            for m in [0, 8, 9, 1, 2, 3, 4, 5, 7] {
                a.layer(m);
                b.run_reference(m, crate::material_program(m));
                assert!(outputs(&a, m) == outputs(&b, m), "layer {m} at {ts}, pass {pass}");
            }
            for m in 0..NMAT {
                assert!(a.albedo[m] == b.albedo[m] && a.normals[m] == b.normals[m], "layer {m} at {ts}, pass {pass}");
            }
            assert_eq!(a.memo, [Some([16, 5, 73]), Some([4, 3, 71]), Some([32, 2, 72])]);
            assert!(!a.memo_on);
        }
    }
}

// generate_layer (#169): each layer alone in one slot equals that layer
// after generate(), in any order, repeated, after a different side and
// over registers and an output slot left full of other values.
#[test]
fn single_layers_match_generate() {
    let mut full = fresh(256);
    full.generate();
    let mut one = fresh(256);
    assert!(one.reserve(512, 1) && one.reserve(256, 1), "a size change reserves again");
    let order = [7, 1, 9, 9, 0, 5, 8, 3, 2, 4, 1, 7];
    for (step, &m) in order.iter().enumerate() {
        if step % 3 == 2 {
            for k in 0..8 {
                one.reg[k].fill(f32::from_bits(0x7fc0_0000 + step as u32));
            }
            one.col[0].fill([-3.0; 3]);
            one.albedo[0].fill([0xa5; 4]);
            one.normals[0].fill([0x5a; 4]);
        }
        one.single(m);
        assert!(one.albedo[0] == full.albedo[m] && one.normals[0] == full.normals[m], "layer {m}, step {step}");
        assert_eq!(one.mean[m].map(f32::to_bits), full.mean[m].map(f32::to_bits), "layer {m} mean");
    }
    assert_eq!(one.slots, 1);
    assert!(!one.memo_on);
    // The first wall layer at a side fills the shared planes, the others reuse them.
    assert_eq!(one.memo, full.memo);
    assert!(one.reserve(512, 1) && one.memo == [None; MEMO_SLOTS], "a new side drops the planes");
}

#[test]
fn row_noise_matches_scalar_noise() {
    let xs: Vec<f32> = (0..96).map(|px| (px as f32 + 0.5) / 96.0).collect();
    let mut out = [0.0; 96];
    for (f, o, seed) in [(1, 1, 0), (3, 4, 71), (4, 3, 72), (16, 5, 73), (32, 2, 62), (128, 8, 255), (255, 1, 9)] {
        for py in [0, 1, 47, 95] {
            let y = (py as f32 + 0.5) / 96.0;
            noise_row(&mut out, &xs, y, f, o, seed);
            for (px, &x) in xs.iter().enumerate() {
                assert_eq!(out[px].to_bits(), noise(x, y, f, o, seed).to_bits(), "f {f} o {o} seed {seed} at {px}, {py}");
            }
        }
    }
}

#[test]
fn row_bricks_match_scalar_bricks() {
    let xs: Vec<f32> = (0..96).map(|px| (px as f32 + 0.5) / 96.0).collect();
    let mut out = [0.0; 96];
    for p in [[2, 2, 3, 2, 0, 0, 0], [2, 2, 2, 5, 0, 1, 0], [1, 2, 14, 1, 0, 0, 0], [3, 5, 0, 255, 128, 0, 0],
              [4, 1, 9, 0, 200, 1, 0], [1, 1, 26, 2, 0, 0, 0], [7, 3, 255, 4, 77, 0, 0]] {
        for py in [0, 1, 47, 95] {
            let y = (py as f32 + 0.5) / 96.0;
            brick_row(&mut out, &xs, y, &p);
            for (px, &x) in xs.iter().enumerate() {
                assert_eq!(out[px].to_bits(), brick(x, y, &p).to_bits(), "{p:?} at {px}, {py}");
            }
        }
    }
}

#[test]
fn row_shapes_match_scalar_shapes() {
    let xs: Vec<f32> = (0..96).map(|px| (px as f32 + 0.5) / 96.0).collect();
    let mut out = [0.0; 96];
    for (disc, p) in [(false, [64, 64, 86, 86, 2, 0, 0]), (false, [250, 3, 255, 40, 0, 0, 0]), (false, [0, 128, 9, 255, 255, 0, 0]),
                      (true, [12, 116, 16, 7, 0, 0, 0]), (true, [255, 0, 200, 0, 0, 0, 0]), (true, [128, 250, 255, 255, 0, 0, 0])] {
        for py in 0..96 {
            let y = (py as f32 + 0.5) / 96.0;
            shape_row(&mut out, &xs, y, &p, disc);
            for (px, &x) in xs.iter().enumerate() {
                assert_eq!(out[px].to_bits(), shape(x, y, &p, disc).to_bits(), "{p:?} at {px}, {py}");
            }
        }
    }
}

// Sizes and bevels in recipe units, and shapes that go on across the edges.
#[test]
fn shapes_have_their_size() {
    let area = |v: &[f32]| v.iter().filter(|&&v| v > 0.0).count();
    let at = |v: &[f32], x: usize, y: usize| v[y * 256 + x];
    let rect = register(256, 2, &[&[RECT, 2, 100, 50, 40, 20, 3]]);
    assert_eq!(area(&rect), 40 * 20);
    // The bevel is four units: an eighth, three eighths and so on at the texels' centres.
    assert_eq!([79, 80, 81, 83, 84, 100, 119, 120].map(|x| at(&rect, x, 50)), [0.0, 0.125, 0.375, 0.875, 1.0, 1.0, 0.125, 0.0]);
    let corner = register(256, 2, &[&[RECT, 2, 0, 0, 40, 20, 3]]);
    assert!((0..256 * 256).all(|i| corner[i] == rect[((i / 256 + 50) % 256) * 256 + (i + 100) % 256]));

    let disc = register(256, 2, &[&[DISC, 2, 0, 200, 60, 29]]);
    assert!((area(&disc) as f32 - PI * 900.0).abs() < 40.0);
    // A cone: 1 at the centre, 0 at the outline.
    assert!(at(&disc, 0, 200) > 0.95 && (at(&disc, 241, 200) - 0.5).abs() < 0.03 && at(&disc, 31, 200) == 0.0);
}

// In-place and repeated operands, normals that wrap across both edges of
// odd sizes, and random programs of every instruction.
#[test]
fn aliased_operands_match_reference() {
    let fixed: &[&[u8]] = &[
        &[NOISE, 3, 5, 3, 1, NOISE, 4, 7, 2, 2, ADD, 3, 3, 4, MUL, 2, 3, 3, MUL, 2, 2, 2,
          MIX, 4, 4, 4, 2, SB, 4, 4, S(-2.0), B(1.5), TO, 3, 3, G(0.3), NORMAL, 3, 40, END],
        &[STRIPE, 0, 3, 250, DOTS, 1, 5, PAINT, 1, 1, 9, 8, 7, 200, 100, 0, SHADE, 0,
          COLOR, 0, 1, 2, 3, 4, 5, 6, GLOSS, 0, EMIT, 1, METAL, 0, NORMAL, 0, 255, END],
        // Chains of SB into the same register after NOISE, BRICK and SB.
        &[NOISE, 3, 4, 3, 71, SB, 3, 3, S(2.0), B(-0.5), SB, 3, 3, S(-1.0), B(1.0), SB, 3, 3, S(3.0), B(0.25),
          BRICK, 4, 2, 2, 2, 10, 0, 0, SB, 4, 4, S(-0.75), B(0.75), SB, 5, 4, S(2.0), B(0.0), SB, 5, 5, S(1.0), B(0.5),
          BRICK, 6, 2, 1, 0, 0, 0, 1, SB, 6, 6, S(-2.625), B(2.28125), SB, 7, 3, S(1.0), B(0.0), SB, 3, 7, S(1.0), B(0.0),
          NOISE, 2, 8, 2, 5, SB, 2, 10, S(4.0), B(0.0), MUL, 2, 2, 3, NORMAL, 2, 30, END],
        &[BRICK, 0, 2, 2, 3, 2, 0, 0, BRICK, 1, 2, 2, 2, 5, 0, 1, CELLS, 2, 5, 1, 4,
          CELLS, 2, 3, 2, 5, RECT, 3, 250, 3, 90, 30, 9, DISC, 4, 128, 8, 60, 0, ADD, 0, 3, 4, NORMAL, 0, 20, END],
    ];
    let mut rng = 0x2545_f491u32;
    let mut next = move || {
        rng ^= rng << 13;
        rng ^= rng >> 17;
        rng ^= rng << 5;
        rng
    };
    let mut random = Vec::new();
    for _ in 0..24 {
        let mut p = Vec::new();
        for _ in 0..12 {
            let op = 1 + next() % (PARAM_COUNT.len() as u32 - 1);
            let mut a: Vec<u8> = (0..PARAM_COUNT[op as usize]).map(|_| next() as u8).collect();
            // Parameters the authored-data scan accepts and the runtime can run.
            match op as u8 {
                NOISE => (a[1], a[2]) = (1 + a[1] % 64, 1 + a[2] % 6),
                CELLS => (a[1], a[2]) = (1 + a[1] % 16, a[2] % 3),
                BRICK => (a[1], a[2], a[6]) = (1 + a[1] % 4, 1 + a[2] % 4, a[6] % 2),
                DOTS => a[1] = 1 + a[1] % 32,
                STRIPE if a[1] == 0 && a[2] == 0 => a[1] = 1,
                BLUR => a[2] %= 20,
                _ => {}
            }
            p.push(op as u8);
            p.extend(a);
        }
        p.push(END);
        random.push(p);
    }
    for ts in [37, 64] {
        for m in [0, 1, 8, 9] {
            let programs: Vec<_> = fixed.iter().copied().chain(random.iter().map(|p| &p[..])).map(|p| (m, p)).collect();
            differ(ts, &programs);
        }
    }
}

// One row of each pattern, into register 2.
const PATTERNS: [&[u8]; 8] = [&[NOISE, 2, 5, 3, 9], &[CELLS, 2, 6, 1, 4], &[BRICK, 2, 3, 4, 2, 5, 128, 0],
    &[BRICK, 2, 3, 4, 0, 0, 128, 1], &[STRIPE, 2, 3, 254], &[DOTS, 2, 7], &[RECT, 2, 250, 90, 70, 200, 30], &[DISC, 2, 8, 120, 90, 60]];
const DRIFT: [u8; 10] = [NOISE, 0, 4, 2, 11, NOISE, 1, 3, 2, 12];

// The values that a program leaves in a register.
fn register(ts: usize, k: usize, parts: &[&[u8]]) -> Vec<f32> {
    let mut m = fresh(ts);
    m.run(0, &[&parts.concat()[..], &[END]].concat());
    m.reg[k][..ts * ts].to_vec()
}

fn bits(v: &[f32]) -> Vec<u32> {
    v.iter().map(|x| x.to_bits()).collect()
}

// The largest step between neighbours inside the tile, and across its edges.
fn steps(v: &[f32], ts: usize) -> (f32, f32) {
    let (mut inside, mut across) = (0f32, 0f32);
    for a in 0..ts {
        for b in 0..ts {
            let next = (b + 1) % ts;
            let step = (v[a * ts + b] - v[a * ts + next]).abs().max((v[b * ts + a] - v[next * ts + a]).abs());
            *if next == 0 { &mut across } else { &mut inside } = step.max(if next == 0 { across } else { inside });
        }
    }
    (inside, across)
}

#[test]
fn a_warp_of_nothing_changes_nothing() {
    for ts in [37, 64, 256] {
        for pattern in PATTERNS {
            let plain = register(ts, 2, &[&DRIFT, pattern]);
            assert!(bits(&plain) == bits(&register(ts, 2, &[&DRIFT, &[WARP, 0, 1, 0], pattern])), "{pattern:?} at {ts}");
            assert!(plain != register(ts, 2, &[&DRIFT, &[WARP, 0, 1, 40], pattern]), "{pattern:?} at {ts} moves");
        }
    }
}

// A warp moves the texels as its inputs say: halfway from 0.5 to 1 is a quarter
// of the amount each way. The row after the pattern is not moved.
#[test]
fn a_warp_moves_what_the_next_pattern_reads() {
    let ts = 64;
    let shift = [SB, 0, 0, 0, B(0.75), SB, 1, 1, 0, B(0.25)];
    let (still, all) = (register(ts, 2, &[&[DOTS, 2, 5]]), [&shift[..], &[WARP, 0, 1, 64, DOTS, 2, 5, DOTS, 3, 5]]);
    let moved = register(ts, 2, &all);
    for (i, v) in moved.iter().enumerate() {
        let (x, y) = ((i % ts + ts / 16) % ts, (i / ts + ts - ts / 16) % ts);
        assert_eq!(*v, still[y * ts + x], "texel {i}");
    }
    assert!(register(ts, 3, &all) == still);
}

#[test]
fn warped_patterns_tile() {
    // As far as a warp goes, both ways.
    for amount in [128, 127, 25] {
        for pattern in [&PATTERNS[0], &PATTERNS[1], &PATTERNS[2], &PATTERNS[5], &PATTERNS[6], &PATTERNS[7]] {
            let (inside, across) = steps(&register(256, 2, &[&DRIFT, &[WARP, 0, 1, amount], pattern]), 256);
            assert!(inside > 0.02 && across <= inside, "{pattern:?} by {amount}: {across} across, {inside} inside");
        }
    }
    // Just left of the tile is its right end, not one past it.
    assert_eq!(moved(1e-9, 0.0, 2e-8), 0.0);
    assert_eq!(moved(0.25, 0.0, 1.0), 0.75);
}

#[test]
fn a_blur_of_nothing_changes_nothing() {
    for ts in [37, 64, 256] {
        for pattern in PATTERNS {
            let plain = register(ts, 2, &[pattern]);
            assert!(bits(&plain) == bits(&register(ts, 3, &[pattern, &[BLUR, 3, 2, 0]])), "{pattern:?} at {ts}");
        }
    }
}

// Every texel is the average of the square around it, at each size of the same
// part of the tile, and the tile keeps its average.
#[test]
fn a_blur_averages_a_square() {
    for ts in [256usize, 512] {
        let (sharp, soft) = (register(ts, 2, &[PATTERNS[2]]), register(ts, 2, &[PATTERNS[2], &[BLUR, 2, 2, 3]]));
        let radius = 3 * ts / 256;
        for (x, y) in [(0, 0), (ts - 1, ts / 3), (ts / 3 + 1, ts / 4), (ts / 2, ts - 1)] {
            let mut sum = 0f64;
            for j in ts - radius..=ts + radius {
                for i in ts - radius..=ts + radius {
                    sum += sharp[(y + j) % ts * ts + (x + i) % ts] as f64;
                }
            }
            let side = (2 * radius + 1) as f64;
            assert!((soft[y * ts + x] as f64 - sum / side / side).abs() < 1e-5, "{x}, {y} at {ts}");
        }
        let average = |v: &[f32]| v.iter().map(|&v| v as f64).sum::<f64>() / v.len() as f64;
        assert!((average(&sharp) - average(&soft)).abs() < 1e-5);
    }
}

// The example of #269: opposite edges are no further apart than other neighbours.
#[test]
fn a_warped_and_blurred_tile_has_no_seam() {
    for ts in [256, 512] {
        let streak = [&DRIFT[..5], &[WARP, 0, 0, 25, NOISE, 2, 16, 3, 12]].concat();
        for blur in [0, 3, 4] {
            let (inside, across) = steps(&register(ts, 2, &[&streak, &[BLUR, 2, 2, blur]]), ts);
            assert!(inside > 0.005 && across <= inside, "radius {blur} at {ts}: {across} across, {inside} inside");
        }
    }
}

// A warped NOISE has the same bytes as a wall's shared plane, and is not it.
#[test]
fn warped_noise_is_not_shared() {
    let program = [&DRIFT[..], &[WARP, 0, 1, 30], &DRIFT[..5], &[NORMAL, 0, 9, END]].concat();
    let (mut a, mut b) = (fresh(64), fresh(64));
    a.memo_on = true;
    a.run(1, &program);
    b.run_reference(1, &program);
    assert!(a.reg[0][..64 * 64] == b.reg[0][..64 * 64]);
    assert_eq!(a.memo, [Some([4, 2, 11]), Some([3, 2, 12]), None]);
}

#[test]
fn material_programs() {
    let mut bytes = MATERIALS;
    for layer in [0, 1, 2, 3, 4, 5, 7, 8, 9] {
        let rest = scan(bytes).unwrap();
        assert_eq!(crate::material_program(layer), &bytes[..bytes.len() - rest.len()]);
        bytes = rest;
    }
    assert!(bytes.is_empty());
}

#[test]
fn reach_is_that_of_the_program_that_blurs_most() {
    let (none, two, three) = (&[NOISE, BLUR, BLUR, 9, 9, END][..], &[BLUR, 0, 0, 2, END][..], &[BLUR, 0, 0, 1, SHADE, 0, BLUR, 1, 0, 2, END][..]);
    assert_eq!([none, two, three].map(reach), [0, 2, 3]);
    assert_eq!(reach(&[two, three, none, two].concat()), 3);
}

// operators() decides what the page keeps (USED). The scan here goes program
// by program and refuses bytes that scan() does.
#[test]
fn used_operators() {
    let independent = |mut bytes: &[u8]| {
        let mut mask = 0u32;
        while !bytes.is_empty() {
            let next = scan(bytes).unwrap();
            let mut program = &bytes[..bytes.len() - next.len()];
            while let [op, rest @ ..] = program {
                mask |= 1 << op;
                program = &rest[PARAM_COUNT[*op as usize] as usize..];
            }
            bytes = next;
        }
        mask
    };
    assert_eq!(operators(MATERIALS), independent(MATERIALS));

    // Operands that equal an opcode do not count, and one row brings its operator back.
    let plain = [ADD, CELLS, CELLS, CELLS, NORMAL, CELLS, DOTS, END];
    assert_eq!(operators(&plain), 1 << ADD | 1 << NORMAL | 1 << END);
    let more = [&plain[..], &[CELLS, 0, 5, 2, 9, NORMAL, 0, 20, END]].concat();
    assert_eq!(operators(&more), operators(&plain) | 1 << CELLS);
    assert_eq!(operators(&more), independent(&more));

    // Tests run programs from outside, so they keep every operator.
    assert!((0..PARAM_COUNT.len() as u8).all(used));
}

#[test]
fn invalid_operands() {
    for bytes in [
        &[255, END][..],
        &[ADD, 0, 1, 8, END],
        &[BRICK, 0, 0, 1, 0, 0, 0, 0, END],
        &[NOISE, 0, 1, 255, 0, END],
        &[RECT, 6, 1, 2, 0, 4, 5, END],
        &[WARP, 0, 0, 9, SHADE, 0, END],
        &[BLUR, 0, 1, END],
    ] {
        assert!(scan(bytes).is_none());
    }
}
