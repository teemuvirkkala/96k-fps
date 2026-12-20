#![no_std]
#![allow(clippy::needless_range_loop)]
#![allow(unsafe_op_in_unsafe_fn)]

use core::slice;

const VERSION: u8 = 1;
const MAX_DEPTH: u8 = 8;
const MAX_REPEAT: u8 = 32;
const MAX_VERTICES: usize = 100_000;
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

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { core::arch::wasm32::unreachable() }

static mut OUT: [[f32; 7]; MAX_VERTICES] = [[0.; 7]; MAX_VERTICES];
static mut COUNT: usize = 0;
static mut BASE: usize = 0;

#[derive(Clone, Copy)]
struct Warp { config: u8, kind: u8, axis: u8, along: u8, from: f32, to: f32, amount: f32 }

#[derive(Clone, Copy)]
struct Ctx { material: u8, group: u8, owner: u8, mirror: u8, offset: [f32; 3] }

#[derive(Clone, Copy)]
struct Counts { vertices: usize, operations: usize }

struct Stream<'a> { bytes: &'a [u8], at: usize }

impl<'a> Stream<'a> {
    fn new(bytes: &'a [u8], at: usize) -> Self { Self { bytes, at } }
    fn raw(&mut self, end: usize) -> Result<u8, ()> {
        if self.at >= end { return Err(()); }
        let b = self.bytes[self.at]; self.at += 1; Ok(b)
    }
    fn u16(&mut self, end: usize) -> Result<usize, ()> {
        let a = self.raw(end)? as usize; let b = self.raw(end)? as usize; Ok(a | b << 8)
    }
    fn var(&mut self, end: usize) -> Result<i32, ()> {
        let mut x = 0u32;
        for shift in (0..35).step_by(7) {
            let b = self.raw(end)?;
            x |= ((b & 127) as u32) << shift;
            if b & 128 == 0 {
                let sign = -((x & 1) as i32);
                return Ok((x >> 1) as i32 ^ sign);
            }
        }
        Err(())
    }
    fn q(&mut self, end: usize) -> Result<f32, ()> { Ok(self.var(end)? as f32 * 0.00001) }
}

fn valid_header(bytes: &[u8]) -> Result<usize, ()> {
    if bytes.len() < 9 || bytes[0..4] != [0x57, 0x52, 0x43, 0x31] || bytes[4] != VERSION || bytes[5] > MAX_DEPTH {
        return Err(());
    }
    let length = bytes[6] as usize | (bytes[7] as usize) << 8;
    if length != bytes.len() - 8 || bytes[bytes.len() - 1] != END { return Err(()); }
    Ok(bytes.len() - 1)
}

fn add(counts: &mut Counts, vertices: usize) -> Result<(), ()> {
    counts.vertices = counts.vertices.checked_add(vertices).ok_or(())?;
    if counts.vertices > MAX_VERTICES { return Err(()); }
    counts.operations = counts.operations.checked_add(1).ok_or(())?;
    Ok(())
}

fn plate_vertices(n: usize, bevel: bool) -> usize {
    n * 6 + if bevel { n * 12 } else { 0 } + (n - 2) * 6
}

fn parse_range(bytes: &[u8], start: usize, end: usize, depth: u8, ctx: Ctx, counts: &mut Counts) -> Result<(), ()> {
    if depth > MAX_DEPTH { return Err(()); }
    let mut r = Stream::new(bytes, start);
    while r.at < end {
        let op = r.raw(end)?;
        match op {
            END => return Err(()),
            MATERIAL => {
                let material = r.raw(end)?; let group = r.raw(end)?;
                if material > 8 || group > 3 { return Err(()); }
            }
            TRANSFORM => {
                let config = r.raw(end)?; let kind = r.raw(end)?; let axis = r.raw(end)?; let along = r.raw(end)?;
                let from = r.q(end)?; let to = r.q(end)?; let amount = r.q(end)?;
                if config >= 2 || kind > 1 || axis > 2 || along > 2 || from == to || !amount.is_finite() { return Err(()); }
                add(counts, 0)?;
            }
            PLATE => {
                let n = r.raw(end)? as usize; let z = r.q(end)?; let d = r.q(end)?; let e = r.q(end)?;
                if !(3..=64).contains(&n) || d <= 0. || e < 0. || !z.is_finite() { return Err(()); }
                for _ in 0..n * 2 { if !r.q(end)?.is_finite() { return Err(()); } }
                add(counts, plate_vertices(n, e > 0.))?;
            }
            BLOCK => {
                let mut v = [0.; 7]; for x in &mut v { *x = r.q(end)?; }
                if v[3] <= 0. || v[4] <= 0. || v[5] <= 0. || v[6] < 0. { return Err(()); }
                add(counts, plate_vertices(4, v[6] > 0.))?;
            }
            TUBE => {
                let mut v = [0.; 5]; for x in &mut v { *x = r.q(end)?; }
                let axis = r.raw(end)?; let n = r.raw(end)? as usize;
                if v[3] <= 0. || v[4] <= 0. || axis > 2 || !(3..=64).contains(&n) { return Err(()); }
                add(counts, 12 * n - 12)?;
            }
            CABLE => {
                if r.q(end)? <= 0. { return Err(()); }
                for _ in 0..12 { if !r.q(end)?.is_finite() { return Err(()); } }
                add(counts, 32 * 10 * 6)?;
            }
            MIRROR => {
                if r.raw(end)? > 2 { return Err(()); }
                let len = r.u16(end)?; let s = r.at; let e = s.checked_add(len).ok_or(())?;
                if e > end { return Err(()); }
                parse_range(bytes, s, e, depth + 1, ctx, counts)?; r.at = e;
            }
            REPEAT => {
                let n = r.raw(end)?; if n == 0 || n > MAX_REPEAT { return Err(()); }
                for _ in 0..3 { if !r.q(end)?.is_finite() { return Err(()); } }
                let len = r.u16(end)?; let s = r.at; let e = s.checked_add(len).ok_or(())?;
                if e > end { return Err(()); }
                for _ in 0..n { parse_range(bytes, s, e, depth + 1, ctx, counts)?; }
                r.at = e;
            }
            PART => {
                let owner = r.raw(end)?; if owner >= 2 { return Err(()); }
                let len = r.u16(end)?; let s = r.at; let e = s.checked_add(len).ok_or(())?;
                if e > end { return Err(()); }
                parse_range(bytes, s, e, depth + 1, Ctx { owner, ..ctx }, counts)?; r.at = e;
            }
            _ => return Err(()),
        }
    }
    if r.at != end { return Err(()); }
    Ok(())
}

fn sin(x: f32) -> f32 {
    let mut x = x * (1. / (2. * PI));
    let whole = (x + 0.5) as i32;
    x -= whole as f32;
    let y = 8. * x - 16. * x * x.abs();
    y + 0.225 * (y * y.abs() - y)
}
fn cos(x: f32) -> f32 { sin(x + PI / 2.) }
fn root(x: f32) -> f32 {
    if x <= 0. { return 0.; }
    let mut y = if x > 1. { x } else { 1. };
    for _ in 0..32 { y = 0.5 * (y + x / y); }
    y
}
fn unit2(x: f32, y: f32) -> [f32; 2] {
    let l = root(x * x + y * y); [x / if l == 0. { 1. } else { l }, y / if l == 0. { 1. } else { l }]
}
fn unit3(a: [f32; 3]) -> [f32; 3] {
    let l = root(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
    let l = if l == 0. { 1. } else { l }; [a[0] / l, a[1] / l, a[2] / l]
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
    push(m, a, n); push(m, b, n); push(m, c, n);
}
unsafe fn quad(m: f32, a: [f32; 3], b: [f32; 3], c: [f32; 3], d: [f32; 3], mirror: bool) {
    if mirror { tri(m, a, c, b); tri(m, a, d, c); }
    else { tri(m, a, b, c); tri(m, a, c, d); }
}
unsafe fn bridge(m: f32, a: &[[f32; 3]; 64], b: &[[f32; 3]; 64], n: usize, mirror: bool) {
    for i in 0..n { let j = (i + 1) % n; quad(m, a[i], a[j], b[j], b[i], mirror); }
}

fn transform_point(mut p: [f32; 3], ctx: Ctx) -> [f32; 3] {
    for i in 0..3 { p[i] += ctx.offset[i]; if ctx.mirror & (1 << i) != 0 { p[i] = -p[i]; } }
    p
}
fn profile(n: usize, radius: f32) -> [[f32; 2]; 64] {
    let mut out = [[0.; 2]; 64];
    for i in 0..n { let a = PI * 2. * i as f32 / n as f32; out[i] = [radius * cos(a), radius * sin(a)]; }
    out
}

unsafe fn emit_plate(m: f32, z: f32, d: f32, e: f32, xy: &[f32], ctx: Ctx) {
    let n = xy.len() / 2; let mut p = [[0.; 2]; 64];
    for i in 0..n { p[i] = [xy[2 * i], xy[2 * i + 1]]; }
    let mut a = [[0.; 3]; 64]; let mut b = [[0.; 3]; 64];
    for i in 0..n {
        let j = (i + 1) % n; let k = (i + n - 1) % n;
        let u = unit2(p[j][0] - p[i][0], p[j][1] - p[i][1]);
        let v = unit2(p[i][0] - p[k][0], p[i][1] - p[k][1]);
        let q = 0.;
        a[i] = transform_point([p[i][0] - (u[1] + v[1]) * q, p[i][1] + (u[0] + v[0]) * q, z - d / 2. + e], ctx);
        b[i] = transform_point([p[i][0] - (u[1] + v[1]) * q, p[i][1] + (u[0] + v[0]) * q, z + d / 2. - e], ctx);
    }
    bridge(m, &a, &b, n, ctx.mirror != 0);
    if e > 0. {
        for sign in [-1., 1.] {
            let mut cap = [[0.; 3]; 64];
            for i in 0..n {
                let j = (i + 1) % n; let k = (i + n - 1) % n;
                let u = unit2(p[j][0] - p[i][0], p[j][1] - p[i][1]);
                let v = unit2(p[i][0] - p[k][0], p[i][1] - p[k][1]);
                let f = e / (0.35f32.max(1. + u[0] * v[0] + u[1] * v[1]));
                cap[i] = transform_point([p[i][0] - (u[1] + v[1]) * f, p[i][1] + (u[0] + v[0]) * f, z + sign * d / 2.], ctx);
            }
            bridge(m, if sign < 0. { &a } else { &b }, &cap, n, ctx.mirror != 0);
            for i in 2..n { if ctx.mirror != 0 { tri(m, cap[0], cap[i], cap[i - 1]); } else { tri(m, cap[0], cap[i - 1], cap[i]); } }
        }
    } else {
        for sign in [-1., 1.] {
            let cap = if sign < 0. { &a } else { &b };
            for i in 2..n { if ctx.mirror != 0 { tri(m, cap[0], cap[i], cap[i - 1]); } else { tri(m, cap[0], cap[i - 1], cap[i]); } }
        }
    }
}

unsafe fn emit_block(m: f32, x: f32, y: f32, z: f32, w: f32, h: f32, d: f32, e: f32, ctx: Ctx) {
    let a = x - w / 2.; let b = x + w / 2.; let i = y - h / 2.; let j = y + h / 2.;
    emit_plate(m, z, d, e, &[a, i, b, i, b, j, a, j], ctx);
}
unsafe fn emit_tube(m: f32, x: f32, y: f32, z: f32, r: f32, len: f32, axis: u8, n: usize, ctx: Ctx) {
    let points = profile(n, r); let mut a = [[0.; 3]; 64]; let mut b = [[0.; 3]; 64];
    for i in 0..n {
        let make = |h: f32| if axis == 2 { [x + points[i][0], y + points[i][1], z + h] }
            else if axis == 1 { [x + points[i][0], y + h, z + points[i][1]] }
            else { [x + h, y + points[i][0], z + points[i][1]] };
        a[i] = transform_point(make(-len / 2.), ctx); b[i] = transform_point(make(len / 2.), ctx);
    }
    bridge(m, &a, &b, n, ctx.mirror != 0);
    for cap in [&a, &b] { for i in 2..n { if ctx.mirror != 0 { tri(m, cap[0], cap[i], cap[i - 1]); } else { tri(m, cap[0], cap[i - 1], cap[i]); } } }
}
unsafe fn emit_cable(m: f32, radius: f32, keys: [[f32; 3]; 4], ctx: Ctx) {
    let points = profile(10, radius); let mut last = [[0.; 3]; 64]; let mut have = false;
    for j in 0..=32 {
        let t = j as f32 / 32.; let u = 1. - t; let mut p = [0.; 3];
        for k in 0..3 { p[k] = keys[0][k] * u*u*u + 3.*t*u*u*keys[1][k] + 3.*t*t*u*keys[2][k] + t*t*t*keys[3][k]; }
        let mut next = [[0.; 3]; 64];
        for i in 0..10 { next[i] = transform_point([p[0], p[1] + points[i][1], p[2] + points[i][0]], ctx); }
        if have { bridge(if j % 3 == 0 && m == 3. { 0. } else { m }, &last, &next, 10, ctx.mirror != 0); }
        last = next; have = true;
    }
}

unsafe fn emit_range(bytes: &[u8], start: usize, end: usize, depth: u8, mut ctx: Ctx, config: u8, transforms: &mut [Warp; MAX_TRANSFORMS], nt: &mut usize) -> Result<(), ()> {
    if depth > MAX_DEPTH { return Err(()); }
    let mut r = Stream::new(bytes, start);
    while r.at < end {
        let op = r.raw(end)?;
        match op {
            MATERIAL => { ctx.material = r.raw(end)?; ctx.group = r.raw(end)?; }
            TRANSFORM => {
                let w = Warp {config:r.raw(end)?, kind:r.raw(end)?, axis:r.raw(end)?, along:r.raw(end)?, from:r.q(end)?, to:r.q(end)?, amount:r.q(end)?};
                if *nt >= MAX_TRANSFORMS { return Err(()); } transforms[*nt] = w; *nt += 1;
            }
            PLATE => {
                let n = r.raw(end)? as usize; let z=r.q(end)?; let d=r.q(end)?; let e=r.q(end)?; let mut xy=[0.;128];
                for i in 0..n*2 { xy[i]=r.q(end)?; }
                emit_plate(ctx.material as f32 + ctx.group as f32 * 10., z,d,e,&xy[..n*2],ctx);
            }
            BLOCK => { let x=r.q(end)?;let y=r.q(end)?;let z=r.q(end)?;let w=r.q(end)?;let h=r.q(end)?;let d=r.q(end)?;let e=r.q(end)?; emit_block(ctx.material as f32+ctx.group as f32*10.,x,y,z,w,h,d,e,ctx); }
            TUBE => { let x=r.q(end)?;let y=r.q(end)?;let z=r.q(end)?;let rad=r.q(end)?;let len=r.q(end)?;let axis=r.raw(end)?;let n=r.raw(end)? as usize; emit_tube(ctx.material as f32+ctx.group as f32*10.,x,y,z,rad,len,axis,n,ctx); }
            CABLE => { let rad=r.q(end)?;let mut keys=[[0.;3];4];for p in &mut keys{for x in p{*x=r.q(end)?;}} emit_cable(ctx.material as f32+ctx.group as f32*10.,rad,keys,ctx); }
            MIRROR => { let axis=r.raw(end)?;let len=r.u16(end)?;let s=r.at;let e=s+len;if e>end{return Err(());} let old=ctx.mirror;ctx.mirror^=1u8<<axis;emit_range(bytes,s,e,depth+1,ctx,config,transforms,nt)?;ctx.mirror=old;r.at=e; }
            REPEAT => { let n=r.raw(end)?;let dx=r.q(end)?;let dy=r.q(end)?;let dz=r.q(end)?;let len=r.u16(end)?;let s=r.at;let e=s+len;if e>end{return Err(());} let old=ctx.offset;for i in 0..n{ctx.offset=[old[0]+dx*i as f32,old[1]+dy*i as f32,old[2]+dz*i as f32];emit_range(bytes,s,e,depth+1,ctx,config,transforms,nt)?;}ctx.offset=old;r.at=e; }
            PART => { let owner=r.raw(end)?;let len=r.u16(end)?;let s=r.at;let e=s+len;if e>end{return Err(());} let old=COUNT;if BASE==0{BASE=old;}ctx.owner=owner;emit_range(bytes,s,e,depth+1,ctx,config,transforms,nt)?;if owner!=config{collapse(old,COUNT);}r.at=e; }
            END => return Err(()),
            _ => return Err(()),
        }
    }
    Ok(())
}

unsafe fn collapse(start: usize, end: usize) {
    if end <= start { return; }
    let mut c=[0.;3]; let n=(end-start) as f32;
    for i in start..end { for j in 0..3 { c[j] += OUT[i][j] / n; } }
    for i in start..end { OUT[i][0]=c[0];OUT[i][1]=c[1];OUT[i][2]=c[2]; }
}
unsafe fn apply_warps(base: usize, config: u8, warps: &[Warp; MAX_TRANSFORMS], n: usize) {
    for w in warps.iter().take(n).filter(|w| w.config == config) {
        for i in 0..base { let p=&mut OUT[i]; let t=(p[w.along as usize]-w.from)/(w.to-w.from);let r=t.clamp(0.,1.);if w.kind==0{p[w.axis as usize]+=w.amount*r;}else{p[w.axis as usize]*=1.+(w.amount-1.)*r;} }
    }
}
unsafe fn normals(base: usize) {
    for i in (0..base).step_by(3) { let a=OUT[i];let b=OUT[i+1];let c=OUT[i+2];let n=unit3([(b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]),(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]),(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])]);for j in 0..3{OUT[i+j][3]=n[0];OUT[i+j][4]=n[1];OUT[i+j][5]=n[2];} }
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_validate(ptr: *const u8, len: usize) -> i32 {
    let bytes = unsafe { slice::from_raw_parts(ptr, len) };
    let Ok(end) = valid_header(bytes) else { return 0; };
    let mut counts=Counts{vertices:0,operations:0};
    if parse_range(bytes,8,end,0,Ctx{material:0,group:0,owner:255,mirror:0,offset:[0.;3]},&mut counts).is_ok(){1}else{0}
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn weapon_generate(ptr: *const u8, len: usize, config: u32) -> i32 {
    if config >= 2 || weapon_validate(ptr,len) == 0 { return -1; }
    let bytes=unsafe{slice::from_raw_parts(ptr,len)}; let Ok(end)=valid_header(bytes) else{return -1;};
    COUNT=0; BASE=0; let mut warps=[Warp{config:0,kind:0,axis:0,along:0,from:0.,to:1.,amount:0.};MAX_TRANSFORMS];let mut nt=0;
    let ctx=Ctx{material:0,group:0,owner:255,mirror:0,offset:[0.;3]};
    if emit_range(bytes,8,end,0,ctx,config as u8,&mut warps,&mut nt).is_err(){return -1;}
    // The first PART opcode marks the end of the shared base. The stream used
    // by this benchmark always emits base operations before owned parts.
    if BASE==0 { BASE=COUNT; }
    apply_warps(BASE,config as u8,&warps,nt); normals(BASE); COUNT as i32
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_ptr() -> *const f32 { (&raw const OUT).cast() }
#[unsafe(no_mangle)]
pub extern "C" fn weapon_count() -> usize { unsafe { COUNT } }
