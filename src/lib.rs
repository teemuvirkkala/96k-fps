//! Deterministic game generator. The wasm instance is single-threaded and has
//! no imports, so calls from JavaScript cannot re-enter an export.
#![cfg_attr(not(test), no_std)]
#![allow(non_snake_case)]
// The core page (#339) compiles the game's modules and calls none of them.
#![cfg_attr(not(feature = "game"), allow(dead_code, unused_imports))]

#[cfg(not(test))]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[path = "core/clock.rs"]
mod clock;
#[path = "core/collision.rs"]
mod collision;
#[path = "core/door.rs"]
mod door;
mod gameplay;
mod health;
#[path = "core/encode.rs"]
mod encode;
mod enemy;
mod entity;
mod weapon_mesh;
#[path = "core/geometry.rs"]
mod geometry;
mod island;
mod island_view;
mod plant;
mod airlock;
mod hack;
#[path = "core/layout.rs"]
mod layout;
#[path = "core/level.rs"]
mod level;
#[path = "core/lighting.rs"]
mod lighting;
// Light coverage and probes for room graphs (#154); runtime tests use it.
#[path = "core/lights.rs"]
mod lights;
#[path = "core/light_pack.rs"]
mod light_pack;
#[path = "core/materials.rs"]
mod materials;
#[path = "core/math.rs"]
mod math;
mod mesh;
#[path = "core/movement.rs"]
mod movement;
mod music;
#[path = "core/part_pack.rs"]
mod part_pack;
#[path = "core/ray.rs"]
mod ray;
#[path = "core/scatter.rs"]
mod scatter;
#[path = "core/simd.rs"]
mod simd;
#[path = "core/state.rs"]
mod state;
#[path = "core/structure.rs"]
mod structure;
#[path = "core/synth.rs"]
mod synth;
mod world;
#[cfg(any(test, feature = "preview-api"))]
mod preview;
#[cfg(feature = "bench")]
mod bench;

/// Whether this is the game. Without it only the core is left (#339): the
/// linker drops what nothing calls, and the game's exports go with the feature.
const GAME: bool = cfg!(feature = "game");

use clock::DT;
use collision::*;
use entity::{Entity, Kind, DOOR};
use geometry::*;
use layout::*;
use level::*;
use lighting::*;
use materials::*;
use math::*;
use movement::*;
use ray::*;
use state::*;
use world::*;

/// The game's state around the core's (src/core/state.rs). As that, it starts as zeros.
#[repr(C)] // the small fields first, as there
struct State {
    entities: [Entity; entity::MAX], // ENTITIES in play, then unused ones
    boost: u32, // ticks of the speed boost left
    health: health::Health,
    tension: music::Tension,
    place: usize, // PLACE_*, see src/airlock.rs
    hack: hack::Hack,
    // The viewport that places the muzzle (see aim_pose).
    aspect: f32,
    narrow: bool,
    core: Core,
    enemies: enemy::Enemies,
    island: island::Island,
    outside: island_view::View,
}

static mut STATE: State = State {
    core: Core::NEW,
    entities: [Entity::NONE; entity::MAX],
    boost: 0,
    health: health::Health::NEW,
    tension: music::Tension::NEW,
    enemies: enemy::Enemies::NEW,
    island: island::Island::NEW,
    outside: island_view::View::NEW,
    place: PLACE_LEVEL,
    hack: hack::Hack::NEW,
    aspect: 0.,
    narrow: false,
};

impl State {
    /// Put every entity back as the level data states them.
    fn spawn(&mut self) {
        for (e, s) in self.entities.iter_mut().zip(&ENTITIES) {
            *e = Entity::new(s);
        }
    }

    /// Everything play changes, as a new game has it, and the world built again
    /// (see `Core::start`).
    fn start(&mut self) {
        let s = self;
        s.core.start();
        if !GAME {
            s.core.rebuild(0, true, |p| Some(*p), |_| {});
            return;
        }
        // SAFETY: single-threaded, non-reentrant wasm instance; no caller holds
        // a reference to the weapon or the bolts.
        unsafe {
            WEAPON = gameplay::Weapon::new();
            PROJECTILE_COUNT = 0;
            PROJECTILE_EVENT_COUNT = 0;
        }
        s.boost = 0;
        s.health = health::Health::NEW;
        s.tension = music::Tension::NEW;
        s.place = PLACE_LEVEL;
        s.hack = hack::Hack::NEW;
        s.spawn();
        s.enemies.spawn();
        s.model();
        // The bay door may start damaged.
        let hp = const { if LIFTED { ENTITIES[FIXED_DOOR].hp } else { DOOR.hp } };
        if hp < DOOR.hp {
            let frame = &mut s.core.frame.values;
            frame[DOOR_DAMAGE + 1] = cracks(hp);
            frame[DOOR_ORIGINS + 2] = -0.32;
            frame[DOOR_ORIGINS + 3] = 1.65;
        }
        s.rebuild();
    }

    /// A new game's entities, with no world built yet.
    #[cfg(test)]
    fn fresh() -> Box<State> {
        // SAFETY: every field is valid as zeros.
        let mut s = unsafe { Box::<State>::new_zeroed().assume_init() };
        s.core.lighting.level.unpack(LEVELS[0]);
        s.spawn();
        s
    }

    /// Destroy exactly the entities in `mask`, one bit each.
    #[cfg(test)]
    fn raze(&mut self, mask: u64) {
        for (i, e) in self.entities.iter_mut().enumerate() {
            e.hp = if mask >> i & 1 != 0 { 0 } else { ENTITIES.get(i).map_or(0, |s| s.hp) };
        }
        self.core.gone = mask;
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
    unsafe { (*(&raw const STATE)).core.materials.ts }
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
    if !s.core.load(side) {
        return 0;
    }
    s.start();
    s.core.lighting.bake(&s.core.materials.mean);
    if ISLAND {
        s.island.plan(if seed == 0 { ISLAND_SEED } else { seed });
        s.outside.reset();
    }
    s.core.mesh.nv as i32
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
    let s = unsafe { &mut (*(&raw mut STATE)).core.materials };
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
    let s = unsafe { &mut (*(&raw mut STATE)).core.materials };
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
            PTR_ALBEDO => (*s).core.materials.albedo.ptr(),
            PTR_NORMALS => (*s).core.materials.normals.ptr(),
            PTR_VERTICES => (&raw mut (*s).core.mesh.verts).cast(),
            PTR_FRAME => (&raw mut (*s).core.frame.values).cast(),
            PTR_PROBES => (&raw mut (*s).core.lighting.probe).cast(),
            PTR_DETAIL => (&raw mut (*s).core.materials.detail).cast(),
            PTR_BLOCKS => (*s).core.materials.blocks,
            PTR_LAMPS => (&raw mut (*s).core.lighting.level.buffer).cast(),
            PTR_STALE => (&raw mut (*s).core.lighting.stale).cast(),
            #[cfg(feature = "game")]
            PTR_PARTS => (&raw mut (*s).enemies.parts).cast(),
            #[cfg(feature = "game")]
            PTR_PART_MESH => (&raw mut (*s).enemies.mesh).cast(),
            #[cfg(feature = "game")]
            PTR_ISLAND => (&raw mut (*s).island.ground).cast(),
            #[cfg(feature = "game")]
            PTR_ISLAND_COVER => (&raw mut (*s).island.cover).cast(),
            #[cfg(feature = "game")]
            PTR_ISLAND_PLANTS => (&raw mut (*s).island.plants).cast(),
            #[cfg(feature = "game")]
            PTR_ISLAND_VIEW => (&raw mut (*s).outside).cast(),
            #[cfg(feature = "game")]
            PTR_MODELS => (&raw mut (*s).island.models.corners).cast(),
            #[cfg(feature = "game")]
            PTR_MODEL_INDICES => (&raw mut (*s).island.models.triangles).cast(),
            #[cfg(feature = "game")]
            PTR_MODEL_TABLE => (&raw mut (*s).island.models.table).cast(),
            #[cfg(feature = "game")]
            PTR_HACK => (&raw mut (*s).hack.rows).cast(),
            PTR_FILL => (&raw mut (*s).core.lighting.fill).cast(),
            #[cfg(feature = "diagnostics")]
            PTR_HEIGHT => (*s).core.materials.height.ptr(),
            // Unknown selectors historically alias contact, including height in production.
            PTR_CONTACT => (&raw mut (*s).core.collision.contact).cast(),
            _ => (&raw mut (*s).core.collision.contact).cast(),
        }
    }
}

// Host fixtures hit the crosshair target with a given damage and piercing.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn shoot(damage: u32, piercing: u32) -> i32 {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    let mut ray = [0.; FRAME_EYE_START + 3];
    ray.copy_from_slice(&s.core.frame.values[..FRAME_EYE_START + 3]);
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
    // SAFETY: single-threaded, non-reentrant wasm instance; the weapon is a static of
    // its own.
    let (s, zoom) = unsafe { (&mut *(&raw mut STATE), if GAME { (*(&raw const WEAPON)).zoom(now) } else { 1. }) };
    if !GAME || !s.health.dead() && !s.hack.open {
        s.core.turn(dyaw / zoom, dpitch / zoom);
    }
}

/// Launch an accepted shot at `now` from the current aim and the equipped
/// muzzle at rest. The eye is the last tick's, and the aspect and layout are the
/// last frame's. The ray and all flight parameters are snapshotted here.
/// At capacity the bolt is dropped; its energy is already spent.
fn launch(shot: &gameplay::Shot, now: f64) {
    unsafe {
        let count = &mut *(&raw mut PROJECTILE_COUNT);
        let s = &*(&raw const STATE);
        if *count == PROJECTILE_CAPACITY || s.core.mesh.nv == 0 { return; }
        // No aspect is known before the first frame.
        let aspect = if s.aspect > 0. { s.aspect } else { 1. };
        let (muzzle_x, muzzle_y) = gameplay::muzzle(shot.slot, aspect, s.narrow, shot.scope);
        let eye = s.core.player.eye();
        let mut ray = [0.; FRAME_EYE_START + 3];
        ray[..FRAME_VIEW_LEN].copy_from_slice(&camera(s.core.player.yaw, s.core.player.pitch, eye, aspect));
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
                events[*event_count] = [s.core.frame.values[HIT_X], s.core.frame.values[HIT_Y], s.core.frame.values[HIT_Z], b.hit.damage as f32, result as f32];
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
        if (*state).core.pass(at) && GAME {
            let frame = &mut (*state).core.frame.values;
            frame[SUIT_EVENTS] = 0.;
            frame[ENEMY_EVENTS] = 0.;
            frame[HACK_EVENTS] = 0.;
            PROJECTILE_EVENT_COUNT = 0;
        }
        while (*state).core.clock.due() {
            // Captures pose the camera themselves.
            if !cfg!(feature = "diagnostics") {
                (*state).step();
            }
            if GAME {
                fly((*state).core.clock.tick);
            }
        }
        (*state).core.clock.ms()
    }
}

/// Stop the clock at `at`. Nothing advances until resume, reloads included.
#[unsafe(no_mangle)]
pub extern "C" fn pause(at: f64) {
    advance_to(at);
    unsafe { (*(&raw mut STATE)).core.clock.paused = true; }
}

#[unsafe(no_mangle)]
pub extern "C" fn resume(at: f64) {
    advance_to(at);
    unsafe { (*(&raw mut STATE)).core.clock.paused = false; }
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
        s.hack.steer(held(keys, [x, y]) & !held(s.core.keys, s.core.stick));
    }
    s.core.keys = keys;
    s.core.stick = [x, y];
}
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn projectile_count() -> usize { unsafe { *(&raw const PROJECTILE_COUNT) } }
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn projectile_ptr() -> *const f32 { (&raw const PROJECTILE_RENDER).cast() }
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn projectile_event_count() -> usize { unsafe { *(&raw const PROJECTILE_EVENT_COUNT) } }
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn projectile_event_ptr() -> *const f32 { (&raw const PROJECTILE_EVENTS).cast() }

// The sound effects, by their number in assets/sounds/cues.json.
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn cue_count() -> usize { synth::count() }
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn cue_len(id: usize) -> usize { synth::length(id) }
#[cfg_attr(feature = "game", unsafe(no_mangle))] pub extern "C" fn synth(id: usize) -> *const f32 { synth::samples(id) }

// Aiming only selects a point. Damage and effects wait for the bolt.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn aim_distance() -> f32 {
    let s = unsafe { &*(&raw const STATE) };
    nearest(s, &s.core.frame.values, 0., 60.).0
}

/// The first thing on a ray.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Met {
    Nothing,
    /// A triangle of the level, by its first vertex.
    Level(usize),
    Ground,
    /// An enemy, and whether on its sensor.
    Enemy(usize, bool),
}

/// What the ray of view-projection `f` meets first within `start..end`, the
/// level or an enemy, and its depth. An enemy is met by its simulated boxes.
fn nearest(s: &State, f: &[f32], start: f32, end: f32) -> (f32, Met) {
    let (eye, dir) = enemy::ray_of(f);
    let ground = if s.place >= PLACE_GROWN { s.island.meet(eye, dir, start, end) } else { end };
    let (depth, hit) = intersect(&s.core, f, start, ground);
    match if s.place == PLACE_LEVEL { s.enemies.meet(f, start, depth) } else { None } {
        Some((depth, i, head)) => (depth, Met::Enemy(i, head)),
        None => (depth, if hit < s.core.mesh.nv { Met::Level(hit) } else if ground < end { Met::Ground } else { Met::Nothing }),
    }
}

// -1 in flight, 0 on impact, positive vertex count on rebuild.
fn trace(f: &[f32], shot: &gameplay::Hit, start: f32, end: f32) -> i32 {
    let s = unsafe { &mut *(&raw mut STATE) };
    let (nearest, met) = nearest(s, f, start, end);
    if met == Met::Nothing {
        return -1;
    }
    for j in 0..(HIT_Z - HIT_X + 1) {
        s.core.frame.values[HIT_X + j] = f[FRAME_EYE_START + j]
            + nearest * f[FRAME_VIEW_START + FRAME_ROW_STRIDE * j + 3];
    }
    let hit = match met {
        Met::Ground => return 0,
        Met::Enemy(i, head) => {
            let (eye, dir) = enemy::ray_of(f);
            let at = [0, 1].map(|k| eye[k] + nearest * dir[k]);
            let event = s.enemies.units[i].shot(&ENEMIES[i], shot, head, at, [dir[0], dir[1]], &s.core.player);
            s.report(ENEMY_EVENTS, event);
            return 0;
        }
        Met::Level(hit) => hit,
        Met::Nothing => return -1, // returned above
    };
    for (id, &(start, end)) in s.core.mesh.targets.iter().enumerate() {
        if start <= hit && hit < end {
            let e = &mut s.entities[id];
            if e.kind == Kind::Lamp {
                // Any hit darkens a lamp, whatever its armor.
                e.state = 1;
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
                let frame = &mut s.core.frame.values;
                if before == DOOR.hp {
                    let origin = DOOR_ORIGINS + 2 * door;
                    frame[origin] = frame[HIT_X];
                    frame[origin + 1] = frame[HIT_Y] - if lift { s.core.doors[0].height() } else { 0. };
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
            let stop = s.core.mesh.targets[last].1;
            s.core.unshadow((start, stop));
            let tail = s.core.mesh.nv - (stop - start);
            s.core.mesh.verts.copy_within(start..stop, tail);
            let changes = s.rebuild();
            s.core.frame.report(WORLD_CHANGES, changes);
            return s.core.mesh.nv as i32;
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
    lpos(unsafe { &(&(*(&raw const STATE)).core.lighting.level.lights)[i] })[axis]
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
    unsafe { (*(&raw const STATE)).core.mesh.nv }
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
    if s.entities[LIFTS[s.core.near]].hp == DOOR.hp && !s.health.dead() {
        s.core.doors[s.core.near].interact(&s.core.player, &s.core.collision.lift[s.core.near]);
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
    s.core.load_map(map_walk::MAPS[map]);
    s.core.player.pos = [x, y, z];
    s.core.player.vz = 0.;
    s.core.player.airborne = false;
    s.core.player.yaw = 0.;
    s.core.settle();
    s.core.collision.nsolid as i32
}

/// Development API (feature `level-data`, #264): the level's solids, or its
/// walkable supports: how many, and where they are.
#[cfg(feature = "level-data")]
#[unsafe(no_mangle)]
pub extern "C" fn collision_count(supports: bool) -> usize {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let c = unsafe { &(*(&raw const STATE)).core.collision };
    if supports { c.nsupport } else { c.nsolid }
}

#[cfg(feature = "level-data")]
#[unsafe(no_mangle)]
pub extern "C" fn collision_at(supports: bool) -> *const f32 {
    // SAFETY: only form raw addresses of fields in static storage.
    unsafe {
        let c = &raw const STATE.core.collision;
        if supports { (&raw const (*c).support).cast() } else { (&raw const (*c).solid).cast() }
    }
}

impl State {
    /// One tick of the player, the doors, the pickups and the enemies.
    fn step(&mut self) {
        const WALK: f32 = 4.5;
        let s = self;
        if !GAME {
            let d = s.core.step(true, WALK, |_| true);
            return s.core.walk(d, None);
        }
        s.tension.tick();
        let (event, restart) = s.health.tick();
        s.report(SUIT_EVENTS, event);
        if restart {
            s.start();
            s.core.clock.restart();
            s.core.lighting.combine([1.; BAKE_PARTS - 1]);
            return s.core.frame.report(WORLD_CHANGES, LIFT_MOVED | WORLD_REBUILT | PROBES_CHANGED | CONTACT_CHANGED | RESTARTED);
        }
        // The page draws one lift: the nearer. Nobody sees both.
        if ISLAND {
            s.core.near = if s.place != PLACE_LEVEL { airlock::OUTER } else if s.core.player.pos[1] * 200. > LOCK as f32 { airlock::INNER } else { 0 };
            s.core.frame.values[DOOR_DAMAGE] = cracks(s.entities[LIFTS[s.core.near]].hp);
        }
        let speed = if s.boost > 0 { 1.5 * WALK } else { WALK };
        s.boost = s.boost.saturating_sub(1);
        // A damaged lift is stuck.
        let mut d = s.core.step(!s.health.dead() && !s.hack.open, speed, |i| s.entities[LIFTS[i]].hp == DOOR.hp);
        let ground = (s.place >= PLACE_GROWN).then(|| {
            // The ground where the step ends, as one more level support.
            let [x, y, _] = s.core.player.pos;
            let z = s.island.tread(s.core.player.pos, &mut d);
            [x - 1., y - 1., x + 1., y + 1., z, z, 0.]
        });
        s.core.walk(d, ground);
        for id in 0..TARGETS {
            let e = &mut s.entities[id];
            if e.state != 0 || !s.core.player.touches_pickup(e.at) {
                continue;
            }
            match e.kind {
                Kind::Boost => s.boost = 20 * clock::TICKS as u32,
                Kind::Health if s.health.restore() => s.core.frame.report(SUIT_EVENTS, HEALTH_RESTORED),
                _ => continue,
            }
            e.state = 1;
            let room = host(s.core.lighting.level.hosts(), to_render(e.at));
            s.core.lighting.stale |= s.core.lighting.level.buffer.lists[room][0];
            let changes = s.rebuild();
            s.core.frame.report(WORLD_CHANGES, changes);
        }
        if s.place == PLACE_LEVEL {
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
        let (dx, dy) = (from[0] - self.core.player.pos[0], from[1] - self.core.player.pos[1]);
        let l = mx(sqr(dx * dx + dy * dy), 1e-3);
        let (sy, cy) = (sn(self.core.player.yaw), cs(self.core.player.yaw));
        self.core.frame.values[HURT_RIGHT] = (dx * cy - dy * sy) / l;
        self.core.frame.values[HURT_AHEAD] = (dx * sy + dy * cy) / l;
        self.report(SUIT_EVENTS, event);
        if self.health.dead() {
            // A charge or a held scope ends with the player.
            // SAFETY: as in start().
            unsafe { (*(&raw mut WEAPON)).event(EVENT_RESET, self.core.clock.ms()) };
        }
    }

    /// Add to the events (`slot`) of the game that the next frame reports. They also
    /// move the music.
    fn report(&mut self, slot: usize, bits: usize) {
        self.core.frame.report(slot, bits);
        self.tension.report(slot, bits);
    }
}

/// Pose the camera for a capture: render x and z, yaw, pitch and the feet's
/// height in metres, for the terminal's upper tunnel (#156).
#[cfg(feature = "diagnostics")]
#[unsafe(no_mangle)]
pub extern "C" fn pose(x: f32, z: f32, yaw: f32, pitch: f32, feet: f32) {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    s.core.player.pos = [x, -z, feet];
    s.core.player.yaw = yaw;
    s.core.player.pitch = pitch;
    s.core.settle();
}

/// Bring the game to `now` and write what to draw then to ptr(PTR_FRAME):
/// view-projection, eye and time, door height and action, and the lamps' live
/// power to ptr(PTR_LAMPS). The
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
    s.core.frame.read = true;
    // SAFETY: as above; the weapon is a static of its own.
    if GAME { unsafe { (*(&raw mut WEAPON)).update(now) } } else { 0 }
}

impl State {
    fn view(&mut self, now: f64, aspect: f32) {
        let s = self;
        if !GAME {
            return s.core.view(now, aspect, EYE_HEIGHT, true, |_, _| (false, false));
        }
        let part = s.core.clock.part();
        // At 0 HP the view sinks towards the deck. Only the drawing does.
        let sinking = s.health.sinking(part);
        let height = EYE_HEIGHT - 1.3 * smooth(mn(sinking * 1.5, 1.));
        // The lamps behind the airlock's shut door give no light: what lies there is
        // not drawn, or cannot be seen.
        let inside = s.place == PLACE_LEVEL;
        let hidden = [!inside, ISLAND && inside && s.core.doors[airlock::INNER].lift == 0.];
        s.core.view(now, aspect, height, inside, |i, l| (hidden[(l.at[1] > LOCK as i32) as usize], dark(&s.entities, i)));
        s.enemies.draw(part);
        for i in 0..ENEMY_PARTS {
            let row = &s.enemies.parts[i];
            let room = host(s.core.lighting.level.hosts(), [row[9], row[10], row[11]]) as f32;
            s.enemies.parts[ENEMY_PARTS + i / 16][i % 16] = room;
        }
        s.hack.draw();
        let action = if s.at_lock() {
            if s.hack.ready() { 2. } else if s.hack.solved { 3. } else { 0. }
        } else if s.entities[LIFTS[s.core.near]].hp < DOOR.hp || !s.core.player.in_reach(&s.core.collision.lift[s.core.near]) {
            0.
        } else if s.core.doors[s.core.near].opening {
            -1.
        } else {
            1.
        };
        let frame = &mut s.core.frame.values;
        // Enemies leave with the level, and a restart brings them back.
        frame[PART_COUNT] = if inside { ENEMY_PARTS as f32 } else { 0. };
        frame[HEALTH] = s.health.left() as f32;
        frame[SHIELD] = s.health.shield();
        frame[DOWN] = sinking;
        frame[INTENSITY] = s.tension.level(&s.health) as f32;
        frame[PLACE] = s.place as f32;
        frame[DOOR_ACTION] = action;
        if ISLAND {
            // SAFETY: as in frame(); the weapon is a static of its own.
            let sight = island_view::Sight::new(frame, unsafe { (*(&raw const WEAPON)).zoom(now) });
            let door = frame[DOOR_HEIGHT] > 0.;
            s.outside.look(&s.island, &sight, s.place, door);
        }
    }
}

#[cfg(test)]
#[path = "tests/lighting.rs"]
mod lighting_level;
#[cfg(test)]
#[path = "tests/ray.rs"]
mod ray_level;
#[cfg(test)]
#[path = "tests/movement_level.rs"]
mod movement_level;
#[cfg(test)]
#[path = "../rooms.rs"]
mod rooms;
