const VERSION: u8 = 1;
const MAX_DEPTH: u8 = 8;
const MAX_REPEAT: u8 = 32;

const MAX_TRANSFORMS: usize = 32;
const PI: f32 = 3.14159265;

const END: u8 = 0;
const MATERIAL: u8 = 1;
const PLATE: u8 = 2;
const BLOCK: u8 = 3;
const TUBE: u8 = 4;
const CABLE: u8 = 5;
const TRANSFORM: u8 = 6;
const MIRROR: u8 = 7;
const REPEAT: u8 = 8;
const PART: u8 = 9;

const CAP: usize = if VERTICES == 0 {
    MAX_VERTICES
} else {
    VERTICES
};
static mut OUT: [[f32; 7]; CAP] = [[0.; 7]; CAP];
static mut COUNT: usize = 0;
static mut BASE: usize = 0;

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
    mirror: u8,
    offset: [f32; 3],
}

// Both passes follow the same instruction stream. Only the second may write.
struct Pass {
    draw: bool,
    config: u8,
    warps: [Warp; MAX_TRANSFORMS],
    vertices: usize,
    operations: usize,
    transforms: usize,
}

struct Stream<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Stream<'a> {
    fn new(bytes: &'a [u8], at: usize) -> Self {
        Self { bytes, at }
    }
    fn raw(&mut self, end: usize) -> Result<u8, ()> {
        if self.at >= end {
            return Err(());
        }
        let b = self.bytes[self.at];
        self.at += 1;
        Ok(b)
    }
    fn u16(&mut self, end: usize) -> Result<usize, ()> {
        let a = self.raw(end)? as usize;
        let b = self.raw(end)? as usize;
        Ok(a | b << 8)
    }
    fn var(&mut self, end: usize) -> Result<i32, ()> {
        let mut x = 0u32;
        for shift in (0..35).step_by(7) {
            let b = self.raw(end)?;
            if shift == 28 && b > 15 {
                return Err(());
            }
            x |= ((b & 127) as u32) << shift;
            if b & 128 == 0 {
                let sign = -((x & 1) as i32);
                return Ok((x >> 1) as i32 ^ sign);
            }
        }
        Err(())
    }
    fn q(&mut self, end: usize) -> Result<f32, ()> {
        let n = self.var(end)?;
        if !(-800000..=800000).contains(&n) {
            return Err(());
        }
        Ok(n as f32 * 0.00001)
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

fn add(counts: &mut Pass, vertices: usize) -> Result<(), ()> {
    counts.vertices = counts.vertices.checked_add(vertices).ok_or(())?;
    if counts.vertices > CAP {
        return Err(());
    }

    Ok(())
}

fn plate_vertices(n: usize, bevel: bool) -> usize {
    n * 6 + if bevel { n * 12 } else { 0 } + (n - 2) * 6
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

unsafe fn push(m: f32, a: [f32; 3], n: [f32; 3]) {
    let i = COUNT;
    OUT[i] = [a[0], a[1], a[2], n[0], n[1], n[2], m];
    COUNT += 1;
}
unsafe fn tri(m: f32, a: [f32; 3], b: [f32; 3], c: [f32; 3]) {
    let n = unit3([
        (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
        (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ]);
    push(m, a, n);
    push(m, b, n);
    push(m, c, n);
}
unsafe fn quad(m: f32, a: [f32; 3], b: [f32; 3], c: [f32; 3], d: [f32; 3], mirror: bool) {
    if mirror {
        tri(m, a, c, b);
        tri(m, a, d, c);
    } else {
        tri(m, a, b, c);
        tri(m, a, c, d);
    }
}
unsafe fn bridge(m: f32, a: &[[f32; 3]; 64], b: &[[f32; 3]; 64], n: usize, mirror: bool) {
    for i in 0..n {
        let j = (i + 1) % n;
        quad(m, a[i], a[j], b[j], b[i], mirror);
    }
}

fn transform_point(mut p: [f32; 3], ctx: Ctx) -> [f32; 3] {
    for i in 0..3 {
        p[i] += ctx.offset[i];
        if ctx.mirror & (1 << i) != 0 {
            p[i] = -p[i];
        }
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

unsafe fn emit_plate(m: f32, z: f32, d: f32, e: f32, xy: &[f32], ctx: Ctx) {
    let n = xy.len() / 2;
    let mut p = [[0.; 2]; 64];
    for i in 0..n {
        p[i] = [xy[2 * i], xy[2 * i + 1]];
    }
    let mut a = [[0.; 3]; 64];
    let mut b = [[0.; 3]; 64];
    for i in 0..n {
        a[i] = transform_point([p[i][0], p[i][1], z - d / 2. + e], ctx);
        b[i] = transform_point([p[i][0], p[i][1], z + d / 2. - e], ctx);
    }
    bridge(m, &a, &b, n, ctx.mirror.count_ones() % 2 != 0);
    if e > 0. {
        for sign in [-1., 1.] {
            let mut cap = [[0.; 3]; 64];
            for i in 0..n {
                let j = (i + 1) % n;
                let k = (i + n - 1) % n;
                let u = unit2(p[j][0] - p[i][0], p[j][1] - p[i][1]);
                let v = unit2(p[i][0] - p[k][0], p[i][1] - p[k][1]);
                let f = e / (0.35f32.max(1. + u[0] * v[0] + u[1] * v[1]));
                cap[i] = transform_point(
                    [
                        p[i][0] - (u[1] + v[1]) * f,
                        p[i][1] + (u[0] + v[0]) * f,
                        z + sign * d / 2.,
                    ],
                    ctx,
                );
            }
            bridge(
                m,
                if sign < 0. { &a } else { &b },
                &cap,
                n,
                ctx.mirror.count_ones() % 2 != 0,
            );
            for i in 2..n {
                if ctx.mirror.count_ones() % 2 != 0 {
                    tri(m, cap[0], cap[i], cap[i - 1]);
                } else {
                    tri(m, cap[0], cap[i - 1], cap[i]);
                }
            }
        }
    } else {
        for sign in [-1., 1.] {
            let cap = if sign < 0. { &a } else { &b };
            for i in 2..n {
                if ctx.mirror.count_ones() % 2 != 0 {
                    tri(m, cap[0], cap[i], cap[i - 1]);
                } else {
                    tri(m, cap[0], cap[i - 1], cap[i]);
                }
            }
        }
    }
}

unsafe fn emit_block(m: f32, x: f32, y: f32, z: f32, w: f32, h: f32, d: f32, e: f32, ctx: Ctx) {
    let a = x - w / 2.;
    let b = x + w / 2.;
    let i = y - h / 2.;
    let j = y + h / 2.;
    emit_plate(m, z, d, e, &[a, i, b, i, b, j, a, j], ctx);
}
unsafe fn emit_tube(
    m: f32,
    x: f32,
    y: f32,
    z: f32,
    r: f32,
    len: f32,
    axis: u8,
    n: usize,
    ctx: Ctx,
) {
    let points = profile(n, r);
    let mut a = [[0.; 3]; 64];
    let mut b = [[0.; 3]; 64];
    for i in 0..n {
        let make = |h: f32| {
            if axis == 2 {
                [x + points[i][0], y + points[i][1], z + h]
            } else if axis == 1 {
                [x + points[i][0], y + h, z + points[i][1]]
            } else {
                [x + h, y + points[i][0], z + points[i][1]]
            }
        };
        a[i] = transform_point(make(-len / 2.), ctx);
        b[i] = transform_point(make(len / 2.), ctx);
    }
    bridge(m, &a, &b, n, ctx.mirror.count_ones() % 2 != 0);
    for cap in [&a, &b] {
        for i in 2..n {
            if ctx.mirror.count_ones() % 2 != 0 {
                tri(m, cap[0], cap[i], cap[i - 1]);
            } else {
                tri(m, cap[0], cap[i - 1], cap[i]);
            }
        }
    }
}
unsafe fn emit_cable(m: f32, radius: f32, keys: [[f32; 3]; 4], ctx: Ctx) {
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
            bridge(
                if j % 3 == 0 && m == 3. { 0. } else { m },
                &last,
                &next,
                10,
                ctx.mirror.count_ones() % 2 != 0,
            );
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
    if depth > bytes[5] {
        return Err(());
    }
    let mut r = Stream::new(bytes, start);
    while r.at < end {
        pass.operations += 1;
        if pass.operations > 65535 {
            return Err(());
        }
        let op = r.raw(end)?;
        match op {
            MATERIAL => {
                ctx.material = r.raw(end)?;
                ctx.group = r.raw(end)?;
                if ctx.material > 8 || ctx.group > 3 {
                    return Err(());
                }
            }
            TRANSFORM => {
                let w = Warp {
                    config: r.raw(end)?,
                    kind: r.raw(end)?,
                    axis: r.raw(end)?,
                    along: r.raw(end)?,
                    from: r.q(end)?,
                    to: r.q(end)?,
                    amount: r.q(end)?,
                };
                if pass.transforms >= MAX_TRANSFORMS
                    || depth != 0
                    || w.config as usize >= SLOTS
                    || w.kind > 1
                    || w.axis > 2
                    || w.along > 2
                    || w.from == w.to
                {
                    return Err(());
                }
                pass.warps[pass.transforms] = w;
                pass.transforms += 1;
            }
            PLATE => {
                let n = r.raw(end)? as usize;
                let z = r.q(end)?;
                let d = r.q(end)?;
                let e = r.q(end)?;
                if !(3..=64).contains(&n) || d <= 0. || e < 0. {
                    return Err(());
                }
                let mut xy = [0.; 128];
                for i in 0..n * 2 {
                    xy[i] = r.q(end)?;
                }

                add(pass, plate_vertices(n, e > 0.))?;
                if pass.draw {
                    emit_plate(
                        ctx.material as f32 + ctx.group as f32 * 10.,
                        z,
                        d,
                        e,
                        &xy[..n * 2],
                        ctx,
                    );
                }
            }
            BLOCK => {
                let x = r.q(end)?;
                let y = r.q(end)?;
                let z = r.q(end)?;
                let w = r.q(end)?;
                let h = r.q(end)?;
                let d = r.q(end)?;
                let e = r.q(end)?;
                if w <= 0. || h <= 0. || d <= 0. || e < 0. {
                    return Err(());
                }
                add(pass, plate_vertices(4, e > 0.))?;
                if pass.draw {
                    emit_block(
                        ctx.material as f32 + ctx.group as f32 * 10.,
                        x,
                        y,
                        z,
                        w,
                        h,
                        d,
                        e,
                        ctx,
                    );
                }
            }
            TUBE => {
                let x = r.q(end)?;
                let y = r.q(end)?;
                let z = r.q(end)?;
                let rad = r.q(end)?;
                let len = r.q(end)?;
                let axis = r.raw(end)?;
                let n = r.raw(end)? as usize;
                if rad <= 0. || len <= 0. || axis > 2 || !(3..=64).contains(&n) {
                    return Err(());
                }
                add(pass, 12 * n - 12)?;
                if pass.draw {
                    emit_tube(
                        ctx.material as f32 + ctx.group as f32 * 10.,
                        x,
                        y,
                        z,
                        rad,
                        len,
                        axis,
                        n,
                        ctx,
                    );
                }
            }
            CABLE => {
                let rad = r.q(end)?;
                let mut keys = [[0.; 3]; 4];
                for p in &mut keys {
                    for x in p {
                        *x = r.q(end)?;
                    }
                }
                if rad <= 0. {
                    return Err(());
                }
                add(pass, 32 * 10 * 6)?;
                if pass.draw {
                    emit_cable(ctx.material as f32 + ctx.group as f32 * 10., rad, keys, ctx);
                }
            }
            MIRROR | REPEAT | PART => {
                let arg = r.raw(end)?;
                let mut child = ctx;
                let mut step = [0.; 3];
                let mut copies = 1;
                match op {
                    MIRROR if arg <= 2 => child.mirror ^= 1 << arg,
                    REPEAT if (1..=MAX_REPEAT).contains(&arg) => {
                        copies = arg;
                        for x in &mut step {
                            *x = r.q(end)?;
                        }
                    }
                    PART if (arg as usize) < SLOTS => {}
                    _ => return Err(()),
                }
                let len = r.u16(end)?;
                let next = r.at + len;
                if len == 0 || next > end {
                    return Err(());
                }
                let start = pass.vertices;
                if pass.draw && op == PART && BASE == 0 {
                    BASE = start;
                }
                for i in 0..copies {
                    for j in 0..3 {
                        child.offset[j] = ctx.offset[j] + step[j] * i as f32;
                    }
                    walk(bytes, r.at, next, depth + 1, child, pass)?;
                }
                if pass.draw && op == PART && arg != pass.config {
                    collapse(start, pass.vertices);
                }
                r.at = next;
            }
            END => return Err(()),
            _ => return Err(()),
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
unsafe fn normals(base: usize) {
    for i in (0..base).step_by(3) {
        let a = OUT[i];
        let b = OUT[i + 1];
        let c = OUT[i + 2];
        let n = unit3([
            (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
            (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
        ]);
        for j in 0..3 {
            OUT[i + j][3] = n[0];
            OUT[i + j][4] = n[1];
            OUT[i + j][5] = n[2];
        }
    }
}

unsafe fn run(bytes: &[u8], config: usize, draw: bool) -> Result<Pass, ()> {
    let end = valid_header(bytes)?;
    let mut pass = Pass {
        draw,
        config: config as u8,
        vertices: 0,
        operations: 0,
        transforms: 0,
        warps: [Warp {
            config: 0,
            kind: 0,
            axis: 0,
            along: 0,
            from: 0.,
            to: 1.,
            amount: 0.,
        }; MAX_TRANSFORMS],
    };
    let ctx = Ctx {
        material: 0,
        group: 0,
        mirror: 0,
        offset: [0.; 3],
    };
    walk(bytes, 8, end, 0, ctx, &mut pass)?;
    Ok(pass)
}

fn validate(bytes: &[u8]) -> Result<usize, ()> {
    // SAFETY: draw=false never touches the mutable globals.
    let count = unsafe { run(bytes, 0, false)? }.vertices;
    if count == 0 || (VERTICES != 0 && count != VERTICES) {
        return Err(());
    }
    Ok(count)
}

unsafe fn generate(bytes: &[u8], config: usize) -> usize {
    if config >= SLOTS || validate(bytes).is_err() {
        return 0;
    }
    COUNT = 0;
    BASE = 0;
    let Ok(pass) = run(bytes, config, true) else {
        return 0;
    };
    // The first PART opcode marks the end of the shared base. The stream used
    // by the compiler always emits base operations before owned parts.
    if BASE == 0 {
        BASE = COUNT;
    }
    apply_warps(BASE, config as u8, &pass.warps, pass.transforms);
    normals(BASE);
    for &(slot, start, end) in OMIT {
        if config == slot {
            collapse(start, end);
        }
    }
    COUNT
}
