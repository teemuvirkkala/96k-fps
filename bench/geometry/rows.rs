//! Weapons from flat rows, by a loop that can build the enemies too (#394): each row says whether
//! it has a mirror image and how many copies. tools/geometry-size.mjs puts it in a copy of the
//! game. From step 3 of #292 (docs/adr/0098-one-mesh-builder.md).
use super::*;

const BEVEL: u8 = 1;
const PLATE: u8 = 2;
const TUBE: u8 = 3;
const CABLE: u8 = 4;
const TWIN: u8 = 8;
const COPY: u8 = 16;

/// Build weapon `config` into OUT, or with ENEMIES an enemy's rows into the level.
#[inline(never)]
pub(crate) unsafe fn build(rows: &[u8], config: usize, state: *mut crate::State) -> usize {
    COUNT = 0;
    PRIM = 0.;
    let mut base = 0;
    let mut r = Stream { bytes: rows, at: 0, end: rows.len(), bad: false };
    while r.at < rows.len() {
        let (op, layer, n) = (r.raw(), r.raw(), r.raw() as usize);
        let kind = op % TWIN;
        let enemy = ENEMIES && kind > CABLE;
        let mut ints = [0; 24];
        for x in &mut ints[..n] {
            *x = if enemy { r.raw() as i8 as i32 } else { r.int() };
        }
        let v = ints.map(|n| n as f32 * 0.00001);
        // Material and motion group, 40 values for the base and each weapon.
        let (owner, m) = ((layer / 40) as usize, (layer % 40) as f32);
        let copies = op / COPY;
        // A warp of this weapon: it moves or scales one axis of the base along another.
        if copies == 0 && owner == config + 1 {
            for p in &mut OUT[..base] {
                let r = ((p[ints[2] as usize] - v[3]) / (v[4] - v[3])).clamp(0., 1.);
                let x = &mut p[ints[1] as usize];
                if ints[0] == 0 {
                    *x += v[5] * r;
                } else {
                    *x *= 1. + (v[5] - 1.) * r;
                }
            }
        }
        for i in 0..copies {
            let first = if enemy { (*state).core.mesh.nv } else { 0 };
            for side in [1., -1.] {
                if side < 0. && op & TWIN == 0 {
                    continue;
                }
                if enemy {
                    (*state).shape(kind - CABLE - 1, layer as i8, &ints, side as i32);
                    continue;
                }
                let step = if copies > 1 { [v[n - 3], v[n - 2], v[n - 1]].map(|s| s * i as f32) } else { [0.; 3] };
                let ctx = Ctx { material: 0, group: 0, sign: side, offset: [step[0], step[1], step[2] * side] };
                let start = COUNT;
                if kind == CABLE {
                    emit_cable(m, v[0], [0, 1, 2, 3].map(|k| [v[k * 3 + 1], v[k * 3 + 2], v[k * 3 + 3] * side]), ctx);
                } else {
                    let mut xy = [[0.; 2]; 64];
                    let mut inner = xy;
                    let [x, y, mut z, w, h, mut d, mut e, ..] = v;
                    let (mut points, mut axis, mut walls, mut hole) = (4, 2, HARD, false);
                    // Without the step.
                    let numbers = if copies > 1 { n - 3 } else { n };
                    if kind == PLATE {
                        points = (numbers - 3) / 2;
                        [z, d, e] = [x, y, z];
                        for k in 0..points {
                            xy[k] = [v[3 + k * 2], v[4 + k * 2]];
                        }
                    } else if kind == TUBE {
                        axis = ints[5] as u8;
                        points = ints[6] as usize;
                        let c = [x, y, z * side];
                        e = if numbers > 7 { v[7] } else { 0. };
                        hole = numbers > 8;
                        let bore = if hole { v[8] } else { 0. };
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
                    } else if kind == BEVEL {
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
                if owner > 0 {
                    normals(start, COUNT);
                    if owner != config + 1 {
                        collapse(start, COUNT);
                    }
                } else {
                    base = COUNT;
                }
            }
            if enemy && i > 0 {
                (*state).around(first, i as f32 * 2. * PI / copies as f32);
            }
        }
    }
    normals(0, base);
    for &(slot, start, end) in OMIT {
        if config == slot {
            collapse(start, end);
        }
    }
    COUNT
}
