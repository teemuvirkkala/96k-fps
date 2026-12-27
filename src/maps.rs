// Host-only map sources (#153). Reads the versioned JSON in assets/maps,
// resolves catalog references, assembly instances and overrides into the
// typed definitions of src/graph.rs, and reports every error with its file
// and field path. Only compact records leave the host: the page carries no
// JSON parser, no source names and no editor metadata.
// The build script uses only part of this API; tests and tools use the rest.
#![allow(dead_code)]
use super::graph::{
    self, Budget, Diagnostic, Edge, Face, Graph, Kind, Map, Op, Platform, PortDef, Ribs, RoomDef, Shell, Template, CATWALK_WIDTH, MAX_COORD, MAX_ROOMS, WALL, WALLS,
};
use super::lights::{self, Host, Light, MANY_LIGHTS, NO_LEVEL};
use super::mesh;
use super::entity::{self, Durability, Gait, Joint, Leg, Pose, Recipe, Shape, MAX_LEGS, MAX_PARTS, MOTIONS, STATES};
use super::scatter::{self, Run, Stream};
use super::structure::{self, Count, Part, BEVEL, BEVEL2, BOX, FIT, LIGHT, PIPE, RAIL, REST, SOLID};
use super::validate::{self, RouteDef, Validation};
use super::recipes::fields::{array, header, int_of, one_of, str_of, valid_id, Errors, Numbers, Obj};
use super::recipes::json::{parse, Json};
use std::collections::BTreeMap;
use std::fmt::Write;
use std::path::Path;

#[path = "mesh_source.rs"]
mod mesh_source;
pub use mesh_source::Sculpture;
#[cfg(test)]
#[path = "recipe_schema.rs"]
mod recipe_schema;
#[path = "music_source.rs"]
mod music_source;
#[cfg_attr(test, allow(unused_imports))]
pub use music_source::styles;

pub const OBJECT_VERSION: i16 = 2;
pub const MAX_MAPS: usize = 16;
pub const MAX_ASSEMBLIES: usize = 16;
pub const MAX_OBJECTS: usize = 32;
pub const MAX_ROUTES: usize = 8;
pub const MAX_FIXTURES: usize = 48;
pub const MAX_THEMES: usize = 16;
pub const MAX_BOXES: usize = 8;
pub const MAX_PIPES: usize = 8;
pub const MAX_ITEMS: usize = 20;
/// Details one theme may place in a host. Those that do not depend on the
/// host's size are counted before anything is placed.
pub const MAX_DETAILS: usize = 48;
pub const MAX_REPEAT: i32 = 32;
/// Vertices of all meshes in a room or connector, cargo included: about ten crates. As for
/// an enemy, measure a phone before raising it.
pub const MESH_VERTICES: usize = 2400;
/// Copies of one fixture box, such as the rungs of a cable tray.
pub const MAX_COPIES: i32 = 100;
/// Nesting of repeat and scatter.
pub const MAX_DEPTH: usize = 4;
/// Tries per scatter copy before the compiler gives up.
pub const SCATTER_TRIES: usize = 8;
/// Depth kept clear in front of every doorway, and at both ends of a
/// themed corridor.
pub const KEEP: i32 = 100;
/// Depth kept clear on each side of a window, for the view.
pub const VIEW: i32 = 20;
/// A solid detail stands within this distance of a wall, or entirely above
/// HEADROOM, so the middle of every room and corridor stays walkable.
pub const BAND: i32 = 60;
pub const HEADROOM: i32 = 200;
/// A `fill` leaves a free stretch shorter than this empty.
pub const MIN_STRETCH: i32 = 20;
/// A pickup's reserved space: the body standing on it.
pub const PICKUP_SPACE: [i32; 3] = [100, 100, 180];
pub const DECOR_VERSION: i16 = 3;
/// The default lamp of a room without themed lights.
pub const LAMP: Emitter =
    Emitter { at: [0; 3], glow: Glow { colour: Colour::Linear([40800, 37760, 33600]), intensity: 100, radius: 1200, shadow: true }, breakable: false };
/// A catwalk's deck unless it sets `thickness`: a grating.
pub const CATWALK_DECK: i32 = 10;

/// What only maps, enemies and meshes read from an object.
trait MapFields {
    fn seed_opt(&mut self, e: &mut Errors) -> Option<Option<u16>>;
    fn triple(&mut self, key: &'static str, e: &mut Errors) -> Option<[i32; 3]>;
    fn triple_opt(&mut self, key: &'static str, e: &mut Errors) -> Option<Option<[i32; 3]>>;
}

impl MapFields for Obj<'_> {
    fn seed_opt(&mut self, e: &mut Errors) -> Option<Option<u16>> {
        match self.get("seed") {
            None => Some(None),
            Some(v) => int_of(v, SEED, self.file, &self.field("seed"), e).map(|s| Some(s as u16)),
        }
    }

    fn triple(&mut self, key: &'static str, e: &mut Errors) -> Option<[i32; 3]> {
        let v = self.need(key, e)?;
        triple_of(v, self.file, &self.field(key), e)
    }

    fn triple_opt(&mut self, key: &'static str, e: &mut Errors) -> Option<Option<[i32; 3]>> {
        match self.get(key) {
            None => Some(None),
            Some(v) => triple_of(v, self.file, &self.field(key), e).map(Some),
        }
    }
}

fn triple_of(v: &Json, file: &str, path: &str, e: &mut Errors) -> Option<[i32; 3]> {
    match v {
        Json::Array(items) if items.len() == 3 => {
            let mut out = [0; 3];
            for (i, item) in items.iter().enumerate() {
                out[i] = int_of(item, SIGNED, file, &format!("{path}[{i}]"), e)?;
            }
            Some(out)
        }
        _ => {
            e.at(file, path, "expected [x, y, z] in centimetres");
            None
        }
    }
}

const LENGTH: (i32, i32) = (1, MAX_COORD);
const SIGNED: (i32, i32) = (-MAX_COORD, MAX_COORD);
const SEED: (i32, i32) = (0, 65535);
const HP: (i32, i32) = (1, 1000);
/// A door's cracks show what it lacks of a fresh door's hit points.
const DOOR_HP: (i32, i32) = (1, entity::DOOR.hp as i32);
const ARMOR: (i32, i32) = (0, 15);
const ISLAND_SEED: (i32, i32) = (1, SEED.1);
/// Quarter turns.
const TURN: (i32, i32) = (0, 3);
/// Heights over the floor and other lengths that may be 0.
const HEIGHT: (i32, i32) = (0, MAX_COORD);
const STEPS: (i32, i32) = (1, 1000);
const COUNT: (i32, i32) = (1, MAX_REPEAT);
const BOX_COPIES: (i32, i32) = (2, MAX_COPIES);
const PIPE_RADIUS: (i32, i32) = (1, 100);
/// A light's brightness in percent and its reach in centimetres.
const INTENSITY: (i32, i32) = (1, 400);
const LIGHT_RADIUS: (i32, i32) = (100, 3000);
const BYTE: (i32, i32) = (0, 255);
/// What a fixture's box and cargo may cut off their vertical edges.
const BEVELS: [i32; 3] = [0, 2, 4];
const CARGO_BEVELS: [i32; 2] = [0, 2];
/// `scatter` moves its copies in steps of this many centimetres.
const SPREAD_STEP: i32 = 10;

// ----- Source definitions -----

/// A gameplay object placed by a map. Positions are in the room's own
/// frame: centimetres from its floor centre before its turn.
#[derive(Clone, Debug, PartialEq)]
pub enum ObjectDef {
    /// A destructible door filling a connected opening `room.port`.
    Door { port: String, durability: Durability },
    /// A speed boost pickup.
    Boost { room: String, at: [i32; 3] },
    /// A health pickup.
    Health { room: String, at: [i32; 3] },
    /// An enemy of `assets/enemies`, facing south in its room's frame. One with
    /// legs walks through the rooms of `route` and back to its own.
    Enemy { enemy: String, room: String, at: [i32; 3], route: Vec<String> },
    /// A cargo box standing on `at` with its [X, Y, Z] size. Without a
    /// durability it is static. `bevel` chamfers its vertical edges.
    /// With a `mesh` of assets/meshes that is drawn, and `size` is not read.
    Cargo { room: String, at: [i32; 3], size: [i32; 3], breakable: Option<Durability>, bevel: bool, mesh: Option<String> },
    /// A weapon mode pickup, by its ID in assets/weapons.
    Weapon { weapon: String, room: String, at: [i32; 3] },
}

/// One extent of a fixture box: written in centimetres, or `"span"`, which
/// takes the length its placement offers and adds `Span`'s own.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Extent {
    Cm(i32),
    Span(i32),
}

/// One box of a fixture: centre of its base and its size, in the fixture's
/// own frame, and its render layers. A round pipe is the box around it.
#[derive(Clone, Debug, PartialEq)]
pub struct FixtureBox {
    pub at: [i32; 3],
    pub size: [Extent; 3],
    pub mat: [i8; 3],
    /// `BEVEL` or `BEVEL2`, or 0 for square edges.
    pub bevel: u8,
    /// A pipe along Y.
    pub round: bool,
    /// The box around this one of `Catalog::meshes`, which is drawn in its place.
    pub mesh: Option<usize>,
    /// Whether it blocks the body, if not as the fixture says.
    pub solid: Option<bool>,
    /// Leaves a contact shadow in a baked room.
    pub rest: bool,
    /// The texture tiles in world space instead of fitting each face.
    pub tile: bool,
    /// Further copies, each `step` from the one before.
    pub copies: i32,
    pub step: [i32; 3],
}

/// A light's colour: written out, or one of the two its theme names.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Colour {
    /// In the units of `Light::colour`.
    Linear([u16; 3]),
    Key,
    Accent,
}

impl Colour {
    /// The colour. Loading a theme replaces the named colours of its lights.
    fn linear(self) -> [u16; 3] {
        let Colour::Linear(c) = self else { unreachable!("resolved at load") };
        c
    }
}

/// What a fixture's light states.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Glow {
    pub colour: Colour,
    pub intensity: u16,
    pub radius: u16,
    pub shadow: bool,
}

/// What a light fixture emits, from `at` in the fixture's frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Emitter {
    pub at: [i32; 3],
    pub glow: Glow,
    /// A shot can break the fixture's first box, and the light goes out.
    pub breakable: bool,
}

/// A reusable detail: a few boxes, then pipes and then a mesh, whether they block, and
/// an optional light.
#[derive(Clone, Debug, PartialEq)]
pub struct Fixture {
    pub id: String,
    pub boxes: Vec<FixtureBox>,
    pub solid: bool,
    pub light: Option<Emitter>,
}

impl Fixture {
    /// The field that box `i` comes from, for diagnostics.
    fn field(&self, i: usize) -> String {
        let square = self.boxes.iter().filter(|b| !b.round && b.mesh.is_none()).count();
        match i.checked_sub(square) {
            None => format!("boxes[{i}]"),
            Some(_) if self.boxes[i].mesh.is_some() => "mesh".into(),
            Some(k) => format!("pipes[{k}]"),
        }
    }
}

/// Render layers by name: [side, bottom, top].
/// `alarm` always glows red, and `none` is not drawn.
pub const MATERIALS: [(&str, [i8; 3]); 12] = [
    ("trim", [2, 2, 2]),
    ("lamp", [2, 4, 2]),
    ("wall", [1, 1, 1]),
    ("strip", [7, 7, 7]),
    ("pipe", [3, 3, 3]),
    ("alarm", [11, 11, 11]),
    ("concrete", [80, 2, 2]),
    ("rock", [81, 2, 2]),
    ("hazard", [82, 2, 2]),
    ("depth-840", [83, 2, 2]),
    ("depth-836", [84, 2, 2]),
    ("none", [-1, -1, -1]),
];

/// One theme operation. Leaves place a fixture at a point relative to an
/// anchor of the host's clear volume; `repeat` and `scatter` copy an item.
#[derive(Clone, Debug, PartialEq)]
pub enum Item {
    Place {
        fixture: String,
        /// Placed as a light (`light`) or as a detail (`prefab`).
        light: bool,
        at: [i32; 3],
        /// −1, 0 or 1 per local axis: the low side, the centre or the high
        /// side of the host's clear volume. Z −1 is the floor, 1 the ceiling.
        anchor: [i32; 3],
        turn: u8,
        rgb: Option<Colour>,
        intensity: Option<u16>,
        /// A failing tube.
        flicker: bool,
        solid: Option<bool>,
        /// May overlap earlier details and run through a vault's arch.
        embed: bool,
    },
    Repeat { count: i32, offset: [i32; 3], item: Box<Node> },
    /// `count` copies, each moved by a seeded offset within ±`spread` in
    /// 10 cm steps, redrawn while it would block a doorway or overlap.
    Scatter { count: i32, spread: [i32; 3], item: Box<Node> },
    /// Copies of a `Place` along walls or the ceiling, as many as the host's
    /// size takes. Only at the top of a theme.
    Fill { along: Along, mode: Mode, skip: bool, item: Box<Node> },
    /// Drops the inherited item of the same name. Gone once a theme is loaded.
    Remove,
}

/// The surfaces a `fill` runs along.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Along {
    Sides,
    Ends,
    Walls,
    Ceiling,
}

impl Along {
    const NAMES: [(&'static str, Along); 4] =
        [("sides", Along::Sides), ("ends", Along::Ends), ("walls", Along::Walls), ("ceiling", Along::Ceiling)];

    fn name(self) -> &'static str {
        Along::NAMES.iter().find(|(_, a)| *a == self).unwrap().0
    }

    /// Indices into `Frame::surface`. A corridor has no end walls.
    fn surfaces(self, corridor: bool) -> &'static [usize] {
        match self {
            Along::Walls if !corridor => &[0, 1, 2, 3],
            Along::Sides | Along::Walls => &[0, 1],
            Along::Ends if corridor => &[],
            Along::Ends => &[2, 3],
            Along::Ceiling => &[4],
        }
    }
}

/// How a `fill` divides a surface.
#[derive(Clone, Debug, PartialEq)]
pub enum Mode {
    /// Copies this many centimetres apart, centred, as many as fit.
    Every(i32),
    /// One copy in each gap an earlier fill of this fixture left.
    Between(String),
    /// One copy over each stretch free of doorways.
    Stretch,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Node {
    pub item: Item,
    /// What a theme that extends this one calls the item, at the top only.
    pub name: Option<String>,
    /// Theme file and field path in it, for diagnostics.
    pub file: String,
    pub path: String,
}

impl Node {
    /// Details this item places, before any is. What a `fill` places depends
    /// on the host, so it is counted there.
    fn count(&self) -> usize {
        match &self.item {
            Item::Place { .. } => 1,
            Item::Fill { .. } | Item::Remove => 0,
            Item::Repeat { count, item, .. } | Item::Scatter { count, item, .. } => *count as usize * item.count(),
        }
    }
}

/// A theme as written (#220).
#[derive(Clone, Debug)]
struct ThemeSrc {
    id: String,
    file: String,
    extends: Option<String>,
    key: Option<[u8; 3]>,
    accent: Option<[u8; 3]>,
    items: Vec<Node>,
}

/// A named set of lights and details for rooms and corridors, with what it
/// inherits and its colours worked out.
#[derive(Clone, Debug, PartialEq)]
pub struct Theme {
    pub id: String,
    /// Its ID and those it extends, nearest first: `echo-service<echo-base`.
    pub chain: String,
    pub items: Vec<Node>,
}

/// The decoration fields of a template, resolved along `extends` like its
/// size: the nearest definition wins.
#[derive(Clone, Debug, Default)]
struct TemplateDecor {
    extends: Option<String>,
    theme: Option<String>,
    seed: Option<u16>,
    probes: Option<bool>,
    baked: Option<bool>,
}

/// A room as written: definition, optional seed and theme, source location.
#[derive(Clone, Debug)]
struct RoomSrc {
    def: RoomDef,
    seed: Option<u16>,
    theme: Option<String>,
    /// An optional detour (#155): never needed for the exit or a route.
    secret: bool,
    at: String,
}

/// Rooms, connections and objects as written in a map or an assembly, each
/// with the source location that diagnostics point to.
#[derive(Clone, Debug, Default)]
struct Body {
    rooms: Vec<RoomSrc>,
    connections: Vec<(Edge, String, Option<String>)>,
    objects: Vec<(String, ObjectDef, String)>,
}

/// A reusable group of rooms with their own connections and objects,
/// placed by a map like one room: moved to `at` and turned about +Z.
#[derive(Clone, Debug)]
pub struct Assembly {
    pub id: String,
    file: String,
    body: Body,
}

/// One map, expanded into the typed input of src/graph.rs.
#[derive(Clone, Debug)]
pub struct MapSource {
    pub map: Map,
    pub file: String,
    /// The files of the maps it extends.
    pub bases: Vec<String>,
    /// Optional decoration seed of the map (default 0) and of each room.
    pub seed: u16,
    pub seeds: Vec<Option<u16>>,
    /// The seed of the island outside its exit, if it has one (#157).
    pub island: Option<u16>,
    /// The theme of every enclosed room and connector that names none, itself
    /// or through its template.
    pub theme: Option<String>,
    /// Theme named by each room instance, and by each connection.
    pub themes: Vec<Option<String>>,
    pub connection_themes: Vec<Option<String>>,
    pub objects: Vec<(String, ObjectDef)>,
    /// Where the player starts in the spawn room's frame. Default its centre.
    pub start: [i32; 3],
    /// Rooms marked `secret`: optional detours, never needed for the exit.
    pub secret: Vec<bool>,
    /// Weapon IDs held at the spawn; None holds every mode.
    pub loadout: Option<Vec<String>>,
    /// Declared independent routes between two rooms (#155).
    pub routes: Vec<RouteDef>,
    rooms_at: Vec<String>,
    connections_at: Vec<String>,
    objects_at: Vec<String>,
}

/// Everything the catalog lists, resolved and in catalog order.
#[derive(Clone, Debug)]
pub struct Catalog {
    pub default: String,
    pub templates: Vec<Template>,
    pub assemblies: Vec<Assembly>,
    pub maps: Vec<MapSource>,
    pub fixtures: Vec<Fixture>,
    pub themes: Vec<Theme>,
    /// Every weapon mode in catalog order, from the weapon compiler's
    /// `weapons.txt`. Empty until the caller sets it.
    pub weapons: Vec<Weapon>,
    /// The recipes of `assets/enemies` by ID, in alphabetical order.
    pub enemies: Vec<Species>,
    /// The recipes of `assets/meshes`, likewise.
    pub meshes: Vec<Sculpture>,
    file: String,
    template_files: BTreeMap<String, String>,
    template_decor: BTreeMap<String, TemplateDecor>,
}

/// A weapon mode a map can name: its catalog ID, its best piercing and
/// whether the game equips it at the spawn.
#[derive(Clone, Debug, PartialEq)]
pub struct Weapon {
    pub id: String,
    pub piercing: u32,
    pub equipped: bool,
}

/// Read the weapon compiler's `weapons.txt`: `id piercing equipped` per line.
pub fn weapon_table(text: &str) -> Vec<Weapon> {
    text.lines()
        .filter_map(|l| {
            let mut w = l.split(' ');
            let (id, piercing, equipped) = (w.next()?, w.next()?.parse().ok()?, w.next()?);
            Some(Weapon { id: id.into(), piercing, equipped: equipped == "1" })
        })
        .collect()
}

impl MapSource {
    /// Add an object as if written last in the map's `objects`.
    pub fn add_object(&mut self, id: &str, object: ObjectDef) {
        self.objects_at.push(format!("{}: objects[{}]", self.file, self.objects.len()));
        self.objects.push((id.into(), object));
    }
}

impl Catalog {
    pub fn map(&self, id: &str) -> Option<&MapSource> {
        self.maps.iter().find(|m| m.map.id == id)
    }

    pub fn fixture(&self, id: &str) -> Option<&Fixture> {
        self.fixtures.iter().find(|f| f.id == id)
    }

    pub fn theme(&self, id: &str) -> Option<&Theme> {
        self.themes.iter().find(|t| t.id == id)
    }

    /// A template's theme and seed: the nearest along `extends`, with the
    /// file that set the theme.
    fn template_decor(&self, id: &str) -> (Option<(String, String)>, Option<u16>) {
        let (mut theme, mut seed, mut cur, mut seen) = (None, None, Some(id.to_string()), vec![]);
        while let Some(t) = cur {
            if seen.contains(&t) {
                break;
            }
            let Some(d) = self.template_decor.get(&t) else { break };
            if theme.is_none() {
                theme = d.theme.clone().map(|th| (th, format!("{}: theme", self.template_files[&t])));
            }
            seed = seed.or(d.seed);
            seen.push(t);
            cur = d.extends.clone();
        }
        (theme, seed)
    }

    /// Whether a template's rooms take bounce probes of their own: the
    /// nearest `probes` along `extends`, or true. The graph has rejected cycles.
    fn probed(&self, id: &str) -> bool {
        self.template_decor.get(id).is_none_or(|d| d.probes.unwrap_or_else(|| d.extends.as_ref().is_none_or(|parent| self.probed(parent))))
    }

    /// Whether a template's room has the dense probe grid and contact map:
    /// the nearest `baked` along `extends`, or false.
    fn baked(&self, id: &str) -> bool {
        self.template_decor.get(id).is_some_and(|d| d.baked.unwrap_or_else(|| d.extends.as_ref().is_some_and(|parent| self.baked(parent))))
    }
}

fn read(dir: &Path, label: &str, rel: &str, e: &mut Errors) -> Option<(String, Json)> {
    let file = format!("{label}/{rel}");
    let text = match std::fs::read_to_string(dir.join(rel)) {
        Ok(text) => text,
        Err(err) => {
            e.at(&file, "", format!("cannot read: {err}"));
            return None;
        }
    };
    match parse(&text) {
        Ok(v) => Some((file, v)),
        Err(message) => {
            e.at(&file, "", message);
            None
        }
    }
}

/// Milliseconds, and what three ticks of the game's clock take.
const MS: (i32, i32) = (MS_STEP, 60_000);
const MS_STEP: i32 = 25;

/// Milliseconds as ticks of the game's clock.
fn ticks(o: &mut Obj, key: &'static str, e: &mut Errors) -> Option<u32> {
    let ms = o.int(key, MS, e)?;
    if ms % MS_STEP != 0 {
        e.at(o.file, &o.field(key), format!("{ms} ms is not a multiple of {MS_STEP} ms, three ticks"));
        return None;
    }
    Some((ms / MS_STEP * 3) as u32)
}

/// What an enemy without legs looks like: a `Model` before it has a place in
/// the buffer.
#[derive(Clone, Debug, PartialEq)]
pub struct Look {
    pub shapes: Vec<Shape>,
    /// The streams that its MESH rows name, each once.
    pub meshes: Vec<Vec<i8>>,
    pub parts: Vec<Joint>,
    /// How much of the detail map each part keeps, in percent.
    pub detail: Vec<u8>,
    pub poses: [Pose; STATES.len()],
}

/// A recipe of `assets/enemies`. One with legs has no look of its own.
#[derive(Clone, Debug, PartialEq)]
pub struct Species {
    pub id: String,
    pub recipe: Recipe,
    pub gait: Option<Gait>,
    pub look: Option<Look>,
}

/// Vertices a look may have. Measure a phone before raising it.
pub const LOOK_VERTICES: usize = 2400;
/// The render layers a shape may have, named as in `assets/materials`, and the
/// lens, which glows as the pose says.
pub const SHAPE_MATERIALS: [(&str, i8); 4] = [("dark-metal", 2), ("pipe", 3), ("cargo-container", 5), ("lens", 14)];

/// Every recipe in the directory `kind` next to `dir`, the maps', as `parse` makes
/// it.
fn recipes<T>(dir: &Path, label: &str, kind: &str, e: &mut Errors, parse: impl Fn(&str, &Json, &str, &mut Errors) -> Option<T>) -> Vec<T> {
    let dir = dir.with_file_name(kind);
    let label = Path::new(label).with_file_name(kind);
    let mut ids: Vec<String> = std::fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .filter_map(|f| f.unwrap().file_name().to_str()?.strip_suffix(".json").map(String::from))
        .collect();
    ids.sort();
    let mut out = vec![];
    for id in ids {
        if let Some((file, v)) = read(&dir, &label.to_string_lossy(), &format!("{id}.json"), e) {
            out.extend(parse(&file, &v, &id, e));
        }
    }
    out
}

/// An enemy's shapes and joints lie this close to an origin, in centimetres.
const REACH: i32 = 127;
/// The sides of an enemy's body and sensor.
const ENEMY_SIZE: (i32, i32) = (1, 300);
const SHAPE_COPIES: (i32, i32) = (2, 12);
/// The detail maps a part may name. tools/detail.mjs says what the page has for each.
pub const DETAIL_SOURCES: [&str; 1] = ["room-detail"];
/// How much of it a part keeps, in percent. One that says nothing keeps all.
pub const DETAIL_STRENGTH: (i32, i32) = (0, 100);
const LEG: Numbers<3> = [
    ("upper", (5, 150), "Length of the upper limb in cm"),
    ("lower", (5, 150), "Length of the lower limb in cm. It ends 5 cm above the ground"),
    ("group", (0, 3), "Legs of one group step together, and the other groups stand meanwhile"),
];
const STEP: Numbers<3> = [
    ("speed", (10, 400), "Walking speed in cm/s"),
    ("trigger", (5, 100), "How far in cm a foot may be from below its hip before it steps"),
    ("height", (0, 60), "How high it steps in cm"),
];
const WARNING: Numbers<1> = [("pulses", (1, 9), "The last one locks the heading, and the charge starts one step later")];
/// A tick at the highest speed moves it by a third of its shortest side.
const ATTACK: Numbers<3> = [
    ("damage", (1, 1000), "Hit points a charge takes"),
    ("speed", (50, 1200), "Of a charge in cm/s"),
    ("reach", (50, 3000), "The longest charge in cm"),
];
const DRIVE: Numbers<5> = [
    ("grip", (100, 5000), "The most it speeds up or brakes in cm/s²"),
    ("turn", (10, 720), "The fastest it turns in degrees a second"),
    ("bounce", (0, 100), "Percent of its speed that a collision gives back"),
    ("scrape", (0, 100), "Friction along a wall in percent"),
    ("push", (0, 200), "Speed in cm/s that a bolt of 1 damage gives it. It grows with the root of the damage"),
];
const POSE: Numbers<5> = [
    ("lamp", (-180, 180), "Degrees up of the parts that move with the lamp"),
    ("arm", (-180, 180), "Degrees up of the parts that move with the arm"),
    ("blade", (-1200, 1200), "Turns per minute of the parts that spin"),
    ("glow", (0, 100), "Brightness of the lens in percent"),
    ("red", (0, 100), "How red the lens is in percent"),
];
/// Radians, radians a second and shares of one for the numbers of `POSE`.
const POSE_UNITS: [f32; POSE.len()] = {
    const RAD: f32 = std::f32::consts::PI / 180.;
    [RAD, RAD, 6. * RAD, 0.01, 0.01]
};

/// The `legs` and `step` of an enemy that walks (#215).
fn gait(file: &str, legs: &Json, o: &mut Obj, e: &mut Errors) -> Option<Gait> {
    let before = e.0.len();
    let m = |cm: i32| cm as f32 / 100.;
    let items = array(file, "legs", legs, e);
    if !(2..=MAX_LEGS).contains(&items.len()) {
        e.at(file, "legs", format!("{} legs: it needs 2 to {MAX_LEGS}", items.len()));
    }
    let mut found = vec![];
    for (i, v) in items.iter().enumerate() {
        let Some(mut l) = Obj::new(file, format!("legs[{i}]"), v, e) else { continue };
        let leg = (l.triple("hip", e), l.ints(&LEG, e));
        l.finish(e);
        if let (Some(hip), Some([upper, lower, group])) = leg {
            found.push((hip, upper, lower, group));
        }
    }
    let step = o.need("step", e).and_then(|v| Obj::new(file, "step".into(), v, e)).and_then(|mut s| {
        let found = (s.ints(&STEP, e), ticks(&mut s, "ms", e));
        s.finish(e);
        found.0.zip(found.1)
    });
    let ([speed, trigger, height], ticks) = step?;
    let mut groups: Vec<_> = found.iter().map(|l| l.3).collect();
    groups.sort();
    groups.dedup();
    if groups.len() < 2 {
        e.at(file, "legs", "all are of one group, so nothing stands while they step");
    }
    // A foot lands ahead and leaves behind by about the trigger, and meanwhile
    // every other group takes its step.
    let ms = ticks as i32 * MS_STEP / 3;
    if speed * ms * (groups.len() as i32 - 1) > 1500 * trigger {
        e.at(file, "step.ms", format!("{ms} ms is too slow for {} groups at {speed} cm/s: they cannot all step within {trigger} cm", groups.len()));
    }
    for (i, &([_, _, up], upper, lower, _)) in found.iter().enumerate() {
        let up = up - entity::FOOT;
        let (reach, needed) = (upper + lower, ((up * up + trigger * trigger) as f64).sqrt().ceil() as i32);
        if up <= (upper - lower).abs() {
            e.at(file, &format!("legs[{i}].hip"), "too low for limbs of these lengths to fold");
        } else if needed > reach {
            e.at(file, &format!("legs[{i}]"), format!("the limbs reach {reach} cm, and a step of {trigger} cm from this hip needs {needed}"));
        }
    }
    if e.0.len() > before {
        return None;
    }
    let mut legs = [Leg { hip: [0.; 3], upper: 0., lower: 0., group: 0 }; MAX_LEGS];
    for (to, &(hip, upper, lower, group)) in legs.iter_mut().zip(&found) {
        *to = Leg { hip: hip.map(m), upper: m(upper), lower: m(lower), group: group as u8 };
    }
    Some(Gait { legs, count: found.len(), speed: m(speed), trigger: m(trigger), height: m(height), ticks })
}

/// `N` lengths in centimetres, as half centimetres.
fn lengths<const N: usize>(v: &Json, names: &str, file: &str, path: &str, e: &mut Errors) -> Option<[i32; N]> {
    let items = match v {
        Json::Array(items) if items.len() == N => items,
        _ => {
            e.at(file, path, format!("expected {names} in centimetres"));
            return None;
        }
    };
    let mut out = [0; N];
    for (i, (to, v)) in out.iter_mut().zip(items).enumerate() {
        let halves = match v {
            Json::Int(n) => (2 * n.clamp(&-1000, &1000)) as f64,
            Json::Decimal(s) => 2. * s.parse::<f64>().unwrap(),
            _ => f64::NAN,
        };
        if halves.fract() != 0. || halves.abs() > f64::from(2 * REACH) {
            e.at(file, &format!("{path}[{i}]"), format!("expected whole or half centimetres in -{REACH}..={REACH}"));
            return None;
        }
        *to = halves as i32;
    }
    Some(out)
}

/// One of an enemy's `shapes`: its part, its row and its vertices. A mesh that it
/// names joins `used`.
fn shape(mut o: Obj, parts: &[String], meshes: &[Sculpture], used: &mut Vec<Vec<i8>>, e: &mut Errors) -> Option<(usize, Shape, usize)> {
    let before = e.0.len();
    let file = o.file;
    let op = one_of(&mut o, "op", "operator", ["hull", "drum", "mesh"].into_iter(), e)?;
    let part = one_of(&mut o, "part", "part", parts.iter().map(String::as_str), e);
    let sculpted = if op == 2 { one_of(&mut o, "mesh", "mesh", meshes.iter().map(|m| m.id.as_str()), e).map(|i| &meshes[i]) } else { None };
    // A mesh brings its own.
    let material = if op == 2 { Some(0) } else { one_of(&mut o, "material", "material", SHAPE_MATERIALS.iter().map(|m| m.0), e) };
    let twin = o.flag("mirror", e)?;
    let copies = match o.get("repeat") {
        None => Some(1),
        Some(v) => int_of(v, SHAPE_COPIES, file, &o.field("repeat"), e),
    };
    let mut v = [0; 10];
    if op == 0 {
        v = mesh_source::hull(&mut o, e).unwrap_or(v);
    } else if op == 2 {
        let at = o.triple_opt("at", e)?.unwrap_or_default();
        if at.iter().any(|n| n.abs() > REACH) {
            e.at(file, &o.field("at"), format!("outside -{REACH}..={REACH} cm"));
        }
        v[..3].copy_from_slice(&at.map(|n| 2 * n));
        v[3] = 2 * sculpted.map_or(0, |m| m.faces as i32);
    } else {
        let paths = ["across", "at"].map(|key| o.field(key));
        let across = o.need("across", e).and_then(|v| lengths(v, "[x0, x1]", file, &paths[0], e));
        let at = o.need("at", e).and_then(|v| lengths(v, "[y, z]", file, &paths[1], e));
        let r = o.int("radius", PIPE_RADIUS, e);
        if let (Some([x0, x1]), Some([y, z]), Some(r)) = (across, at, r) {
            if x0 >= x1 {
                e.at(file, &paths[0], "x1 must be more than x0");
            }
            v = [x0, x1, y - 2 * r, y + 2 * r, z - 2 * r, 0, 0, 0, 0, z + 2 * r];
            if v.iter().any(|n| n.abs() > 2 * REACH) {
                e.at(file, &o.path, format!("outside -{REACH}..={REACH} cm"));
            }
        }
    }
    // For a mesh, its leftmost point.
    let left = v[0] as f32 / 2. + sculpted.map_or(0., |m| m.low[0]);
    if twin && (left < 0. || op == 0 && v[5] < 0) {
        let what = if op == 2 { "the mesh reaches" } else { "x0 is" };
        e.at(file, &o.field("mirror"), format!("a mirrored shape must lie on the right: {what} below 0"));
    }
    let half = v.iter().any(|n| n % 2 != 0);
    if half && e.0.len() == before && (op != 0 || v[..4] != v[5..9] || v.iter().any(|n| n.abs() > 127)) {
        e.at(file, &o.path, "only a hull with vertical sides, within 63 cm of its part's origin, may have half centimetres");
    }
    o.finish(e);
    if e.0.len() > before {
        return None;
    }
    let mut row = [0; 12];
    let (copies, mut material) = (copies?, SHAPE_MATERIALS[material?].1);
    if op == 2 {
        let stream = &sculpted?.stream;
        let at = used.iter().position(|m| m == stream).unwrap_or_else(|| {
            used.push(stream.clone());
            used.len() - 1
        });
        material = at as i8;
    }
    row[0] = if half { entity::BLOCK } else { [entity::HULL, entity::DRUM, entity::MESH][op] };
    row[0] += if twin { entity::TWIN } else { 0 } + copies as i8 * entity::COPY;
    row[1] = material;
    for (to, n) in row[2..].iter_mut().zip(v) {
        *to = (if half { n } else { n / 2 }) as i8;
    }
    Some((part?, row, entity::vertices(&row)))
}

/// The `parts`, `shapes` and `poses` of an enemy without legs (#277).
fn look(o: &mut Obj, meshes: &[Sculpture], e: &mut Errors) -> Option<Look> {
    let before = e.0.len();
    let file = o.file;
    let none = Json::Array(vec![]);
    let mut list = |key, e: &mut Errors| array(file, key, o.need(key, e).unwrap_or(&none), e).to_vec();
    let (part_rows, shape_rows) = (list("parts", e), list("shapes", e));
    if !(1..=MAX_PARTS).contains(&part_rows.len()) && e.0.len() == before {
        e.at(file, "parts", format!("{} parts: it needs 1 to {MAX_PARTS}", part_rows.len()));
    }
    let (mut ids, mut parts, mut detail) = (vec![], vec![], vec![]);
    for (i, v) in part_rows.iter().enumerate() {
        let Some(mut p) = Obj::new(file, format!("parts[{i}]"), v, e) else { continue };
        let id = p.id("id", e);
        let moves = one_of(&mut p, "moves", "motion", MOTIONS.into_iter(), e);
        let on = if p.fields.iter().any(|(k, _)| k == "on") { one_of(&mut p, "on", "earlier part", ids.iter().map(String::as_str), e).map(|on| on + 1) } else { Some(0) };
        // What never turns may do without a joint.
        let at = if moves == Some(0) { p.triple_opt("at", e).map(|at| at.unwrap_or([0; 3])) } else { p.triple("at", e) };
        if at.is_some_and(|at| at.iter().any(|n| n.abs() > REACH)) {
            e.at(file, &p.field("at"), format!("outside -{REACH}..={REACH} cm"));
        }
        let inner = p.field("detail");
        let strength = p.get("detail").and_then(|v| Obj::new(file, inner, v, e)).and_then(|mut d| {
            one_of(&mut d, "source", "detail map", DETAIL_SOURCES.into_iter(), e);
            let strength = d.int("strength", DETAIL_STRENGTH, e);
            d.finish(e);
            strength
        });
        let path = p.field("id");
        p.finish(e);
        if id.as_ref().is_some_and(|id| ids.contains(id)) {
            e.at(file, &path, format!("duplicate part `{}`", id.as_ref().unwrap()));
        }
        // A broken one keeps its place, so that later ones are checked against it.
        ids.push(id.unwrap_or_default());
        detail.push(strength.unwrap_or(DETAIL_STRENGTH.1) as u8);
        parts.push(Joint { at: at.unwrap_or_default().map(|n| n as i8), on: on.unwrap_or(0) as u8, moves: moves.unwrap_or(0) as u8, vertices: 0 });
    }
    let (mut found, mut used) = (vec![], vec![]);
    for (i, v) in shape_rows.iter().enumerate() {
        found.extend(Obj::new(file, format!("shapes[{i}]"), v, e).and_then(|o| shape(o, &ids, meshes, &mut used, e)));
    }
    // The runtime takes each part's vertices as one run.
    found.sort_by_key(|s| s.0);
    let total: usize = found.iter().map(|s| s.2).sum();
    if total > LOOK_VERTICES {
        e.at(file, "shapes", format!("{total} vertices exceed {LOOK_VERTICES}"));
    }
    if e.0.len() == before {
        for (i, part) in parts.iter_mut().enumerate() {
            part.vertices = found.iter().filter(|s| s.0 == i).map(|s| s.2).sum::<usize>() as u16;
            if part.vertices == 0 {
                e.at(file, &format!("parts[{i}]"), format!("no shape belongs to `{}`", ids[i]));
            }
        }
    }
    let mut poses = [[0.; 5]; STATES.len()];
    if let Some(mut p) = o.need("poses", e).and_then(|v| Obj::new(file, "poses".into(), v, e)) {
        for (pose, state) in poses.iter_mut().zip(STATES) {
            let path = p.field(state);
            let Some(mut s) = p.need(state, e).and_then(|v| Obj::new(file, path, v, e)) else { continue };
            if let Some(found) = s.ints(&POSE, e) {
                *pose = std::array::from_fn(|k| found[k] as f32 * POSE_UNITS[k]);
            }
            s.finish(e);
        }
        p.finish(e);
    }
    (e.0.len() == before).then(|| Look { shapes: found.into_iter().map(|s| s.1).collect(), meshes: used, parts, detail, poses })
}

impl Species {
    /// What `preview_enemy` gives to src/applications/game/preview.rs: one byte, 0 for a look or
    /// the number of legs, and then the numbers of the model. The stream of a mesh
    /// follows each row that names it, after its length.
    pub fn record(&self) -> Vec<u8> {
        let floats = |v: &[f32]| v.iter().flat_map(|f| f.to_le_bytes()).collect::<Vec<_>>();
        if let Some(g) = &self.gait {
            let r = &self.recipe;
            let mut out = vec![g.count as u8];
            out.extend(floats(&[r.size, r.sensor_at, r.sensor_size].concat()));
            for l in &g.legs[..g.count] {
                out.extend(floats(&[l.hip[0], l.hip[1], l.hip[2], l.upper, l.lower]));
            }
            return out;
        }
        let b = self.look.as_ref().unwrap();
        let mut out = vec![0, b.parts.len() as u8];
        for p in &b.parts {
            out.extend(p.at.map(|n| n as u8));
            out.extend([p.on, p.moves]);
            out.extend(p.vertices.to_le_bytes());
        }
        out.extend(b.poses.iter().flatten().flat_map(|n| n.to_le_bytes()));
        for row in &b.shapes {
            out.extend(row.map(|n| n as u8));
            if row[0] % entity::TWIN == entity::MESH {
                let stream = &b.meshes[row[1] as usize];
                out.extend((stream.len() as u16).to_le_bytes());
                out.extend(stream.iter().map(|&n| n as u8));
            }
        }
        out
    }
}

fn enemy(file: &str, v: &Json, id: &str, meshes: &[Sculpture], e: &mut Errors) -> Option<Species> {
    let mut o = header(file, v, Some(id), e)?;
    let before = e.0.len();
    let m = |cm: i32| cm as f32 / 100.;
    let size = o.triple("size", e);
    let hp = o.int("hp", DOOR_HP, e);
    let armor = o.int("armor", ARMOR, e);
    let sensor = o.need("sensor", e).and_then(|v| Obj::new(file, "sensor".into(), v, e)).and_then(|mut s| {
        let found = (s.triple("at", e), s.triple("size", e), s.int("armor", ARMOR, e));
        s.finish(e);
        Some((found.0?, found.1?, found.2?))
    });
    // One with legs walks its route and does nothing else yet, so the fields of
    // the crawler's attack are unknown to it.
    let gait = o.get("legs").map(|legs| gait(file, legs, &mut o, e));
    let walks = gait.is_some();
    let warning = if walks { Some(([0], 0)) } else { o.need("warning", e).and_then(|v| Obj::new(file, "warning".into(), v, e)).and_then(|mut w| {
        let found = (w.ints(&WARNING, e), ticks(&mut w, "every", e));
        w.finish(e);
        found.0.zip(found.1)
    }) };
    let attack = if walks { Some([0; 3]) } else { o.need("attack", e).and_then(|v| Obj::new(file, "attack".into(), v, e)).and_then(|mut a| {
        let found = a.ints(&ATTACK, e);
        a.finish(e);
        found
    }) };
    let (recover, forget) = if walks { (Some(0), Some(0)) } else { (ticks(&mut o, "recover", e), ticks(&mut o, "forget", e)) };
    let drive = o.need("body", e).and_then(|v| Obj::new(file, "body".into(), v, e)).and_then(|mut b| {
        let found = b.ints(&DRIVE, e);
        b.finish(e);
        found.map(|all| all.map(m))
    });
    let look = if walks { None } else { Some(look(&mut o, meshes, e)) };
    o.finish(e);
    for (path, size) in [("size", size), ("sensor.size", sensor.map(|s| s.1))] {
        if size.is_some_and(|s| s.iter().any(|n| !(ENEMY_SIZE.0..=ENEMY_SIZE.1).contains(n))) {
            e.at(file, path, format!("{:?} is outside {}..={} cm", size.unwrap(), ENEMY_SIZE.0, ENEMY_SIZE.1));
        }
    }
    let (size, (at, sensor, sensor_armor)) = (size?, sensor?);
    // A shot meets the nearer box, so a sensor inside the body is never hit.
    let within = (0..2).all(|k| 2 * at[k].abs() + sensor[k] <= size[k]) && at[2] >= 0 && at[2] + sensor[2] <= size[2];
    let apart = (0..2).any(|k| 2 * at[k].abs() >= sensor[k] + size[k]) || at[2] >= size[2] || at[2] + sensor[2] <= 0;
    if within || apart {
        e.at(file, "sensor.at", format!("the sensor must stand partly out of the body, not {}", if within { "inside it" } else { "apart from it" }));
    }
    if e.0.len() > before {
        return None;
    }
    let (([pulses], every), [damage, speed, reach]) = (warning?, attack?);
    let [grip, turn, bounce, scrape, push] = drive?;
    let recipe = Recipe {
        size: size.map(m),
        hp: hp? as u16,
        armor: armor? as u8,
        sensor_at: at.map(m),
        sensor_size: sensor.map(m),
        sensor_armor: sensor_armor as u8,
        pulses: pulses as u32,
        every,
        damage: damage as u32,
        speed: m(speed),
        reach: m(reach),
        recover: recover?,
        forget: forget?,
        grip,
        turn: turn * std::f32::consts::PI / 1.8,
        bounce,
        scrape,
        push,
    };
    Some(Species { id: id.into(), recipe, gait: gait.flatten(), look: look.flatten() })
}

/// Load assets/maps (or another directory with the same layout). `label`
/// is how diagnostics name the directory.
pub fn load(dir: &Path, label: &str) -> Result<Catalog, Vec<Diagnostic>> {
    let mut e = Errors::default();
    let fail = |e: Errors| Err(e.0);
    let Some((file, v)) = read(dir, label, "catalog.json", &mut e) else { return fail(e) };
    let Some(mut o) = header(&file, &v, None, &mut e) else { return fail(e) };
    let default = o.id("default", &mut e);
    let maps = o.ids("maps", true, &mut e);
    let templates = o.ids("templates", true, &mut e);
    let assemblies = o.ids("assemblies", false, &mut e);
    let fixtures = o.ids("fixtures", false, &mut e);
    let fixture_templates = o.ids("fixtureTemplates", false, &mut e);
    let themes = o.ids("themes", false, &mut e);
    o.finish(&mut e);
    let (Some(default), Some(map_ids), Some(template_ids), Some(assembly_ids), Some(fixture_ids), Some(fixture_template_ids), Some(theme_ids)) =
        (default, maps, templates, assemblies, fixtures, fixture_templates, themes)
    else {
        return fail(e);
    };
    if fixture_ids.len() > MAX_FIXTURES {
        e.at(&file, "fixtures", format!("{} fixtures exceed {MAX_FIXTURES}", fixture_ids.len()));
    }
    if fixture_template_ids.len() > MAX_FIXTURES {
        e.at(&file, "fixtureTemplates", format!("{} fixture templates exceed {MAX_FIXTURES}", fixture_template_ids.len()));
    }
    if theme_ids.len() > MAX_THEMES {
        e.at(&file, "themes", format!("{} themes exceed {MAX_THEMES}", theme_ids.len()));
    }
    if !map_ids.contains(&default) {
        e.at(&file, "default", format!("`{default}` is not listed in maps"));
    }
    if map_ids.is_empty() || map_ids.len() > MAX_MAPS {
        e.at(&file, "maps", format!("list 1–{MAX_MAPS} maps"));
    }
    if assembly_ids.len() > MAX_ASSEMBLIES {
        e.at(&file, "assemblies", format!("{} assemblies exceed {MAX_ASSEMBLIES}", assembly_ids.len()));
    }

    let meshes = recipes(dir, label, "meshes", &mut e, mesh_source::sculpture);
    let mut catalog = Catalog {
        default,
        templates: vec![],
        assemblies: vec![],
        maps: vec![],
        fixtures: vec![],
        themes: vec![],
        weapons: vec![],
        enemies: recipes(dir, label, "enemies", &mut e, |file, v, id, e| enemy(file, v, id, &meshes, e)),
        meshes,
        file: file.clone(),
        template_files: BTreeMap::new(),
        template_decor: BTreeMap::new(),
    };
    let mut sources = vec![];
    for id in &fixture_template_ids {
        if let Some((file, v)) = read(dir, label, &format!("fixture-templates/{id}.json"), &mut e) {
            sources.extend(fixture_template(&file, &v, id, &mut e));
        }
    }
    let fixture_templates = resolve_fixture_templates(&sources, &fixture_template_ids, &mut e);
    for id in &fixture_ids {
        if let Some((file, v)) = read(dir, label, &format!("fixtures/{id}.json"), &mut e) {
            if let Some(f) = fixture(&file, &v, id, &fixture_templates, &catalog.meshes, &mut e) {
                catalog.fixtures.push(f);
            }
        }
    }
    let mut sources = vec![];
    for id in &theme_ids {
        if let Some((file, v)) = read(dir, label, &format!("themes/{id}.json"), &mut e) {
            sources.extend(theme(&file, &v, id, &catalog.fixtures, &mut e));
        }
    }
    catalog.themes = sources.iter().filter_map(|t| resolve_theme(t, &sources, &theme_ids, &catalog.fixtures, &mut e)).collect();
    let known_theme = |id: &str| theme_ids.iter().any(|t| t == id);
    for id in &template_ids {
        let rel = format!("rooms/{id}.json");
        if let Some((file, v)) = read(dir, label, &rel, &mut e) {
            if let Some((t, decor)) = template(&file, &v, id, &mut e) {
                if let Some(th) = decor.theme.as_deref().filter(|th| !known_theme(th)) {
                    e.at(&file, "theme", format!("unknown theme `{th}`"));
                }
                catalog.template_files.insert(id.clone(), file);
                catalog.template_decor.insert(id.clone(), decor);
                catalog.templates.push(t);
            }
        }
    }
    for id in &assembly_ids {
        let rel = format!("assemblies/{id}.json");
        if let Some((file, v)) = read(dir, label, &rel, &mut e) {
            if let Some(mut o) = header(&file, &v, Some(id), &mut e) {
                let body = body(&mut o, &mut e);
                o.finish(&mut e);
                catalog.assemblies.push(Assembly { id: id.clone(), file, body });
            }
        }
    }
    for id in &map_ids {
        if let Some((file, v)) = read(dir, label, &format!("{id}.json"), &mut e) {
            if let Some(m) = map(&file, &v, id, &catalog.assemblies, &catalog.maps, &mut e) {
                let named = m.themes.iter().zip(&m.rooms_at).map(|(t, at)| (t, format!("{at}.theme")));
                let routes = m.connection_themes.iter().zip(&m.connections_at).map(|(t, at)| (t, format!("{at}[2].theme")));
                for (th, at) in named.chain(routes).chain([(&m.theme, format!("{file}: theme"))]) {
                    if let Some(th) = th.as_deref().filter(|th| !known_theme(th)) {
                        e.at(&at, "", format!("unknown theme `{th}`"));
                    }
                }
                catalog.maps.push(m);
            }
        }
    }
    if e.0.is_empty() { Ok(catalog) } else { fail(e) }
}

fn template(file: &str, v: &Json, id: &str, e: &mut Errors) -> Option<(Template, TemplateDecor)> {
    let mut o = header(file, v, Some(id), e)?;
    let extends = match o.get("extends") {
        None => Some(None),
        Some(v) => str_of(v, file, "extends", e).map(Some),
    };
    let size = o.triple_opt("size", e);
    let ports = match o.get("ports") {
        None => Some(None),
        Some(v) => ports(file, v, e).map(Some),
    };
    let platform = match o.get("platform") {
        None => Some(None),
        Some(v) => Obj::new(file, "platform".into(), v, e).and_then(|mut p| {
            let thickness = p.int_or("thickness", LENGTH, WALL, e);
            let railings = p.flag("railings", e);
            p.finish(e);
            Some(Some(Platform { thickness: thickness?, railings: railings? }))
        }),
    };
    let shell = match o.get("shell") {
        None => Some(None),
        Some(v) => Obj::new(file, "shell".into(), v, e).and_then(|mut s| {
            let profile = s.string("profile", e);
            if let Some(p) = profile.as_deref().filter(|p| *p != "vault") {
                e.at(file, "shell.profile", format!("unknown profile `{p}` (vault)"));
            }
            let spring = s.int("spring", LENGTH, e);
            let flare = s.int("flare", HEIGHT, e);
            let strip = s.flag("strip", e);
            let ribs = match s.get("ribs") {
                None => Some(None),
                Some(v) => Obj::new(file, "shell.ribs".into(), v, e).and_then(|mut r| {
                    let first = r.int("first", SIGNED, e);
                    let count = r.int("count", COUNT, e);
                    let every = r.int_or("every", LENGTH, 1, e);
                    let width = r.int("width", LENGTH, e);
                    let depth = r.int("depth", LENGTH, e);
                    if width.is_some_and(|w| w % 2 != 0) {
                        e.at(file, "shell.ribs.width", "must be even");
                    }
                    r.finish(e);
                    Some(Some(Ribs { first: first?, count: count?, every: every?, width: width?, depth: depth? }))
                }),
            };
            s.finish(e);
            profile?;
            Some(Some(Shell { spring: spring?, flare: flare?, strip: strip?, ribs: ribs? }))
        }),
    };
    let theme = o.id_opt("theme", e);
    let seed = o.seed_opt(e);
    let probes = match o.get("probes") {
        None => Some(None),
        Some(_) => o.flag("probes", e).map(Some),
    };
    let baked = match o.get("baked") {
        None => Some(None),
        Some(_) => o.flag("baked", e).map(Some),
    };
    o.finish(e);
    let extends = extends?;
    let decor = TemplateDecor { extends: extends.clone(), theme: theme?, seed: seed?, probes: probes?, baked: baked? };
    Some((Template { id: id.into(), extends, size: size?, ports: ports?, platform: platform?, shell: shell? }, decor))
}

/// The fields that a fixture template can give its variants.
const FIXTURE_FIELDS: [&str; 5] = ["boxes", "pipes", "mesh", "solid", "light"];

/// A fixture template (#393): `"$z"` in it stands for the whole number that a variant
/// gives for the parameter `z`, as in a fragment of a material.
#[derive(Clone, Debug)]
struct FixtureTemplate {
    id: String,
    file: String,
    extends: Option<String>,
    parameters: Vec<String>,
    /// Each field with the file that wrote it.
    fields: Vec<(&'static str, String, Json)>,
}

/// `v` with every `"$name"` in it replaced by what `with` makes of the name and its path.
fn with_params(v: &Json, path: &str, with: &mut dyn FnMut(&str, &str) -> Json) -> Json {
    match v {
        Json::Str(s) if s.starts_with('$') => with(&s[1..], path),
        Json::Object(all) => Json::Object(all.iter().map(|(k, v)| (k.clone(), with_params(v, &format!("{path}.{k}"), with))).collect()),
        Json::Array(all) => Json::Array(all.iter().enumerate().map(|(i, v)| with_params(v, &format!("{path}[{i}]"), with)).collect()),
        _ => v.clone(),
    }
}

/// The parameters in a list, for a message.
fn known(parameters: &[String]) -> String {
    if parameters.is_empty() { "there are none".into() } else { parameters.join(", ") }
}

/// Read a template as written. What its fields hold is checked in each variant.
fn fixture_template(file: &str, v: &Json, id: &str, e: &mut Errors) -> Option<FixtureTemplate> {
    let mut o = header(file, v, Some(id), e)?;
    let before = e.0.len();
    let extends = o.id_opt("extends", e);
    let mut parameters = vec![];
    if let Some(types) = o.need("parameters", e).and_then(|v| Obj::new(file, "parameters".into(), v, e)) {
        for (name, v) in types.fields {
            let path = types.field(name);
            if !valid_id(name) {
                e.at(file, &path, format!("`{name}` is not an ID"));
            }
            // Fragments have more types, but a fixture has only whole numbers to set.
            if let Some(other) = str_of(v, file, &path, e).filter(|t| t != "integer") {
                e.at(file, &path, format!("unknown type `{other}`: integer"));
            }
            parameters.push(name.clone());
        }
    }
    let fields: Vec<_> = FIXTURE_FIELDS.into_iter().filter_map(|key| Some((key, file.to_string(), o.get(key)?.clone()))).collect();
    o.finish(e);
    for (key, _, v) in &fields {
        with_params(v, key, &mut |name, path| {
            if !parameters.iter().any(|p| p == name) {
                e.at(file, path, format!("unknown parameter `${name}`: {}", known(&parameters)));
            }
            Json::Null
        });
    }
    (e.0.len() == before).then(|| FixtureTemplate { id: id.into(), file: file.into(), extends: extends.flatten(), parameters, fields })
}

/// A template with what it inherits: the nearest of each field, and every parameter.
fn resolve_fixture_template(src: &FixtureTemplate, all: &[FixtureTemplate], ids: &[String], e: &mut Errors) -> Option<FixtureTemplate> {
    let mut out = src.clone();
    for t in lineage(src, all, ids, "fixture template", |t| (&t.id, &t.file, t.extends.as_ref()), e)? {
        for field in &t.fields {
            if out.fields.iter().all(|f| f.0 != field.0) {
                out.fields.push(field.clone());
            }
        }
        for name in &t.parameters {
            if !out.parameters.contains(name) {
                out.parameters.push(name.clone());
            }
        }
    }
    Some(out)
}

/// Every template that the catalog lists, with None for one with mistakes.
fn resolve_fixture_templates(all: &[FixtureTemplate], ids: &[String], e: &mut Errors) -> Vec<(String, Option<FixtureTemplate>)> {
    ids.iter().map(|id| (id.clone(), all.iter().find(|t| t.id == *id).and_then(|t| resolve_fixture_template(t, all, ids, e)))).collect()
}

/// A fixture as written, or a variant of a template. `templates` has None for one with
/// mistakes of its own.
fn fixture(file: &str, v: &Json, id: &str, templates: &[(String, Option<FixtureTemplate>)], meshes: &[Sculpture], e: &mut Errors) -> Option<Fixture> {
    let mut o = header(file, v, Some(id), e)?;
    if o.get("template").is_some() { variant(o, id, templates, meshes, e) } else { fixture_parts(o, id, meshes, e) }
}

/// The fixture that a template makes with a variant's `args`: the same fields as in a
/// file without a template, read by the same checks.
fn variant(mut o: Obj, id: &str, templates: &[(String, Option<FixtureTemplate>)], meshes: &[Sculpture], e: &mut Errors) -> Option<Fixture> {
    let file = o.file;
    let template = one_of(&mut o, "template", "fixture template", templates.iter().map(|t| t.0.as_str()), e);
    let none = Json::Object(vec![]);
    let args = Obj::new(file, "args".into(), o.get("args").unwrap_or(&none), e);
    // As with `extends`, the nearest value of each field wins.
    let mut fields: Vec<_> = ["solid", "light"].into_iter().filter_map(|key| Some((key, file.to_string(), o.get(key)?.clone()))).collect();
    o.finish(e);
    let (t, args) = (templates[template?].1.as_ref()?, args?);
    let mut values = BTreeMap::new();
    for (name, v) in args.fields {
        if !t.parameters.contains(name) {
            e.at(file, &args.field(name), format!("unknown parameter `{name}`: {}", known(&t.parameters)));
        } else if let Some(n) = int_of(v, SIGNED, file, &args.field(name), e) {
            values.insert(name.clone(), n);
        }
    }
    for name in t.parameters.iter().filter(|name| args.fields.iter().all(|(k, _)| k != *name)) {
        e.at(file, &args.field(name), "missing field");
    }
    // An argument too many hides no other mistake.
    if values.len() < t.parameters.len() {
        return None;
    }
    // The parameter behind each value that comes from one, by the value's path.
    let mut names = BTreeMap::new();
    for (key, source, v) in &t.fields {
        if fields.iter().all(|f| f.0 != *key) {
            let v = with_params(v, key, &mut |name, path| {
                names.insert(path.to_string(), name.to_string());
                Json::Int(values[name].into())
            });
            fields.push((key, format!("{file}: template → {source}"), v));
        }
    }
    let label = format!("{file}: template → {}", t.file);
    let body = Json::Object(fields.iter().map(|(key, _, v)| (key.to_string(), v.clone())).collect());
    let mut found = Errors::default();
    let fixture = fixture_parts(Obj::new(&label, String::new(), &body, &mut found)?, id, meshes, &mut found);
    // Name the argument with a wrong number, or the file that wrote the field.
    for d in found.0 {
        let field = d.path[label.len()..].trim_start_matches(": ");
        match names.get(field).filter(|_| !d.message.starts_with("expected")) {
            Some(name) => e.at(file, &args.field(name), d.message),
            None => {
                let source = fields.iter().find(|f| Some(f.0) == field.split(['.', '[']).next());
                e.at(source.map_or(&label, |f| &f.1), field, d.message);
            }
        }
    }
    fixture
}

fn fixture_parts(mut o: Obj, id: &str, meshes: &[Sculpture], e: &mut Errors) -> Option<Fixture> {
    let file = o.file;
    let mut boxes = vec![];
    let mut ok = true;
    let pipes = o.get("pipes");
    let sculpted = o.get("mesh").map(|_| one_of(&mut o, "mesh", "mesh", meshes.iter().map(|m| m.id.as_str()), e));
    if let Some(v) = if pipes.is_some() || sculpted.is_some() { o.get("boxes") } else { o.need("boxes", e) } {
        let items = array(file, "boxes", v, e);
        if items.is_empty() || items.len() > MAX_BOXES {
            e.at(file, "boxes", format!("list 1–{MAX_BOXES} boxes"));
            ok = false;
        }
        for (i, bv) in items.iter().enumerate() {
            let Some(mut b) = Obj::new(file, format!("boxes[{i}]"), bv, e) else {
                ok = false;
                continue;
            };
            let at = b.triple("at", e);
            let size = b.need("size", e).and_then(|v| extents_of(v, file, &b.field("size"), e));
            let mat = material(&mut b, file, e);
            let bevel = b.int_or("bevel", (BEVELS[0], BEVELS[2]), 0, e).and_then(|n| match n {
                0 => Some(0),
                2 => Some(BEVEL),
                4 => Some(BEVEL2),
                _ => {
                    e.at(file, &b.field("bevel"), format!("{n}: 0, 2 or 4 cm"));
                    None
                }
            });
            let cm = |x: Extent| match x { Extent::Cm(n) | Extent::Span(n) => n };
            let bad = |s: &[Extent; 3]| s.iter().any(|x| matches!(x, Extent::Cm(..=0))) || cm(s[0]) % 2 != 0 || cm(s[1]) % 2 != 0;
            if let Some(size) = size.filter(bad) {
                let text = size.map(|x| match x {
                    Extent::Cm(n) => n.to_string(),
                    Extent::Span(n) => format!("span{n:+}"),
                });
                e.at(file, &b.field("size"), format!("[{}]: positive, with even X and Y extents", text.join(", ")));
                ok = false;
            }
            let solid = match b.get("solid") {
                None => Some(None),
                Some(_) => b.flag("solid", e).map(Some),
            };
            let (rest, tile) = (b.flag("rest", e), b.flag("tile", e));
            let mat = mat.and_then(|m| hidden(&mut b, m, file, e));
            let copies = copies(&mut b, file, e);
            b.finish(e);
            match (at, size, mat, bevel, solid, rest, tile, copies) {
                (Some(at), Some(size), Some(mat), Some(bevel), Some(solid), Some(rest), Some(tile), Some((copies, step))) => {
                    boxes.push(FixtureBox { at, size, mat, bevel, round: false, mesh: None, solid, rest, tile, copies, step })
                }
                _ => ok = false,
            }
        }
    }
    let square = boxes.len();
    if let Some(v) = pipes {
        let items = array(file, "pipes", v, e);
        if items.is_empty() || items.len() > MAX_PIPES {
            e.at(file, "pipes", format!("list 1–{MAX_PIPES} pipes"));
            ok = false;
        }
        for (i, pv) in items.iter().enumerate() {
            let Some(mut p) = Obj::new(file, format!("pipes[{i}]"), pv, e) else {
                ok = false;
                continue;
            };
            let at = p.triple("at", e);
            let radius = p.int("radius", PIPE_RADIUS, e);
            let length = p.need("length", e).and_then(|v| extent_of(v, file, &p.field("length"), e));
            if let Some(Extent::Cm(n) | Extent::Span(n)) = length.filter(|x| matches!(x, Extent::Cm(..=0)) || matches!(x, Extent::Cm(n) | Extent::Span(n) if n % 2 != 0)) {
                e.at(file, &p.field("length"), format!("{n}: positive and even"));
                ok = false;
            }
            let mat = material(&mut p, file, e);
            if mat.is_some_and(|m| m[0] != m[1]) {
                e.at(file, &p.field("material"), "a `lamp` glows underneath: a pipe has one material all round");
                ok = false;
            }
            let caps = p.flag("caps", e);
            let copies = copies(&mut p, file, e);
            p.finish(e);
            match (at, radius, length, mat, caps, copies) {
                (Some([x, y, z]), Some(r), Some(length), Some([side, ..]), Some(caps), Some((copies, step))) => {
                    let cap = if caps { side } else { -1 };
                    boxes.push(FixtureBox { at: [x, y, z - r], size: [Extent::Cm(2 * r), length, Extent::Cm(2 * r)], mat: [side, cap, cap], bevel: 0, round: true, mesh: None, solid: None, rest: false, tile: false, copies, step });
                }
                _ => ok = false,
            }
        }
    }
    match sculpted {
        None => {}
        Some(None) => ok = false,
        Some(Some(m)) => {
            let (at, size) = meshes[m].solid();
            boxes.push(FixtureBox { at, size: size.map(Extent::Cm), mat: [-1; 3], bevel: 0, round: false, mesh: Some(m), solid: None, rest: false, tile: false, copies: 0, step: [0; 3] });
        }
    }
    let solid = o.flag("solid", e);
    if ok && square == 0 && o.get("light").is_some() {
        e.at(file, "light", "a light needs a box for its diffuser");
        ok = false;
    }
    let light = match o.get("light") {
        None => Some(None),
        Some(lv) => Obj::new(file, "light".into(), lv, e).and_then(|mut l| {
            let at = l.triple_opt("at", e);
            let glow = glow(&mut l, e);
            let breakable = l.flag("breakable", e);
            l.finish(e);
            Some(Emitter { at: at?.unwrap_or([0; 3]), glow: glow?, breakable: breakable? })
        }).map(Some),
    };
    o.finish(e);
    (ok).then_some(())?;
    Some(Fixture { id: id.into(), boxes, solid: solid?, light: light? })
}

/// `"repeat":{"count","offset"}` of a fixture's box or pipe: how many copies
/// follow the first one and the step between them.
fn copies(o: &mut Obj, file: &str, e: &mut Errors) -> Option<(i32, [i32; 3])> {
    let Some(v) = o.get("repeat") else { return Some((0, [0; 3])) };
    let mut r = Obj::new(file, o.field("repeat"), v, e)?;
    let count = r.int("count", BOX_COPIES, e);
    let step = r.triple("offset", e);
    r.finish(e);
    Some((count? - 1, step?))
}

/// In the order of a material's layers.
const FACES: [&str; 3] = ["sides", "bottom", "top"];

/// `mat` without the faces a box's `hide` lists.
fn hidden(o: &mut Obj, mut mat: [i8; 3], file: &str, e: &mut Errors) -> Option<[i8; 3]> {
    let Some(v) = o.get("hide") else { return Some(mat) };
    let path = o.field("hide");
    let mut ok = true;
    for (i, v) in array(file, &path, v, e).iter().enumerate() {
        let at = format!("{path}[{i}]");
        match str_of(v, file, &at, e) {
            Some(name) => match FACES.iter().position(|f| *f == name) {
                Some(k) => mat[k] = -1,
                None => {
                    e.at(file, &at, format!("unknown face `{name}`: {}", FACES.join(", ")));
                    ok = false;
                }
            },
            None => ok = false,
        }
    }
    ok.then_some(mat)
}

/// The fields every light has.
fn glow(l: &mut Obj, e: &mut Errors) -> Option<Glow> {
    let colour = match (l.get("rgb"), l.get("tint")) {
        (Some(v), None) => colour_of(v, l.file, &l.field("rgb"), e),
        (None, Some(v)) => tint_of(v, l.file, &l.field("tint"), e).map(Colour::Linear),
        (rgb, _) => {
            e.at(l.file, &l.path, format!("give `rgb` or `tint`{}", if rgb.is_some() { ", not both" } else { "" }));
            None
        }
    };
    let intensity = l.int("intensity", INTENSITY, e);
    let radius = l.int("radius", LIGHT_RADIUS, e);
    let shadow = l.flag("shadows", e);
    Some(Glow { colour: colour?, intensity: intensity? as u16, radius: radius? as u16, shadow: shadow? })
}

/// A box's [X, Y, Z] size: centimetres, `"span"` or `{"span":n}`.
fn extents_of(v: &Json, file: &str, path: &str, e: &mut Errors) -> Option<[Extent; 3]> {
    let Json::Array(items) = v else {
        e.at(file, path, "expected [x, y, z] in centimetres");
        return None;
    };
    if items.len() != 3 {
        e.at(file, path, "expected [x, y, z] in centimetres");
        return None;
    }
    let mut out = [Extent::Cm(0); 3];
    for (i, item) in items.iter().enumerate() {
        out[i] = extent_of(item, file, &format!("{path}[{i}]"), e)?;
    }
    Some(out)
}

fn extent_of(v: &Json, file: &str, path: &str, e: &mut Errors) -> Option<Extent> {
    match v {
        Json::Str(s) if s == "span" => Some(Extent::Span(0)),
        Json::Object(_) => {
            let mut o = Obj::new(file, path.into(), v, e)?;
            let n = o.int("span", SIGNED, e);
            o.finish(e);
            n.map(Extent::Span)
        }
        Json::Int(_) => int_of(v, SIGNED, file, path, e).map(Extent::Cm),
        _ => {
            e.at(file, path, "expected centimetres, \"span\" or {\"span\":n}");
            None
        }
    }
}

fn material(o: &mut Obj, file: &str, e: &mut Errors) -> Option<[i8; 3]> {
    let m = o.string("material", e)?;
    let found = MATERIALS.iter().find(|(name, _)| *name == m).map(|(_, mat)| *mat);
    if found.is_none() {
        let names: Vec<_> = MATERIALS.iter().map(|(n, _)| *n).collect();
        e.at(file, &o.field("material"), format!("unknown material `{m}`: {}", names.join(", ")));
    }
    found
}

fn rgb_of(v: &Json, file: &str, path: &str, e: &mut Errors) -> Option<[u8; 3]> {
    match v {
        Json::Array(items) if items.len() == 3 => {
            let mut out = [0; 3];
            for (i, item) in items.iter().enumerate() {
                out[i] = int_of(item, BYTE, file, &format!("{path}[{i}]"), e)? as u8;
            }
            Some(out)
        }
        _ => {
            e.at(file, path, "expected [red, green, blue] in 0–255");
            None
        }
    }
}

/// Steps of a light's `tint`, in units of the fifth decimal.
const TINT_STEP: u32 = 125;

/// Three linear values from 0 to 1 in steps of 0.00125, worked out from their
/// digits: 51 units of `Light::colour` each.
fn tint_of(v: &Json, file: &str, path: &str, e: &mut Errors) -> Option<[u16; 3]> {
    let items = match v {
        Json::Array(items) if items.len() == 3 => items,
        _ => {
            e.at(file, path, "expected linear [red, green, blue] in 0–1");
            return None;
        }
    };
    let mut out = [0; 3];
    for (i, item) in items.iter().enumerate() {
        let path = format!("{path}[{i}]");
        let text = match item {
            Json::Int(n) => n.to_string(),
            Json::Decimal(s) => s.clone(),
            _ => {
                e.at(file, &path, format!("expected a number, found {}", item.kind()));
                return None;
            }
        };
        let (whole, fraction) = text.split_once('.').unwrap_or((&text, ""));
        let fraction = fraction.trim_end_matches('0');
        if !(whole == "0" || whole == "1" && fraction.is_empty()) {
            e.at(file, &path, format!("{text} is outside 0..=1"));
            return None;
        }
        let n = (fraction.len() <= 5).then(|| format!("{whole}{fraction:0<5}").parse::<u32>().unwrap());
        let Some(n) = n.filter(|n| n % TINT_STEP == 0) else {
            e.at(file, &path, format!("{text} is not a multiple of 0.00125"));
            return None;
        };
        out[i] = (n / TINT_STEP * 51) as u16;
    }
    Some(out)
}

/// `[red, green, blue]`, `"key"` or `"accent"`.
fn colour_of(v: &Json, file: &str, path: &str, e: &mut Errors) -> Option<Colour> {
    match v {
        Json::Str(s) if s == "key" => Some(Colour::Key),
        Json::Str(s) if s == "accent" => Some(Colour::Accent),
        Json::Str(s) => {
            e.at(file, path, format!("unknown colour `{s}`: key, accent or [red, green, blue]"));
            None
        }
        _ => rgb_of(v, file, path, e).map(|c| Colour::Linear(lights::colour(c))),
    }
}

fn theme(file: &str, v: &Json, id: &str, fixtures: &[Fixture], e: &mut Errors) -> Option<ThemeSrc> {
    let mut o = header(file, v, Some(id), e)?;
    let extends = o.id_opt("extends", e);
    let mut colour = |o: &mut Obj, name: &'static str| match o.get(name) {
        None => Some(None),
        Some(v) => rgb_of(v, file, name, e).map(Some),
    };
    let (key, accent) = (colour(&mut o, "key"), colour(&mut o, "accent"));
    let inherits = !matches!(extends, Some(None));
    let mut items: Vec<Node> = vec![];
    let mut ok = true;
    if let Some(v) = if inherits { o.get("items") } else { o.need("items", e) } {
        let list = array(file, "items", v, e);
        if list.is_empty() && !inherits || list.len() > MAX_ITEMS {
            e.at(file, "items", format!("list 1–{MAX_ITEMS} items"));
            ok = false;
        }
        for (i, iv) in list.iter().enumerate() {
            match item(file, &format!("items[{i}]"), iv, 1, false, fixtures, e) {
                Some(n) => {
                    if let Some(name) = n.name.as_ref().filter(|_| items.iter().any(|m| m.name == n.name)) {
                        e.at(file, &format!("items[{i}].name"), format!("duplicate name `{name}`"));
                        ok = false;
                    }
                    items.push(n);
                }
                None => ok = false,
            }
        }
    }
    o.finish(e);
    ok.then_some(())?;
    Some(ThemeSrc { id: id.into(), file: file.into(), extends: extends?, key: key?, accent: accent?, items })
}

/// `src` and what it extends, nearest first. `of` gives a recipe's ID, its file and what
/// it extends. `ids` lists all of the catalog, also those that failed to read.
fn lineage<'a, T>(src: &'a T, all: &'a [T], ids: &[String], what: &str, of: fn(&T) -> (&String, &String, Option<&String>), e: &mut Errors) -> Option<Vec<&'a T>> {
    let mut chain = vec![src];
    let (id, file, _) = of(src);
    while let Some(base) = of(chain.last().unwrap()).2 {
        // Each mistake is reported once, for the recipe that makes it.
        if chain.iter().any(|t| of(t).0 == base) {
            if base == id {
                let names: Vec<_> = chain.iter().map(|t| of(t).0.as_str()).collect();
                e.at(file, "extends", format!("inheritance cycle {} → {base}", names.join(" → ")));
            }
            return None;
        }
        if chain.len() == 1 && !ids.contains(base) {
            e.at(file, "extends", format!("unknown {what} `{base}`"));
        }
        chain.push(all.iter().find(|t| of(t).0 == base)?);
    }
    Some(chain)
}

/// Work out what `src` inherits: the items of the theme it extends, with
/// those of the same name replaced in place or removed, then its own. The
/// nearest `key` and `accent` colour every item, inherited ones included.
/// `ids` lists the catalog's themes, also those that failed to read.
fn resolve_theme(src: &ThemeSrc, all: &[ThemeSrc], ids: &[String], fixtures: &[Fixture], e: &mut Errors) -> Option<Theme> {
    let chain = lineage(src, all, ids, "theme", |t| (&t.id, &t.file, t.extends.as_ref()), e)?;
    let mut items: Vec<Node> = vec![];
    for t in chain.iter().rev() {
        for n in &t.items {
            let at = n.name.as_ref().and_then(|_| items.iter().position(|m| m.name == n.name));
            match (at, &n.item) {
                (Some(i), Item::Remove) => {
                    items.remove(i);
                }
                (Some(i), _) => items[i] = n.clone(),
                (None, Item::Remove) => {
                    if t.id == src.id {
                        e.at(&n.file, &format!("{}.name", n.path), format!("`{}` matches no inherited item", n.name.as_deref().unwrap_or("")));
                    }
                    return None;
                }
                (None, _) => items.push(n.clone()),
            }
        }
    }
    if items.is_empty() || items.len() > MAX_ITEMS {
        e.at(&src.file, "items", format!("{} items with the inherited ones; 1–{MAX_ITEMS} fit", items.len()));
        return None;
    }
    let total: usize = items.iter().map(Node::count).sum();
    if total > MAX_DETAILS {
        e.at(&src.file, "items", format!("expands to {total} details; at most {MAX_DETAILS}"));
        return None;
    }
    let colours = [chain.iter().find_map(|t| t.key), chain.iter().find_map(|t| t.accent)];
    let before = e.0.len();
    items.iter_mut().for_each(|n| paint(n, &src.id, colours, fixtures, e));
    let chain: Vec<_> = chain.iter().map(|t| t.id.as_str()).collect();
    (e.0.len() == before).then(|| Theme { id: src.id.clone(), chain: chain.join("<"), items })
}

/// Give a light that uses its theme's `key` or `accent` that colour.
fn paint(node: &mut Node, theme: &str, [key, accent]: [Option<[u8; 3]>; 2], fixtures: &[Fixture], e: &mut Errors) {
    let (own, fixture) = match &mut node.item {
        Item::Repeat { item, .. } | Item::Scatter { item, .. } | Item::Fill { item, .. } => return paint(item, theme, [key, accent], fixtures, e),
        Item::Place { light: true, rgb, fixture, .. } => (rgb, fixture),
        _ => return,
    };
    let emits = fixtures.iter().find(|f| f.id == *fixture).and_then(|f| f.light).map(|l| l.glow.colour);
    let (name, found) = match own.or(emits) {
        Some(Colour::Key) => ("key", key),
        Some(Colour::Accent) => ("accent", accent),
        _ => return,
    };
    match found {
        Some(c) => *own = Some(Colour::Linear(lights::colour(c))),
        None => {
            let field = if own.is_some() { "rgb" } else { "fixture" };
            e.at(&node.file, &format!("{}.{field}", node.path), format!("neither theme `{theme}` nor one it extends defines `{name}`"));
        }
    }
}

/// `filled` items are placed by a `fill`: it owns the frame and the position
/// along the surface.
fn item(file: &str, path: &str, v: &Json, depth: usize, filled: bool, fixtures: &[Fixture], e: &mut Errors) -> Option<Node> {
    let mut o = Obj::new(file, path.into(), v, e)?;
    let op = o.string("op", e)?;
    let name = if depth > 1 { None } else { o.id_opt("name", e)? };
    let item = match op.as_str() {
        "none" if depth == 1 => {
            if name.is_none() {
                e.at(file, &o.field("name"), "`none` removes an inherited item by its name");
                return None;
            }
            Some(Item::Remove)
        }
        "light" | "prefab" => {
            let light = op == "light";
            let fixture = if light { o.id("fixture", e) } else { o.id("id", e) };
            let at = if filled { o.triple_opt("at", e).map(|at| at.unwrap_or([0; 3])) } else { o.triple("at", e) };
            if filled && at.is_some_and(|at| at[1] != 0) {
                e.at(file, &o.field("at"), "the fill sets the position along the surface: Y must be 0");
            }
            let anchor = match o.get("anchor") {
                None => Some([0, 0, -1]),
                Some(_) if filled => {
                    e.at(file, &o.field("anchor"), "a fill places its item on the surface: use `at`");
                    None
                }
                Some(v) => match v {
                    Json::Array(a) if a.len() == 3 && a.iter().all(|n| matches!(n, Json::Int(-1..=1))) => {
                        Some([0, 1, 2].map(|k| if let Json::Int(n) = a[k] { n as i32 } else { 0 }))
                    }
                    _ => {
                        e.at(file, &o.field("anchor"), "expected [x, y, z], each −1, 0 or 1");
                        None
                    }
                },
            };
            let turn = o.int_or("turn", TURN, 0, e);
            let embed = o.flag("embed", e);
            let flicker = if light { o.flag("flicker", e) } else { Some(false) };
            let (rgb, intensity, solid) = if light {
                let rgb = match (o.get("rgb"), o.get("tint")) {
                    (None, None) => Some(None),
                    (Some(v), None) => colour_of(v, file, &o.field("rgb"), e).map(Some),
                    (None, Some(v)) => tint_of(v, file, &o.field("tint"), e).map(|c| Some(Colour::Linear(c))),
                    _ => {
                        e.at(file, path, "give `rgb` or `tint`, not both");
                        None
                    }
                };
                let intensity = match o.get("intensity") {
                    None => Some(None),
                    Some(v) => int_of(v, INTENSITY, file, &o.field("intensity"), e).map(|n| Some(n as u16)),
                };
                (rgb, intensity, Some(None))
            } else {
                let solid = match o.get("solid") {
                    None => Some(None),
                    Some(_) => o.flag("solid", e).map(Some),
                };
                (Some(None), Some(None), solid)
            };
            let key = if light { "fixture" } else { "id" };
            if let Some(f) = &fixture {
                match fixtures.iter().find(|x| x.id == *f) {
                    None => e.at(file, &o.field(key), format!("unknown fixture `{f}`")),
                    Some(x) if x.light.is_some() != light => {
                        let what = if light { "has no light: place it with `prefab`" } else { "is a light: place it with `light`" };
                        e.at(file, &o.field(key), format!("fixture `{f}` {what}"));
                    }
                    _ => {}
                }
            }
            match (fixture, at, anchor, turn, rgb, intensity, flicker, solid, embed) {
                (Some(fixture), Some(at), Some(anchor), Some(turn), Some(rgb), Some(intensity), Some(flicker), Some(solid), Some(embed)) => {
                    Some(Item::Place { fixture, light, at, anchor, turn: turn as u8, rgb, intensity, flicker, solid, embed })
                }
                _ => None,
            }
        }
        "repeat" | "scatter" => {
            let count = o.int("count", COUNT, e);
            let vector = if op == "repeat" { o.triple("offset", e) } else { o.triple("spread", e) };
            if op == "scatter" {
                if let Some(s) = vector.filter(|s| s.iter().any(|&n| n < 0 || n % SPREAD_STEP != 0)) {
                    e.at(file, &o.field("spread"), format!("{s:?}: whole multiples of {SPREAD_STEP} cm, not negative"));
                }
            }
            let child = match o.need("item", e) {
                Some(_) if depth >= MAX_DEPTH => {
                    e.at(file, &o.field("item"), format!("nested deeper than {MAX_DEPTH}"));
                    None
                }
                Some(v) => item(file, &o.field("item"), v, depth + 1, false, fixtures, e),
                None => None,
            };
            match (count, vector, child) {
                (Some(count), Some(v), Some(child)) if op == "repeat" => Some(Item::Repeat { count, offset: v, item: Box::new(child) }),
                (Some(count), Some(v), Some(child)) => Some(Item::Scatter { count, spread: v, item: Box::new(child) }),
                _ => None,
            }
        }
        "fill" if depth > 1 => {
            e.at(file, &o.field("op"), "`fill` stands on its own in `items`, not inside another item");
            return None;
        }
        "fill" => {
            let along = o.string("along", e).and_then(|a| {
                let found = Along::NAMES.iter().find(|(name, _)| *name == a).map(|(_, along)| *along);
                if found.is_none() {
                    e.at(file, &o.field("along"), format!("unknown surface `{a}`: sides, ends, walls or ceiling"));
                }
                found
            });
            let every = match o.get("every") {
                None => Some(None),
                Some(_) => o.int("every", LENGTH, e).map(Some),
            };
            let mode = match (every, o.id_opt("between", e)) {
                (Some(Some(_)), Some(Some(_))) => {
                    e.at(file, &o.field("between"), "use `every` or `between`, not both");
                    None
                }
                (Some(Some(n)), Some(None)) => Some(Mode::Every(n)),
                (Some(None), Some(Some(id))) => Some(Mode::Between(id)),
                (Some(None), Some(None)) => Some(Mode::Stretch),
                _ => None,
            };
            let skip = match o.get("skip") {
                None => Some(false),
                Some(Json::Str(s)) if s == "blocked" => Some(true),
                Some(_) => {
                    e.at(file, &o.field("skip"), "expected \"blocked\"");
                    None
                }
            };
            let child = o.need("item", e).and_then(|v| item(file, &o.field("item"), v, depth + 1, true, fixtures, e));
            let child = child.filter(|c| {
                let leaf = matches!(c.item, Item::Place { .. });
                if !leaf {
                    e.at(file, &o.field("item"), "a fill copies one `light` or `prefab`");
                }
                leaf
            });
            match (along, mode, skip, child) {
                (Some(along), Some(mode), Some(skip), Some(child)) => Some(Item::Fill { along, mode, skip, item: Box::new(child) }),
                _ => None,
            }
        }
        other => {
            e.at(file, &o.field("op"), format!("unknown operation `{other}`: light, prefab, repeat, scatter, fill or none"));
            None
        }
    };
    o.finish(e);
    Some(Node { item: item?, name, file: file.into(), path: path.into() })
}

fn ports(file: &str, v: &Json, e: &mut Errors) -> Option<Vec<PortDef>> {
    let Json::Object(fields) = v else {
        e.at(file, "ports", format!("expected an object of named ports, found {}", v.kind()));
        return None;
    };
    let mut out = vec![];
    let mut ok = true;
    for (name, pv) in fields {
        let path = format!("ports.{name}");
        if !valid_id(name) {
            e.at(file, &path, format!("`{name}` is not a port name"));
            ok = false;
            continue;
        }
        let Some(mut p) = Obj::new(file, path.clone(), pv, e) else {
            ok = false;
            continue;
        };
        let face = p.string("face", e).and_then(|f| {
            let face = Face::parse(&f);
            if face.is_none() {
                e.at(file, &p.field("face"), format!("`{f}` is not one of +X, +Y, -X, -Y"));
            }
            face
        });
        let width = p.int("width", LENGTH, e);
        let height = p.int("height", LENGTH, e);
        let offset = p.int_or("offset", SIGNED, 0, e);
        let sill = p.int_or("sill", HEIGHT, 0, e);
        let mut layer = |key: &'static str, default: i8| match p.get(key) {
            None => Some(default),
            Some(_) => p.string(key, e).and_then(|w| {
                let found = WALLS.iter().find(|(name, _)| *name == w).map(|(_, layer)| *layer);
                if found.is_none() {
                    e.at(file, &p.field(key), format!("`{w}` is not one of {}", WALLS.map(|(name, _)| name).join(", ")));
                }
                found
            }),
        };
        let wall = layer("wall", WALLS[0].1);
        let lintel = layer("lintel", wall.unwrap_or(WALLS[0].1));
        p.finish(e);
        match (face, width, height, offset, sill, wall, lintel) {
            (Some(face), Some(width), Some(height), Some(offset), Some(sill), Some(wall), Some(lintel)) => {
                out.push(PortDef { name: name.clone(), face, width, height, offset, sill, wall, lintel })
            }
            _ => ok = false,
        }
    }
    ok.then_some(out)
}

fn body(o: &mut Obj, e: &mut Errors) -> Body {
    let file = o.file;
    let mut b = Body::default();
    if let Some(v) = o.need("rooms", e) {
        for (i, rv) in array(file, "rooms", v, e).iter().enumerate() {
            let path = format!("rooms[{i}]");
            let Some(mut r) = Obj::new(file, path.clone(), rv, e) else { continue };
            let id = r.id("id", e);
            let template = r.string("template", e);
            let at = r.triple("at", e);
            let turn = r.int_or("turn", TURN, 0, e);
            let size = r.triple_opt("size", e);
            let seed = r.seed_opt(e);
            let theme = r.id_opt("theme", e);
            let secret = r.flag("secret", e);
            r.finish(e);
            if let (Some(id), Some(template), Some(at), Some(turn), Some(size), Some(seed), Some(theme), Some(secret)) =
                (id, template, at, turn, size, seed, theme, secret)
            {
                let def = RoomDef { id, template, at, turn: turn as u8, size };
                b.rooms.push(RoomSrc { def, seed, theme, secret, at: format!("{file}: {path}") });
            }
        }
    }
    if let Some(v) = o.need("connections", e) {
        for (i, cv) in array(file, "connections", v, e).iter().enumerate() {
            let path = format!("connections[{i}]");
            match cv {
                Json::Array(items) if items.len() == 3 => {
                    let from = str_of(&items[0], file, &format!("{path}[0]"), e);
                    let to = str_of(&items[1], file, &format!("{path}[1]"), e);
                    let op = operator(file, &format!("{path}[2]"), &items[2], e);
                    if let (Some(from), Some(to), Some((op, theme))) = (from, to, op) {
                        b.connections.push((Edge { from, to, op }, format!("{file}: {path}"), theme));
                    }
                }
                _ => e.at(file, &path, "expected [from, to, operator]"),
            }
        }
    }
    b.objects = objects(o, e);
    b
}

/// The `objects` of a map or an assembly, with where each is written.
fn objects(o: &mut Obj, e: &mut Errors) -> Vec<(String, ObjectDef, String)> {
    let file = o.file;
    let mut out = vec![];
    if let Some(v) = o.get("objects") {
        for (i, ov) in array(file, "objects", v, e).iter().enumerate() {
            let path = format!("objects[{i}]");
            let Some(mut p) = Obj::new(file, path.clone(), ov, e) else { continue };
            let id = p.id("id", e);
            let kind = p.string("kind", e);
            let object = match kind.as_deref() {
                Some("door") => {
                    let port = p.string("port", e);
                    let reinforced = p.flag("reinforced", e);
                    let default = if reinforced == Some(true) { entity::REINFORCED } else { entity::DOOR.armor };
                    let armor = p.int_or("armor", ARMOR, default as i32, e);
                    if p.get("armor").is_some() && p.get("reinforced").is_some() {
                        e.at(file, &p.field("armor"), "give `armor` or `reinforced`, not both");
                    }
                    let hp = p.int_or("hp", DOOR_HP, entity::DOOR.hp as i32, e);
                    match (port, reinforced, armor, hp) {
                        (Some(port), Some(_), Some(armor), Some(hp)) => {
                            Some(ObjectDef::Door { port, durability: Durability { hp: hp as u16, armor: armor as u8 } })
                        }
                        _ => None,
                    }
                }
                Some(kind @ ("boost" | "health")) => {
                    let room = p.string("room", e);
                    let at = p.triple("at", e);
                    room.zip(at).map(|(room, at)| if kind == "boost" { ObjectDef::Boost { room, at } } else { ObjectDef::Health { room, at } })
                }
                Some("enemy") => {
                    let enemy = p.string("enemy", e);
                    let room = p.string("room", e);
                    let at = p.triple("at", e);
                    let route = match p.get("route") {
                        None => Some(vec![]),
                        Some(v) => {
                            let path = p.field("route");
                            array(file, &path, v, e).iter().enumerate().map(|(i, r)| str_of(r, file, &format!("{path}[{i}]"), e)).collect()
                        }
                    };
                    match (enemy, room, at, route) {
                        (Some(enemy), Some(room), Some(at), Some(route)) => Some(ObjectDef::Enemy { enemy, room, at, route }),
                        _ => None,
                    }
                }
                Some("cargo") => {
                    let room = p.string("room", e);
                    let at = p.triple("at", e);
                    // A mesh has a size and edges of its own.
                    let mesh = p.get("mesh").map(|_| p.id("mesh", e));
                    if mesh.is_some() {
                        for key in ["size", "bevel"] {
                            if p.get(key).is_some() {
                                e.at(file, &p.field("mesh"), format!("give `mesh` or `{key}`, not both"));
                            }
                        }
                    }
                    let size = if mesh.is_some() { Some([0; 3]) } else { p.triple("size", e) };
                    let breakable = p.flag("breakable", e);
                    let hp = p.int_or("hp", HP, entity::CARGO.hp as i32, e);
                    let armor = p.int_or("armor", ARMOR, entity::CARGO.armor as i32, e);
                    if breakable == Some(false) {
                        for key in ["hp", "armor"] {
                            if p.get(key).is_some() {
                                e.at(file, &p.field(key), "only breakable cargo has it: add `\"breakable\": true`");
                            }
                        }
                    }
                    // Centimetres, as the runtime's one chamfer cuts them.
                    let bevel = p.int_or("bevel", (CARGO_BEVELS[0], CARGO_BEVELS[1]), 0, e);
                    if bevel == Some(1) {
                        e.at(file, &p.field("bevel"), "0 or 2 cm");
                    }
                    match (room, at, size, breakable, hp, armor, bevel, mesh.map_or(Some(None), |m| m.map(Some))) {
                        (Some(room), Some(at), Some(size), Some(breakable), Some(hp), Some(armor), Some(bevel), Some(mesh)) => {
                            let breakable = breakable.then_some(Durability { hp: hp as u16, armor: armor as u8 });
                            Some(ObjectDef::Cargo { room, at, size, breakable, bevel: bevel > 0, mesh })
                        }
                        _ => None,
                    }
                }
                Some("weapon") => {
                    let weapon = p.id("weapon", e);
                    let room = p.string("room", e);
                    let at = p.triple("at", e);
                    match (weapon, room, at) {
                        (Some(weapon), Some(room), Some(at)) => Some(ObjectDef::Weapon { weapon, room, at }),
                        _ => None,
                    }
                }
                Some(other) => {
                    e.at(file, &p.field("kind"), format!("unknown kind `{other}`: door, boost, health, enemy, cargo or weapon"));
                    None
                }
                None => None,
            };
            p.finish(e);
            if let (Some(id), Some(object)) = (id, object) {
                out.push((id, object, format!("{file}: {path}")));
            }
        }
    }
    out
}

/// An operator and the theme of a corridor, stairs or a ramp.
fn operator(file: &str, path: &str, v: &Json, e: &mut Errors) -> Option<(Op, Option<String>)> {
    let mut o = Obj::new(file, path.into(), v, e)?;
    let name = o.string("op", e)?;
    let theme = if matches!(name.as_str(), "corridor" | "stairs" | "ramp") {
        o.id_opt("theme", e)?
    } else {
        if o.get("theme").is_some() {
            e.at(file, &o.field("theme"), "themes apply to rooms, corridors, stairs and ramps");
        }
        None
    };
    let op = match name.as_str() {
        "join" => Some(Op::Join),
        "window" => Some(Op::Window),
        "door" => {
            let kind = o.string("kind", e);
            if let Some(k) = kind.as_deref().filter(|k| *k != "lift") {
                e.at(file, &o.field("kind"), format!("unknown door `{k}`: lift. A door that breaks is an object"));
            }
            kind.filter(|k| k == "lift").map(|_| Op::Lift)
        }
        "corridor" => o.int("width", LENGTH, e).map(|width| Op::Corridor { width }),
        // A catwalk is a narrow bridge preset: railings and a grating deck.
        "bridge" | "catwalk" => {
            let catwalk = name == "catwalk";
            let width = o.int("width", LENGTH, e);
            let railings = if catwalk { Some(true) } else { o.flag("railings", e) };
            let thickness = o.int_or("thickness", LENGTH, if catwalk { CATWALK_DECK } else { WALL }, e);
            let width = width.filter(|&w| {
                let narrow = !catwalk || w <= CATWALK_WIDTH;
                if !narrow {
                    e.at(file, &o.field("width"), format!("a catwalk is at most {CATWALK_WIDTH} cm wide; use a bridge"));
                }
                narrow
            });
            match (width, railings, thickness) {
                (Some(width), Some(railings), Some(thickness)) => Some(Op::Bridge { width, railings, thickness }),
                _ => None,
            }
        }
        "stairs" => {
            let width = o.int("width", LENGTH, e);
            let steps = o.int("steps", STEPS, e);
            let step_height = o.int("stepHeight", LENGTH, e);
            let step_depth = o.int("stepDepth", LENGTH, e);
            let railings = o.flag("railings", e);
            match (width, steps, step_height, step_depth, railings) {
                (Some(width), Some(steps), Some(step_height), Some(step_depth), Some(railings)) => {
                    Some(Op::Stairs { width, steps, step_height, step_depth, railings })
                }
                _ => None,
            }
        }
        "ramp" => {
            let width = o.int("width", LENGTH, e);
            let length = o.int("length", LENGTH, e);
            let rise = o.int("rise", SIGNED, e);
            let railings = o.flag("railings", e);
            match (width, length, rise, railings) {
                (Some(width), Some(length), Some(rise), Some(railings)) => Some(Op::Ramp { width, length, rise, railings }),
                _ => None,
            }
        }
        other => {
            e.at(file, &o.field("op"), format!("unknown operator `{other}`: join, door, window, corridor, bridge, catwalk, stairs or ramp"));
            None
        }
    };
    o.finish(e);
    op.map(|op| (op, theme))
}

fn map(file: &str, v: &Json, id: &str, assemblies: &[Assembly], maps: &[MapSource], e: &mut Errors) -> Option<MapSource> {
    let mut o = header(file, v, Some(id), e)?;
    if o.get("extends").is_some() {
        return extended(file, id, o, maps, e);
    }
    let spawn = o.string("spawn", e);
    let exit = o.string("exit", e);
    let start = o.triple_opt("spawnAt", e);
    let seed = o.int_or("seed", SEED, 0, e);
    let loadout = match o.get("loadout") {
        None => Some(None),
        Some(_) => o.ids("loadout", true, e).map(Some),
    };
    let routes = match o.get("routes") {
        None => Some(vec![]),
        Some(v) => routes(file, v, e),
    };
    let island = match o.get("island") {
        None => Some(None),
        Some(v) => Obj::new(file, "island".into(), v, e).and_then(|mut i| {
            let seed = i.int("seed", ISLAND_SEED, e);
            i.finish(e);
            seed.map(|s| Some(s as u16))
        }),
    };
    let theme = o.id_opt("theme", e);
    let mut body = body(&mut o, e);
    // Expand each assembly instance in place after the map's own rooms.
    if let Some(v) = o.get("assemblies") {
        let mut names: Vec<String> = vec![];
        for (i, av) in array(file, "assemblies", v, e).iter().enumerate() {
            let path = format!("assemblies[{i}]");
            let Some(mut a) = Obj::new(file, path.clone(), av, e) else { continue };
            let name = a.id("id", e);
            let which = a.string("assembly", e);
            let at = a.triple("at", e);
            let turn = a.int_or("turn", TURN, 0, e);
            let repeat = match a.get("repeat") {
                None => Some(None),
                Some(v) => repeat(file, &format!("{path}.repeat"), v, e).map(Some),
            };
            a.finish(e);
            let (Some(name), Some(which), Some(at), Some(turn), Some(repeat)) = (name, which, at, turn, repeat) else { continue };
            let Some(asm) = assemblies.iter().find(|x| x.id == which) else {
                e.at(file, &format!("{path}.assembly"), format!("unknown assembly `{which}`"));
                continue;
            };
            let Some(Repeat { count, offset, link }) = repeat else {
                if names.contains(&name) {
                    e.at(file, &format!("{path}.id"), format!("duplicate assembly instance `{name}`"));
                    continue;
                }
                names.push(name.clone());
                expand(&name, asm, at, turn as u8, &format!("{file}: {path} → "), &mut body);
                continue;
            };
            // Bound the copies before expanding any of them.
            if count * asm.body.rooms.len() > MAX_ROOMS {
                let n = asm.body.rooms.len();
                e.at(file, &format!("{path}.repeat.count"), format!("{count} copies of {n} rooms exceed {MAX_ROOMS} rooms"));
                continue;
            }
            let copy = |k: usize| format!("{name}-{k}");
            if let Some(k) = (0..count).find(|&k| names.contains(&copy(k))) {
                e.at(file, &format!("{path}.id"), format!("duplicate assembly instance `{}`", copy(k)));
                continue;
            }
            // Copies step by `offset` in the instance's own frame.
            let [dx, dy] = graph::rotate([offset[0], offset[1]], turn as u8);
            for k in 0..count {
                let n = k as i32;
                let at = [at[0] + n * dx, at[1] + n * dy, at[2] + n * offset[2]];
                names.push(copy(k));
                expand(&copy(k), asm, at, turn as u8, &format!("{file}: {path} copy {k} → "), &mut body);
            }
            if let Some((link, theme)) = link {
                for k in 1..count {
                    let edge = Edge { from: format!("{}/{}", copy(k - 1), link.from), to: format!("{}/{}", copy(k), link.to), op: link.op };
                    body.connections.push((edge, format!("{file}: {path}.repeat.link"), theme.clone()));
                }
            }
        }
    }
    o.finish(e);
    let (spawn, exit, start, seed, island, loadout, routes, theme) = (spawn?, exit?, start?, seed?, island?, loadout?, routes?, theme?);
    let mut objects_at = vec![];
    let mut objects: Vec<(String, ObjectDef)> = vec![];
    for (oid, object, at) in body.objects {
        if objects.iter().any(|(k, _)| *k == oid) {
            e.at(&format!("{at}.id"), "", format!("duplicate object ID `{oid}`"));
        }
        objects.push((oid, object));
        objects_at.push(at);
    }
    if objects.len() > MAX_OBJECTS {
        e.at(file, "objects", format!("{} objects exceed {MAX_OBJECTS}", objects.len()));
    }
    Some(MapSource {
        map: Map {
            id: id.into(),
            spawn,
            exit,
            rooms: body.rooms.iter().map(|r| r.def.clone()).collect(),
            connections: body.connections.iter().map(|c| c.0.clone()).collect(),
        },
        file: file.into(),
        bases: vec![],
        seed: seed as u16,
        island,
        seeds: body.rooms.iter().map(|r| r.seed).collect(),
        theme,
        themes: body.rooms.iter().map(|r| r.theme.clone()).collect(),
        connection_themes: body.connections.iter().map(|c| c.2.clone()).collect(),
        objects,
        start: start.unwrap_or([0; 3]),
        secret: body.rooms.iter().map(|r| r.secret).collect(),
        loadout,
        routes,
        rooms_at: body.rooms.into_iter().map(|r| r.at).collect(),
        connections_at: body.connections.into_iter().map(|c| c.1).collect(),
        objects_at,
    })
}

/// A map that is another one, listed before it, with more objects and perhaps
/// another start.
fn extended(file: &str, id: &str, mut o: Obj, maps: &[MapSource], e: &mut Errors) -> Option<MapSource> {
    let base = o.id("extends", e);
    let spawn = o.string_opt("spawn", e);
    let start = o.triple_opt("spawnAt", e);
    let added = objects(&mut o, e);
    o.finish_as("unknown field in a map that extends another", e);
    let (base, spawn, start) = (base?, spawn?, start?);
    let Some(from) = maps.iter().find(|m| m.map.id == base) else {
        // A base with mistakes of its own has reported them.
        if e.0.is_empty() {
            e.at(file, "extends", format!("the catalog lists no map `{base}` before this one"));
        }
        return None;
    };
    let mut m = from.clone();
    m.bases.push(core::mem::replace(&mut m.file, file.into()));
    m.map.id = id.into();
    if let Some(spawn) = spawn {
        (m.map.spawn, m.start) = (spawn, [0; 3]);
    }
    m.start = start.unwrap_or(m.start);
    for (oid, object, at) in added {
        if m.objects.iter().any(|(k, _)| *k == oid) {
            e.at(&format!("{at}.id"), "", format!("duplicate object ID `{oid}`"));
        }
        m.objects.push((oid, object));
        m.objects_at.push(at);
    }
    if m.objects.len() > MAX_OBJECTS {
        e.at(file, "objects", format!("{} objects exceed {MAX_OBJECTS}", m.objects.len()));
    }
    Some(m)
}

/// `[{"id", "branches": [[room, ...], ...]}]`: each branch lists the rooms
/// it passes in order, from the shared first room to the shared last one.
fn routes(file: &str, v: &Json, e: &mut Errors) -> Option<Vec<RouteDef>> {
    let mut out = vec![];
    let mut ok = true;
    let items = array(file, "routes", v, e);
    if items.len() > MAX_ROUTES {
        e.at(file, "routes", format!("{} routes exceed {MAX_ROUTES}", items.len()));
    }
    for (i, rv) in items.iter().enumerate() {
        let path = format!("routes[{i}]");
        let Some(mut r) = Obj::new(file, path.clone(), rv, e) else {
            ok = false;
            continue;
        };
        let id = r.id("id", e);
        let mut branches = vec![];
        if let Some(bv) = r.need("branches", e) {
            for (k, b) in array(file, &r.field("branches"), bv, e).iter().enumerate() {
                let at = format!("{path}.branches[{k}]");
                let rooms: Vec<_> = array(file, &at, b, e).iter().enumerate().map(|(j, x)| str_of(x, file, &format!("{at}[{j}]"), e)).collect();
                match rooms.into_iter().collect::<Option<Vec<_>>>() {
                    Some(rooms) => branches.push(rooms),
                    None => ok = false,
                }
            }
        }
        r.finish(e);
        match id {
            Some(id) => out.push(RouteDef { id, branches }),
            None => ok = false,
        }
    }
    ok.then_some(out)
}

/// Copies of an assembly instance: `count` of them, each `offset` from the
/// previous in the instance's turned frame, optionally linked copy to copy.
struct Repeat {
    count: usize,
    offset: [i32; 3],
    /// The link and the theme of its corridors.
    link: Option<(Edge, Option<String>)>,
}

const ASSEMBLY_COPIES: (i32, i32) = (1, MAX_ROOMS as i32);

fn repeat(file: &str, path: &str, v: &Json, e: &mut Errors) -> Option<Repeat> {
    let mut o = Obj::new(file, path.into(), v, e)?;
    let count = o.int("count", ASSEMBLY_COPIES, e);
    let offset = o.triple("offset", e);
    // `[from, to, operator]` joining copy k's `from` to copy k + 1's `to`.
    let link = match o.get("link") {
        None => Some(None),
        Some(Json::Array(items)) if items.len() == 3 => {
            let at = |i: usize| format!("{path}.link[{i}]");
            let from = str_of(&items[0], file, &at(0), e);
            let to = str_of(&items[1], file, &at(1), e);
            let op = operator(file, &at(2), &items[2], e);
            match (from, to, op) {
                (Some(from), Some(to), Some((op, theme))) => Some(Some((Edge { from, to, op }, theme))),
                _ => None,
            }
        }
        Some(_) => {
            e.at(file, &o.field("link"), "expected [from, to, operator]");
            None
        }
    };
    o.finish(e);
    Some(Repeat { count: count? as usize, offset: offset?, link: link? })
}

/// Prefix an assembly's room IDs with `instance/`, turn its rooms about its
/// origin, then move them to `at`. Positions of objects stay room-local.
fn expand(instance: &str, asm: &Assembly, at: [i32; 3], turn: u8, via: &str, out: &mut Body) {
    let name = |id: &str| format!("{instance}/{id}");
    let port = |p: &str| match p.split_once('.') {
        Some((room, port)) => format!("{}.{port}", name(room)),
        None => name(p),
    };
    for src in &asm.body.rooms {
        let r = &src.def;
        let [x, y] = graph::rotate([r.at[0], r.at[1]], turn);
        let def = RoomDef {
            id: name(&r.id),
            template: r.template.clone(),
            at: [at[0] + x, at[1] + y, at[2] + r.at[2]],
            turn: (r.turn + turn) % 4,
            size: r.size,
        };
        out.rooms.push(RoomSrc { def, seed: src.seed, theme: src.theme.clone(), secret: src.secret, at: format!("{via}{}", src.at) });
    }
    for (c, src, theme) in &asm.body.connections {
        let edge = Edge { from: port(&c.from), to: port(&c.to), op: c.op };
        out.connections.push((edge, format!("{via}{src}"), theme.clone()));
    }
    for (id, o, src) in &asm.body.objects {
        let o = match o {
            ObjectDef::Door { port: p, durability } => ObjectDef::Door { port: port(p), durability: *durability },
            ObjectDef::Boost { room, at } => ObjectDef::Boost { room: name(room), at: *at },
            ObjectDef::Health { room, at } => ObjectDef::Health { room: name(room), at: *at },
            ObjectDef::Enemy { enemy, room, at, route } => {
                ObjectDef::Enemy { enemy: enemy.clone(), room: name(room), at: *at, route: route.iter().map(|r| name(r)).collect() }
            }
            ObjectDef::Cargo { room, at, size, breakable, bevel, mesh } => {
                ObjectDef::Cargo { room: name(room), at: *at, size: *size, breakable: *breakable, bevel: *bevel, mesh: mesh.clone() }
            }
            ObjectDef::Weapon { weapon, room, at } => ObjectDef::Weapon { weapon: weapon.clone(), room: name(room), at: *at },
        };
        out.objects.push((name(id).replace('/', "-"), o, format!("{via}{src}")));
    }
}

// ----- Compilation -----

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ObjectKind {
    Door,
    Boost,
    Cargo,
    Weapon,
    Health,
    Enemy,
}

/// A resolved object in world space.
#[derive(Clone, Debug, PartialEq)]
pub struct Object {
    pub id: String,
    pub kind: ObjectKind,
    /// Opening index for a door, room index otherwise.
    pub index: usize,
    /// Door: centre of the opening's floor edge. Others: centre of the base.
    pub at: [i32; 3],
    /// World-space [X, Y, Z] size; a door is [width, wall, height].
    pub size: [i32; 3],
    /// Hit points and armor of a door or breakable cargo.
    pub durability: Option<Durability>,
    /// The breakable cargo this breakable cargo stands on, in `objects`.
    pub on: Option<usize>,
    /// A weapon pickup's mode index in `Compiled::weapons`.
    pub weapon: Option<usize>,
    pub enemy: Option<Recipe>,
    /// How it walks, and the points of its route in centimetres.
    pub gait: Option<Gait>,
    pub route: Vec<[i32; 2]>,
    /// What one without legs looks like.
    pub look: Option<Look>,
    /// Whether cargo has 2 cm chamfers on its vertical edges.
    pub bevel: bool,
    /// Which of `Compiled::meshes` is drawn as cargo in place of a box.
    pub mesh: Option<usize>,
}

impl Object {
    /// Pickups and enemies, which stand clear of everything else.
    fn clear(&self) -> bool {
        matches!(self.kind, ObjectKind::Boost | ObjectKind::Health | ObjectKind::Enemy)
    }

    /// World bounds of everything but a door.
    fn space(&self) -> [i32; 6] {
        let ([x, y, z], [w, l, h]) = (self.at, self.size);
        [x - w / 2, y - l / 2, z, x - w / 2 + w, y - l / 2 + l, z + h]
    }
}

/// How far the space in front of opening `o` stays free: enough to walk through a doorway,
/// and to see through a window.
fn kept(graph: &Graph, o: &graph::Opening) -> i32 {
    if o.connector.is_some_and(|c| !graph.connectors[c].walkable()) { VIEW } else { KEEP }
}

/// The space `depth` cm deep in front of opening `o` in a room of `volume`.
fn doorway(volume: &[i32; 6], o: &graph::Opening, depth: i32) -> [i32; 6] {
    let (n, c, w) = (o.face.normal(), o.center, o.width / 2);
    let span = |k: usize| match n[k] {
        1 => [volume[k + 3] - depth, volume[k + 3]],
        -1 => [volume[k], volume[k] + depth],
        _ => [c[k] - w, c[k] + w],
    };
    let ([x0, x1], [y0, y1]) = (span(0), span(1));
    [x0, y0, c[2], x1, y1, c[2] + o.height]
}

/// A compiled map: the graph of src/graph.rs, one decoration seed per room
/// and the gameplay objects.
#[derive(Clone, Debug, PartialEq)]
pub struct Compiled {
    pub graph: Graph,
    /// The seed of the island outside, if it has one.
    pub island: Option<u16>,
    /// Where the player's feet start, in world space.
    pub start: [i32; 3],
    /// The room with the dense probe grid and the contact map, if any.
    pub baked: Option<usize>,
    pub seeds: Vec<u16>,
    /// How many of `parts` the graph lowered; the themes' details follow.
    pub structure: usize,
    pub objects: Vec<Object>,
    /// Rooms, then connectors: their clear volumes, with a vault's flared
    /// walls, and probe levels.
    pub hosts: Vec<Host>,
    /// Floor elevation of each probe level, low to high.
    pub levels: Vec<i32>,
    /// Each themed host with its theme's chain and its seed.
    pub themed: Vec<(usize, String, u16)>,
    pub lights: Vec<Light>,
    /// Whether a shot can break each light's lamp.
    pub breakable: Vec<bool>,
    pub placements: Vec<Placement>,
    /// What a `fill` left out.
    pub skipped: Vec<Skipped>,
    /// The graph's parts without the lamps of rooms that bring their own
    /// lights, then every placed detail.
    pub parts: Vec<Part>,
    /// All of `assets/meshes`, which the MESH records of `parts` number.
    pub meshes: Vec<Sculpture>,
    /// The scatters that `pack` can store as runs, in order.
    pub scatters: Vec<Scatter>,
    pub budget: Budget,
    /// Validation inputs (#155): secret rooms, the modes held at the spawn,
    /// every weapon mode, and the declared routes.
    pub secret: Vec<bool>,
    pub loadout: Vec<usize>,
    pub weapons: Vec<Weapon>,
    pub routes: Vec<RouteDef>,
    /// What the validator found: gate states and checked routes.
    pub validation: Validation,
}

/// A fixture placed by a theme, in world space.
#[derive(Clone, Debug, PartialEq)]
pub struct Placement {
    pub host: usize,
    pub fixture: String,
    /// World bounds of each of its boxes, then of its pipes, as
    /// [x0, y0, z0, x1, y1, z1].
    pub boxes: Vec<[i32; 6]>,
    pub solid: bool,
    /// Index into `Compiled::lights`.
    pub light: Option<usize>,
    /// Theme file and item that placed it.
    pub source: String,
}

/// A copy a `fill` left out, or a stretch it left empty.
#[derive(Clone, Debug, PartialEq)]
pub struct Skipped {
    pub host: usize,
    /// Theme file and item that asked for it.
    pub source: String,
    pub why: String,
}

/// A space of a host that details must leave free.
struct Keep {
    space: [i32; 6],
    why: String,
    /// A doorway's, which also shortens the stretches of a `fill`.
    doorway: bool,
}

/// A wall or the ceiling as a `fill` sees it. On a wall X = 0 is its face
/// and +X points into the host, Y runs along it and Z starts at the floor.
/// On the ceiling X = 0 is the centre line, Y the host's own and Z = 0 the
/// ceiling.
struct Surface {
    /// Origin and quarter turn in the host's frame.
    origin: [i32; 3],
    turn: u8,
    /// The part of Y a fill may use.
    run: [i32; 2],
}

/// Why an item could not be placed. A `blocked` one hit a doorway, an object
/// or another detail, or found too little room; `fill` may skip it and
/// `scatter` draws again.
struct Miss {
    path: String,
    message: String,
    blocked: bool,
}

/// A host's local frame: floor centre, quarter turn, local [X, Y, Z]
/// extents, and the spaces its details must leave free. On stairs and ramps
/// Z starts at the lower end's floor.
struct Frame {
    name: String,
    origin: [i32; 3],
    turn: u8,
    size: [i32; 3],
    volume: [i32; 6],
    /// The volume with a vault's flared walls, which details may reach into.
    outer: [i32; 6],
    /// Local axes that end at walls a solid detail may stand against.
    band: [bool; 2],
    shell: Option<Shell>,
    keep: Vec<Keep>,
    /// Between two rooms: no end walls, and its ends stay clear.
    corridor: bool,
    /// How far the floor climbs along +Y, over the whole length.
    climb: i32,
}

impl Frame {
    fn world(&self, p: [i32; 3]) -> [i32; 3] {
        let [x, y] = graph::rotate([p[0], p[1]], self.turn);
        [self.origin[0] + x, self.origin[1] + y, self.origin[2] + p[2]]
    }

    /// Surface `i`: the walls at low X, high X, low Y and high Y, then the
    /// ceiling. A corridor's runs leave out the space kept at both ends.
    fn surface(&self, i: usize) -> Surface {
        let [w, l, h] = self.size;
        let (origin, turn) = [([-w / 2, 0, 0], 0), ([w / 2, 0, 0], 2), ([0, -l / 2, 0], 1), ([0, l / 2, 0], 3), ([0, 0, h], 0)][i];
        let half = if i == 2 || i == 3 { w / 2 } else { l / 2 - if self.corridor { KEEP } else { 0 } };
        Surface { origin, turn, run: [-half, half] }
    }

    /// How far a local box or point stays from the centre line, at its inner
    /// face, and the clear height there.
    fn inner(&self, [a, b]: [i32; 2]) -> (i32, i32) {
        let x = a.min(b).max(-a.max(b)).max(0);
        (x, graph::clear_height(self.shell, self.size, x))
    }

    /// `climb` times how far local `y` lies from the lower end, so that the
    /// floor's height there is this over the length.
    fn risen(&self, y: i32) -> i32 {
        let along = y + self.size[1] / 2;
        self.climb.abs() * if self.climb < 0 { self.size[1] - along } else { along }
    }

    /// The floor's height at local `y`, to the nearest centimetre.
    fn floor(&self, y: i32) -> i32 {
        (self.risen(y) + self.size[1] / 2).div_euclid(self.size[1])
    }

    /// The lowest floor from local `y[0]` to `y[1]`, rounded down, and the
    /// highest, rounded up.
    fn floors(&self, y: [i32; 2]) -> [i32; 2] {
        let [a, b] = y.map(|y| self.risen(y));
        [a.min(b).div_euclid(self.size[1]), -(-a.max(b)).div_euclid(self.size[1])]
    }

    /// The local Y extent of a world box.
    fn stretch(&self, b: &[i32; 6]) -> [i32; 2] {
        let y = |x, y| graph::rotate([x - self.origin[0], y - self.origin[1]], (4 - self.turn) % 4)[1];
        let (p, q) = (y(b[0], b[1]), y(b[3], b[4]));
        [p.min(q), p.max(q)]
    }

    /// Whether two boxes overlap, each with whether it climbs with the floor.
    /// Such a box is as high as its strip only at its ends.
    fn clash(&self, (a, a_climbs): (&[i32; 6], bool), (b, b_climbs): (&[i32; 6], bool)) -> bool {
        if !overlaps(a, b) || !(a_climbs || b_climbs) {
            return overlaps(a, b);
        }
        let (p, q) = (self.stretch(a), self.stretch(b));
        // Two strips climb alike, so one point tells.
        let from = p[0].max(q[0]);
        let to = if a_climbs && b_climbs { from } else { p[1].min(q[1]) };
        let z = |b: &[i32; 6], climbs: bool, y: [i32; 2]| {
            if !climbs {
                return [b[2], b[5]];
            }
            let ends = |y: [i32; 2]| y.map(|y| self.floor(y));
            let ([a0, a1], [b0, b1]) = (ends([from, to]), ends(y));
            [b[2] + a0.min(a1) - b0.min(b1), b[5] + a0.max(a1) - b0.max(b1)]
        };
        let (s, t) = (z(a, a_climbs, p), z(b, b_climbs, q));
        s[0] < t[1] && t[0] < s[1]
    }

    /// The record of a strip over the local box `b`, whose Z is above the
    /// floor. It is flat, at the face that looks into the host.
    fn strip(&self, b: &[i32; 6], mat: i8) -> Part {
        let x = if b[0] + b[3] < 0 { b[3] } else { b[0] };
        let (low, high) = if self.climb < 0 { (b[4], b[1]) } else { (b[1], b[4]) };
        let (from, to) = (self.floor(low), self.floor(high));
        Part {
            // Its X points up the slope.
            turn: (self.turn + if self.climb < 0 { 3 } else { 1 }) % 4,
            arg: [b[2], b[5] - b[2], 0, 0].map(|v| v as i16),
            ..Part::new(RAIL, self.world([x, low, from]), [b[4] - b[1], 0, to - from], [mat, -1, -1], 0)
        }
    }

    /// World bounds in a surface's frame.
    fn on_surface(&self, s: &Surface, b: &[i32; 6]) -> [i32; 6] {
        let local = |p: [i32; 3]| {
            let [x, y] = graph::rotate([p[0] - self.origin[0], p[1] - self.origin[1]], (4 - self.turn) % 4);
            let [x, y] = graph::rotate([x - s.origin[0], y - s.origin[1]], (4 - s.turn) % 4);
            [x, y, p[2] - self.origin[2] - s.origin[2]]
        };
        bounds(local([b[0], b[1], b[2]]), local([b[3], b[4], b[5]]))
    }
}

/// The box with corners `p` and `q`.
fn bounds(p: [i32; 3], q: [i32; 3]) -> [i32; 6] {
    [p[0].min(q[0]), p[1].min(q[1]), p[2].min(q[2]), p[0].max(q[0]), p[1].max(q[1]), p[2].max(q[2])]
}

/// A fixture box in its own frame with its spans worked out.
struct Solved {
    at: [i32; 3],
    size: [i32; 3],
}

impl Solved {
    /// Bounds after a quarter turn about the fixture's origin and a move.
    fn bounds(&self, turn: u8, to: [i32; 3]) -> [i32; 6] {
        let [cx, cy] = graph::rotate([self.at[0], self.at[1]], turn);
        let [x, y] = if turn % 2 == 1 { [self.size[1], self.size[0]] } else { [self.size[0], self.size[1]] };
        let lo = [to[0] + cx - x / 2, to[1] + cy - y / 2, to[2] + self.at[2]];
        [lo[0], lo[1], lo[2], lo[0] + x, lo[1] + y, lo[2] + self.size[2]]
    }
}

/// `run` without `cuts`, in order. Empty stretches are left out.
fn stretches(run: [i32; 2], cuts: &[[i32; 2]]) -> Vec<[i32; 2]> {
    let mut cuts = cuts.to_vec();
    cuts.sort();
    let (mut out, mut from) = (vec![], run[0]);
    for [lo, hi] in cuts {
        if lo.min(run[1]) > from {
            out.push([from, lo.min(run[1])]);
        }
        from = from.max(hi);
    }
    if run[1] > from {
        out.push([from, run[1]]);
    }
    out
}

fn overlaps(a: &[i32; 6], b: &[i32; 6]) -> bool {
    (0..3).all(|k| a[k] < b[k + 3] && b[k] < a[k + 3])
}

/// A scatter whose copies one run of src/modules/environment/scatter.rs makes: they follow each
/// other from record `at` on.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Scatter {
    pub at: usize,
    pub run: Run,
}

impl Scatter {
    fn end(&self) -> usize {
        self.at + self.run.len as usize * self.run.offsets().count()
    }

    /// The records before they move.
    fn originals(&self, parts: &[Part]) -> Vec<Part> {
        let back = self.run.offsets().next().expect("a scatter has copies").map(|d| -d);
        parts[self.at..][..self.run.len as usize].iter().map(|p| scatter::moved(p, back)).collect()
    }

    /// Whether the run makes exactly these records. Under a vault a copy can
    /// differ in height, and a light's record names its own lamp.
    fn repeats(&self, parts: &[Part]) -> bool {
        let mut made = vec![];
        scatter::expand(&self.originals(parts), &[self.run], |p| made.push(*p));
        parts[self.at..self.end()] == made && made.iter().all(|p| p.flags & LIGHT == 0)
    }
}

/// `parts` with the copies of each scatter stored once, and the runs that make
/// them again: the inverse of `scatter::expand`.
pub fn pack(parts: &[Part], scatters: &[Scatter]) -> (Vec<Part>, Vec<Run>) {
    if scatters.is_empty() {
        return (parts.to_vec(), vec![]);
    }
    let (mut out, mut runs, mut next) = (vec![], vec![], 0);
    let plain = |out: &mut Vec<Part>, runs: &mut Vec<Run>, from: usize, to: usize| {
        if to > from {
            out.extend(&parts[from..to]);
            runs.push(Run::plain((to - from) as u16));
        }
    };
    for s in scatters {
        plain(&mut out, &mut runs, next, s.at);
        out.extend(s.originals(parts));
        runs.push(s.run);
        next = s.end();
    }
    plain(&mut out, &mut runs, next, parts.len());
    (out, runs)
}

/// A fixture placed while a theme expands: its boxes and emitter in world
/// space and where it came from.
struct Placed<'a> {
    fixture: &'a Fixture,
    node: &'a Node,
    boxes: Vec<[i32; 6]>,
    /// Further copies of repeated boxes.
    copies: Vec<[i32; 6]>,
    /// Which of `boxes`, then of `copies`, climb with the floor, and the
    /// records that draw those.
    climbs: Vec<bool>,
    strips: Vec<Part>,
    emitter: Option<[i32; 3]>,
    solid: bool,
    /// Its own Y runs along world X.
    across: bool,
    /// Its quarter turns in world space.
    turn: u8,
    /// The surface a `fill` put it on and the stretch of it that it takes.
    along: Option<(usize, [i32; 2])>,
}

/// A room's own seed, or one mixed from the map seed and the room ID, so
/// adding a room leaves the others' decoration alone.
pub fn room_seed(map_seed: u16, id: &str) -> u16 {
    let mut h: u32 = 0x811c_9dc5 ^ map_seed as u32;
    for b in id.bytes() {
        h = (h ^ b as u32).wrapping_mul(0x0100_0193);
    }
    (h ^ (h >> 16)) as u16
}

impl Catalog {
    /// Rewrite a graph diagnostic to the file and field it came from.
    fn relocate(&self, src: &MapSource, d: Diagnostic) -> Diagnostic {
        let m = &src.map.id;
        let fix = |s: &str| {
            let mut s = s.to_string();
            // Highest index first, so rooms[1] does not rewrite rooms[12].
            for (field, at) in [("rooms", &src.rooms_at), ("connections", &src.connections_at), ("objects", &src.objects_at)] {
                for (i, at) in at.iter().enumerate().rev() {
                    s = s.replace(&format!("{m}.{field}[{i}]"), at);
                }
            }
            s
        };
        let mut path = fix(&d.path);
        if path == *m {
            path = src.file.clone();
        } else if let Some(rest) = path.strip_prefix(&format!("{m}.")) {
            path = format!("{}: {rest}", src.file);
        } else if path == "templates" {
            path = format!("{}: templates", self.file);
        } else if let Some(rest) = path.strip_prefix("templates.") {
            let (id, field) = rest.split_once('.').unwrap_or((rest, ""));
            if let Some(file) = self.template_files.get(id) {
                path = if field.is_empty() { file.clone() } else { format!("{file}: {field}") };
            }
        }
        Diagnostic { path, message: fix(&d.message) }
    }

    /// Compile a map, then validate it on foot (src/validate.rs).
    pub fn compile(&self, src: &MapSource) -> Result<Compiled, Vec<Diagnostic>> {
        self.compile_with(src, &[])
    }

    /// Compile and validate with extra structural parts in the world, such
    /// as a test's blocker.
    pub fn compile_with(&self, src: &MapSource, extra: &[super::structure::Part]) -> Result<Compiled, Vec<Diagnostic>> {
        let mut c = self.resolve(src)?;
        c.validation = validate::check(&c, extra).map_err(|ds| ds.into_iter().map(|d| self.relocate(src, d)).collect::<Vec<_>>())?;
        Ok(c)
    }

    /// Compile the graph and objects without validating them on foot.
    pub fn resolve(&self, src: &MapSource) -> Result<Compiled, Vec<Diagnostic>> {
        let graph = graph::compile(&self.templates, &src.map)
            .map_err(|ds| ds.into_iter().map(|d| self.relocate(src, d)).collect::<Vec<_>>())?;
        let mut e = Errors::default();
        let room_of = |id: &str| graph.rooms.iter().position(|r| r.id == id);
        let (mut objects, mut fields) = (vec![], vec![]);
        for ((id, def), at) in src.objects.iter().zip(&src.objects_at) {
            let field = |f: &str| format!("{at}.{f}");
            let placed = |room: usize, local: [i32; 3], size: [i32; 3]| {
                let r = &graph.rooms[room];
                let [x, y] = graph::rotate([local[0], local[1]], r.turn);
                let size = if r.turn % 2 == 1 { [size[1], size[0], size[2]] } else { size };
                let at = [r.origin[0] + x, r.origin[1] + y, r.origin[2] + local[2]];
                let v = r.volume();
                let inside = at[0] - size[0] / 2 >= v[0]
                    && at[0] + size[0] / 2 <= v[3]
                    && at[1] - size[1] / 2 >= v[1]
                    && at[1] + size[1] / 2 <= v[4]
                    && at[2] >= v[2]
                    // A crate's top edges stay under a vault's arch.
                    && [-1, 1].iter().all(|s| at[2] + size[2] <= v[2] + r.height([0, 1].map(|k| at[k] + s * size[k] / 2)));
                (at, size, inside)
            };
            let weapon_of = |id: &str| self.weapons.iter().position(|w| w.id == id);
            let object = match def {
                ObjectDef::Door { port, durability } => {
                    let found = port.split_once('.').and_then(|(room, name)| {
                        let r = room_of(room)?;
                        graph.rooms[r].openings.iter().copied().find(|&o| graph.openings[o].name == name)
                    });
                    match found {
                        None => {
                            e.at(&field("port"), "", format!("unknown port `{port}`"));
                            continue;
                        }
                        Some(o) if graph.openings[o].connector.is_some_and(|c| graph.connectors[c].kind == Kind::Lift) => {
                            e.at(&field("port"), "", format!("`{port}` already has a lift"));
                            continue;
                        }
                        Some(o) if graph.openings[o].connector.is_some_and(|c| !graph.connectors[c].walkable()) => {
                            e.at(&field("port"), "", format!("`{port}` is a window: a door needs a doorway"));
                            continue;
                        }
                        Some(o) if graph.openings[o].connector.is_none() => {
                            e.at(&field("port"), "", format!("`{port}` is sealed: a door needs a connected opening"));
                            continue;
                        }
                        Some(o) => {
                            let op = &graph.openings[o];
                            let size = if op.face.normal()[0] != 0 { [WALL, op.width, op.height] } else { [op.width, WALL, op.height] };
                            Object { id: id.clone(), kind: ObjectKind::Door, index: o, at: op.center, size, durability: Some(*durability), on: None, weapon: None, enemy: None, gait: None, route: vec![], look: None, bevel: false, mesh: None }
                        }
                    }
                }
                ObjectDef::Boost { room, at: local } | ObjectDef::Health { room, at: local } | ObjectDef::Enemy { room, at: local, .. } | ObjectDef::Cargo { room, at: local, .. } | ObjectDef::Weapon { room, at: local, .. } => {
                    let Some(r) = room_of(room) else {
                        e.at(&field("room"), "", format!("unknown room `{room}`"));
                        continue;
                    };
                    let (mut enemy, mut gait, mut look, mut mesh) = (None, None, None, None);
                    let (kind, size, durability, weapon) = match def {
                        ObjectDef::Cargo { mesh: Some(id), breakable, .. } => {
                            let Some(m) = self.meshes.iter().position(|m| m.id == *id) else {
                                let known: Vec<_> = self.meshes.iter().map(|m| m.id.as_str()).collect();
                                e.at(&field("mesh"), "", format!("unknown mesh `{id}` (assets/meshes: {})", known.join(", ")));
                                continue;
                            };
                            mesh = Some(m);
                            (ObjectKind::Cargo, self.meshes[m].solid().1, *breakable, None)
                        }
                        ObjectDef::Cargo { size, breakable, .. } => (ObjectKind::Cargo, *size, *breakable, None),
                        ObjectDef::Weapon { weapon, .. } => match weapon_of(weapon) {
                            Some(w) => (ObjectKind::Weapon, [0; 3], None, Some(w)),
                            None => {
                                e.at(&field("weapon"), "", format!("unknown weapon `{weapon}` (modes: {})", self.weapon_names()));
                                continue;
                            }
                        },
                        ObjectDef::Enemy { enemy: id, .. } => {
                            let Some(s) = self.enemies.iter().find(|s| s.id == *id) else {
                                let known: Vec<_> = self.enemies.iter().map(|s| s.id.as_str()).collect();
                                e.at(&field("enemy"), "", format!("unknown enemy `{id}` (assets/enemies: {})", known.join(", ")));
                                continue;
                            };
                            let r = s.recipe;
                            (enemy, gait, look) = (Some(r), s.gait, s.look.clone());
                            let size = r.size.map(|m| (m * 100.).round() as i32);
                            (ObjectKind::Enemy, size, Some(Durability { hp: r.hp, armor: r.armor }), None)
                        }
                        ObjectDef::Health { .. } => (ObjectKind::Health, PICKUP_SPACE, None, None),
                        _ => (ObjectKind::Boost, PICKUP_SPACE, None, None),
                    };
                    if size.iter().any(|&n| n < 0) || (kind == ObjectKind::Cargo && size.iter().any(|&n| n <= 0)) {
                        e.at(&field("size"), "", format!("{size:?} must be positive"));
                        continue;
                    }
                    let (world, size, inside) = placed(r, *local, size);
                    if !inside {
                        e.at(&field("at"), "", format!("{local:?} is outside room `{room}`"));
                        continue;
                    }
                    let bevel = matches!(def, ObjectDef::Cargo { bevel: true, .. });
                    let mut route = vec![];
                    if let ObjectDef::Enemy { enemy, route: names, .. } = def && !names.is_empty() {
                        if gait.is_none() {
                            e.at(&field("route"), "", format!("`{enemy}` has no legs to walk it"));
                            continue;
                        }
                        match tour(&graph, r, world, names) {
                            Ok(points) => route = points,
                            Err((i, why)) => {
                                e.at(&format!("{}[{i}]", field("route")), "", why);
                                continue;
                            }
                        }
                    }
                    Object { id: id.clone(), kind, index: r, at: world, size, durability, on: None, weapon, enemy, gait, route, look, bevel, mesh }
                }
            };
            objects.push(object);
            fields.push(field("at"));
        }
        // Pickups and enemies leave every doorway, crate and each other free.
        for (i, o) in objects.iter().enumerate().filter(|(_, o)| o.clear()) {
            let r = &graph.rooms[o.index];
            let doorway = r.openings.iter().map(|&k| &graph.openings[k]).find(|k| k.connector.is_some() && overlaps(&doorway(&r.volume(), k, kept(&graph, k)), &o.space()));
            let object = objects.iter().enumerate().find(|(j, p)| *j != i && (p.kind == ObjectKind::Cargo || p.clear()) && overlaps(&p.space(), &o.space()));
            let what = doorway.map(|k| format!("blocks the doorway `{}`", k.name)).or_else(|| object.map(|(_, p)| format!("overlaps object `{}`", p.id)));
            if let Some(what) = what {
                let [w, l, h] = o.size;
                e.at(&fields[i], "", format!("`{}` {what}: it needs {w} × {l} × {h} cm", o.id));
            }
        }
        // Cargo on breakable cargo breaks with it, so none is left in the air.
        for i in 0..objects.len() {
            let Some(j) = (0..objects.len()).find(|&j| stands_on(&objects[i], &objects[j])) else { continue };
            let (o, base): (&Object, &Object) = (&objects[i], &objects[j]);
            let inside = (0..2).all(|k| 2 * (o.at[k] - base.at[k]).abs() + o.size[k] <= base.size[k]);
            if o.durability.is_none() || !inside {
                e.at(&fields[i], "", format!("`{}` stands on breakable `{}`: it must be breakable too and fit on its top", o.id, base.id));
            }
            objects[i].on = Some(j);
        }
        let loadout = match &src.loadout {
            None => (0..self.weapons.len()).filter(|&w| self.weapons[w].equipped).collect(),
            Some(ids) => ids
                .iter()
                .enumerate()
                .filter_map(|(i, id)| {
                    let w = self.weapons.iter().position(|w| w.id == *id);
                    if w.is_none() {
                        e.at(&src.file, &format!("loadout[{i}]"), format!("unknown weapon `{id}` (modes: {})", self.weapon_names()));
                    }
                    w
                })
                .collect(),
        };
        if !e.0.is_empty() {
            return Err(e.0);
        }
        let seeds: Vec<u16> = graph
            .rooms
            .iter()
            .zip(&src.seeds)
            .map(|(r, s)| s.or_else(|| self.template_decor(&graph.templates[r.template]).1).unwrap_or_else(|| room_seed(src.seed, &r.id)))
            .collect();
        let mut c = self.decorate(src, graph, seeds, objects)?;
        let r = &c.graph.rooms[c.graph.spawn];
        let [x, y] = graph::rotate([src.start[0], src.start[1]], r.turn);
        c.start = [r.origin[0] + x, r.origin[1] + y, r.origin[2] + src.start[2]];
        let v = r.volume();
        if (0..3).any(|k| c.start[k] < v[k] || c.start[k] > v[k + 3]) {
            e.at(&src.file, "spawnAt", format!("{:?} is outside room `{}`", src.start, r.id));
            return Err(e.0);
        }
        (c.secret, c.loadout, c.weapons, c.routes) = (src.secret.clone(), loadout, self.weapons.clone(), src.routes.clone());
        Ok(c)
    }

    fn weapon_names(&self) -> String {
        let names: Vec<_> = self.weapons.iter().map(|w| w.id.as_str()).collect();
        if names.is_empty() { "none loaded".into() } else { names.join(", ") }
    }

    /// Place each themed host's details and lights, keep the default lamp
    /// where a room brings no light, derive light coverage and check the
    /// clearances, the phone limits and the runtime budget.
    fn decorate(&self, src: &MapSource, graph: Graph, seeds: Vec<u16>, objects: Vec<Object>) -> Result<Compiled, Vec<Diagnostic>> {
        let mut e = Errors::default();
        let rooms = graph.rooms.len();
        // Hosts and their probe levels. A connector has probes if either of
        // its rooms does.
        let mut volumes: Vec<([i32; 6], bool)> = graph.rooms.iter().map(|r| (r.outer(), self.probed(&graph.templates[r.template]))).collect();
        for c in &graph.connectors {
            let probed = [c.from, c.to].iter().any(|&o| volumes[graph.openings[o].room].1);
            volumes.push((c.volume(), !c.joined() && probed));
        }
        let mut levels: Vec<i32> = volumes.iter().filter(|v| v.1).map(|v| v.0[2]).collect();
        levels.sort();
        levels.dedup();
        let hosts: Vec<Host> = volumes
            .iter()
            .map(|&(volume, probed)| Host { volume, level: if probed { levels.binary_search(&volume[2]).unwrap() as u8 } else { NO_LEVEL } })
            .collect();

        // The room with the dense bake. Its grid lies along the world's axes.
        let mut baked = None;
        for (i, r) in graph.rooms.iter().enumerate().filter(|(_, r)| self.baked(&graph.templates[r.template])) {
            let mut bad = |message: String| e.at(&src.rooms_at[i], "", format!("baked room `{}` {message}", r.id));
            if let Some(first) = baked.replace(i) {
                bad(format!("is one too many: a map has one, and `{}` is baked too", graph.rooms[first].id));
            }
            if r.shell.is_none() || r.turn != 0 {
                bad("must be a vault without a turn: its bounce light is worked out from that shape".into());
            }
            if hosts[i].level != NO_LEVEL {
                bad("needs `\"probes\":false`: it has a grid of its own".into());
            }
        }

        // Which theme each host takes, from where, and its seed. The nearest
        // wins: the room or corridor, the room's template, then the map.
        let default = src.theme.clone().map(|t| (t, format!("{}: theme", src.file)));
        let mut jobs: Vec<(usize, &Theme, String, u16)> = vec![];
        for (i, r) in graph.rooms.iter().enumerate() {
            let chosen = match &src.themes[i] {
                Some(t) => Some((t.clone(), format!("{}.theme", src.rooms_at[i]))),
                None => self.template_decor(&graph.templates[r.template]).0.or_else(|| default.clone().filter(|_| r.platform.is_none())),
            };
            if let Some((t, at)) = chosen {
                jobs.push((i, self.theme(&t).expect("checked at load"), at, seeds[i]));
            }
        }
        for (c, edge) in src.map.connections.iter().enumerate() {
            let chosen = match &src.connection_themes[c] {
                Some(t) => Some((t.clone(), format!("{}[2].theme", src.connections_at[c]))),
                None => default.clone().filter(|_| matches!(edge.op, Op::Corridor { .. } | Op::Stairs { .. } | Op::Ramp { .. })),
            };
            if let Some((t, at)) = chosen {
                let seed = room_seed(src.seed, &format!("{}>{}", edge.from, edge.to));
                jobs.push((rooms + c, self.theme(&t).expect("checked at load"), at, seed));
            }
        }

        let mut lights: Vec<Light> = vec![];
        let mut breakable = vec![];
        let mut placements: Vec<Placement> = vec![];
        let mut skipped: Vec<Skipped> = vec![];
        let mut details: Vec<Part> = vec![];
        let mut scatters: Vec<Scatter> = vec![];
        let mut lit = vec![false; rooms];
        let mut themed = vec![];
        // Vertices of the meshes in each host, cargo included.
        let cargo = |h: usize| objects.iter().filter(|o| o.index == h).filter_map(|o| o.mesh).map(|m| 6 * self.meshes[m].faces).sum::<usize>();
        let mut meshed: Vec<usize> = (0..hosts.len()).map(|h| if h < rooms { cargo(h) } else { 0 }).collect();
        for (h, theme, at, seed) in jobs {
            let frame = self.frame(&graph, &objects, h);
            let mut rng = Stream::new(seed);
            let mut placed: Vec<Placed> = vec![];
            let mut found: Vec<Scatter> = vec![];
            for (i, node) in theme.items.iter().enumerate() {
                let mut left = vec![];
                let result = match &node.item {
                    Item::Fill { .. } => self.fill(&frame, node, &theme.items[..i], &mut placed, &mut left),
                    _ => self.expand_node(&frame, node, [0; 3], &mut rng, &mut placed, &mut found),
                };
                skipped.extend(left.into_iter().map(|why| Skipped { host: h, source: format!("{}: {}", node.file, node.path), why }));
                if let Err(Miss { path, message, .. }) = result {
                    e.at(&format!("{}: {path}", node.file), "", format!("{message} in {} ({at})", frame.name));
                    break;
                }
            }
            themed.push((h, theme.chain.clone(), seed));
            // Where each placed fixture's records start, and where they end.
            let mut starts = vec![details.len()];
            for p in placed {
                let light = p.fixture.light.map(|l| {
                    let Item::Place { rgb, intensity, flicker, .. } = &p.node.item else { unreachable!() };
                    if *flicker && baked != Some(h) {
                        e.at(&format!("{}: {}.flicker", p.node.file, p.node.path), "", format!("only a baked room's lights can flicker, not one in {}: no other bounce light follows live power", frame.name));
                    }
                    let g = l.glow;
                    lights.push(Light {
                        at: p.emitter.unwrap(),
                        colour: rgb.unwrap_or(g.colour).linear(),
                        intensity: intensity.unwrap_or(g.intensity),
                        radius: g.radius,
                        shadow: g.shadow,
                        flicker: *flicker,
                        host: h as u8,
                        cover: 0,
                    });
                    breakable.push(l.breakable);
                    if h < rooms {
                        lit[h] = true;
                    }
                    lights.len() - 1
                });
                let lamp = |k: usize| if k == 0 && light.is_some() { LIGHT } else { 0 };
                for (k, (b, fb)) in p.boxes.iter().zip(&p.fixture.boxes).enumerate().filter(|(k, _)| !p.climbs[*k]) {
                    let solid = fb.solid.unwrap_or(p.solid);
                    let mut flags = if fb.tile { 0 } else { FIT } | if solid { SOLID } else { 0 } | lamp(k);
                    // Only the baked room has a contact map.
                    if fb.rest && baked == Some(h) {
                        flags |= REST;
                    }
                    let size = [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
                    if let Some(m) = fb.mesh {
                        meshed[h] += 6 * self.meshes[m].faces;
                        details.push(self.meshes[m].part(m, [b[0] + size[0] / 2, b[1] + size[1] / 2, b[2]], p.turn, flags & SOLID));
                        continue;
                    }
                    let mut part = match (fb.round, p.across) {
                        (false, _) => Part::new(BOX, [b[0], b[1], b[2]], size, fb.mat, flags | fb.bevel),
                        (_, false) => Part::new(PIPE, [b[0], b[1], b[2]], size, fb.mat, flags & SOLID),
                        // A quarter turn puts the local origin at high X.
                        _ => Part { turn: 1, ..Part::new(PIPE, [b[3], b[1], b[2]], [size[1], size[0], size[2]], fb.mat, flags & SOLID) },
                    };
                    let [x, y] = graph::rotate([fb.step[0], fb.step[1]], p.turn);
                    part.arg = [fb.copies, x, y, fb.step[2]].map(|v| v as i16);
                    details.push(part);
                }
                // The first strip is the first box, if that climbs.
                details.extend(p.strips.iter().enumerate().map(|(k, s)| Part { flags: if p.climbs[0] { lamp(k) } else { 0 }, ..*s }));
                placements.push(Placement {
                    host: h,
                    fixture: p.fixture.id.clone(),
                    boxes: p.boxes,
                    solid: p.solid,
                    light,
                    source: format!("{}: {}", p.node.file, p.node.path),
                });
                starts.push(details.len());
            }
            // From fixtures to records.
            for Scatter { at, run } in found {
                let (from, to) = (starts[at], starts[at + run.len as usize]);
                let s = Scatter { at: from, run: Run { len: (to - from) as u16, ..run } };
                if s.repeats(&details) {
                    scatters.push(s);
                }
            }
        }
        if !e.0.is_empty() {
            return Err(e.0);
        }
        for (h, &n) in meshed.iter().enumerate().filter(|(_, n)| **n > MESH_VERTICES) {
            let name = if h < rooms { format!("room `{}`", graph.rooms[h].id) } else { self.frame(&graph, &objects, h).name };
            e.at(&src.file, "", format!("the meshes in {name} have {n} vertices, more than {MESH_VERTICES}: use fewer of them, or boxes"));
        }
        // Rooms without a themed light keep the default lamp; a platform
        // has none.
        for (i, r) in graph.rooms.iter().enumerate().filter(|(i, r)| !lit[*i] && r.platform.is_none()) {
            let [cx, cy, _] = r.origin;
            let g = LAMP.glow;
            lights.push(Light { at: [cx, cy, r.volume()[5] - 20], colour: g.colour.linear(), intensity: g.intensity, radius: g.radius, shadow: g.shadow, flicker: false, host: i as u8, cover: 0 });
            breakable.push(LAMP.breakable);
        }
        // Coverage: a light reaches its own host and the neighbours it opens
        // onto within its radius, never a host behind a floor or a wall.
        for l in &mut lights {
            l.cover = 1 << l.host;
            let r2 = l.radius as i64 * l.radius as i64;
            for n in neighbours(&graph, l.host as usize) {
                if distance2(l.at, &hosts[n].volume) < r2 {
                    l.cover |= 1 << n;
                }
            }
        }
        let mut parts = graph.parts_lit(|i| !lit[i]);
        let structure = parts.len();
        parts.extend(details);
        scatters.iter_mut().for_each(|s| s.at += structure);
        let n = Count::of(&parts);
        let budget = Budget { solids: n.solids, supports: n.supports, lights: n.lights, vertices: n.vertices };
        let cap = Budget::CAPACITY;
        for (what, used, limit) in [
            ("solids", budget.solids, cap.solids),
            ("supports", budget.supports, cap.supports),
            ("lights", budget.lights, cap.lights),
            ("vertices", budget.vertices, cap.vertices),
        ] {
            if used > limit {
                e.at(&src.file, "", format!("decorated map needs {used} {what}; the runtime has {limit}"));
            }
        }
        if !e.0.is_empty() {
            return Err(e.0);
        }
        Ok(Compiled {
            graph,
            island: src.island,
            start: [0; 3],
            baked,
            structure,
            seeds,
            objects,
            hosts,
            levels,
            themed,
            lights,
            breakable,
            placements,
            skipped,
            parts,
            meshes: self.meshes.clone(),
            scatters,
            budget,
            secret: vec![],
            loadout: vec![],
            weapons: vec![],
            routes: vec![],
            validation: Validation::default(),
        })
    }

    /// The frame of host `h`: a room's floor centre and turn, or for a
    /// corridor, stairs or a ramp the middle of its lowest floor with local +Y
    /// along the written direction, local X across its width and Z up to its
    /// ceiling.
    fn frame(&self, graph: &Graph, objects: &[Object], h: usize) -> Frame {
        let rooms = graph.rooms.len();
        let mut keep = vec![];
        if h < rooms {
            let r = &graph.rooms[h];
            let v = r.volume();
            for &k in &r.openings {
                let o = &graph.openings[k];
                if o.connector.is_none() {
                    continue;
                }
                let (depth, what) = (kept(graph, o), if graph.connectors[o.connector.unwrap()].walkable() { "doorway" } else { "window" });
                keep.push(Keep { space: doorway(&v, o, depth), why: format!("blocks the {what} `{}`", o.name), doorway: true });
            }
            for o in objects.iter().filter(|o| o.kind != ObjectKind::Door && o.index == h) {
                keep.push(Keep { space: o.space(), why: format!("overlaps object `{}`", o.id), doorway: false });
            }
            let size = if r.turn % 2 == 1 { [r.size[1], r.size[0], r.size[2]] } else { r.size };
            Frame { name: format!("room `{}`", r.id), origin: r.origin, turn: r.turn, size, volume: v, outer: r.outer(), band: [true, true], shell: r.shell, keep, corridor: false, climb: 0 }
        } else {
            let c = &graph.connectors[h - rooms];
            let v = c.volume();
            let turn = (0..4).find(|&t| graph::rotate([0, 1], t) == c.dir).unwrap();
            let origin = [c.start[0] + c.dir[0] * c.run / 2, c.start[1] + c.dir[1] * c.run / 2, v[2]];
            let height = v[5] - v[2];
            let frame = Frame { name: String::new(), origin, turn, size: [c.width, c.run, height], volume: v, outer: v, band: [true, false], shell: None, keep: vec![], corridor: true, climb: c.rise };
            let (what, whose) = match c.kind {
                Kind::Stairs => ("stairs", "stairs'"),
                Kind::Ramp => ("ramp", "ramp's"),
                _ => ("corridor", "corridor's"),
            };
            for end in [-1, 1] {
                let a = frame.world([-c.width / 2, end * c.run / 2, 0]);
                let b = frame.world([c.width / 2, end * (c.run / 2 - KEEP), height]);
                keep.push(Keep { space: bounds(a, b), why: format!("blocks the {whose} end"), doorway: false });
            }
            let (from, to) = (&graph.openings[c.from], &graph.openings[c.to]);
            let name = format!("{what} `{}.{}` → `{}.{}`", graph.rooms[from.room].id, from.name, graph.rooms[to.room].id, to.name);
            Frame { name, keep, ..frame }
        }
    }

    /// A fixture's boxes with each span replaced by what `span` offers on
    /// that axis, if anything.
    fn solve(node: &Node, fx: &Fixture, span: [Option<i32>; 3]) -> Result<Vec<Solved>, Miss> {
        let fail = |message: String| Err(Miss { path: node.path.clone(), message, blocked: false });
        let mut out = vec![];
        for (i, b) in fx.boxes.iter().enumerate() {
            let mut size = [0; 3];
            for k in 0..3 {
                size[k] = match (b.size[k], span[k]) {
                    (Extent::Cm(n), _) => n,
                    (Extent::Span(_), None) => return fail(format!("`{}`: nothing defines the {} span of {}", fx.id, ["X", "Y", "Z"][k], fx.field(i))),
                    (Extent::Span(d), Some(n)) if n + d <= 0 => {
                        return fail(format!("`{}`: the {} span of {} is {} cm, {n}{d:+}", fx.id, ["X", "Y", "Z"][k], fx.field(i), n + d));
                    }
                    (Extent::Span(d), Some(n)) => n + d,
                };
            }
            out.push(Solved { at: b.at, size });
        }
        Ok(out)
    }

    /// Place a fixture at `p` in the host's frame, checking it against the
    /// host and what is already there. `anchor` is what `p` was measured from
    /// in Z: −1 the floor, 0 the middle or 1 the ceiling. Where the floor
    /// climbs, the fixture stands on the lowest floor under its width, and its
    /// boxes that a `fill` stretched along a wall climb with the floor.
    #[allow(clippy::too_many_arguments)]
    fn place<'a>(&self, f: &Frame, node: &'a Node, fx: &'a Fixture, solved: &[Solved], p: [i32; 3], anchor: i32, turn: u8, out: &mut Vec<Placed<'a>>) -> Result<(), Miss> {
        let Item::Place { solid, embed, .. } = &node.item else { unreachable!() };
        let climbs: Vec<bool> = fx.boxes.iter().map(|b| f.climb != 0 && anchor < 1 && matches!(b.size[1], Extent::Span(_))).collect();
        let steps: Vec<[i32; 3]> = fx.boxes.iter().map(|b| {
            let [x, y] = graph::rotate([b.step[0], b.step[1]], turn);
            [x, y, b.step[2]]
        }).collect();
        let copy = |b: &[i32; 6], k: usize, i: i32| [0, 1, 2, 3, 4, 5].map(|j| b[j] + i * steps[k][j % 3]);
        let mut local: Vec<[i32; 6]> = solved.iter().map(|b| b.bounds(turn, p)).collect();
        // The lowest floor under what stays level.
        let ends = (0..local.len()).filter(|&k| !climbs[k]).flat_map(|k| [0, fx.boxes[k].copies].map(|i| copy(&local[k], k, i)));
        let under = ends.map(|b| [b[1], b[4]]).reduce(|a, b| [a[0].min(b[0]), a[1].max(b[1])]).unwrap_or([p[1]; 2]);
        let low = f.floors(under)[0];
        let up = low * (1 - anchor) / 2;
        let p = [p[0], p[1], p[2] + up];
        for (b, _) in local.iter_mut().zip(&climbs).filter(|(_, climbs)| !**climbs) {
            (b[2], b[5]) = (b[2] + up, b[5] + up);
        }
        let emitter = fx.light.map(|l| {
            let [x, y] = graph::rotate([l.at[0], l.at[1]], turn);
            [p[0] + x, p[1] + y, p[2] + l.at[2]]
        });
        let solid = solid.unwrap_or(fx.solid);
        let miss = |m: String, blocked: bool| Err(Miss { path: node.path.clone(), message: format!("`{}` at {p:?} {m}", fx.id), blocked });
        if out.len() == MAX_DETAILS {
            return miss(format!("is one too many: a theme places at most {MAX_DETAILS} details in a host"), false);
        }
        // Under a vault a box may run into the arch on its far side, but its
        // inner face, the nearest to the centre line, must end below it. A
        // span in Z ends there, and starts at the floor.
        for (i, b) in local.iter_mut().enumerate() {
            let (x, clear) = f.inner([b[0], b[3]]);
            if matches!(fx.boxes[i].size[2], Extent::Span(_)) {
                let floor = if climbs[i] { f.floors([b[1], b[4]])[1] } else { low };
                b[5] -= f.size[2] - clear + floor;
                if b[5] <= b[2] {
                    let why = if f.climb != 0 { format!("the ceiling is {} cm above the floor there", clear - floor) } else { format!("the arch is {clear} cm high there") };
                    return miss(format!("has no Z span left for {}: {why}", fx.field(i)), false);
                }
            }
            if !embed && b[5] > clear && b[5] <= f.size[2] {
                return miss(format!("passes the arch: it reaches {} cm where the arch is {clear} cm high, {x} cm from the centre line", b[5]), false);
            }
        }
        // Each box, then the further copies of each, as [box, copy].
        let all = (0..local.len()).map(|k| (k, 0)).chain((0..local.len()).flat_map(|k| (1..=fx.boxes[k].copies).map(move |i| (k, i))));
        let turned = (turn + f.turn) % 4;
        let (v, outer) = (&f.volume, &f.outer);
        let (mut boxes, mut all_climb, mut strips) = (vec![], vec![], vec![]);
        for (k, i) in all {
            let (mut b, solid) = (copy(&local[k], k, i), fx.boxes[k].solid.unwrap_or(solid));
            // Details end above the floor: what climbs by its own height, and
            // the rest above the floor the fixture stands on.
            let sunk = b[2] < if climbs[k] { 0 } else { low };
            if climbs[k] {
                if solid {
                    return miss(format!("is solid and climbs with the floor: {} is drawn as a flat strip, which blocks nothing", fx.field(k)), false);
                }
                strips.push(f.strip(&b, fx.boxes[k].mat[0]));
                let ends = [b[1], b[4]].map(|y| f.floor(y));
                (b[2], b[5]) = (b[2] + ends[0].min(ends[1]), b[5] + ends[0].max(ends[1]));
            }
            let head = f.floors([b[1], b[4]])[1] + HEADROOM;
            let b = bounds(f.world([b[0], b[1], b[2]]), f.world([b[3], b[4], b[5]]));
            if sunk || (0..3).any(|k| b[k] < outer[k] || b[k + 3] > outer[k + 3]) {
                return miss("leaves the clear volume".into(), false);
            }
            if let Some(k) = f.keep.iter().find(|k| overlaps(&k.space, &b)) {
                return miss(k.why.clone(), true);
            }
            let near = |k: usize| b[k + 3] <= v[k] + BAND || b[k] >= v[k + 3] - BAND;
            // Local X and Y bands, turned into world axes.
            let axis = |local: usize| if f.turn % 2 == 1 { 1 - local } else { local };
            let banded = (0..2).any(|l| f.band[l] && near(axis(l)));
            if solid && !banded && b[2] < v[2] + head {
                return miss(format!("is solid in the walking space: keep it within {BAND} cm of a wall or {HEADROOM} cm above the floor"), false);
            }
            let hit = |q: &&Placed| q.boxes.iter().chain(&q.copies).zip(&q.climbs).any(|(c, &climb)| f.clash((c, climb), (&b, climbs[k])));
            if let Some(q) = out.iter().find(|q| !embed && hit(q)) {
                return miss(format!("overlaps `{}` from {}", q.fixture.id, q.node.path), true);
            }
            boxes.push(b);
            all_climb.push(climbs[k]);
        }
        let inside = emitter.is_none_or(|at| at[2] <= f.inner([at[0]; 2]).1 && at[2] >= f.floors([at[1]; 2])[0]);
        let emitter = emitter.map(|at| f.world(at));
        if let Some(at) = emitter {
            if !inside || (0..3).any(|k| at[k] < v[k] || at[k] > v[k + 3]) {
                return miss("emits light outside the clear volume".into(), false);
            }
        }
        let copies = boxes.split_off(local.len());
        out.push(Placed { fixture: fx, node, boxes, copies, climbs: all_climb, strips, emitter, solid, across: turned % 2 == 1, turn: turned, along: None });
        Ok(())
    }

    /// Expand one item into `out`. A scatter copy that does not fit is drawn
    /// again. `found` takes each innermost scatter, whose `at` and `len` count
    /// placed fixtures here.
    fn expand_node<'a>(&'a self, f: &Frame, node: &'a Node, off: [i32; 3], rng: &mut Stream, out: &mut Vec<Placed<'a>>, found: &mut Vec<Scatter>) -> Result<(), Miss> {
        match &node.item {
            Item::Place { fixture, at, anchor, turn, .. } => {
                let fx = self.fixture(fixture).expect("checked at load");
                let p = [0, 1, 2].map(|k| {
                    let half = if k == 2 { (anchor[2] + 1) * f.size[2] / 2 } else { anchor[k] * f.size[k] / 2 };
                    half + at[k] + off[k]
                });
                self.place(f, node, fx, &Self::solve(node, fx, [None, None, Some(f.size[2])])?, p, anchor[2], *turn, out)
            }
            Item::Repeat { count, offset, item } => {
                for k in 0..*count {
                    self.expand_node(f, item, [0, 1, 2].map(|i| off[i] + k * offset[i]), rng, out, found)?;
                }
                Ok(())
            }
            Item::Scatter { count, spread, item } => {
                let (first, inner, state) = (out.len(), found.len(), rng.0);
                let spread = spread.map(|s| s as i16);
                let (mut skip, mut draws) = (0u64, 0);
                for k in 0..*count {
                    let mut last = None;
                    for _ in 0..SCATTER_TRIES {
                        let d = rng.offset(spread);
                        let (mark, kept) = (out.len(), found.len());
                        draws += 1;
                        match self.expand_node(f, item, [0, 1, 2].map(|i| off[i] + d[i]), rng, out, found) {
                            Ok(()) => {
                                last = None;
                                break;
                            }
                            Err(miss) => {
                                out.truncate(mark);
                                found.truncate(kept);
                                skip |= 1u64.checked_shl(draws - 1).unwrap_or(0);
                                last = Some(miss.message);
                            }
                        }
                    }
                    if let Some(m) = last {
                        let message = format!("copy {k} found no free place in {SCATTER_TRIES} tries; the last: {m}");
                        return Err(Miss { path: node.path.clone(), message, blocked: false });
                    }
                }
                if *count > 1 && found.len() == inner && draws as usize <= scatter::MAX_DRAWS {
                    let len = (out.len() - first) / *count as usize;
                    found.push(Scatter { at: first, run: Run { state, skip, spread, len: len as u16, draws: draws as u8, turn: f.turn } });
                }
                Ok(())
            }
            Item::Fill { .. } | Item::Remove => unreachable!("only at the top of a theme"),
        }
    }

    /// Expand a `fill` into `out`: work out where its copies go on each
    /// surface, then place them like any other item. `earlier` holds the
    /// theme's items before it. `left` takes what is left out and why.
    fn fill<'a>(&'a self, f: &Frame, node: &'a Node, earlier: &[Node], out: &mut Vec<Placed<'a>>, left: &mut Vec<String>) -> Result<(), Miss> {
        let Item::Fill { along, mode, skip, item } = &node.item else { unreachable!() };
        let Item::Place { fixture, at, turn, .. } = &item.item else { unreachable!() };
        let fx = self.fixture(fixture).expect("checked at load");
        let fail = |message: String, blocked: bool| Err(Miss { path: node.path.clone(), message, blocked });
        let surfaces = along.surfaces(f.corridor);
        if surfaces.is_empty() {
            return fail("a corridor has no end walls: use `sides` or `walls`".into(), false);
        }
        if let Mode::Between(id) = mode {
            let matches = |n: &Node| match &n.item {
                Item::Fill { along, item, .. } => {
                    matches!(&item.item, Item::Place { fixture, .. } if fixture == id)
                        && along.surfaces(f.corridor).iter().any(|s| surfaces.contains(s))
                }
                _ => false,
            };
            if !earlier.iter().any(matches) {
                return fail(format!("no earlier fill places `{id}` along the {}", along.name()), false);
            }
        }
        // The ceiling is level, so pipes can run along it.
        if f.climb != 0 && *along != Along::Ceiling && fx.boxes.iter().any(|b| b.round && matches!(b.size[1], Extent::Span(_))) {
            left.push(format!("`{}` has pipes along the wall, and pipes do not climb with the floor", fx.id));
            return Ok(());
        }
        for &i in surfaces {
            let s = f.surface(i);
            // Spans follow the fixture's own axes. After a quarter turn its Y
            // no longer runs along the surface.
            let straight = turn % 2 == 0;
            let solve = |y: Option<i32>| {
                Self::solve(item, fx, [(i == 4 && straight).then_some(f.size[0]), y.filter(|_| straight), Some(f.size[2])])
            };
            let sides = |solved: &[Solved]| solved.iter().map(|b| b.bounds(*turn, *at)).collect::<Vec<_>>();
            let reach = |b: &[[i32; 6]]| [b.iter().map(|b| b[1]).min().unwrap(), b.iter().map(|b| b[4]).max().unwrap()];
            // The cross-section does not depend on the length along Y, so
            // any positive one gives it.
            let across = match mode {
                Mode::Every(_) => sides(&solve(None)?),
                _ => {
                    let longest = fx.boxes.iter().map(|b| if let Extent::Span(d) = b.size[1] { 2 - d } else { 2 }).max().unwrap();
                    sides(&solve(Some(longest.max(2)))?)
                }
            };
            let mut run = s.run;
            if i == 2 || i == 3 {
                // The sides run into the corner; an end stops short of it by
                // the item's own depth.
                let depth = across.iter().map(|b| b[3]).max().unwrap().max(0);
                run = [run[0] + depth, run[1] - depth];
            }
            let at_y = |y: i32| {
                let [x, y] = graph::rotate([at[0], y], s.turn);
                [s.origin[0] + x, s.origin[1] + y, s.origin[2] + at[2]]
            };
            // Each copy's boxes and the position of its origin along Y.
            let mut copies: Vec<(Vec<Solved>, i32)> = vec![];
            if let Mode::Every(every) = mode {
                let [lo, hi] = reach(&across);
                let (length, free) = (hi - lo, run[1] - run[0]);
                if *every < length {
                    return fail(format!("`{}` is {length} cm long: `every` {every} is less", fx.id), false);
                }
                if length > free {
                    left.push(format!("`{}` at {:?} is {length} cm long, in {} cm", fx.id, at_y(0), free.max(0)));
                    continue;
                }
                let n = (free - length) / every;
                let first = run[0] + (free - length - n * every) / 2 - lo;
                for k in 0..=n {
                    copies.push((solve(None)?, first + k * every));
                }
            } else {
                let mut cuts: Vec<[i32; 2]> = vec![];
                for k in f.keep.iter().filter(|k| k.doorway) {
                    let d = f.on_surface(&s, &k.space);
                    if across.iter().any(|b| b[0] < d[3] && d[0] < b[3] && b[2] < d[5] && d[2] < b[5]) {
                        cuts.push([d[1], d[4]]);
                    }
                }
                if let Mode::Between(id) = mode {
                    cuts.extend(out.iter().filter(|p| p.fixture.id == *id).filter_map(|p| p.along).filter(|a| a.0 == i).map(|a| a.1));
                }
                for [lo, hi] in stretches(run, &cuts) {
                    let free = hi - lo;
                    if free < MIN_STRETCH {
                        left.push(format!("`{}` at {:?} has {free} cm, under {MIN_STRETCH} cm", fx.id, at_y((lo + hi) / 2)));
                        continue;
                    }
                    // X and Y extents are even, so an odd centimetre is left over.
                    let solved = solve(Some(free & !1))?;
                    let [a, b] = reach(&sides(&solved));
                    if b - a > free {
                        let why = format!("`{}` at {:?} is {} cm long, in {free} cm", fx.id, at_y((lo + hi) / 2), b - a);
                        if !skip {
                            return fail(why, true);
                        }
                        left.push(why);
                        continue;
                    }
                    copies.push((solved, lo + (free - (b - a)) / 2 - a));
                }
            }
            for (solved, y) in copies {
                match self.place(f, item, fx, &solved, at_y(y), if i == 4 { 1 } else { -1 }, (s.turn + turn) % 4, out) {
                    Ok(()) => {
                        let [a, b] = reach(&sides(&solved));
                        out.last_mut().unwrap().along = Some((i, [y + a, y + b]));
                    }
                    Err(miss) if *skip && miss.blocked => left.push(miss.message),
                    Err(miss) => return Err(miss),
                }
            }
        }
        Ok(())
    }
}

/// A light's colour as its author wrote it: `rgb=(…)`, else `tint=(…)`.
fn written(colour: [u16; 3]) -> String {
    let byte = lights::COLOUR / 255;
    let list = |f: &dyn Fn(u16) -> String| colour.map(f).join(",");
    if colour.iter().all(|c| c % byte == 0) {
        format!("rgb=({})", list(&|c| (c / byte).to_string()))
    } else {
        format!("tint=({})", list(&|c| (c as f64 / lights::COLOUR as f64).to_string()))
    }
}

/// Hosts that host `h` opens onto: a room's connectors and the rooms it
/// shares a doorway with; a connector's two rooms.
pub fn neighbours(graph: &Graph, h: usize) -> Vec<usize> {
    let rooms = graph.rooms.len();
    let mut out = vec![];
    if h < rooms {
        for &o in &graph.rooms[h].openings {
            let Some(c) = graph.openings[o].connector else { continue };
            out.push(rooms + c);
            let k = &graph.connectors[c];
            if k.joined() {
                let other = [k.from, k.to].map(|o| graph.openings[o].room);
                out.extend(other.into_iter().filter(|&r| r != h));
            }
        }
    } else {
        let c = &graph.connectors[h - rooms];
        out.extend([c.from, c.to].map(|o| graph.openings[o].room));
    }
    out
}

/// The points from `post` in room `start` through the middles of the rooms
/// `names`, in order, and back: both openings of each connection, then the
/// room. Fails with the index of a name and what is wrong there.
fn tour(graph: &Graph, start: usize, post: [i32; 3], names: &[String]) -> Result<Vec<[i32; 2]>, (usize, String)> {
    let mut out: Vec<[i32; 2]> = vec![];
    let mut from = start;
    for i in 0..=names.len() {
        let to = match names.get(i) {
            Some(name) => graph.rooms.iter().position(|r| r.id == *name).ok_or_else(|| (i, format!("unknown room `{name}`")))?,
            None => start,
        };
        let ends = graph.connectors.iter().filter(|c| c.walkable()).map(|c| [c.from, c.to]).flat_map(|[a, b]| [[a, b], [b, a]]);
        let Some(ends) = ends.into_iter().find(|e| e.map(|o| graph.openings[o].room) == [from, to]) else {
            let [a, b] = [from, to].map(|r| &graph.rooms[r].id);
            return Err((i.min(names.len() - 1), format!("no connection leads from `{a}` to `{b}`")));
        };
        let end = if i < names.len() { graph.rooms[to].origin } else { post };
        for p in ends.map(|o| graph.openings[o].center).into_iter().chain([end]) {
            if out.last() != Some(&[p[0], p[1]]) {
                out.push([p[0], p[1]]);
            }
        }
        from = to;
    }
    Ok(out)
}

pub use lights::distance2;

/// Whether cargo `o` rests on top of breakable cargo `base`.
fn stands_on(o: &Object, base: &Object) -> bool {
    let cargo = o.kind == ObjectKind::Cargo && base.kind == ObjectKind::Cargo && base.durability.is_some();
    let over = (0..2).all(|k| 2 * (o.at[k] - base.at[k]).abs() < o.size[k] + base.size[k]);
    cargo && over && o.at[2] == base.at[2] + base.size[2]
}

impl Compiled {
    /// Breakable cargo that stands on no other breakable cargo.
    pub fn roots(&self) -> Vec<usize> {
        self.crates(None)
    }

    /// Breakable cargo standing directly on object `base`.
    pub fn carried(&self, base: usize) -> Vec<usize> {
        self.crates(Some(base))
    }

    fn crates(&self, on: Option<usize>) -> Vec<usize> {
        let breakable = |o: &Object| o.kind == ObjectKind::Cargo && o.durability.is_some() && o.on == on;
        (0..self.objects.len()).filter(|&i| breakable(&self.objects[i])).collect()
    }

    /// Dense i16 records next to the graph's, with no names:
    /// - header: version, rooms, objects
    /// - one decoration seed per room, as its 16 bits
    /// - object: kind, opening or room, x, y, z, X size, Y size, Z size, then
    ///   hit points and armor (-1 for what takes no damage) and the catalog
    ///   mode index of a weapon (else -1)
    pub fn records(&self) -> Vec<i16> {
        let mut out = vec![OBJECT_VERSION, self.seeds.len() as i16, self.objects.len() as i16];
        out.extend(self.seeds.iter().map(|&s| s as i16));
        for o in &self.objects {
            out.extend([o.kind as i16, o.index as i16]);
            out.extend(o.at.iter().chain(&o.size).map(|&n| n as i16));
            out.extend(o.durability.map_or([-1; 2], |d| [d.hp as i16, d.armor as i16]));
            out.push(o.weapon.map_or(-1, |w| w as i16));
        }
        out
    }

    /// The record of cargo with a mesh. It turns with its room.
    pub fn sculpted(&self, o: &Object, flags: u8) -> Option<Part> {
        o.mesh.map(|m| self.meshes[m].part(m, o.at, self.graph.rooms[o.index].turn, flags))
    }

    pub fn listing(&self) -> String {
        let mut s = self.graph.listing();
        let seeds: Vec<_> = self.seeds.iter().map(|n| n.to_string()).collect();
        writeln!(s, "SEEDS   {}", seeds.join(" ")).unwrap();
        for o in &self.objects {
            let v = |p: [i32; 3]| format!("({},{},{})", p[0], p[1], p[2]);
            let kind = ["DOOR", "BOOST", "CARGO", "WEAPON", "HEALTH", "ENEMY"][o.kind as usize];
            let index = if o.kind == ObjectKind::Door { "opening" } else { "room" };
            match o.weapon {
                Some(w) => writeln!(s, "{kind:<7} id={}  {index}={}  at={}  mode={}", o.id, o.index, v(o.at), self.weapons[w].id),
                None => {
                    let durability = o.durability.map_or(String::new(), |d| format!("  hp={}  armor={}", d.hp, d.armor));
                    writeln!(s, "{kind:<7} id={}  {index}={}  at={}  size={}{durability}{}", o.id, o.index, v(o.at), v(o.size), self.sculpted(o, SOLID).map_or(if o.bevel { "  bevel=2".into() } else { String::new() }, |p| {
                        let words: Vec<_> = p.words().iter().map(|n| n.to_string()).collect();
                        format!("  mesh={}  record={}", self.meshes[o.mesh.unwrap()].id, words.join(","))
                    }))
                }
            }
            .unwrap();
        }
        // The meshes in use by their numbers in the records, for a preview to build.
        for (i, m) in self.meshes.iter().enumerate() {
            if self.parts.iter().any(|p| p.kind == structure::MESH && p.arg[0] as usize == i) || self.objects.iter().any(|o| o.mesh == Some(i)) {
                let stream: Vec<_> = m.stream.iter().map(|n| n.to_string()).collect();
                writeln!(s, "MESH    id={}  number={i}  vertices={}  stream={}", m.id, 6 * m.faces, stream.join(",")).unwrap();
            }
        }
        s.push_str(&self.validation.listing(self));
        s.push_str(&self.decor_listing());
        s
    }

    /// Readable name of host `h`: a room ID or a connector's endpoints.
    pub fn host_name(&self, h: usize) -> String {
        let g = &self.graph;
        match h.checked_sub(g.rooms.len()) {
            None => g.rooms[h].id.clone(),
            Some(c) => {
                let k = &g.connectors[c];
                let end = |o: usize| format!("{}.{}", g.rooms[g.openings[o].room].id, g.openings[o].name);
                format!("{}>{}", end(k.from), end(k.to))
            }
        }
    }

    /// Hosts within a light's radius that it does not reach: behind a floor,
    /// a ceiling or a wall.
    pub fn blocked(&self, light: usize) -> Vec<usize> {
        let l = &self.lights[light];
        let r2 = l.radius as i64 * l.radius as i64;
        (0..self.hosts.len())
            .filter(|&h| self.hosts[h].level != NO_LEVEL && l.cover >> h & 1 == 0 && distance2(l.at, &self.hosts[h].volume) < r2)
            .collect()
    }

    /// Decoration records next to the graph's, with no names:
    /// - header: version, levels, hosts, lights
    /// - one floor elevation per level
    /// - one probe level per host, −1 for none
    /// - light: host, x, y, z, red, green, blue (unsigned, in 1/40800),
    ///   intensity, radius, flags (1 casts shadows, 2 breakable), then the
    ///   coverage mask in four 16-bit words, low first
    /// Details are boxes in `parts`, like the rest of the structure.
    pub fn decor_records(&self) -> Vec<i16> {
        let mut out = vec![DECOR_VERSION, self.levels.len() as i16, self.hosts.len() as i16, self.lights.len() as i16];
        out.extend(self.levels.iter().map(|&z| z as i16));
        out.extend(self.hosts.iter().map(|h| if h.level == NO_LEVEL { -1 } else { h.level as i16 }));
        for (l, &breakable) in self.lights.iter().zip(&self.breakable) {
            out.extend([l.host as i16, l.at[0] as i16, l.at[1] as i16, l.at[2] as i16]);
            out.extend(l.colour.map(|c| c as i16));
            out.extend([l.intensity as i16, l.radius as i16, l.shadow as i16 | (breakable as i16) << 1]);
            out.extend((0..4).map(|k| (l.cover >> (16 * k)) as u16 as i16));
        }
        out
    }

    /// Themes, lights with what they reach and what they cannot, details,
    /// per-host light counts against the phone limits, and a top-down view
    /// of the probes on each level.
    pub fn decor_listing(&self) -> String {
        let mut s = String::new();
        let v = |p: [i32; 3]| format!("({},{},{})", p[0], p[1], p[2]);
        let names = |hs: Vec<usize>| if hs.is_empty() { "-".to_string() } else { hs.iter().map(|&h| self.host_name(h)).collect::<Vec<_>>().join(" ") };
        for (h, theme, seed) in &self.themed {
            let details = self.placements.iter().filter(|p| p.host == *h).count();
            let lit = self.lights.iter().filter(|l| l.host as usize == *h).count();
            writeln!(s, "THEME   {}  theme={theme}  seed={seed}  details={details}  lights={lit}", self.host_name(*h)).unwrap();
        }
        for (i, l) in self.lights.iter().enumerate() {
            let reach = (0..self.hosts.len()).filter(|&h| l.cover >> h & 1 != 0).collect();
            writeln!(
                s,
                "LIGHT   {i}  host={}  at={}  {}  intensity={}  radius={}  shadow={}{}\n        reaches={}  blocked={}",
                self.host_name(l.host as usize), v(l.at), written(l.colour), l.intensity, l.radius, l.shadow as u8,
                if self.breakable[i] { "  breakable=1" } else { "" },
                names(reach), names(self.blocked(i))
            )
            .unwrap();
        }
        for p in &self.placements {
            let b = p.boxes[0];
            writeln!(s, "DETAIL  {}  fixture={}  at={}  solid={}  boxes={}", self.host_name(p.host), p.fixture, v([b[0], b[1], b[2]]), p.solid as u8, p.boxes.len()).unwrap();
        }
        for k in &self.skipped {
            writeln!(s, "SKIPPED {}  {}: {}", self.host_name(k.host), k.source, k.why).unwrap();
        }
        // What the page tries on each room's surfaces (ADR-0106), fades included.
        let table = super::lamps::table(&super::hosted(self));
        let shadows = |list: u64| (0..table.lights.len()).filter(|&i| list >> i & 1 != 0 && table.lights[i].shadow).count();
        for h in 0..self.hosts.len() {
            let (list, name) = (table.list(h), self.host_name(h));
            let n = list.count_ones() as usize;
            if n > 0 {
                writeln!(s, "LAMPS   {name}  lamps={n}  shadow maps={}", shadows(list)).unwrap();
            }
            if n > MANY_LIGHTS {
                writeln!(s, "WARNING {name}: {n} lamps shine in it, and each is shaded on every pixel; above {MANY_LIGHTS}, test the frame rate on a phone").unwrap();
            }
        }
        writeln!(s, "LIGHTS  {} in all  shadow maps={}", self.lights.len(), shadows(!0)).unwrap();
        s.push_str(&self.view());
        s
    }

    /// One character per probe, north up: ` ` outside every host, `.` dark,
    /// `b`/`B` blue, `a`/`A` amber, `w`/`W` white light, capitals bright.
    pub fn view(&self) -> String {
        let mut rows: Vec<Vec<Vec<u8>>> = vec![];
        let mut s = String::new();
        for level in 0..self.levels.len() {
            let e = lights::extent(&self.hosts, level as u8).unwrap();
            let (cols, n) = lights::grid(e);
            rows.push(vec![vec![b' '; cols]; n]);
        }
        lights::bake(&self.hosts, &self.lights, self.levels.len(), |level, col, row, _, _, c| {
            let lum = (c[0] + c[1] + c[2]) / 3.;
            let ch = if lum < 0.05 {
                b'.'
            } else if c[2] > c[0] * 1.3 {
                b'b'
            } else if c[0] > c[2] * 1.3 {
                b'a'
            } else {
                b'w'
            };
            rows[level][row][col] = if lum > 0.5 && ch != b'.' { ch.to_ascii_uppercase() } else { ch };
        });
        for (level, grid) in rows.iter().enumerate() {
            writeln!(s, "LEVEL   {level}  z={}  probes every {} cm, north up", self.levels[level], lights::PROBE_STEP).unwrap();
            for row in grid.iter().rev() {
                writeln!(s, "        |{}|", String::from_utf8_lossy(row)).unwrap();
            }
        }
        s
    }
}

#[cfg(test)]
#[path = "tests/maps.rs"]
pub(crate) mod tests;
