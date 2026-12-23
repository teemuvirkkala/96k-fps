const VERSION: u8 = 1;
const MAX_DEPTH: u8 = 8;
const MAX_REPEAT: u8 = 32;

const MAX_TRANSFORMS: usize = 32;
const PI: f32 = 3.14159265;

const END: u8 = 0;
// Opcodes from MATERIAL set material * 4 + group in one byte.
const MATERIAL: u8 = 16;
const PLATE: u8 = 2;
const BLOCK: u8 = 3;
const TUBE: u8 = 4;
const CABLE: u8 = 5;
const TRANSFORM: u8 = 6;
const MIRROR: u8 = 7;
const REPEAT: u8 = 8;
const PART: u8 = 9;
const BEVEL: u8 = 10;
// Of enemies only (#292), whose vertices LEVEL sends to the level's mesh: a block
// between two level rectangles, and copies of a body around its part's axis.
const HULL: u8 = 11;
const TURN: u8 = 12;

// The includer sets CHECK. Without it the bytes must come from
// tools/wrc1.mjs, which has made the same checks: nothing is checked again
// and the counting pass is skipped.
fn check(ok: bool) -> Result<(), ()> {
    if !CHECK || ok { Ok(()) } else { Err(()) }
}

const CAP: usize = if VERTICES == 0 || cfg!(feature = "preview-api") {
    MAX_VERTICES
} else {
    VERTICES
};
static mut OUT: [[f32; 7]; CAP] = [[0.; 7]; CAP];
static mut COUNT: usize = 0;
static mut BASE: usize = 0;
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

#[derive(Clone, Copy)]
struct Warp {
    config: u8,
    kind: u8,
    axis: u8,
    along: u8,
    from: f32,
    to: f32,
    amount: f32,
}

#[derive(Clone, Copy)]
struct Ctx {
    material: u8,
    group: u8,
    // -1 in the second copy of a MIRROR body: negate authored z.
    sign: f32,
    offset: [f32; 3],
}

const NO_WARP: Warp = Warp { config: 0, kind: 0, axis: 0, along: 0, from: 0., to: 1., amount: 0. };
const START: Ctx = Ctx { material: 0, group: 0, sign: 1., offset: [0.; 3] };

// Both passes of a checked generator follow the same instruction stream. Only the second may write.
struct Pass {
    draw: bool,
    config: u8,
    warps: [Warp; MAX_TRANSFORMS],
    vertices: usize,
    operations: usize,
    transforms: usize,
}

// Reads past the block or malformed numbers set bad and yield zero. Every
// operation checks bad before it counts or emits anything.
struct Stream<'a> {
    bytes: &'a [u8],
    at: usize,
    end: usize,
    bad: bool,
}

impl Stream<'_> {
    fn raw(&mut self) -> u8 {
        if CHECK && self.at >= self.end {
            self.bad = true;
            return 0;
        }
        self.at += 1;
        self.bytes[self.at - 1]
    }
    fn u16(&mut self) -> usize {
        self.raw() as usize | (self.raw() as usize) << 8
    }
    fn q(&mut self) -> f32 {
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
                    return (n * scale) as f32 * 0.00001;
                }
                if let Some(n) = n.checked_mul(scale) {
                    if (-800000..=800000).contains(&n) {
                        return n as f32 * 0.00001;
                    }
                }
                break;
            }
        }
        self.bad = true;
        0.
    }
}

fn valid_header(bytes: &[u8]) -> Result<usize, ()> {
    if bytes.len() < 9
        || bytes[0..4] != [0x57, 0x52, 0x43, 0x31]
        || bytes[4] != VERSION
        || bytes[5] > MAX_DEPTH
    {
        return Err(());
    }
    let length = bytes[6] as usize | (bytes[7] as usize) << 8;
    if length != bytes.len() - 8 || bytes[bytes.len() - 1] != END {
        return Err(());
    }
    Ok(bytes.len() - 1)
}

// Only a checked generator counts first, so elsewhere the test folds away.
fn drawing(pass: &Pass) -> bool {
    !CHECK || pass.draw
}

fn add(counts: &mut Pass, vertices: usize) -> Result<(), ()> {
    counts.vertices += vertices;
    check(counts.vertices <= CAP)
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

fn transform_point(mut p: [f32; 3], ctx: Ctx) -> [f32; 3] {
    for i in 0..3 {
        p[i] += ctx.offset[i];
    }
    p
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
unsafe fn emit_plate(m: f32, p: &[[f32; 2]; 64], q: &[[f32; 2]; 64], hole: bool, n: usize, z: f32, d: f32, e: f32, axis: u8, walls: u8, ctx: Ctx) {
    PRIM += 1.;
    let at = |x: f32, y: f32, h: f32| {
        transform_point(
            if axis == 2 {
                [x, y, h]
            } else if axis == 1 {
                [x, h, y]
            } else {
                [h, x, y]
            },
            ctx,
        )
    };
    let mut a = [[0.; 3]; 64];
    let mut b = [[0.; 3]; 64];
    for i in 0..n {
        a[i] = at(p[i][0], p[i][1], z - d / 2. + e);
        let p = if hole { p } else { q };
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

unsafe fn emit_cable(m: f32, radius: f32, keys: [[f32; 3]; 4], ctx: Ctx) {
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
            next[i] = transform_point([p[0], p[1] + points[i][1], p[2] + points[i][0]], ctx);
        }
        if have {
            let m = if j % 3 == 0 && m == 3. { 0. } else { m };
            bridge(m, &last, j * 10 - 10, &next, j * 10, 10, SMOOTH);
        }
        last = next;
        have = true;
    }
}

unsafe fn walk(
    bytes: &[u8],
    start: usize,
    end: usize,
    depth: u8,
    mut ctx: Ctx,
    pass: &mut Pass,
) -> Result<(), ()> {
    if CHECK && !LEVEL {
        check(depth <= bytes[5])?;
    }
    let mut r = Stream {
        bytes,
        at: start,
        end,
        bad: false,
    };
    while r.at < end {
        pass.operations += 1;
        check(pass.operations <= 65535)?;
        let op = r.raw();
        match op {
            MATERIAL.. => {
                check(op <= 55 || LEVEL)?;
                ctx.material = (op - MATERIAL) >> 2;
                ctx.group = op & 3;
            }
            TRANSFORM => {
                let w = Warp {
                    config: r.raw(),
                    kind: r.raw(),
                    axis: r.raw(),
                    along: r.raw(),
                    from: r.q(),
                    to: r.q(),
                    amount: r.q(),
                };
                check(
                    !r.bad
                        && pass.transforms < MAX_TRANSFORMS
                        && depth == 0
                        && (w.config as usize) < SLOTS
                        && w.kind <= 1
                        && w.axis <= 2
                        && w.along <= 2
                        && w.from != w.to,
                )?;
                pass.warps[pass.transforms] = w;
                pass.transforms += 1;
            }
            PLATE | BLOCK | TUBE | BEVEL | HULL => {
                let mut xy = [[0.; 2]; 64];
                let mut inner = xy;
                let mut hole = false;
                let mut n = 4;
                let mut axis = 2;
                let mut e = 0.;
                let mut walls = HARD;
                let z;
                let d;
                let rect = |a: f32, b: f32, i: f32, j: f32| [[a, i], [b, i], [b, j], [a, j]];
                if op == HULL {
                    // Whole centimetres in a byte each.
                    let mut r = || r.raw() as i8 as f32 / 100.;
                    let low = r();
                    d = r() - low;
                    z = low + d / 2.;
                    axis = 0;
                    for end in [&mut xy, &mut inner] {
                        end[..4].copy_from_slice(&rect(r(), r(), r() * ctx.sign, r() * ctx.sign));
                    }
                } else if op == PLATE {
                    n = r.raw() as usize;
                    z = r.q() * ctx.sign;
                    d = r.q();
                    e = r.q();
                    check((3..=64).contains(&n))?;
                    for p in xy.iter_mut().take(n) {
                        for x in p {
                            *x = r.q();
                        }
                    }
                } else if op != TUBE {
                    let x = r.q();
                    let y = r.q();
                    z = r.q() * ctx.sign;
                    let w = r.q();
                    let h = r.q();
                    d = r.q();
                    e = r.q();
                    check(w > 0. && h > 0.)?;
                    if op == BLOCK {
                        xy[..4].copy_from_slice(&rect(x - w / 2., x + w / 2., y - h / 2., y + h / 2.));
                    } else {
                        // Corners cut by e from the box at (x, y), with a shallower edge bevel.
                        let (a, b, i, j) = (x + w, x + w - e, y + h, y + h - e);
                        xy[..8].copy_from_slice(&[
                            [x, y + e], [x + e, y], [b, y], [a, y + e],
                            [a, j], [b, i], [x + e, i], [x, j],
                        ]);
                        n = 8;
                        e *= 0.38;
                        walls = CUT;
                    }
                } else {
                    let mut c = [0.; 3];
                    for x in &mut c {
                        *x = r.q();
                    }
                    c[2] *= ctx.sign;
                    let rad = r.q();
                    d = r.q();
                    axis = r.raw();
                    n = r.raw() as usize;
                    // The high bit adds a rim chamfer. Axis bit 2 adds a bore radius.
                    if n > 127 {
                        n -= 128;
                        e = r.q();
                    }
                    let mut bore = 0.;
                    if axis > 3 {
                        axis -= 4;
                        hole = true;
                        bore = r.q();
                        check(bore > 0. && bore < rad - e)?;
                    }
                    walls = SMOOTH;
                    check(!r.bad && rad > 0. && axis <= 2 && (3..=64).contains(&n))?;
                    // In-plane coordinates of the ring, then the centre along the axis.
                    let (u, v) = [(1, 2), (0, 2), (0, 1)][axis as usize];
                    let ring = profile(n, rad);
                    for k in 0..n {
                        xy[k] = [c[u] + ring[k][0], c[v] + ring[k][1]];
                        inner[k] = [c[u] + ring[k][0] * bore / rad, c[v] + ring[k][1] * bore / rad];
                    }
                    z = c[axis as usize];
                }
                if !hole && op != HULL {
                    inner = xy;
                }
                check(!r.bad && d > 0. && e >= 0.)?;
                add(pass, plate_vertices(n, e > 0., hole))?;
                if drawing(pass) {
                    let m = ctx.material as f32 + ctx.group as f32 * 10.;
                    emit_plate(m, &xy, &inner, hole, n, z, d, e, axis, walls, ctx);
                    if LEVEL {
                        level(n);
                    }
                }
            }
            CABLE => {
                let rad = r.q();
                let mut keys = [[0.; 3]; 4];
                for p in &mut keys {
                    for x in p.iter_mut() {
                        *x = r.q();
                    }
                    p[2] *= ctx.sign;
                }
                check(!r.bad && rad > 0.)?;
                add(pass, 32 * 10 * 6)?;
                if drawing(pass) {
                    emit_cable(ctx.material as f32 + ctx.group as f32 * 10., rad, keys, ctx);
                }
            }
            MIRROR | REPEAT | PART | TURN => {
                // MIRROR walks its body again with authored z negated.
                let arg = if op == MIRROR { 2 } else { r.raw() };
                let mut child = ctx;
                let mut step = [0.; 3];
                let mut copies = 1;
                match op {
                    MIRROR => copies = 2,
                    REPEAT => {
                        check((1..=MAX_REPEAT).contains(&arg))?;
                        copies = arg;
                        for x in &mut step {
                            *x = r.q();
                        }
                        step[2] *= ctx.sign;
                    }
                    TURN => check(LEVEL && arg > 0)?,
                    _ => check((arg as usize) < SLOTS)?,
                }
                let len = r.u16();
                let next = r.at + len;
                check(!r.bad && len > 0 && next <= end)?;
                let start = pass.vertices;
                if drawing(pass) && op == PART && BASE == 0 {
                    BASE = start;
                }
                for i in 0..copies {
                    for j in 0..3 {
                        child.offset[j] = ctx.offset[j] + step[j] * i as f32;
                    }
                    if op == MIRROR && i == 1 {
                        child.sign = -ctx.sign;
                    }
                    walk(bytes, r.at, next, depth + 1, child, pass)?;
                }
                if op == TURN {
                    let body = pass.vertices - start;
                    if drawing(pass) {
                        around(arg, body);
                    }
                    add(pass, body * (arg as usize - 1))?;
                }
                if drawing(pass) && op == PART {
                    normals(start, pass.vertices);
                    if arg != pass.config {
                        collapse(start, pass.vertices);
                    }
                }
                r.at = next;
            }
            _ => check(false)?,
        }
    }
    Ok(())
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
unsafe fn apply_warps(base: usize, config: u8, warps: &[Warp; MAX_TRANSFORMS], n: usize) {
    for w in warps.iter().take(n).filter(|w| w.config == config) {
        for i in 0..base {
            let p = &mut OUT[i];
            let t = (p[w.along as usize] - w.from) / (w.to - w.from);
            let r = t.clamp(0., 1.);
            if w.kind == 0 {
                p[w.axis as usize] += w.amount * r;
            } else {
                p[w.axis as usize] *= 1. + (w.amount - 1.) * r;
            }
        }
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

unsafe fn run(bytes: &[u8], config: usize, draw: bool) -> Result<Pass, ()> {
    let end = if CHECK { valid_header(bytes)? } else { bytes.len() - 1 };
    let mut pass = Pass {
        draw,
        config: config as u8,
        vertices: 0,
        operations: 0,
        transforms: 0,
        warps: [NO_WARP; MAX_TRANSFORMS],
    };
    walk(bytes, 8, end, 0, START, &mut pass)?;
    Ok(pass)
}

fn validate(bytes: &[u8]) -> Result<usize, ()> {
    // SAFETY: draw=false never touches the mutable globals.
    let count = unsafe { run(bytes, 0, false)? }.vertices;
    if count == 0 || (VERTICES != 0 && !cfg!(feature = "preview-api") && count != VERTICES) {
        return Err(());
    }
    Ok(count)
}

unsafe fn generate(bytes: &[u8], config: usize) -> usize {
    if config >= SLOTS || CHECK && validate(bytes).is_err() {
        return 0;
    }
    COUNT = 0;
    BASE = 0;
    PRIM = 0.;
    let Ok(pass) = run(bytes, config, true) else {
        return 0;
    };
    // The first PART opcode marks the end of the shared base. The stream used
    // by the compiler always emits base operations before owned parts.
    if BASE == 0 {
        BASE = COUNT;
    }
    apply_warps(BASE, config as u8, &pass.warps, pass.transforms);
    normals(0, BASE);
    for &(slot, start, end) in OMIT {
        if config == slot {
            collapse(start, end);
        }
    }
    COUNT
}

#[cfg(any(test, feature = "preview-api"))]
unsafe fn generate_with_omit(bytes: &[u8], config: usize, omit: &[(usize, usize, usize)]) -> usize {
    if config >= SLOTS || CHECK && validate(bytes).is_err() {
        return 0;
    }
    COUNT = 0;
    BASE = 0;
    PRIM = 0.;
    let Ok(pass) = run(bytes, config, true) else {
        return 0;
    };
    if BASE == 0 {
        BASE = COUNT;
    }
    apply_warps(BASE, config as u8, &pass.warps, pass.transforms);
    normals(0, BASE);
    for &(slot, start, end) in omit {
        if config == slot {
            if start >= end || end > COUNT {
                COUNT = 0;
                return 0;
            }
            collapse(start, end);
        }
    }
    COUNT
}
