// Builds the weapons from flat rows, which tools/pack-weapons.mjs writes. A row is a byte with its
// operator, whether it has a mirror image (TWIN) and its number of copies (COPY), a byte with its layer
// (material + 10 * motion group + 40 * owner), the count of its numbers, and those. With more than one copy
// the step between them follows. What is missing at the end of the numbers is 0.
// Owner 0 is the base of all weapons and comes first. Then come the warps, which are rows without
// copies, and the parts that only one weapon draws.
const PI: f32 = 3.14159265;

const BLOCK: u8 = 0;
const BEVEL: u8 = 1;
const PLATE: u8 = 2;
const TUBE: u8 = 3;
const CABLE: u8 = 4;
const TWIN: u8 = 8;
const COPY: u8 = 16;
/// A warp in place of an operator, in a row without copies.
const WARP: u8 = 0;
/// A plate of 64 points has the most numbers.
const NUMBERS: usize = 3 + 2 * 64;

const CAP: usize = if VERTICES == 0 || cfg!(feature = "preview-api") {
    MAX_VERTICES
} else {
    VERTICES
};
static mut OUT: [[f32; 7]; CAP] = [[0.; 7]; CAP];
static mut COUNT: usize = 0;
// Each primitive tags its vertices with its id, ring point and role in the
// normal slots. normals() reads the tags back after deformation.
static mut PRIM: f32 = 0.;
const HARD: u8 = 0;
const SMOOTH: u8 = 1;
const CHAMFER: u8 = 2;
// Octagonal BEVEL profiles alternate cut corners and flat sides.
const CUT: u8 = 3;
const POINTS: usize = 384;
const TRIS: usize = 1024;
static mut FACE: [[f32; 3]; TRIS] = [[0.; 3]; TRIS];
static mut FIRST: [u16; POINTS + 1] = [0; POINTS + 1];
static mut INCIDENT: [u16; TRIS * 3] = [0; TRIS * 3];
static mut POINT: [u16; TRIS * 3] = [0; TRIS * 3];
static mut ROLE: [u8; TRIS] = [0; TRIS];
static mut NORMAL: [[f32; 3]; TRIS * 3] = [[0.; 3]; TRIS * 3];

// Reads past the end or malformed numbers set bad and yield zero. The includer sets CHECK. Without it
// the bytes must come from tools/pack-weapons.mjs, which has checked them, and nothing is checked again.
struct Stream<'a> {
    bytes: &'a [u8],
    at: usize,
    bad: bool,
}

struct Row {
    kind: u8,
    twin: bool,
    copies: u8,
    owner: usize,
    material: f32,
    n: usize,
    ints: [i32; NUMBERS],
    step: [f32; 3],
}

impl Stream<'_> {
    fn raw(&mut self) -> u8 {
        if CHECK && self.at >= self.bytes.len() {
            self.bad = true;
            return 0;
        }
        self.at += 1;
        self.bytes[self.at - 1]
    }
    fn int(&mut self) -> i32 {
        let mut x = 0u32;
        for shift in (0..35).step_by(7) {
            let b = self.raw();
            if CHECK && shift == 28 && b > 15 {
                break;
            }
            x |= ((b & 127) as u32) << shift;
            if b & 128 == 0 {
                // Zigzag above a flag bit for multiples of 100 stored divided.
                let z = x >> 1;
                let n = (z >> 1) as i32 ^ -((z & 1) as i32);
                let scale = if x & 1 == 0 { 1 } else { 100 };
                if !CHECK {
                    return n * scale;
                }
                if let Some(n) = n.checked_mul(scale) {
                    if (-800000..=800000).contains(&n) {
                        return n;
                    }
                }
                break;
            }
        }
        self.bad = true;
        0
    }
    fn row(&mut self) -> Row {
        let (op, layer, mut n) = (self.raw(), self.raw(), self.raw() as usize);
        if CHECK && n > NUMBERS {
            self.bad = true;
            n = 0;
        }
        let mut ints = [0; NUMBERS];
        for x in &mut ints[..n] {
            *x = self.int();
        }
        let copies = op / COPY;
        let mut step = [0.; 3];
        if copies > 1 {
            for x in &mut step {
                *x = units(self.int());
            }
        }
        Row { kind: op % TWIN, twin: op & TWIN != 0, copies, owner: (layer / 40) as usize, material: (layer % 40) as f32, n, ints, step }
    }
}

/// A number of the stream in units of 10 cm.
fn units(n: i32) -> f32 {
    n as f32 * 0.00001
}

// A bore replaces the two cap fans with annuli and adds an inner wall.
fn plate_vertices(n: usize, bevel: bool, bore: bool) -> usize {
    n * 6 + if bevel { n * 12 } else { 0 } + if bore { n * 18 } else { (n - 2) * 6 }
}

fn sin(x: f32) -> f32 {
    let mut x = x * (1. / (2. * PI));
    let whole = (x + 0.5) as i32;
    x -= whole as f32;
    let y = 8. * x - 16. * x * x.abs();
    y + 0.225 * (y * y.abs() - y)
}
fn cos(x: f32) -> f32 {
    sin(x + PI / 2.)
}
fn unit2(x: f32, y: f32) -> [f32; 2] {
    let l = root(x * x + y * y);
    [
        x / if l == 0. { 1. } else { l },
        y / if l == 0. { 1. } else { l },
    ]
}
fn unit3(a: [f32; 3]) -> [f32; 3] {
    let l = root(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
    let l = if l == 0. { 1. } else { l };
    [a[0] / l, a[1] / l, a[2] / l]
}

// Normals follow per range: the base after its warps, each part before it
// may collapse.
unsafe fn tri(m: f32, role: u8, v: [([f32; 3], usize); 3]) {
    for (p, k) in v {
        OUT[COUNT] = [p[0], p[1], p[2], PRIM, k as f32, role as f32, m];
        COUNT += 1;
    }
}
// Rings a and b start at points pa and pb.
unsafe fn bridge(m: f32, a: &[[f32; 3]; 64], pa: usize, b: &[[f32; 3]; 64], pb: usize, n: usize, role: u8) {
    for i in 0..n {
        let j = (i + 1) % n;
        let r = if role == CUT { if i & 1 == 0 { CHAMFER } else { HARD } } else { role };
        tri(m, r, [(a[i], pa + i), (a[j], pa + j), (b[j], pb + j)]);
        tri(m, r, [(a[i], pa + i), (b[j], pb + j), (b[i], pb + i)]);
    }
}
unsafe fn fan(m: f32, cap: &[[f32; 3]; 64], p: usize, n: usize) {
    for i in 2..n {
        tri(m, HARD, [(cap[0], p), (cap[i - 1], p + i - 1), (cap[i], p + i)]);
    }
}

fn add(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn profile(n: usize, radius: f32) -> [[f32; 2]; 64] {
    let mut out = [[0.; 2]; 64];
    for i in 0..n {
        let a = PI * 2. * i as f32 / n as f32;
        out[i] = [radius * cos(a), radius * sin(a)];
    }
    out
}

// A prism along axis: plates and blocks extrude along z, tubes along their axis.
// A hollow tube bridges each cap to the bore ring q and lines the bore.
#[allow(clippy::too_many_arguments)]
unsafe fn emit_plate(m: f32, p: &[[f32; 2]; 64], q: &[[f32; 2]; 64], hole: bool, n: usize, z: f32, d: f32, e: f32, axis: usize, walls: u8, offset: [f32; 3]) {
    PRIM += 1.;
    let at = |x: f32, y: f32, h: f32| {
        add(
            if axis == 2 {
                [x, y, h]
            } else if axis == 1 {
                [x, h, y]
            } else {
                [h, x, y]
            },
            offset,
        )
    };
    let mut a = [[0.; 3]; 64];
    let mut b = [[0.; 3]; 64];
    for i in 0..n {
        a[i] = at(p[i][0], p[i][1], z - d / 2. + e);
        b[i] = at(p[i][0], p[i][1], z + d / 2. - e);
    }
    bridge(m, &a, 0, &b, n, n, walls);
    let mut rims = [a, b];
    let mut bore = [[[0.; 3]; 64]; 2];
    for s in 0..2 {
        let h = z + (s as f32 * 2. - 1.) * d / 2.;
        let mut side = s * n;
        if e > 0. {
            let mut cap = [[0.; 3]; 64];
            for i in 0..n {
                let j = (i + 1) % n;
                let k = (i + n - 1) % n;
                let u = unit2(p[j][0] - p[i][0], p[j][1] - p[i][1]);
                let v = unit2(p[i][0] - p[k][0], p[i][1] - p[k][1]);
                let f = e / (0.35f32.max(1. + u[0] * v[0] + u[1] * v[1]));
                cap[i] = at(p[i][0] - (u[1] + v[1]) * f, p[i][1] + (u[0] + v[0]) * f, h);
            }
            bridge(m, &rims[s], side, &cap, side + 2 * n, n, CHAMFER);
            rims[s] = cap;
            side += 2 * n;
        }
        if hole {
            for i in 0..n {
                bore[s][i] = at(q[i][0], q[i][1], h);
            }
            bridge(m, &rims[s], side, &bore[s], (4 + s) * n, n, HARD);
        } else {
            fan(m, &rims[s], side, n);
        }
    }
    if hole {
        bridge(m, &bore[0], 4 * n, &bore[1], 5 * n, n, SMOOTH);
    }
}

unsafe fn emit_cable(m: f32, radius: f32, keys: [[f32; 3]; 4], offset: [f32; 3]) {
    PRIM += 1.;
    let points = profile(10, radius);
    let mut last = [[0.; 3]; 64];
    let mut have = false;
    for j in 0..=32 {
        let t = j as f32 / 32.;
        let u = 1. - t;
        let mut p = [0.; 3];
        for k in 0..3 {
            p[k] = keys[0][k] * u * u * u
                + 3. * t * u * u * keys[1][k]
                + 3. * t * t * u * keys[2][k]
                + t * t * t * keys[3][k];
        }
        let mut next = [[0.; 3]; 64];
        for i in 0..10 {
            next[i] = add([p[0], p[1] + points[i][1], p[2] + points[i][0]], offset);
        }
        if have {
            let m = if j % 3 == 0 && m == 3. { 0. } else { m };
            bridge(m, &last, j * 10 - 10, &next, j * 10, 10, SMOOTH);
        }
        last = next;
        have = true;
    }
}

// Draws one copy of a row, or its mirror image with authored z negated (side -1).
unsafe fn draw(row: &Row, offset: [f32; 3], side: f32) {
    let v = row.ints.map(units);
    let m = row.material;
    if row.kind == CABLE {
        emit_cable(m, v[0], [1, 4, 7, 10].map(|k| [v[k], v[k + 1], v[k + 2] * side]), offset);
        return;
    }
    let mut xy = [[0.; 2]; 64];
    let mut inner = xy;
    let [x, y, mut z, w, h, mut d, mut e, ..] = v;
    let (mut n, mut axis, mut walls, mut hole) = (4, 2, HARD, false);
    if row.kind == PLATE {
        n = (row.n - 3) / 2;
        [z, d, e] = [x, y, z];
        for k in 0..n {
            xy[k] = [v[3 + k * 2], v[4 + k * 2]];
        }
    } else if row.kind == TUBE {
        // Its length, the axis along it, the sides, the rim's chamfer and the bore's radius.
        d = h;
        axis = row.ints[5] as usize;
        n = row.ints[6] as usize;
        e = v[7];
        let bore = v[8];
        hole = bore > 0.;
        walls = SMOOTH;
        // In-plane coordinates of the ring, then the centre along the axis.
        let c = [x, y, z * side];
        let (a, b) = [(1, 2), (0, 2), (0, 1)][axis];
        let ring = profile(n, w);
        for k in 0..n {
            xy[k] = [c[a] + ring[k][0], c[b] + ring[k][1]];
            inner[k] = [c[a] + ring[k][0] * bore / w, c[b] + ring[k][1] * bore / w];
        }
        // It has its side already.
        z = c[axis] * side;
    } else if row.kind == BEVEL {
        // Corners cut by e from the box at (x, y), with a shallower edge bevel.
        let (a, b, i, j) = (x + w, x + w - e, y + h, y + h - e);
        xy[..8].copy_from_slice(&[[x, y + e], [x + e, y], [b, y], [a, y + e], [a, j], [b, i], [x + e, i], [x, j]]);
        n = 8;
        e *= 0.38;
        walls = CUT;
    } else {
        let (a, b, i, j) = (x - w / 2., x + w / 2., y - h / 2., y + h / 2.);
        xy[..4].copy_from_slice(&[[a, i], [b, i], [b, j], [a, j]]);
    }
    emit_plate(m, &xy, &inner, hole, n, z * side, d, e, axis, walls, offset);
}

unsafe fn collapse(start: usize, end: usize) {
    if end <= start {
        return;
    }
    let mut c = [0.; 3];
    let n = (end - start) as f32;
    for i in start..end {
        for j in 0..3 {
            c[j] += OUT[i][j] / n;
        }
    }
    for i in start..end {
        OUT[i][0] = c[0];
        OUT[i][1] = c[1];
        OUT[i][2] = c[2];
    }
}
fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
// Abramowitz and Stegun 4.4.45, within 7e-5 radians.
fn acos(x: f32) -> f32 {
    let a = x.abs().min(1.);
    let y = root(1. - a) * (1.5707288 + a * (-0.2121144 + a * (0.074261 - a * 0.0187293)));
    if x < 0. { PI - y } else { y }
}
// The angle of triangle t at point p.
unsafe fn corner(s: usize, t: usize, p: usize) -> f32 {
    let mut k = 0;
    while POINT[t * 3 + k] as usize != p {
        k += 1;
    }
    let o = OUT[s + t * 3 + k];
    let a = OUT[s + t * 3 + (k + 1) % 3];
    let b = OUT[s + t * 3 + (k + 2) % 3];
    acos(dot(unit3([a[0] - o[0], a[1] - o[1], a[2] - o[2]]), unit3([b[0] - o[0], b[1] - o[1], b[2] - o[2]])))
}
// Angle-weighted vertex normals inside each primitive, after deformation.
// Smooth walls blend with neighbours within 42 degrees, clear of regular
// polygon steps such as 40 and 45. A chamfer takes the normals of the faces
// beside it, so the highlight travels across it while planar faces and caps
// keep their own normal.
unsafe fn normals(start: usize, end: usize) {
    let mut s = start;
    while s < end {
        let mut e = s;
        while e < end && OUT[e][3] == OUT[s][3] {
            e += 1;
        }
        smooth(s, e);
        s = e;
    }
}
unsafe fn smooth(s: usize, e: usize) {
    let tris = (e - s) / 3;
    let point = |i: usize| POINT[i - s] as usize;
    FIRST = [0; POINTS + 1];
    for i in s..e {
        POINT[i - s] = OUT[i][4] as u16;
        ROLE[(i - s) / 3] = OUT[i][5] as u8;
    }
    for t in 0..tris {
        let a = OUT[s + t * 3];
        let b = OUT[s + t * 3 + 1];
        let c = OUT[s + t * 3 + 2];
        FACE[t] = [
            (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
            (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
        ];
        for k in 0..3 {
            FIRST[point(s + t * 3 + k) + 1] += 1;
        }
    }
    for p in 0..POINTS {
        FIRST[p + 1] += FIRST[p];
    }
    // Fill each point's incident triangles, then restore the offsets.
    for i in s..e {
        let p = point(i);
        INCIDENT[FIRST[p] as usize] = ((i - s) / 3) as u16;
        FIRST[p] += 1;
    }
    for p in (0..POINTS).rev() {
        FIRST[p + 1] = FIRST[p];
    }
    FIRST[0] = 0;
    for i in s..e {
        let p = point(i);
        let role = ROLE[(i - s) / 3];
        let own = unit3(FACE[(i - s) / 3]);
        let mut n = [0.; 3];
        for pass in 0..2 {
            for &t in &INCIDENT[FIRST[p] as usize..FIRST[p + 1] as usize] {
                let f = FACE[t as usize];
                let other = ROLE[t as usize];
                // Caps and chamfers may wind against the walls: compare
                // angles only and add each face turned to match this one.
                let u = unit3(f);
                let d = dot(u, own);
                let limit = if role == CHAMFER { 0.45 } else if role == SMOOTH { 0.743 } else { 0.999 };
                let fits = d.abs() > limit
                    && if role == CHAMFER { pass == 1 || other != CHAMFER } else { other == role };
                if fits {
                    let w = corner(s, t as usize, p) * d.signum();
                    for k in 0..3 {
                        n[k] += u[k] * w;
                    }
                }
            }
            if dot(n, n) > 0. {
                break;
            }
        }
        let n = unit3(n);
        NORMAL[i - s] = if dot(n, n) > 0. { n } else { [0., 1., 0.] };
    }
    for i in s..e {
        OUT[i][3..6].copy_from_slice(&NORMAL[i - s]);
    }
}

/// The vertices of a row with its copies, if it can be drawn. last: the owner of the shape before it.
fn fit(row: &Row, last: usize) -> Option<usize> {
    let &Row { kind, twin, copies, owner, n, ref ints, .. } = row;
    let above = |list: &[usize]| list.iter().all(|&k| ints[k] > 0);
    if copies == 0 {
        let [which, axis, along, from, to, ..] = *ints;
        let fits = kind == WARP && !twin && n == 6 && (1..=SLOTS).contains(&owner) && last == 0
            && (0..2).contains(&which) && (0..3).contains(&axis) && (0..3).contains(&along) && from != to;
        return fits.then_some(0);
    }
    let (vertices, fits) = match kind {
        BLOCK | BEVEL => {
            (plate_vertices(if kind == BEVEL { 8 } else { 4 }, ints[6] > 0, false), n == 7 && above(&[3, 4, 5]) && ints[6] >= 0)
        }
        PLATE if n >= 9 && n % 2 == 1 => (plate_vertices((n - 3) / 2, ints[2] > 0, false), above(&[1]) && ints[2] >= 0),
        TUBE if (7..=9).contains(&n) && (3..=64).contains(&ints[6]) => {
            let [_, _, _, radius, _, axis, sides, rim, bore, ..] = *ints;
            let bored = n < 9 || bore > 0 && bore < radius - rim;
            (plate_vertices(sides as usize, rim > 0, bore > 0), above(&[3, 4]) && (0..3).contains(&axis) && rim >= 0 && bored)
        }
        CABLE => (32 * 10 * 6, n == 13 && above(&[0])),
        _ => (0, false),
    };
    // The base comes first, since the warps bend all that is before them.
    (fits && owner <= SLOTS && (owner > 0 || last == 0)).then_some(vertices * copies as usize * if twin { 2 } else { 1 })
}

/// The vertices of a stream, if every row of it can be drawn.
fn validate(bytes: &[u8]) -> Result<usize, ()> {
    let mut r = Stream { bytes, at: 0, bad: false };
    let (mut count, mut last) = (0, 0);
    while r.at < bytes.len() {
        let row = r.row();
        count += fit(&row, last).ok_or(())?;
        if r.bad || count > CAP {
            return Err(());
        }
        if row.copies > 0 {
            last = row.owner;
        }
    }
    if count == 0 || (VERTICES != 0 && !cfg!(feature = "preview-api") && count != VERTICES) { Err(()) } else { Ok(count) }
}

/// Draws weapon `config` into OUT and returns its vertices. omit: what it leaves out of the base,
/// as (weapon, first vertex, end).
unsafe fn generate(bytes: &[u8], config: usize, omit: &[(usize, usize, usize)]) -> usize {
    if config >= SLOTS {
        return 0;
    }
    if CHECK && validate(bytes).map_or(true, |count| omit.iter().any(|&(slot, start, end)| slot == config && (start >= end || end > count))) {
        return 0;
    }
    COUNT = 0;
    PRIM = 0.;
    let mut base = 0;
    let mut r = Stream { bytes, at: 0, bad: false };
    while r.at < bytes.len() {
        let row = r.row();
        // A warp of this weapon moves or scales one axis of the base along another.
        if row.copies == 0 && row.owner == config + 1 {
            let [kind, axis, along, ..] = row.ints;
            let [from, to, amount] = [3, 4, 5].map(|k| units(row.ints[k]));
            for p in &mut OUT[..base] {
                let t = ((p[along as usize] - from) / (to - from)).clamp(0., 1.);
                let x = &mut p[axis as usize];
                if kind == 0 {
                    *x += amount * t;
                } else {
                    *x *= 1. + (amount - 1.) * t;
                }
            }
        }
        for i in 0..row.copies {
            let [x, y, z] = row.step.map(|s| s * i as f32);
            for side in [1., -1.] {
                if side < 0. && !row.twin {
                    continue;
                }
                let start = COUNT;
                draw(&row, [x, y, z * side], side);
                if row.owner == 0 {
                    base = COUNT;
                } else {
                    // The normals first: they need the shape of a part that is not drawn, too.
                    normals(start, COUNT);
                    if row.owner != config + 1 {
                        collapse(start, COUNT);
                    }
                }
            }
        }
    }
    normals(0, base);
    for &(slot, start, end) in omit {
        if config == slot {
            collapse(start, end);
        }
    }
    COUNT
}
