//! Step 3 of #292: the weapons built by the enemies' kind of rows. SHAPES=n
//! compiles in the first n operators of tools/weapon-shapes.mjs. What the
//! enemies' builder already has is the row with a mirror image and copies.
//! SHAPES=9 also builds the enemies with it.
use super::*;

const OPS: [u8; 5] = [0, 1, 2, 3, 4];
const TWIN: u8 = 8;
const COPY: u8 = 16;

/// Build weapon `config` from its rows into OUT, or an enemy's into the level.
pub(crate) unsafe fn build(rows: &[u8], config: usize, state: *mut crate::State) -> usize {
    let [_, bevel, plate, tube, cable] = OPS;
    COUNT = 0;
    PRIM = 0.;
    let mut base = 0;
    let mut r = Stream { bytes: rows, at: 0, end: 0, bad: false };
    while r.at < rows.len() {
        let (op, layer, n) = (r.raw(), r.raw(), r.raw() as usize);
        let mut ints = [0; 24];
        for x in &mut ints[..n] {
            *x = if SHAPES > 8 && op % 8 > 4 { r.raw() as i8 as i32 } else { r.int() };
        }
        let v = ints.map(|n| n as f32 * 0.00001);
        // Material and motion group, 40 values for the base and each weapon.
        let (owner, m) = ((layer / 40) as usize, (layer % 40) as f32);
        if owner == 0 {
            base = COUNT;
        }
        let kind = op % TWIN;
        let copies = op / COPY;
        for i in 0..copies {
            let first = if SHAPES > 8 && kind > cable { (*state).mesh.nv } else { 0 };
            for side in [1., -1.] {
                if side < 0. && op & TWIN == 0 {
                    continue;
                }
                if SHAPES > 8 && kind > cable {
                    (*state).shape(kind - cable - 1, layer as i8, &ints, side as i32);
                    continue;
                }
                let step = if copies > 1 { [v[n - 3], v[n - 2], v[n - 1]].map(|s| s * i as f32) } else { [0.; 3] };
                let ctx = Ctx { material: 0, group: 0, sign: side, offset: [step[0], step[1], step[2] * side] };
                let start = COUNT;
                if SHAPES > 5 && kind == cable {
                    emit_cable(m, v[0], [0, 1, 2, 3].map(|k| [v[k * 3 + 1], v[k * 3 + 2], v[k * 3 + 3] * side]), ctx);
                } else {
                    let mut xy = [[0.; 2]; 64];
                    let mut inner = xy;
                    let [x, y, mut z, w, h, mut d, mut e, ..] = v;
                    let (mut points, mut axis, mut walls, mut hole) = (4, 2, HARD, false);
                    if SHAPES > 2 && kind == plate {
                        // The numbers after them are the step.
                        points = (n - 3 - if copies > 1 { 3 } else { 0 }) / 2;
                        [z, d, e] = [x, y, z];
                        for k in 0..points {
                            xy[k] = [v[3 + k * 2], v[4 + k * 2]];
                        }
                    } else if SHAPES > 3 && kind == tube {
                        axis = ints[5] as u8;
                        points = ints[6] as usize;
                        let c = [x, y, z * side];
                        let numbers = if copies > 1 { n - 3 } else { n };
                        let mut bore = 0.;
                        e = 0.;
                        if SHAPES > 4 {
                            e = if numbers > 7 { v[7] } else { 0. };
                            hole = numbers > 8;
                            bore = if hole { v[8] } else { 0. };
                        }
                        d = h;
                        walls = SMOOTH;
                        let (a, b) = [(1, 2), (0, 2), (0, 1)][axis as usize];
                        let ring = profile(points, w);
                        for k in 0..points {
                            xy[k] = [c[a] + ring[k][0], c[b] + ring[k][1]];
                            inner[k] = [c[a] + ring[k][0] * bore / w, c[b] + ring[k][1] * bore / w];
                        }
                        // The middle has its side already.
                        z = c[axis as usize] * side;
                    } else if SHAPES > 1 && kind == bevel {
                        let (a, b, i, j) = (x + w, x + w - e, y + h, y + h - e);
                        xy[..8].copy_from_slice(&[[x, y + e], [x + e, y], [b, y], [a, y + e], [a, j], [b, i], [x + e, i], [x, j]]);
                        points = 8;
                        e *= 0.38;
                        walls = CUT;
                    } else {
                        let (a, b, i, j) = (x - w / 2., x + w / 2., y - h / 2., y + h / 2.);
                        xy[..4].copy_from_slice(&[[a, i], [b, i], [b, j], [a, j]]);
                    }
                    emit_plate(m, &xy, &inner, hole, points, z * side, d, e, axis, walls, ctx);
                }
                if SHAPES > 6 && owner > 0 {
                    normals(start, COUNT);
                    if owner != config + 1 {
                        collapse(start, COUNT);
                    }
                } else {
                    base = COUNT;
                }
            }
            if SHAPES > 8 && i > 0 && kind > cable {
                let angle = i as f32 * 2. * PI / copies as f32;
                (*state).around(first, angle);
            }
        }
    }
    if SHAPES > 7 {
        for &(_, kind, axis, along, from, to, amount) in WARPS.iter().filter(|w| w.0 == config) {
            for p in &mut OUT[..base] {
                let r = ((p[along] - from) / (to - from)).clamp(0., 1.);
                if kind == 0 {
                    p[axis] += amount * r;
                } else {
                    p[axis] *= 1. + (amount - 1.) * r;
                }
            }
        }
    }
    normals(0, base);
    if SHAPES > 6 {
        for &(slot, start, end) in OMIT {
            if config == slot {
                collapse(start, end);
            }
        }
    }
    COUNT
}
