//! Deterministic game generator. The wasm instance is single-threaded and has
//! no imports, so calls from JavaScript cannot re-enter an export.
#![cfg_attr(not(test), no_std)]
#![allow(non_snake_case)]
// The core page compiles the game's modules and calls none of them.
#![cfg_attr(not(feature = "game"), allow(dead_code, unused_imports))]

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
mod clock;
mod gameplay;
mod health;
mod encode;
mod enemy;
mod entity;
mod weapon_mesh;
mod geometry;
mod island;
mod plant;
mod airlock;
mod hack;
#[allow(dead_code)]
mod layout {
    include!(concat!(env!("OUT_DIR"), "/layout.rs"));
}
mod lighting;
// Light coverage and probes for room graphs (#154); runtime tests use it.
mod lights;
mod light_pack;
mod materials;
mod math;
mod mesh;
mod movement;
mod music;
mod part_pack;
mod ray;
mod scatter;
mod simd;
mod structure;
mod world;
#[cfg(any(test, feature = "preview-api"))]
mod preview;
#[cfg(feature = "bench")]
mod bench;

/// Whether this is the game. Without it only the core is left (#339): the
/// linker drops what nothing calls, and the game's exports go with the feature.
const GAME: bool = cfg!(feature = "game");

use clock::{Clock, DT};
use entity::{Entity, Kind, DOOR};
use geometry::*;
use layout::*;
use lighting::*;
use materials::*;
use math::*;
use movement::*;
use ray::*;
use world::*;

fn material_end(mut pc: usize) -> usize {
    while MATERIALS[pc] != END {
        pc += PARAM_COUNT[MATERIALS[pc] as usize] as usize + 1;
    }
    pc
}

// The program of logical layer m in MATERIALS, END included. Layer 6 has none.
fn material_program(m: usize) -> &'static [u8] {
    let mut p = 0;
    for k in [0, 1, 2, 3, 4, 5, 7, 8, 9] {
        let end = material_end(p);
        if k == m {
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

    // Every populated layer, then the detail tile. The walls come first: two
    // tall plates (8), one full plate (9) and the panels (1).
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
    lift: f32, // progress from closed at 0 to open at 1
    opening: bool,
}

impl Door {
    const NEW: Door = Door { lift: 0., opening: false };
}

// The hand-written level and the map's parts. rooms.rs checks the total.
const SOLIDS: usize = 320;

const PROFILE_POINTS: usize = 64;

struct Mesh {
    verts: [[f32; VERTEX_STRIDE]; MAX_VERTICES], // position, normal, UV, material layer
    targets: [(usize, usize); TARGETS], // each entity's triangles, empty without any
    nv: usize,
    bounds: [[f32; 6]; GROUPS], // of each 64 triangles, see src/ray.rs
    pr: [Pt; PROFILE_POINTS],
    np: usize,
    mark: usize, // first vertex of the target a structural part is emitting
}

struct Collision {
    solid: [Solid; SOLIDS], // Z-up gameplay boxes, see src/movement.rs
    support: [Support; 9],  // walkable floors and slopes, and the island's ground
    nsupport: usize,
    feet: [[f32; 6]; 32],  // contact footprints (low xyz, high xyz)
    contact: [Texel; CW * CH],
    nsolid: usize,
    nfeet: usize,
    // Per lift door: its slab at rest, for its solid and reach volumes, and the
    // index of the slab's solid, SOLIDS while it is destroyed.
    lift: [Solid; DOORS],
    moving: [usize; DOORS],
}

struct Lighting {
    pl: [[f32; 6]; 48],
    npl: usize,
    probe: Grid, // the parts summed for the panels' live power (PTR_PROBES)
    parts: [Grid; BAKE_PARTS],
    prev: [Grid; BAKE_PARTS],
    on: [f32; BAKE_PARTS - 1], // each panel's live power over its steady output
    slots: [Slot; SLOTS],
    room: [i32; 6], // the clear volume the player is in, or the nearest one
    level: Level, // hosts, lights and clip boxes, unpacked by spawn()
    lamps: [Vec3; MAX_LIGHTS], // each diffuser's glow (PTR_LAMPS)
    fill: Fill, // the terminal's bounce light (PTR_FILL)
    hidden: [bool; 2], // the lamps south and north of the airlock's inner door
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
    // generate() makes three wall layers from the same noise (#167). Empty otherwise.
    memo: [Option<[u8; 3]>; MEMO_SLOTS],
    memo_on: bool,
    blocks: *mut u8, // encode_layer's output (PTR_BLOCKS)
    detail: [Texel; 256 * 256],
}

struct FrameOutput {
    values: [f32; FRAME_LEN],
    time: f64, // the clock when it was drawn, in milliseconds
    // JS has read this frame's changes and impacts: the next call starts new ones.
    read: bool,
}

impl FrameOutput {
    fn report(&mut self, slot: usize, bits: usize) {
        let v = &mut self.values[slot];
        *v = (*v as usize | bits) as f32;
    }
}

struct State {
    player: Player,
    doors: [Door; DOORS],
    near: usize, // the one of them that the page draws
    entities: [Entity; entity::MAX], // ENTITIES in play, then unused ones
    mesh: Mesh,
    collision: Collision,
    lighting: Lighting,
    materials: Materials,
    frame: FrameOutput,
    clock: Clock,
    // What the player holds: movement bits and the stick, right and forward.
    keys: u32,
    stick: [f32; 2],
    boost: u32, // ticks of the speed boost left
    health: health::Health,
    tension: music::Tension,
    enemies: enemy::Enemies,
    island: island::Island,
    place: usize, // PLACE_*, see src/airlock.rs
    hack: hack::Hack,
    // The feet and the door's lift one tick ago. Frames draw between them and
    // the present, and nothing else reads them.
    before: (Vec3, f32),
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
    doors: [Door::NEW; DOORS],
    near: 0,
    entities: [Entity::NONE; entity::MAX],
    mesh: Mesh {
        verts: [[0.; VERTEX_STRIDE]; MAX_VERTICES],
        targets: [(0, 0); TARGETS],
        nv: 0,
        bounds: [[0.; 6]; GROUPS],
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
        support: [[0.; 7]; 9],
        nsupport: 0,
        feet: [[0.; 6]; 32],
        contact: [[0; 4]; CW * CH],
        nsolid: 0,
        nfeet: 0,
        lift: [[0.; 6]; DOORS],
        moving: [0; DOORS],
    },
    lighting: Lighting {
        pl: [[0.; 6]; 48],
        npl: 0,
        probe: [[[[0.; 4]; 3 * GX]; GY]; GZ],
        parts: [[[[[0.; 4]; 3 * GX]; GY]; GZ]; BAKE_PARTS],
        prev: [[[[[0.; 4]; 3 * GX]; GY]; GZ]; BAKE_PARTS],
        on: [0.; BAKE_PARTS - 1],
        slots: [NO_LIGHT; SLOTS],
        room: [0; 6],
        level: Level::EMPTY,
        lamps: [[0.; 3]; MAX_LIGHTS],
        fill: [[[[0.; 4]; FILL_COLS]; FILL_ROWS]; FILL_LEVELS.len()],
        hidden: [false; 2],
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
        read: false,
    },
    clock: Clock::NEW,
    keys: 0,
    stick: [0.; 2],
    boost: 0,
    health: health::Health::NEW,
    tension: music::Tension::NEW,
    enemies: enemy::Enemies::NEW,
    island: island::Island::NEW,
    place: PLACE_LEVEL,
    hack: hack::Hack::NEW,
    before: ([0.; 3], 0.),
    aspect: 0.,
    narrow: false,
};

impl State {
    /// Put the lights and every entity back as the level data states them.
    fn spawn(&mut self) {
        self.lighting.level.unpack(LEVELS[0]);
        for (e, s) in self.entities.iter_mut().zip(&ENTITIES) {
            *e = Entity::new(s);
        }
    }

    /// Everything play changes, as a new game has it, and the world built
    /// again. What the player holds stays held, and the clock and the baked
    /// light are the caller's.
    fn start(&mut self) {
        let s = self;
        if GAME {
            // SAFETY: single-threaded, non-reentrant wasm instance; no caller holds
            // a reference to the weapon or the bolts.
            unsafe {
                WEAPON = gameplay::Weapon::new();
                PROJECTILE_COUNT = 0;
                PROJECTILE_EVENT_COUNT = 0;
            }
        }
        s.player = Player { pos: SPAWN, vz: 0., airborne: false, yaw: 0., pitch: 0. };
        s.before = (SPAWN, 0.);
        s.frame.time = 0.;
        if GAME {
            s.boost = 0;
            s.health = health::Health::NEW;
            s.tension = music::Tension::NEW;
        }
        s.doors = [Door::NEW; DOORS];
        s.near = 0;
        s.place = PLACE_LEVEL;
        if GAME {
            s.hack = hack::Hack::NEW;
        }
        s.spawn();
        if GAME {
            s.enemies.spawn();
            s.model();
        }
        s.lighting.slots = [NO_LIGHT; SLOTS];
        s.frame.values.fill(0.);
        // The bay door may start damaged.
        let hp = const { if LIFTED { ENTITIES[FIXED_DOOR].hp } else { DOOR.hp } };
        if hp < DOOR.hp {
            s.frame.values[DOOR_DAMAGE + 1] = cracks(hp);
            s.frame.values[DOOR_ORIGINS + 2] = -0.32;
            s.frame.values[DOOR_ORIGINS + 3] = 1.65;
        }
        s.rebuild();
    }

    /// A new game's entities, with no world built yet.
    #[cfg(test)]
    fn fresh() -> Box<State> {
        // SAFETY: every field is valid as zeros.
        let mut s = unsafe { Box::<State>::new_zeroed().assume_init() };
        s.spawn();
        s
    }

    /// Destroy exactly the entities in `mask`, one bit each.
    #[cfg(test)]
    fn raze(&mut self, mask: u64) {
        for (i, e) in self.entities.iter_mut().enumerate() {
            e.hp = if mask >> i & 1 != 0 { 0 } else { ENTITIES.get(i).map_or(0, |s| s.hp) };
        }
    }
}

/// Whether light `i` has been shot out. The terminal's lights cannot be.
fn dark(entities: &[Entity], i: usize) -> bool {
    i < BREAKABLE && entities[LIGHT + i].state != 0
}

/// Damage to a door as the shader draws its cracks: units of 100 hit points.
fn cracks(hp: u16) -> f32 {
    (DOOR.hp - hp) as f32 / 100.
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
    fired: f64, // on the game's clock
    distance: f32, // flown at the last tick, up to where it has been traced
    speed: f32,
    power: f32,
    hit: gameplay::Hit,
    caliber: f32,
}
static mut PROJECTILES: [Projectile; PROJECTILE_CAPACITY] = [const { Projectile {
    ray: [0.; FRAME_EYE_START + 3], fired: 0., distance: 0., speed: 0., power: 0., hit: gameplay::Hit::NONE, caliber: 0.,
} }; PROJECTILE_CAPACITY];
static mut PROJECTILE_COUNT: usize = 0;
static mut PROJECTILE_RENDER: [[f32; 6]; PROJECTILE_CAPACITY] = [[0.; 6]; PROJECTILE_CAPACITY];
// Impacts since the last frame. An energy pool takes longer to refill than any
// bolt flies, so one pool's shots are the most that land between two frames.
static mut PROJECTILE_EVENTS: [[f32; 5]; PROJECTILE_CAPACITY] = [[0.; 5]; PROJECTILE_CAPACITY];
static mut PROJECTILE_EVENT_COUNT: usize = 0;
// Retained for host diagnostics and trajectory fixture tests. The browser
// loop never reads this buffer.
static mut RAY: [f32; FRAME_EYE_START + 3] = [0.; FRAME_EYE_START + 3];

// ---------------------------------------------------------------- exports

#[unsafe(no_mangle)]
#[cfg(feature = "diagnostics")]
pub extern "C" fn texture_size() -> usize {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw const STATE)).materials.ts }
}

// Unspecified sizes use the build default, including large-map diagnostics.
// `seed` will grow another island than the map's, unless it is 0.
// Returns the vertex count or zero on allocation failure.
#[unsafe(no_mangle)]
pub extern "C" fn init(size: i32, seed: u32) -> i32 {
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
    s.clock = Clock::NEW;
    s.keys = 0;
    s.stick = [0.; 2];
    // Forget the last game's footprints: a new one bakes the whole map.
    s.collision.nfeet = 0;
    s.start();
    for b in 0..3 {
        let (prev, parts) = (&mut s.lighting.prev, &s.lighting.parts);
        prev.copy_from_slice(parts);
        s.lighting.gather(b != 0, &s.materials.mean);
    }
    s.lighting.combine([1.; BAKE_PARTS - 1]);
    bake_fill(&mut s.lighting.fill, &s.lighting.level);
    if ISLAND {
        s.island.plan(if seed == 0 { ISLAND_SEED } else { seed });
    }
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
            #[cfg(feature = "game")]
            PTR_ENEMIES => (&raw mut (*s).enemies.parts).cast(),
            #[cfg(feature = "game")]
            PTR_ENEMY_MESH => (&raw mut (*s).enemies.mesh).cast(),
            #[cfg(feature = "game")]
            PTR_ISLAND => (&raw mut (*s).island.ground).cast(),
            #[cfg(feature = "game")]
            PTR_ISLAND_COVER => (&raw mut (*s).island.cover).cast(),
            #[cfg(feature = "game")]
            PTR_ISLAND_PLANTS => (&raw mut (*s).island.plants).cast(),
            #[cfg(feature = "game")]
            PTR_ISLAND_BLOCKS => (&raw mut (*s).island.blocks).cast(),
            #[cfg(feature = "game")]
            PTR_MODELS => (&raw mut (*s).island.models.corners).cast(),
            #[cfg(feature = "game")]
            PTR_MODEL_INDICES => (&raw mut (*s).island.models.triangles).cast(),
            #[cfg(feature = "game")]
            PTR_MODEL_TABLE => (&raw mut (*s).island.models.table).cast(),
            #[cfg(feature = "game")]
            PTR_HACK => (&raw mut (*s).hack.rows).cast(),
            PTR_FILL => (&raw mut (*s).lighting.fill).cast(),
            #[cfg(feature = "diagnostics")]
            PTR_HEIGHT => (*s).materials.height.ptr(),
            // Unknown selectors historically alias contact, including height in production.
            PTR_CONTACT => (&raw mut (*s).collision.contact).cast(),
            _ => (&raw mut (*s).collision.contact).cast(),
        }
    }
}

// Host fixtures hit the crosshair target with a given damage and piercing.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn shoot(damage: u32, piercing: u32) -> i32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    let mut ray = [0.; FRAME_EYE_START + 3];
    ray.copy_from_slice(&s.frame.values[..FRAME_EYE_START + 3]);
    trace(&ray, &gameplay::Hit { damage, piercing, head: damage }, 0., 60.).max(0)
}

#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn ray_ptr() -> *mut f32 { (&raw mut RAY).cast() }
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn advance(start: f32, end: f32) -> i32 {
    unsafe { trace(&*(&raw const RAY), &gameplay::Hit::NONE, start, end) }
}

/// Host fixtures hurt the player at `at`, from gameplay (x, y).
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn hurt(damage: u32, x: f32, y: f32, at: f64) {
    advance_to(at);
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw mut STATE)).hurt(damage, [x, y]) }
}

/// Whether the player is at 0 HP. Until the restart no control does anything.
fn down() -> bool {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw const STATE)).health.dead() }
}

/// The overlay's layout: narrow touch screens move the gun in. With the
/// frame's aspect and Rust's own scope progress it places the equipped
/// muzzle; it cannot fire anything.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn aim_pose(narrow: bool) {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw mut STATE)).narrow = narrow; }
}

/// Turn by a device-normalized look delta (radians at 1x) received at `at`.
/// Rust divides it by the scope's zoom at that instant, so the aim depends on
/// the timestamps alone, never on when frames are drawn. It turns the view at
/// once, between ticks.
#[unsafe(no_mangle)]
pub extern "C" fn look(dyaw: f32, dpitch: f32, at: f64) {
    let now = advance_to(at);
    // SAFETY: single-threaded, non-reentrant wasm instance.
    if GAME && (down() || unsafe { (*(&raw const STATE)).hack.open }) {
        return;
    }
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let (s, zoom) = unsafe { (&mut *(&raw mut STATE), if GAME { (*(&raw const WEAPON)).zoom(now) } else { 1. }) };
    s.player.yaw += dyaw / zoom;
    s.player.pitch = mx(-1.5, mn(1.5, s.player.pitch - dpitch / zoom));
}

/// View-projection rows for a pose, as four vec4 columns.
fn camera(yaw: f32, pitch: f32, [ex, ey, ez]: Vec3, aspect: f32) -> [f32; FRAME_VIEW_LEN] {
    let (sy, cy, sp, cp) = (sn(yaw), cs(yaw), sn(pitch), cs(pitch));
    let (fx, fy, fz) = (sy * cp, sp, -cy * cp);
    let (rx, rz) = (cy, sy);
    let (ux, uy, uz) = (-sy * sp, cp, cy * sp);
    let (f, n, far) = (FOCAL, 0.05, if ISLAND { 5000. } else { 60. });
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

/// Launch an accepted shot at `now` from the current aim and the equipped
/// muzzle at rest. The eye is the last tick's, and the aspect and layout are the
/// last frame's. The ray and all flight parameters are snapshotted here.
/// At capacity the bolt is dropped; its energy is already spent.
fn launch(shot: &gameplay::Shot, now: f64) {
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
        let right = muzzle_x / (300. * FOCAL * sqrtf(ray[0]*ray[0] + ray[4]*ray[4] + ray[8]*ray[8]));
        let up = -muzzle_y / (300. * FOCAL * sqrtf(ray[1]*ray[1] + ray[5]*ray[5] + ray[9]*ray[9]));
        let range = nearest(s, &ray, 0., 60.).0;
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
        b[*count] = Projectile { ray, fired: now, distance: 0., speed: shot.speed, power: shot.power, hit: shot.hit, caliber: shot.caliber };
        *count += 1;
    }
}

impl Projectile {
    /// Metres flown at `ms` on the game's clock. A bolt fired between two ticks
    /// flies only the rest of that tick.
    fn flown(&self, ms: f64) -> f32 {
        ((ms - self.fired).max(0.) as f32 * 0.001 * self.speed).min(60.)
    }
}

/// Milliseconds on the game's clock at `tick`.
fn tick_ms(tick: i64) -> f64 {
    tick as f64 * 1000. / clock::TICKS as f64
}

/// Move the bolts to `tick` and hit what they cross.
fn fly(tick: i64) {
    unsafe {
        let count = &mut *(&raw mut PROJECTILE_COUNT);
        let bolts = &mut *(&raw mut PROJECTILES);
        let events = &mut *(&raw mut PROJECTILE_EVENTS);
        let event_count = &mut *(&raw mut PROJECTILE_EVENT_COUNT);
        let mut i = 0;
        while i < *count {
            let b = &mut bolts[i];
            let start = b.distance;
            b.distance = b.flown(tick_ms(tick));
            let result = if b.distance > start { trace(&b.ray, &b.hit, start, b.distance) } else { -1 };
            if result >= 0 && *event_count < events.len() {
                let s = &*(&raw const STATE);
                events[*event_count] = [s.frame.values[HIT_X], s.frame.values[HIT_Y], s.frame.values[HIT_Z], b.hit.damage as f32, result as f32];
                *event_count += 1;
            }
            if result >= 0 || b.distance >= 60. {
                for j in i..(*count - 1) { bolts[j] = bolts[j+1]; }
                *count -= 1;
            } else { i += 1; }
        }
    }
}

/// Place the bolts for drawing one tick behind the clock, like the eye, so
/// none is drawn past what it has been traced against.
fn draw_bolts(now: f64) {
    unsafe {
        let render = &mut *(&raw mut PROJECTILE_RENDER);
        let bolts = &*(&raw const PROJECTILES);
        for i in 0..*(&raw const PROJECTILE_COUNT) {
            let b = &bolts[i];
            let d = b.flown(now - tick_ms(1));
            render[i] = [b.ray[FRAME_EYE_START] + b.ray[3]*d,
                b.ray[FRAME_EYE_START+1] + b.ray[7]*d,
                b.ray[FRAME_EYE_START+2] + b.ray[11]*d, b.power, b.caliber, d];
        }
    }
}

/// Bring the game to `at`, a time of the page's clock in milliseconds, tick by
/// tick. Every timestamped export starts here. Returns the time on the game's
/// clock, in milliseconds.
fn advance_to(at: f64) -> f64 {
    let state = &raw mut STATE;
    // SAFETY: single-threaded, non-reentrant wasm instance. No reference into
    // the state outlives its statement: fly() takes its own.
    unsafe {
        if core::mem::take(&mut (*state).frame.read) {
            (*state).frame.values[WORLD_CHANGES] = 0.;
            if GAME {
                (*state).frame.values[SUIT_EVENTS] = 0.;
                (*state).frame.values[ENEMY_EVENTS] = 0.;
                (*state).frame.values[HACK_EVENTS] = 0.;
                PROJECTILE_EVENT_COUNT = 0;
            }
        }
        (*state).clock.pass(at);
        while (*state).clock.due() {
            // Captures pose the camera themselves.
            if !cfg!(feature = "diagnostics") {
                (*state).step();
            }
            if GAME {
                fly((*state).clock.tick);
            }
        }
        (*state).clock.ms()
    }
}

/// Stop the clock at `at`. Nothing advances until resume, reloads included.
#[unsafe(no_mangle)]
pub extern "C" fn pause(at: f64) {
    advance_to(at);
    unsafe { (*(&raw mut STATE)).clock.paused = true; }
}

#[unsafe(no_mangle)]
pub extern "C" fn resume(at: f64) {
    advance_to(at);
    unsafe { (*(&raw mut STATE)).clock.paused = false; }
}

/// What the player holds from `at` on: right, left, forward and back in the
/// low bits of `keys`, and the stick's deflection right and forward.
#[unsafe(no_mangle)]
pub extern "C" fn walk(keys: u32, x: f32, y: f32, at: f64) {
    advance_to(at);
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    // At the lock a new direction, by key or stick, moves the cursor.
    if GAME && s.hack.open {
        let held = |keys: u32, [x, y]: [f32; 2]| keys | (x > 0.5) as u32 | ((x < -0.5) as u32) << 1 | ((y > 0.5) as u32) << 2 | ((y < -0.5) as u32) << 3;
        s.hack.steer(held(keys, [x, y]) & !held(s.keys, s.stick));
    }
    s.keys = keys;
    s.stick = [x, y];
}
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn projectile_count() -> usize { unsafe { *(&raw const PROJECTILE_COUNT) } }
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn projectile_ptr() -> *const f32 { (&raw const PROJECTILE_RENDER).cast() }
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn projectile_event_count() -> usize { unsafe { *(&raw const PROJECTILE_EVENT_COUNT) } }
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn projectile_event_ptr() -> *const f32 { (&raw const PROJECTILE_EVENTS).cast() }

// Aiming only selects a point. Damage and effects wait for the bolt.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn aim_distance() -> f32 {
    let s = unsafe { &*(&raw const STATE) };
    nearest(s, &s.frame.values, 0., 60.).0
}

// -1 in flight, 0 on impact, positive vertex count on rebuild.
fn trace(f: &[f32], shot: &gameplay::Hit, start: f32, end: f32) -> i32 {
    let s = unsafe { &mut *(&raw mut STATE) };
    let (nearest, met) = nearest(s, f, start, end);
    if met == Met::Nothing {
        return -1;
    }
    for j in 0..(HIT_Z - HIT_X + 1) {
        s.frame.values[HIT_X + j] = f[FRAME_EYE_START + j]
            + nearest * f[FRAME_VIEW_START + FRAME_ROW_STRIDE * j + 3];
    }
    let hit = match met {
        Met::Ground => return 0,
        Met::Enemy(i, head) => {
            let (eye, dir) = enemy::ray_of(f);
            let at = [0, 1].map(|k| eye[k] + nearest * dir[k]);
            let event = s.enemies.units[i].shot(&ENEMIES[i], shot, head, at, [dir[0], dir[1]], &s.player);
            s.report(ENEMY_EVENTS, event);
            return 0;
        }
        Met::Level(hit) => hit,
        Met::Nothing => return -1, // returned above
    };
    for (id, &(start, end)) in s.mesh.targets.iter().enumerate() {
        if start <= hit && hit < end {
            let e = &mut s.entities[id];
            if e.kind == Kind::Lamp {
                // Any hit darkens a lamp, whatever its armor.
                e.state = 1;
                let i = id - LIGHT;
                for (k, slot) in s.lighting.slots.iter().enumerate() {
                    if slot.light == i {
                        s.frame.values[FRAME_LIGHTS_START + FRAME_LIGHTS_LEN / 2 + k * FRAME_ROW_STRIDE + 3] = 0.;
                    }
                }
            }
            // Piercing below the target's armor deals nothing. No current
            // target has a head zone, so every hit counts as a body hit.
            let dealt = shot.against(e.armor as u32, false);
            let before = e.hp;
            if dealt == 0 || before == 0 {
                return 0;
            }
            let left = (before as u32).saturating_sub(dealt) as u16;
            e.hp = left;
            let lift = e.kind == Kind::Lift;
            if lift || e.kind == Kind::Slab {
                // The frame has two damage slots: the lift, then the slab.
                let door = !lift as usize;
                let frame = &mut s.frame.values;
                if before == DOOR.hp {
                    let origin = DOOR_ORIGINS + 2 * door;
                    frame[origin] = frame[HIT_X];
                    frame[origin + 1] = frame[HIT_Y] - if lift { s.doors[0].height() } else { 0. };
                }
                frame[DOOR_DAMAGE + door] = cracks(left);
                if lift {
                    frame[DOOR_ACTION] = 0.;
                }
            }
            // Destroy once, on the transition to zero.
            if left > 0 {
                return 0;
            }
            // Keep the removed triangles after the rebuilt mesh for the dissolve.
            // Stacked crates are emitted together, bottom first.
            let last = entity::destroy(&mut s.entities[..TARGETS], id);
            let stop = s.mesh.targets[last].1;
            let tail = s.mesh.nv - (stop - start);
            s.mesh.verts.copy_within(start..stop, tail);
            let changes = s.rebuild();
            s.report(WORLD_CHANGES, changes);
            return s.mesh.nv as i32;
        }
    }
    0
}

#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn broken_lights() -> u32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &*(&raw const STATE) };
    (0..BREAKABLE).map(|i| (dark(&s.entities, i) as u32) << i).sum()
}

/// Coordinate `axis` of light `i` in render metres, for the glass it sheds.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn light_at(i: usize, axis: usize) -> f32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    lpos(unsafe { &(&(*(&raw const STATE)).lighting.level.lights)[i] })[axis]
}

#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn boost_time() -> f32 {
    unsafe { (*(&raw const STATE)).boost as f32 * DT }
}

/// The island's plants (0), the corners of their models (1) or those of all
/// triangles (2), once it is grown.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn island_count(of: usize) -> usize {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &(*(&raw const STATE)).island };
    [s.nplants, s.models.nc, s.models.ni][of.min(2)]
}

#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn mesh_count() -> usize {
    unsafe { (*(&raw const STATE)).mesh.nv }
}

#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn interact(at: f64) {
    advance_to(at);
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    if s.hack.open || s.at_lock() {
        let event = s.hack.act();
        return s.report(HACK_EVENTS, event);
    }
    // A damaged lift is stuck.
    if s.entities[LIFTS[s.near]].hp == DOOR.hp && !s.health.dead() {
        s.doors[s.near].interact(&s.player, &s.collision.lift[s.near]);
    }
}

// Development API (feature `map-walk`, #155): the structural records of each
// catalog map, in catalog order, written by build.rs.
#[cfg(feature = "map-walk")]
mod map_walk {
    use crate::{scatter::Run, structure::Part};
    include!(concat!(env!("OUT_DIR"), "/map_parts.rs"));
    /// Words of one record: its kind, turn, place, size, arguments, layers,
    /// flags and target.
    pub const WORDS: usize = 17;
    pub static mut RECORDS: [i16; 1024 * WORDS] = [0; 1024 * WORDS];

    /// Write every record of map `map` and return their number (#212).
    pub fn records(map: usize) -> usize {
        // SAFETY: single-threaded, non-reentrant wasm instance.
        let out = unsafe { &mut *(&raw mut RECORDS) };
        let mut n = 0;
        crate::scatter::expand(MAPS[map].0, MAPS[map].1, |p| {
            let ([x, y, z], [w, l, h], [a, b, c, d], [side, bottom, top]) = (p.at, p.size, p.arg, p.mat.map(i16::from));
            let words = [p.kind as i16, p.turn as i16, x, y, z, w, l, h, a, b, c, d, side, bottom, top, p.flags as i16, p.target as i16];
            out[n * WORDS..][..WORDS].copy_from_slice(&words);
            n += 1;
        });
        n
    }
}

/// The records the wasm expands for map `map`: how many, and where they are.
#[cfg(feature = "map-walk")]
#[unsafe(no_mangle)]
pub extern "C" fn map_records(map: usize) -> usize {
    map_walk::records(map)
}

#[cfg(feature = "map-walk")]
#[unsafe(no_mangle)]
pub extern "C" fn map_records_at() -> *const i16 {
    (&raw const map_walk::RECORDS).cast()
}

/// Replace the world's collision with map `map` and put the feet at gameplay
/// `(x, y, z)` in metres, facing +Y. Returns the solid count.
#[cfg(feature = "map-walk")]
#[unsafe(no_mangle)]
pub extern "C" fn map_load(map: usize, x: f32, y: f32, z: f32) -> i32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    s.load_map(map_walk::MAPS[map]);
    s.player.pos = [x, y, z];
    s.player.vz = 0.;
    s.player.airborne = false;
    s.player.yaw = 0.;
    s.before = (s.player.pos, s.doors[s.near].lift);
    s.collision.nsolid as i32
}

/// Development API (feature `level-data`, #264): the level's solids, or its
/// walkable supports: how many, and where they are.
#[cfg(feature = "level-data")]
#[unsafe(no_mangle)]
pub extern "C" fn collision_count(supports: bool) -> usize {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let c = unsafe { &(*(&raw const STATE)).collision };
    if supports { c.nsupport } else { c.nsolid }
}

#[cfg(feature = "level-data")]
#[unsafe(no_mangle)]
pub extern "C" fn collision_at(supports: bool) -> *const f32 {
    // SAFETY: only form raw addresses of fields in static storage.
    unsafe {
        let c = &raw const STATE.collision;
        if supports { (&raw const (*c).support).cast() } else { (&raw const (*c).solid).cast() }
    }
}

impl State {
    /// One tick of the player, the door and the pickups.
    fn step(&mut self) {
        let s = self;
        if GAME {
            s.tension.tick();
            let (event, restart) = s.health.tick();
            s.report(SUIT_EVENTS, event);
            if restart {
                s.start();
                s.clock.restart();
                s.lighting.combine([1.; BAKE_PARTS - 1]);
                return s.report(WORLD_CHANGES, LIFT_MOVED | WORLD_REBUILT | PROBES_CHANGED | CONTACT_CHANGED | RESTARTED);
            }
        }
        // The page draws one lift: the nearer. Nobody sees both.
        if ISLAND {
            s.near = if s.place != PLACE_LEVEL { airlock::OUTER } else if s.player.pos[1] * 200. > LOCK as f32 { airlock::INNER } else { 0 };
            s.frame.values[DOOR_DAMAGE] = cracks(s.entities[LIFTS[s.near]].hp);
        }
        s.before = (s.player.pos, s.doors[s.near].lift);
        let held = |bit: u32| ((s.keys >> bit) & 1) as f32;
        let (strafe, fwd) = if GAME && (s.health.dead() || s.hack.open) { (0., 0.) } else { (held(0) - held(1) + s.stick[0], held(2) - held(3) + s.stick[1]) };
        let l = strafe * strafe + fwd * fwd;
        let (sy, cy) = (sn(s.player.yaw), cs(s.player.yaw));
        let speed = if GAME && s.boost > 0 { 6.75 } else { 4.5 };
        if GAME {
            s.boost = s.boost.saturating_sub(1);
        }
        let k = speed * DT / if l > 1. { sqr(l) } else { 1. };
        // Reverse if someone enters the closing door's travel.
        let c = &mut s.collision;
        if LIFTED {
            for (i, door) in s.doors.iter_mut().enumerate() {
                let r = c.lift[i];
                if s.entities[LIFTS[i]].hp == DOOR.hp {
                    door.advance(&s.player, &r);
                }
                // The slab's solid rises with it before the move, so the body passes
                // once the underside clears its head.
                let lift = door.height();
                if c.moving[i] < c.nsolid {
                    c.solid[c.moving[i]] = [r[0], r[1], r[2] + lift, r[3], r[4], r[5] + lift];
                }
            }
        }
        let mut d = [(cy * strafe + sy * fwd) * k, (cy * fwd - sy * strafe) * k];
        let outside = GAME && s.place >= PLACE_GROWN;
        if outside {
            // The ground where the step ends, as one more level support.
            let [x, y, _] = s.player.pos;
            let z = s.island.tread(s.player.pos, &mut d);
            c.support[c.nsupport] = [x - 1., y - 1., x + 1., y + 1., z, z, 0.];
        }
        s.player.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport + outside as usize], d, DT);
        for id in 0..TARGETS * GAME as usize {
            let e = &mut s.entities[id];
            if e.state != 0 || !s.player.touches_pickup(e.at) {
                continue;
            }
            match e.kind {
                Kind::Boost => s.boost = 20 * clock::TICKS as u32,
                Kind::Health if s.health.restore() => s.frame.report(SUIT_EVENTS, HEALTH_RESTORED),
                _ => continue,
            }
            e.state = 1;
            let changes = s.rebuild();
            s.report(WORLD_CHANGES, changes);
        }
        if GAME && s.place == PLACE_LEVEL {
            s.prowl();
        }
        if ISLAND {
            s.cycle();
        }
    }

    /// Hit the player from gameplay (x, y).
    fn hurt(&mut self, damage: u32, from: [f32; 2]) {
        let event = self.health.hit(damage);
        if event == 0 {
            return;
        }
        let (dx, dy) = (from[0] - self.player.pos[0], from[1] - self.player.pos[1]);
        let l = mx(sqr(dx * dx + dy * dy), 1e-3);
        let (sy, cy) = (sn(self.player.yaw), cs(self.player.yaw));
        self.frame.values[HURT_RIGHT] = (dx * cy - dy * sy) / l;
        self.frame.values[HURT_AHEAD] = (dx * sy + dy * cy) / l;
        self.report(SUIT_EVENTS, event);
        if self.health.dead() {
            // A charge or a held scope ends with the player.
            // SAFETY: as in start().
            unsafe { (*(&raw mut WEAPON)).event(EVENT_RESET, self.clock.ms()) };
        }
    }

    /// Add to the changes or events (`slot`) that the next frame reports.
    fn report(&mut self, slot: usize, bits: usize) {
        self.frame.report(slot, bits);
        if GAME {
            self.tension.report(slot, bits);
        }
    }
}

/// Pose the camera for a capture: render x and z, yaw, pitch and the feet's
/// height in metres, for the terminal's upper tunnel (#156).
#[cfg(feature = "diagnostics")]
#[unsafe(no_mangle)]
pub extern "C" fn pose(x: f32, z: f32, yaw: f32, pitch: f32, feet: f32) {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    s.player.pos = [x, -z, feet];
    s.player.yaw = yaw;
    s.player.pitch = pitch;
    s.before = (s.player.pos, s.doors[s.near].lift);
}

/// Bring the game to `now` and write what to draw then to ptr(PTR_FRAME):
/// view-projection, eye and time, the light slots, door height and action. The
/// eye, the door and the bolts lie between the last two ticks; the aim is the
/// present one. Returns the weapon's state, packed as STATE_* in src/layout.rs, or 0
/// from the core alone.
#[unsafe(no_mangle)]
pub extern "C" fn frame(now: f64, aspect: f32) -> u32 {
    let now = advance_to(now);
    if GAME {
        draw_bolts(now);
    }
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    s.aspect = aspect;
    s.view(now, aspect);
    s.frame.read = true;
    // SAFETY: as above; the weapon is a static of its own.
    if GAME { unsafe { (*(&raw mut WEAPON)).update(now) } } else { 0 }
}

impl State {
    fn view(&mut self, now: f64, aspect: f32) {
        let s = self;
        let dt = (now - s.frame.time) as f32 * 0.001;
        s.frame.time = now;
        let part = s.clock.part();
        let between = |a: f32, b: f32| a + (b - a) * part;
        let ([ax, ay, az], [bx, by, bz]) = (s.before.0, s.player.pos);
        // At 0 HP the view sinks towards the deck. Only the drawing does.
        let sinking = if GAME { s.health.sinking(part) } else { 0. };
        let height = EYE_HEIGHT - 1.3 * smooth(mn(sinking * 1.5, 1.));
        let [ex, ey, ez] = to_render([between(ax, bx), between(ay, by), between(az, bz) + height]);
        let view = camera(s.player.yaw, s.player.pitch, [ex, ey, ez], aspect);
        s.frame.values[..FRAME_VIEW_LEN].copy_from_slice(&view);
        let forward = [view[3], view[7], view[11]];
        let t = if cfg!(feature = "diagnostics") { 0. } else { (now / 1000.) as f32 };
        let lift = if LIFTED { gameplay::raised(between(s.before.1, s.doors[s.near].lift)) } else { 0. };
        if s.frame.values[DOOR_HEIGHT] != lift {
            s.frame.values[DOOR_HEIGHT] = lift;
            s.report(WORLD_CHANGES, LIFT_MOVED);
        }
        if GAME {
            s.enemies.draw(part);
            s.frame.values[HEALTH] = s.health.left() as f32;
            s.frame.values[SHIELD] = s.health.shield();
            s.frame.values[DOWN] = sinking;
            s.frame.values[INTENSITY] = s.tension.level(&s.health) as f32;
            s.hack.draw();
            s.frame.values[PLACE] = s.place as f32;
            s.frame.values[DOOR_ACTION] = if s.at_lock() {
                if s.hack.ready() { 2. } else if s.hack.solved { 3. } else { 0. }
            } else if s.entities[LIFTS[s.near]].hp < DOOR.hp || !s.player.in_reach(&s.collision.lift[s.near]) {
                0.
            } else if s.doors[s.near].opening {
                -1.
            } else {
                1.
            };
        }
        // A new game starts with its lights up, and captures jump between poses.
        let cut = cfg!(feature = "diagnostics") || s.lighting.slots.iter().all(|k| k.light == NO_LIGHT.light);
        // Lamps behind a shut door show nothing, so they take no slot.
        s.lighting.hidden = [s.place != PLACE_LEVEL, ISLAND && s.place == PLACE_LEVEL && s.doors[airlock::INNER].lift == 0.];
        s.lighting.select(s.player.pos, [ex, ey, ez], forward, dt, cut);
        let mut on = [1.; BAKE_PARTS - 1];
        let fr = &mut s.frame.values;
        fr[FRAME_EYE_START] = ex;
        fr[FRAME_EYE_START + 1] = ey;
        fr[FRAME_EYE_START + 2] = ez;
        fr[FRAME_EYE_START + 3] = t;
        // Each lamp's diffuser glows with its own tint, squared to keep its hue
        // through ACES, at its live power.
        let mut live = [1.; MAX_LIGHTS];
        for (i, l) in s.lighting.level.lights.iter().enumerate() {
            // A failing tube goes dark in bursts, panel and light together.
            if dark(&s.entities, i) || l.flicker && rnd((t * 1.5) as i32, 1, 5) > 0.6 && rnd((t * 15.) as i32, 0, 5) > 0.5 {
                live[i] = 0.;
            }
            if i < BAKE_PARTS - 1 {
                on[i] = live[i];
            }
            let tint = l.tint();
            for j in 0..3 {
                s.lighting.lamps[i][j] = tint[j] * tint[j] * steady(l) * live[i] / lights::OUTPUT;
            }
        }
        // The room to mirror (src/reflections.js), turned to render axes.
        let v = s.lighting.room.map(|v| v as f32 / 100.);
        fr[ROOM_START..ROOM_START + 6].copy_from_slice(&[v[0], v[2], -v[4], v[3], v[5], -v[1]]);
        // Two equal banks of vec4s: position/radius, then color/intensity. Then
        // each slot's clip boxes: scale, offset, (floor, shadow, broken, light).
        const BANK: usize = FRAME_LIGHTS_LEN / 2;
        for (k, slot) in s.lighting.slots.iter().enumerate() {
            let pos = FRAME_LIGHTS_START + k * FRAME_ROW_STRIDE;
            let color = pos + BANK;
            let clips = FRAME_CLIP_START + k * CLIP_BOXES * 12;
            let i = slot.light;
            if i >= MAX_LIGHTS {
                // An empty slot: dark, with a radius to divide by.
                fr[pos + 3] = 1.;
                fr[color + 3] = 0.;
                fr[clips + 11] = -1.;
                continue;
            }
            let l = &s.lighting.level.lights[i];
            let (p, tint) = (lpos(l), l.tint());
            for j in 0..3 {
                fr[pos + j] = p[j];
                fr[color + j] = tint[j];
            }
            fr[pos + 3] = radius(l);
            fr[color + 3] = steady(l) * live[i] * slot.fade;
            for (b, rows) in s.lighting.level.clips[i].iter().enumerate() {
                let out = &mut fr[clips + b * 12..][..12];
                out.copy_from_slice(rows);
                out[10] = dark(&s.entities, i) as u8 as f32;
            }
        }
        // Bounce light follows the panels that light it: sum the bake's parts
        // again when one goes dark or comes back, and tell JS to upload them.
        if on != s.lighting.on && s.place == PLACE_LEVEL {
            s.lighting.combine(on);
            s.report(WORLD_CHANGES, PROBES_CHANGED);
        }
    }
}

#[cfg(test)]
#[path = "../rooms.rs"]
mod rooms;
