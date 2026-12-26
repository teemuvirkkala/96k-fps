//! Entities (#232, ADR-0072): crates, lamps, doors and pickups in one table.
//! The host includes this file to write the level's `ENTITIES`, and Wasm
//! copies them into the only game state they have. Only `core` is used.
//!
//! An entity's index is also the target ID of its triangles, if it has any.
#![allow(dead_code)]
use super::structure::{PIPE_CAP, PIPE_SIDES};

/// Entities a level may hold: the size of the runtime's table.
pub const MAX: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u8)]
pub enum Kind {
    Cargo,
    /// `state` is 1 once any shot has darkened it.
    Lamp,
    /// The lift door, which opens and closes.
    Lift,
    /// The bay door, which only breaks.
    Slab,
    /// A speed boost. `state` is 1 once it is collected.
    Boost,
    /// A health pickup. `state` as for a boost.
    Health,
}

/// How much damage something takes, and the piercing a shot needs to do any.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Durability {
    pub hp: u16,
    pub armor: u8,
}

// Defaults the host fills in. A kind added later must state its own. Enemies
// have recipes instead.
pub const CARGO: Durability = Durability { hp: 100, armor: 2 };
pub const LAMP: Durability = CARGO;
/// A fresh door. Its cracks show the difference from these hit points.
pub const DOOR: Durability = Durability { hp: 300, armor: 2 };
/// Armor of a reinforced door.
pub const REINFORCED: u8 = 3;
/// Armor of what takes no damage: more than any shot pierces.
pub const IMMUNE: u8 = 255;

/// An entity as the host writes it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Spawn {
    pub kind: Kind,
    pub hp: u16,
    pub armor: u8,
    /// Gameplay centimetres: the centre of its base, or a lamp's light.
    pub at: [i16; 3],
    /// The entity it stands on, or -1. Whatever stands on an entity follows it
    /// directly, so an entity and all it carries are one run of the table.
    pub on: i8,
}

impl Spawn {
    pub fn new(kind: Kind, durability: Option<Durability>, at: [i32; 3], on: i8) -> Spawn {
        let d = durability.unwrap_or(Durability { hp: 0, armor: IMMUNE });
        Spawn { kind, hp: d.hp, armor: d.armor, at: at.map(|v| v as i16), on }
    }
}

/// How a kind of enemy looks from outside, fights and falls (#273, ADR-0090),
/// from `assets/enemies/<id>.json`. Metres and ticks.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Recipe {
    /// Width, length and height of the box that shots and walls meet.
    pub size: [f32; 3],
    pub hp: u16,
    pub armor: u8,
    /// The sensor's box: the centre of its base, right, ahead and up of the
    /// middle of the body's. A hit on it counts as a head hit.
    pub sensor_at: [f32; 3],
    pub sensor_size: [f32; 3],
    pub sensor_armor: u8,
    /// Warning pulses and the ticks from one to the next.
    pub pulses: u32,
    pub every: u32,
    pub damage: u32,
    pub speed: f32,
    pub reach: f32,
    /// Ticks it stands still after a charge, and until it gives up looking.
    pub recover: u32,
    pub forget: u32,
    /// The most it can accelerate or brake, in m/s², and turn, in rad/s.
    pub grip: f32,
    pub turn: f32,
    /// The share of its speed that a collision gives back, and the friction of
    /// its sides along what it hits.
    pub bounce: f32,
    pub scrape: f32,
    /// A bolt changes its speed by this times the root of the bolt's damage.
    pub push: f32,
}

/// The states of an enemy as recipes name them, in the order of `Mode` in
/// src/applications/game/enemy.rs.
pub const STATES: [&str; 6] = ["repair", "search", "warning", "charge", "recover", "dead"];

/// A row of a model (#277): the operator, plus TWIN for a mirror image on the
/// left, plus COPY for each copy around the part's joint; then the material;
/// then lengths in centimetres right, ahead and up. HULL is a block between two
/// level rectangles: x0, x1, y0, y1 and z of the bottom and of the top. DRUM is
/// a cylinder across, given by the box around it. BLOCK is a hull with vertical
/// sides and lengths in half centimetres. MESH is a mesh of `assets/meshes`: which
/// one in place of the material, then where its origin goes and its faces.
pub type Shape = [i8; 12];
pub const HULL: i8 = 0;
pub const DRUM: i8 = 1;
pub const BLOCK: i8 = 2;
pub const MESH: i8 = 3;
pub const TWIN: i8 = 4;
pub const COPY: i8 = 8;

/// Vertices that a row makes.
pub fn vertices(row: &Shape) -> usize {
    let one = match row[0] % TWIN {
        DRUM => DRUM_VERTICES,
        MESH => 6 * row[5].max(0) as usize,
        _ => 36,
    };
    one * (row[0].max(0) / COPY) as usize * if row[0] & TWIN != 0 { 2 } else { 1 }
}

/// What turns a part about its joint, as recipes name it.
pub const MOTIONS: [&str; 4] = ["fixed", "lamp", "arm", "spin"];
/// Parts a model may have.
pub const MAX_PARTS: usize = 8;

/// A part of a model.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Joint {
    /// Where it turns, in centimetres right, ahead and up of the origin of the
    /// part it is on: 0 for the body, else that part's number from 1.
    pub at: [i8; 3],
    pub on: u8,
    /// Its place in MOTIONS.
    pub moves: u8,
    pub vertices: u16,
}

/// The angles of the lamp and the arm in radians, the blade's speed in rad/s,
/// the lamp's glow and how red it is.
pub type Pose = [f32; 5];

/// How a kind of enemy without legs looks, from its recipe.
#[derive(Clone, Copy)]
pub struct Model<'a> {
    /// Its first vertex in the buffer that all models share.
    pub first: usize,
    /// In the order of the parts they belong to.
    pub shapes: &'a [Shape],
    pub parts: &'a [Joint],
    /// One for each of STATES.
    pub poses: [Pose; STATES.len()],
}

/// An enemy as the host places it, in gameplay metres.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Enemy {
    pub at: [f32; 3],
    /// Quarter turns from facing south, as its room is turned.
    pub turn: u8,
    /// Its room's clear volume, low then high corner. It never leaves this. A
    /// walker's has no bounds.
    pub room: [f32; 6],
    pub recipe: Recipe,
    /// Its row in `MODELS`. A walker has none.
    pub model: usize,
}

/// Legs an enemy may have.
pub const MAX_LEGS: usize = 8;

/// One leg, in metres: its hip, right, ahead and up of the middle of the body's
/// base, and its two limbs. Legs of one group step together.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Leg {
    pub hip: [f32; 3],
    pub upper: f32,
    pub lower: f32,
    pub group: u8,
}

/// How an enemy with legs walks (#215, ADR-0093). Metres and ticks.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Gait {
    pub legs: [Leg; MAX_LEGS],
    pub count: usize,
    pub speed: f32,
    /// A foot this far from below its hip steps, this high, for so long.
    pub trigger: f32,
    pub height: f32,
    pub ticks: u32,
}

/// Radius of a foot, whose middle the lower limb ends in, in centimetres.
pub const FOOT: i32 = 5;
pub const DRUM_VERTICES: usize = 6 * (PIPE_SIDES + 2 * PIPE_CAP) as usize;
/// Vertices of a walker's body, upper limb and lower limb (src/applications/game/walker.rs).
pub const LIMBS: [usize; 3] = [4 * 36, 36 + DRUM_VERTICES, 36 + 2 * DRUM_VERTICES];

/// A walker of the level: its row in `WALKER_KINDS`, and the points it passes, again
/// and again. None if it stands.
pub struct Walker {
    pub kind: usize,
    pub route: &'static [[f32; 2]],
}

/// An entity in play. The runtime's table starts zeroed, so every field must
/// be valid as zeros.
#[derive(Clone, Copy)]
pub struct Entity {
    pub kind: Kind,
    /// Hit points left. Cargo, lamps and doors are gone at 0.
    pub hp: u16,
    pub armor: u8,
    pub on: i8,
    /// A small value whose meaning depends on the kind.
    pub state: u8,
    /// Gameplay metres.
    pub at: [f32; 3],
}

impl Entity {
    pub const NONE: Entity = Entity { kind: Kind::Cargo, hp: 0, armor: 0, on: 0, state: 0, at: [0.; 3] };

    pub fn new(s: &Spawn) -> Entity {
        Entity { kind: s.kind, hp: s.hp, armor: s.armor, on: s.on, state: 0, at: s.at.map(|cm| cm as f32 / 100.) }
    }
}

/// Destroy entity `id` and whatever stands on it. Returns the last one.
pub fn destroy(entities: &mut [Entity], id: usize) -> usize {
    let mut last = id;
    entities[id].hp = 0;
    while last + 1 < entities.len() && entities[last + 1].on >= id as i8 {
        last += 1;
        entities[last].hp = 0;
    }
    last
}
