//! Deterministic game generator. The wasm instance is single-threaded and has
//! no imports, so calls from JavaScript cannot re-enter an export.
#![cfg_attr(not(test), no_std)]
#![allow(non_snake_case)]

#[cfg(not(test))]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

// core has no stable floor or sqrt for f32. LLVM turns these libm calls into
// the f32.floor and f32.sqrt instructions, so the module still imports nothing.
unsafe extern "C" {
    safe fn floorf(x: f32) -> f32;
    safe fn sqrtf(x: f32) -> f32;
}

mod audio;
mod gameplay;
mod encode;
mod weapon_mesh;
mod geometry;
#[allow(dead_code)]
mod layout {
    include!(concat!(env!("OUT_DIR"), "/layout.rs"));
}
mod lighting;
// Light coverage and probes for room graphs (#154); runtime tests use it.
mod lights;
mod materials;
mod math;
mod movement;
mod recipe;
mod simd;
mod structure;
mod world;
#[cfg(feature = "preview-api")]
mod preview;
#[cfg(feature = "bench")]
mod bench;

use geometry::*;
use layout::*;
use lighting::*;
use materials::*;
use math::*;
use movement::*;
use world::*;

fn material_end(mut pc: usize) -> usize {
    while MATERIALS[pc] != END {
        pc += PARAM_COUNT[MATERIALS[pc] as usize] as usize + 1;
    }
    pc
}

// The program of logical layer m in MATERIALS, END included. Layers 8 and 9
// reuse the wall program (layer 1); layer 6 has none.
fn material_program(m: usize) -> &'static [u8] {
    let mut p = 0;
    for k in [0, 1, 2, 3, 4, 5, 7] {
        let end = material_end(p);
        if k == m || (k == 1 && m >= 8) {
            return &MATERIALS[p..=end];
        }
        p = end + 1;
    }
    &[END]
}

impl Materials {
    // Runs layer m's program. The three wall layers share their NOISE
    // planes, from the first (8) to the last (1).
    fn layer(&mut self, m: usize) {
        self.memo_on = m >= 8 || m == 1;
        if m == 8 {
            self.memo = [None; MEMO_SLOTS];
        }
        self.run(m, material_program(m));
        self.memo_on = false;
    }

    // Every populated layer, then the detail tile. The wall program runs for
    // two tall plates (8) and one full plate (9) before the panels (1).
    // Layer 6 (hazard stripes until 0.3.20-alpha) stays empty.
    fn generate(&mut self) {
        for m in [0, 8, 9, 1, 2, 3, 4, 5, 7] {
            self.layer(m);
        }
        self.make_detail();
    }
}

// Keep static storage zeroed so the linker can omit the large buffers.
// An initial value for even one field would put the whole struct in the file.
struct Door {
    lift: f32,
    opening: bool,
}

// The static level, up to six chain rooms with solid lintels and jambs, the
// terminal map and the remaining cargo targets. rooms.rs checks the total.
const SOLIDS: usize = 192;
const MAX_VERTICES: usize = 32768;

const PROFILE_POINTS: usize = 64;

struct Mesh {
    verts: [[f32; VERTEX_STRIDE]; MAX_VERTICES], // position, normal, UV, material layer
    targets: [(usize, usize); TARGETS], // triangle ranges for destructible objects
    nv: usize,
    pr: [Pt; PROFILE_POINTS],
    np: usize,
    mark: usize, // first vertex of the target a structural part is emitting
}

struct Collision {
    solid: [Solid; SOLIDS], // Z-up gameplay boxes, see src/movement.rs
    support: [Support; 8],  // walkable floors and slopes
    nsupport: usize,
    feet: [[f32; 6]; 32],  // contact footprints (low xyz, high xyz)
    contact: [Texel; CW * CH],
    nsolid: usize,
    nfeet: usize,
    lift: Solid,   // the lift slab at rest, for its solid and reach volumes
    moving: usize, // index of the slab's solid, SOLIDS while it is destroyed
}

struct Lighting {
    pl: [[f32; 6]; 48],
    npl: usize,
    probe: Grid, // the parts summed for the panels' live power (PTR_PROBES)
    parts: [Grid; BAKE_PARTS],
    prev: [Grid; BAKE_PARTS],
    on: [f32; BAKE_PARTS - 1], // each panel's live power over its steady output
    slots: [Slot; SLOTS],
    lamps: [Vec3; LIGHTS.len()], // each diffuser's glow (PTR_LAMPS)
    fill: Fill, // the terminal's bounce light (PTR_FILL)
}

struct Materials {
    ts: usize, // side of the maps below, 0 before init
    rows: usize, // rows of each plane: ts, or fewer for a band (encode.rs)
    top: usize, // the tile row that a band starts at, else 0
    slots: usize, // output layers reserved: NMAT, or 1 for generate_layer
    #[cfg(feature = "diagnostics")]
    height: Layers<f32>,
    albedo: Layers<Texel>,  // sRGB colour + gloss
    normals: Layers<Texel>, // normal x and y + metalness + emission
    reg: Layers<f32>,
    col: Layers<[f32; 3]>,
    // Per material, linear: average diffuse colour, average emitted light.
    mean: [[f32; 6]; NMAT],
    // NOISE planes kept for the next wall layer, by parameters, while
    // generate() runs the wall program three times (#167). Empty otherwise.
    memo: [Option<[u8; 3]>; MEMO_SLOTS],
    memo_on: bool,
    blocks: *mut u8, // encode_layer's output (PTR_BLOCKS)
    detail: [Texel; 256 * 256],
}

struct FrameOutput {
    values: [f32; FRAME_LEN],
    time: f32,
}

struct State {
    player: Player,
    door: Door,
    destroyed: u32, // one bit per mesh target
    broken: u32, // one bit per light, including vaporized fixtures
    mesh: Mesh,
    collision: Collision,
    lighting: Lighting,
    materials: Materials,
    frame: FrameOutput,
    boost_collected: bool,
    boost_time: f32,
    hp: [u32; TARGETS], // hit points left per mesh target
    // The viewport that places the muzzle (see aim_pose).
    aspect: f32,
    narrow: bool,
}

static mut STATE: State = State {
    player: Player {
        pos: [0.; 3],
        vz: 0.,
        airborne: false,
        yaw: 0.,
        pitch: 0.,
    },
    door: Door {
        lift: 0.,
        opening: false,
    },
    destroyed: 0,
    broken: 0,
    mesh: Mesh {
        verts: [[0.; VERTEX_STRIDE]; MAX_VERTICES],
        targets: [(0, 0); TARGETS],
        nv: 0,
        pr: [Pt {
            x: 0.,
            y: 0.,
            nx: 0.,
            ny: 0.,
            v: 0.,
            m: 0,
            start: false,
        }; PROFILE_POINTS],
        np: 0,
        mark: 0,
    },
    collision: Collision {
        solid: [[0.; 6]; SOLIDS],
        support: [[0.; 7]; 8],
        nsupport: 0,
        feet: [[0.; 6]; 32],
        contact: [[0; 4]; CW * CH],
        nsolid: 0,
        nfeet: 0,
        lift: [0.; 6],
        moving: 0,
    },
    lighting: Lighting {
        pl: [[0.; 6]; 48],
        npl: 0,
        probe: [[[[0.; 4]; 3 * GX]; GY]; GZ],
        parts: [[[[[0.; 4]; 3 * GX]; GY]; GZ]; BAKE_PARTS],
        prev: [[[[[0.; 4]; 3 * GX]; GY]; GZ]; BAKE_PARTS],
        on: [0.; BAKE_PARTS - 1],
        slots: [NO_LIGHT; SLOTS],
        lamps: [[0.; 3]; LIGHTS.len()],
        fill: [[[[0.; 4]; FILL_COLS]; FILL_ROWS]; FILL_LEVELS.len()],
    },
    materials: Materials {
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
    },
    frame: FrameOutput {
        values: [0.; FRAME_LEN],
        time: 0.,
    },
    boost_collected: false,
    boost_time: 0.,
    hp: [0; TARGETS],
    aspect: 0.,
    narrow: false,
};

const DOOR_HP: u32 = 300;

/// Hit points and armor rating of a fresh target: doors take 300, cargo and
/// light fixtures 100. Only the fixed door's armor comes from level data.
fn durability(id: usize) -> (u32, u32) {
    if id == FIXED_DOOR {
        (DOOR_HP, BREACH_ARMOR)
    } else if id == LIFT {
        (DOOR_HP, 2)
    } else {
        (100, 2)
    }
}

static mut WEAPON: gameplay::Weapon = gameplay::Weapon::new();

// Reusable projectiles are bounded so rapid input cannot grow Wasm memory.
// At capacity, a newly accepted shot is dropped after its weapon cost is paid.
const PROJECTILE_CAPACITY: usize = 32;
// Each bolt keeps the profile of the shot that fired it, whatever the
// player equips while it flies.
#[derive(Clone, Copy)]
struct Projectile {
    ray: [f32; FRAME_EYE_START + 3],
    distance: f32,
    speed: f32,
    power: f32,
    hit: gameplay::Hit,
    caliber: f32,
    held: bool, // at the muzzle until the frame that first draws it
}
static mut PROJECTILES: [Projectile; PROJECTILE_CAPACITY] = [const { Projectile {
    ray: [0.; FRAME_EYE_START + 3], distance: 0., speed: 0., power: 0., hit: gameplay::Hit::NONE, caliber: 0., held: false,
} }; PROJECTILE_CAPACITY];
static mut PROJECTILE_COUNT: usize = 0;
static mut PROJECTILE_RENDER: [[f32; 6]; PROJECTILE_CAPACITY] = [[0.; 6]; PROJECTILE_CAPACITY];
static mut PROJECTILE_EVENTS: [[f32; 5]; PROJECTILE_CAPACITY] = [[0.; 5]; PROJECTILE_CAPACITY];
static mut PROJECTILE_EVENT_COUNT: usize = 0;
// Retained for host diagnostics and trajectory fixture tests. The browser
// loop uses projectile_spawn/projectile_advance and never reads this buffer.
static mut RAY: [f32; FRAME_EYE_START + 3] = [0.; FRAME_EYE_START + 3];

// ---------------------------------------------------------------- exports

#[unsafe(no_mangle)]
#[cfg(feature = "diagnostics")]
pub extern "C" fn texture_size() -> usize {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw const STATE)).materials.ts }
}

// Unspecified sizes use the build default, including large-map diagnostics.
// Returns the vertex count or zero on allocation failure.
#[unsafe(no_mangle)]
pub extern "C" fn init(size: i32) -> i32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    let side = match size {
        256 | 512 | 1024 => size as usize,
        _ => DEFAULT_SIZE,
    };
    if !s.materials.allocate(side) {
        return 0;
    }
    s.materials.generate();
    unsafe { WEAPON = gameplay::Weapon::new(); }
    unsafe { PROJECTILE_COUNT = 0; PROJECTILE_EVENT_COUNT = 0; }
    // Spawn at render (0, 0, 10): gameplay Y points away from render Z.
    s.player.pos = [0., -10., 0.];
    s.player.vz = 0.;
    s.player.airborne = false;
    s.player.yaw = 0.;
    s.player.pitch = 0.;
    s.frame.time = 0.;
    s.boost_collected = false;
    s.boost_time = 0.;
    s.door.lift = 0.;
    s.door.opening = false;
    s.destroyed = 0;
    s.broken = 0;
    s.frame.values.fill(0.);
    for id in 0..TARGETS {
        s.hp[id] = durability(id).0;
    }
    // Level data states any damage the fixed door starts with.
    s.hp[FIXED_DOOR] -= BREACH_DAMAGE;
    if BREACH_DAMAGE > 0 {
        s.frame.values[DOOR_DAMAGE + 1] = BREACH_DAMAGE as f32 / 100.;
        s.frame.values[DOOR_ORIGINS + 2] = -0.32;
        s.frame.values[DOOR_ORIGINS + 3] = 1.65;
    }
    // Forget the last game's footprints: a new one bakes the whole map.
    s.collision.nfeet = 0;
    s.rebuild();
    for b in 0..3 {
        let (prev, parts) = (&mut s.lighting.prev, &s.lighting.parts);
        prev.copy_from_slice(parts);
        s.lighting.gather(b != 0, &s.materials.mean);
    }
    s.lighting.combine([1.; BAKE_PARTS - 1]);
    bake_fill(&mut s.lighting.fill);
    s.lighting.slots = [NO_LIGHT; SLOTS];
    s.mesh.nv as i32
}

// Material-only generation for the private instance of a worker (#169):
// logical layer `layer` at `size`² into one shared output slot, read through
// ptr(PTR_ALBEDO) and ptr(PTR_NORMALS). The bytes equal that layer after
// init(size), whatever was generated before. No world, lighting, weapon or
// player state is touched, but the maps' memory is reserved again, so never
// call it on the instance that draws the game. Returns the byte length of each
// output (4 * size²), 0 when memory cannot grow, or -1 for a side other than
// 256, 512 or 1024 or a layer outside 0..=9 or the reserved 6.
#[unsafe(no_mangle)]
pub extern "C" fn generate_layer(size: i32, layer: i32) -> i32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut (*(&raw mut STATE)).materials };
    if !matches!(size, 256 | 512 | 1024) || !matches!(layer, 0..=5 | 7..=9) {
        return -1;
    }
    if !s.reserve(size as usize, 1) {
        return 0;
    }
    s.single(layer as usize);
    4 * size * size
}

// One layer at `size`² with its mips, compressed for the GPU (encode.rs,
// ADR-0066), also only for a worker's private instance: ETC2 and EAC blocks
// when `etc` is set, else BC3 and BC5. The albedo, normal and metalness maps
// follow each other at ptr(PTR_BLOCKS). Returns their byte length, 0 when
// memory cannot grow, or -1 for a side other than 256, 512, 1024 or 2048 or
// a layer that generate_layer refuses.
#[unsafe(no_mangle)]
pub extern "C" fn encode_layer(size: i32, layer: i32, etc: bool) -> i32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut (*(&raw mut STATE)).materials };
    if !matches!(size, 256 | 512 | 1024 | 2048) || !matches!(layer, 0..=5 | 7..=9) {
        return -1;
    }
    s.encode(size as usize, layer as usize, etc) as i32
}

#[unsafe(no_mangle)]
pub extern "C" fn ptr(i: i32) -> *mut u8 {
    let s = &raw mut STATE;
    // SAFETY: only form raw addresses of fields in static storage.
    unsafe {
        match i as usize {
            PTR_ALBEDO => (*s).materials.albedo.ptr(),
            PTR_NORMALS => (*s).materials.normals.ptr(),
            PTR_VERTICES => (&raw mut (*s).mesh.verts).cast(),
            PTR_FRAME => (&raw mut (*s).frame.values).cast(),
            PTR_PROBES => (&raw mut (*s).lighting.probe).cast(),
            PTR_DETAIL => (&raw mut (*s).materials.detail).cast(),
            PTR_BLOCKS => (*s).materials.blocks,
            PTR_LAMPS => (&raw mut (*s).lighting.lamps).cast(),
            PTR_FILL => (&raw mut (*s).lighting.fill).cast(),
            #[cfg(feature = "diagnostics")]
            PTR_HEIGHT => (*s).materials.height.ptr(),
            // Unknown selectors historically alias contact, including height in production.
            PTR_CONTACT => (&raw mut (*s).collision.contact).cast(),
            _ => (&raw mut (*s).collision.contact).cast(),
        }
    }
}

// Intersect the crosshair with the same triangles the player sees. In clip
// space the aim ray has x=y=0, so signed edge areas give barycentric weights
// without dividing by depth (even for triangles crossing the eye plane).
// Host fixtures hit the crosshair target with a given damage and piercing.
#[unsafe(no_mangle)]
pub extern "C" fn shoot(damage: u32, piercing: u32) -> i32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    let mut ray = [0.; FRAME_EYE_START + 3];
    ray.copy_from_slice(&s.frame.values[..FRAME_EYE_START + 3]);
    trace(&ray, &gameplay::Hit { damage, piercing, head: damage }, 0., 60.).max(0)
}

#[unsafe(no_mangle)] pub extern "C" fn ray_ptr() -> *mut f32 { (&raw mut RAY).cast() }
#[unsafe(no_mangle)] pub extern "C" fn advance(start: f32, end: f32) -> i32 {
    unsafe { trace(&*(&raw const RAY), &gameplay::Hit::NONE, start, end) }
}

/// The overlay's layout: narrow touch screens move the gun in. With the
/// frame's aspect and Rust's own scope progress it places the equipped
/// muzzle; it cannot fire anything.
#[unsafe(no_mangle)]
pub extern "C" fn aim_pose(narrow: bool) {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw mut STATE)).narrow = narrow; }
}

/// Turn by a device-normalized look delta (radians at 1x) received at `at`.
/// Rust divides it by the scope's zoom at that instant, so the aim depends on
/// the timestamps alone, never on when frames are drawn.
#[unsafe(no_mangle)]
pub extern "C" fn look(dyaw: f32, dpitch: f32, at: f32) {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let (s, zoom) = unsafe { (&mut *(&raw mut STATE), (*(&raw const WEAPON)).zoom(at)) };
    s.player.yaw += dyaw / zoom;
    s.player.pitch = mx(-1.5, mn(1.5, s.player.pitch - dpitch / zoom));
}

/// View-projection rows for a pose, as four vec4 columns.
fn camera(yaw: f32, pitch: f32, [ex, ey, ez]: Vec3, aspect: f32) -> [f32; FRAME_VIEW_LEN] {
    let (sy, cy, sp, cp) = (sn(yaw), cs(yaw), sn(pitch), cs(pitch));
    let (fx, fy, fz) = (sy * cp, sp, -cy * cp);
    let (rx, rz) = (cy, sy);
    let (ux, uy, uz) = (-sy * sp, cp, cy * sp);
    let (f, n, far) = (1.43, 0.05, 60.);
    let (fa, fb) = if aspect < 1. {
        (f, f * aspect)
    } else {
        (f / aspect, f)
    };
    let A = (far + n) / (n - far);
    let Bz = 2. * far * n / (n - far);
    let dot = fx * ex + fy * ey + fz * ez;
    [
        rx * fa, ux * fb, -fx * A, fx,
        0., uy * fb, -fy * A, fy,
        rz * fa, uz * fb, -fz * A, fz,
        -(rx * ex + rz * ez) * fa, -(ux * ex + uy * ey + uz * ez) * fb, dot * A + Bz, -dot,
    ]
}

/// Launch an accepted shot from the current aim and the equipped muzzle at
/// rest. Look moves the aim between frames; the eye, aspect and layout are the
/// last frame's. The ray and all flight parameters are snapshotted here.
/// At capacity the bolt is dropped; its energy is already spent.
fn launch(shot: &gameplay::Shot) {
    unsafe {
        let count = &mut *(&raw mut PROJECTILE_COUNT);
        let s = &*(&raw const STATE);
        if *count == PROJECTILE_CAPACITY || s.mesh.nv == 0 { return; }
        // No aspect is known before the first frame.
        let aspect = if s.aspect > 0. { s.aspect } else { 1. };
        let (muzzle_x, muzzle_y) = gameplay::muzzle(shot.slot, aspect, s.narrow, shot.scope);
        let eye = s.player.eye();
        let mut ray = [0.; FRAME_EYE_START + 3];
        ray[..FRAME_VIEW_LEN].copy_from_slice(&camera(s.player.yaw, s.player.pitch, eye, aspect));
        ray[FRAME_EYE_START..].copy_from_slice(&eye);
        let right = muzzle_x / (300. * 1.43 * sqrtf(ray[0]*ray[0] + ray[4]*ray[4] + ray[8]*ray[8]));
        let up = -muzzle_y / (300. * 1.43 * sqrtf(ray[1]*ray[1] + ray[5]*ray[5] + ray[9]*ray[9]));
        let range = intersect(s, &ray, 0., 60.).0;
        let depth = (range * 0.5).min(0.4);
        let mut d = [0.; 3];
        for j in 0..3 {
            let k = j * 4;
            let forward = ray[k + 3];
            let offset = depth * (forward + right * ray[k] + up * ray[k + 1]);
            ray[FRAME_EYE_START + j] += offset;
            d[j] = range * forward - offset;
        }
        let norm = sqrtf(d[0]*d[0] + d[1]*d[1] + d[2]*d[2]);
        for j in 0..3 { ray[j*4+3] = d[j] / norm; }
        for i in [0, 1, 3] {
            if i != 3 {
                let along = ray[i]*ray[3] + ray[i+4]*ray[7] + ray[i+8]*ray[11];
                for k in (0..12).step_by(4) { ray[k+i] -= along * ray[k+3]; }
            }
            ray[12+i] = -(ray[i]*ray[FRAME_EYE_START] + ray[i+4]*ray[FRAME_EYE_START+1] + ray[i+8]*ray[FRAME_EYE_START+2]);
        }
        let b = &mut *(&raw mut PROJECTILES);
        b[*count] = Projectile { ray, distance: 0., speed: shot.speed, power: shot.power, hit: shot.hit, caliber: shot.caliber, held: true };
        *count += 1;
    }
}

/// Move the bolts by `dt` seconds. A bolt launched since the last frame stays
/// at the muzzle for its first call, so it never starts a frame ahead.
#[unsafe(no_mangle)]
pub extern "C" fn projectile_advance(dt: f32) {
    unsafe {
        let count = &mut *(&raw mut PROJECTILE_COUNT);
        let bolts = &mut *(&raw mut PROJECTILES);
        let events = &mut *(&raw mut PROJECTILE_EVENTS);
        let event_count = &mut *(&raw mut PROJECTILE_EVENT_COUNT);
        *event_count = 0;
        let mut i = 0;
        while i < *count {
            let b = &mut bolts[i];
            let start = b.distance;
            if !core::mem::take(&mut b.held) {
                b.distance = (b.distance + dt.max(0.) * b.speed).min(60.);
            }
            let result = if b.distance > start { trace(&b.ray, &b.hit, start, b.distance) } else { -1 };
            if result >= 0 {
                let s = &*(&raw const STATE);
                events[*event_count] = [s.frame.values[HIT_X], s.frame.values[HIT_Y], s.frame.values[HIT_Z], b.hit.damage as f32, result as f32];
                *event_count += 1;
            }
            if result >= 0 || b.distance >= 60. {
                for j in i..(*count - 1) { bolts[j] = bolts[j+1]; }
                *count -= 1;
            } else { i += 1; }
        }
        let render = &mut *(&raw mut PROJECTILE_RENDER);
        for i in 0..*count {
            let b = &bolts[i];
            render[i] = [b.ray[FRAME_EYE_START] + b.ray[3]*b.distance,
                b.ray[FRAME_EYE_START+1] + b.ray[7]*b.distance,
                b.ray[FRAME_EYE_START+2] + b.ray[11]*b.distance, b.power, b.caliber, b.distance];
        }
    }
}
#[unsafe(no_mangle)] pub extern "C" fn projectile_count() -> usize { unsafe { *(&raw const PROJECTILE_COUNT) } }
#[unsafe(no_mangle)] pub extern "C" fn projectile_ptr() -> *const f32 { (&raw const PROJECTILE_RENDER).cast() }
#[unsafe(no_mangle)] pub extern "C" fn projectile_event_count() -> usize { unsafe { *(&raw const PROJECTILE_EVENT_COUNT) } }
#[unsafe(no_mangle)] pub extern "C" fn projectile_event_ptr() -> *const f32 { (&raw const PROJECTILE_EVENTS).cast() }

// Aiming only selects a point. Damage and effects wait for advance().
#[unsafe(no_mangle)]
pub extern "C" fn aim_distance() -> f32 {
    let s = unsafe { &*(&raw const STATE) };
    intersect(s, &s.frame.values, 0., 60.).0
}

fn intersect(s: &State, f: &[f32], start: f32, end: f32) -> (f32, usize) {
    let mut nearest = end;
    let mut hit = s.mesh.nv;
    for i in (0..s.mesh.nv).step_by(3) {
        let project = |j: usize| {
            let v = &s.mesh.verts[i + j];
            let y = v[1] + if v[8] == 6. { s.frame.values[DOOR_HEIGHT] } else { 0. };
            let row = |r: usize| {
                let k = FRAME_VIEW_START + r;
                f[k] * v[0]
                    + f[k + FRAME_ROW_STRIDE] * y
                    + f[k + 2 * FRAME_ROW_STRIDE] * v[2]
                    + f[k + 3 * FRAME_ROW_STRIDE]
            };
            [row(0), row(1), row(3)]
        };
        let (a, b, c) = (project(0), project(1), project(2));
        let edge = |p: Vec3, q: Vec3| p[0] * q[1] - p[1] * q[0];
        let (u, v, w) = (edge(b, c), edge(c, a), edge(a, b));
        if u >= 0. && v >= 0. && w >= 0. && u + v + w > 0. {
            let depth = (u * a[2] + v * b[2] + w * c[2]) / (u + v + w);
            if depth > start && depth <= nearest {
                nearest = depth;
                hit = i;
            }
        }
    }
    (nearest, hit)
}

// -1 in flight, 0 on impact, positive vertex count on rebuild.
fn trace(f: &[f32], shot: &gameplay::Hit, start: f32, end: f32) -> i32 {
    let s = unsafe { &mut *(&raw mut STATE) };
    let (nearest, hit) = intersect(s, f, start, end);
    if hit == s.mesh.nv { return -1; }
    for j in 0..(HIT_Z - HIT_X + 1) {
        s.frame.values[HIT_X + j] = f[FRAME_EYE_START + j]
            + nearest * f[FRAME_VIEW_START + FRAME_ROW_STRIDE * j + 3];
    }
    for (id, &(start, end)) in s.mesh.targets.iter().enumerate() {
        if start <= hit && hit < end {
            if (LIGHT..LIFT).contains(&id) {
                let i = id - LIGHT;
                s.broken |= 1 << i;
                for (k, slot) in s.lighting.slots.iter().enumerate() {
                    if slot.light == i {
                        s.frame.values[FRAME_LIGHTS_START + FRAME_LIGHTS_LEN / 2 + k * FRAME_ROW_STRIDE + 3] = 0.;
                    }
                }
            }
            // Piercing below the target's armor deals nothing. No current
            // target has a head zone, so every hit counts as a body hit.
            let dealt = shot.against(durability(id).1, false);
            let before = s.hp[id];
            if dealt == 0 || before == 0 {
                return 0;
            }
            let left = before.saturating_sub(dealt);
            s.hp[id] = left;
            if id >= LIFT {
                let door = id - LIFT;
                let frame = &mut s.frame.values;
                if frame[DOOR_DAMAGE + door] == 0. {
                    let origin = DOOR_ORIGINS + 2 * door;
                    frame[origin] = frame[HIT_X];
                    frame[origin + 1] = frame[HIT_Y] - if id == LIFT { frame[DOOR_HEIGHT] } else { 0. };
                }
                // The shader draws cracks in units of 100 hit points.
                frame[DOOR_DAMAGE + door] = (DOOR_HP - left) as f32 / 100.;
                if id == LIFT {
                    frame[DOOR_ACTION] = 0.;
                }
            }
            // Destroy once, on the transition to zero.
            if left > 0 {
                return 0;
            }
            // Keep the removed triangles after the rebuilt mesh for the dissolve.
            // Stacked crates are emitted together, bottom first.
            let mask = if id < LIGHT { DESTROY[id] } else { 1 << id };
            let last = (mask.ilog2()) as usize;
            let stop = s.mesh.targets[last].1;
            let tail = s.mesh.nv - (stop - start);
            s.mesh.verts.copy_within(start..stop, tail);
            s.destroyed |= mask;
            let changes = s.rebuild();
            s.frame.values[WORLD_CHANGES] = (s.frame.values[WORLD_CHANGES] as usize | changes) as f32;
            return s.mesh.nv as i32;
        }
    }
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn broken_lights() -> u32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw const STATE)).broken }
}

/// Coordinate `axis` of light `i` in render metres, for the glass it sheds.
#[unsafe(no_mangle)]
pub extern "C" fn light_at(i: usize, axis: usize) -> f32 {
    lpos(i)[axis]
}

#[unsafe(no_mangle)]
pub extern "C" fn boost_time() -> f32 {
    unsafe { (*(&raw const STATE)).boost_time }
}

#[unsafe(no_mangle)]
pub extern "C" fn mesh_count() -> usize {
    unsafe { (*(&raw const STATE)).mesh.nv }
}

#[unsafe(no_mangle)]
pub extern "C" fn interact() {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    if s.frame.values[DOOR_DAMAGE] == 0. {
        s.door.interact(&s.player, &s.collision.lift);
    }
}

// Development API (feature `map-walk`, #155): the structural records of each
// catalog map, in catalog order, written by build.rs.
#[cfg(feature = "map-walk")]
include!(concat!(env!("OUT_DIR"), "/map_parts.rs"));

/// Replace the world's collision with map `map` and put the feet at gameplay
/// `(x, y, z)` in metres, facing +Y. Returns the solid count.
#[cfg(feature = "map-walk")]
#[unsafe(no_mangle)]
pub extern "C" fn map_load(map: usize, x: f32, y: f32, z: f32) -> i32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    s.load_map(MAP_PARTS[map]);
    s.player.pos = [x, y, z];
    s.player.vz = 0.;
    s.player.airborne = false;
    s.player.yaw = 0.;
    s.collision.nsolid as i32
}

// View-projection, eye and time, the light slots, door height and action.
#[unsafe(no_mangle)]
pub extern "C" fn frame(
    dt: f32,
    keys: u32,
    stick_x: f32,
    stick_z: f32,
    dyaw: f32,
    dpitch: f32,
    aspect: f32,
) -> *const f32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    let dt = mn(dt, 0.1);
    s.aspect = aspect;
    let old_lift = s.frame.values[DOOR_HEIGHT];
    s.frame.values[WORLD_CHANGES] = 0.;
    if cfg!(feature = "diagnostics") {
        // Capture interprets the four input axes as an absolute pose, with the
        // position in render x and z, and `keys` as the feet's height in
        // centimetres, for the terminal's upper tunnel (#156).
        s.player.pos = [stick_x, -stick_z, keys as f32 / 100.];
        s.player.yaw = dyaw;
        s.player.pitch = dpitch;
        s.frame.time = 0.;
    } else {
        s.frame.time += dt;
        s.player.yaw += dyaw;
        s.player.pitch = mx(-1.5, mn(1.5, s.player.pitch - dpitch));
    }
    if !cfg!(feature = "diagnostics") {
        let held = |bit: u32| ((keys >> bit) & 1) as f32;
        let (strafe, fwd) = (held(0) - held(1) + stick_x, held(2) - held(3) + stick_z);
        let l = strafe * strafe + fwd * fwd;
        let (sy, cy) = (sn(s.player.yaw), cs(s.player.yaw));
        s.boost_time = mx(0., s.boost_time - dt);
        let speed = if s.boost_time > 0. { 6.75 } else { 4.5 };
        let k = speed * dt / if l > 1. { sqr(l) } else { 1. };
        // Reverse if someone enters the closing door's travel.
        if s.frame.values[DOOR_DAMAGE] == 0. {
            s.door.advance(&s.player, &s.collision.lift, dt);
        }
        // The slab's solid rises with it before the move, so the body passes
        // once the underside clears its head.
        let lift = smooth(s.door.lift) * 3.94;
        let c = &mut s.collision;
        if c.moving < c.nsolid {
            let r = c.lift;
            c.solid[c.moving] = [r[0], r[1], r[2] + lift, r[3], r[4], r[5] + lift];
        }
        s.player.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport], [(cy * strafe + sy * fwd) * k, (cy * fwd - sy * strafe) * k], dt);
        if TERMINAL && !s.boost_collected && s.player.touches_boost() {
            s.boost_collected = true;
            s.boost_time = 20.;
            s.frame.values[WORLD_CHANGES] = s.rebuild() as f32;
        }
    }
    let [ex, ey, ez] = s.player.eye();
    let view = camera(s.player.yaw, s.player.pitch, [ex, ey, ez], aspect);
    s.frame.values[..FRAME_VIEW_LEN].copy_from_slice(&view);
    let forward = [view[3], view[7], view[11]];
    let t = s.frame.time;
    s.frame.values[DOOR_HEIGHT] = smooth(s.door.lift) * 3.94;
    if old_lift != s.frame.values[DOOR_HEIGHT] {
        s.frame.values[WORLD_CHANGES] = (s.frame.values[WORLD_CHANGES] as u32 | LIFT_MOVED as u32) as f32;
    }
    s.frame.values[DOOR_ACTION] = if s.frame.values[DOOR_DAMAGE] > 0. || !s.player.in_reach(&s.collision.lift) {
        0.
    } else if s.door.opening {
        -1.
    } else {
        1.
    };
    // A new game starts with its lights up, and captures jump between poses.
    let cut = cfg!(feature = "diagnostics") || s.lighting.slots.iter().all(|k| k.light == NO_LIGHT.light);
    s.lighting.select(s.player.pos, [ex, ey, ez], forward, dt, cut);
    let mut on = [1.; BAKE_PARTS - 1];
    let fr = &mut s.frame.values;
    fr[FRAME_EYE_START] = ex;
    fr[FRAME_EYE_START + 1] = ey;
    fr[FRAME_EYE_START + 2] = ez;
    fr[FRAME_EYE_START + 3] = t;
    // Each lamp's diffuser glows with its own tint, squared to keep its hue
    // through ACES, at its live power.
    let mut live = [1.; LIGHTS.len()];
    for i in 0..LIGHTS.len() {
        // A failing tube goes dark in bursts, panel and light together.
        if s.broken & (1 << i) != 0 || i == 3 && rnd((t * 1.5) as i32, 1, 5) > 0.6 && rnd((t * 15.) as i32, 0, 5) > 0.5 {
            live[i] = 0.;
        }
        if i < BAKE_PARTS - 1 {
            on[i] = live[i];
        }
        for j in 0..3 {
            s.lighting.lamps[i][j] = TINTS[i][j] * TINTS[i][j] * steady(i) * live[i] / lights::OUTPUT;
        }
    }
    // Two equal banks of vec4s: position/radius, then color/intensity. Then
    // each slot's clip boxes: scale, offset, (floor, shadow, broken, light).
    const BANK: usize = FRAME_LIGHTS_LEN / 2;
    for (k, slot) in s.lighting.slots.iter().enumerate() {
        let pos = FRAME_LIGHTS_START + k * FRAME_ROW_STRIDE;
        let color = pos + BANK;
        let clips = FRAME_CLIP_START + k * CLIP_BOXES * 12;
        let i = slot.light;
        if i >= LIGHTS.len() {
            // An empty slot: dark, with a radius to divide by.
            fr[pos + 3] = 1.;
            fr[color + 3] = 0.;
            fr[clips + 11] = -1.;
            continue;
        }
        let p = lpos(i);
        for j in 0..3 {
            fr[pos + j] = p[j];
            fr[color + j] = TINTS[i][j];
        }
        fr[pos + 3] = radius(i);
        fr[color + 3] = steady(i) * live[i] * slot.fade;
        for (b, (rows, floor)) in CLIPS[i].iter().enumerate() {
            for (r, row) in rows.iter().enumerate() {
                fr[clips + b * 12 + r * 4..][..4].copy_from_slice(row);
            }
            fr[clips + b * 12 + 8..][..4].copy_from_slice(&[*floor, LIGHTS[i].shadow as u8 as f32, (s.broken >> i & 1) as f32, i as f32]);
        }
    }
    // Bounce light follows the panels that light it: sum the bake's parts
    // again when one goes dark or comes back, and tell JS to upload them.
    if on != s.lighting.on {
        s.lighting.combine(on);
        fr[WORLD_CHANGES] = (fr[WORLD_CHANGES] as u32 | PROBES_CHANGED as u32) as f32;
    }
    fr.as_ptr()
}

#[cfg(test)]
#[path = "../rooms.rs"]
mod rooms;
