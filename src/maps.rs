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
use super::lights::{self, Host, Light, HOST_LIGHTS, HOST_SHADOWS, NO_LEVEL};
use super::entity::{self, Durability, Recipe};
use super::structure::{Count, Part, BEVEL, BEVEL2, BOX, FIT, LIGHT, PIPE, REST, SOLID};
use super::validate::{self, RouteDef, Validation};
use std::collections::BTreeMap;
use std::fmt::Write;
use std::path::Path;

/// The only source version this build reads.
pub const VERSION: i64 = 1;
pub const OBJECT_VERSION: i16 = 2;
pub const MAX_MAPS: usize = 16;
pub const MAX_ASSEMBLIES: usize = 16;
pub const MAX_OBJECTS: usize = 32;
pub const MAX_ROUTES: usize = 8;
pub const MAX_FIXTURES: usize = 32;
pub const MAX_THEMES: usize = 16;
pub const MAX_BOXES: usize = 8;
pub const MAX_PIPES: usize = 8;
pub const MAX_ITEMS: usize = 16;
/// Details one theme may place in a host. Those that do not depend on the
/// host's size are counted before anything is placed.
pub const MAX_DETAILS: usize = 48;
pub const MAX_REPEAT: i32 = 32;
/// Copies of one fixture box, such as the rungs of a cable tray.
pub const MAX_COPIES: i32 = 100;
/// Nesting of repeat and scatter.
pub const MAX_DEPTH: usize = 4;
/// Tries per scatter copy before the compiler gives up.
pub const SCATTER_TRIES: usize = 8;
/// Depth kept clear in front of every doorway, and at both ends of a
/// themed corridor.
pub const KEEP: i32 = 100;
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

// ----- JSON -----

/// A parsed JSON value. Objects keep their source order, which fixes the
/// order of ports and therefore of the compiled openings. Lengths are whole
/// centimetres; only a light's `tint` takes a decimal, kept as written.
#[derive(Clone, Debug, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Int(i64),
    Decimal(String),
    Str(String),
    Array(Vec<Json>),
    Object(Vec<(String, Json)>),
}

impl Json {
    fn kind(&self) -> &'static str {
        match self {
            Json::Null => "null",
            Json::Bool(_) => "a boolean",
            Json::Int(_) => "an integer",
            Json::Decimal(_) => "a fraction",
            Json::Str(_) => "a string",
            Json::Array(_) => "an array",
            Json::Object(_) => "an object",
        }
    }
}

/// Parse one JSON document. Errors name the line and column.
pub fn parse(text: &str) -> Result<Json, String> {
    let mut p = Parser { s: text.as_bytes(), i: 0 };
    let v = p.value(0)?;
    p.ws();
    if p.i < p.s.len() {
        return Err(p.err("unexpected characters after the document"));
    }
    Ok(v)
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn err(&self, message: &str) -> String {
        let before = &self.s[..self.i.min(self.s.len())];
        let line = before.iter().filter(|&&b| b == b'\n').count() + 1;
        let column = before.iter().rev().take_while(|&&b| b != b'\n').count() + 1;
        format!("line {line} column {column}: {message}")
    }

    fn peek(&self) -> Option<u8> {
        self.s.get(self.i).copied()
    }

    fn ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.i += 1;
        }
    }

    fn expect(&mut self, b: u8) -> Result<(), String> {
        self.ws();
        if self.peek() != Some(b) {
            return Err(self.err(&format!("expected `{}`", b as char)));
        }
        self.i += 1;
        Ok(())
    }

    fn literal(&mut self, word: &str, v: Json) -> Result<Json, String> {
        if self.s[self.i..].starts_with(word.as_bytes()) {
            self.i += word.len();
            Ok(v)
        } else {
            Err(self.err("unexpected word"))
        }
    }

    fn value(&mut self, depth: usize) -> Result<Json, String> {
        if depth > 32 {
            return Err(self.err("nested too deeply"));
        }
        self.ws();
        match self.peek() {
            Some(b'{') => {
                self.i += 1;
                let mut fields: Vec<(String, Json)> = vec![];
                self.ws();
                if self.peek() == Some(b'}') {
                    self.i += 1;
                    return Ok(Json::Object(fields));
                }
                loop {
                    self.ws();
                    if self.peek() != Some(b'"') {
                        return Err(self.err("expected a quoted field name"));
                    }
                    let at = self.i;
                    let key = self.string()?;
                    if fields.iter().any(|(k, _)| *k == key) {
                        self.i = at;
                        return Err(self.err(&format!("duplicate field `{key}`")));
                    }
                    self.expect(b':')?;
                    let v = self.value(depth + 1)?;
                    fields.push((key, v));
                    self.ws();
                    match self.peek() {
                        Some(b',') => self.i += 1,
                        Some(b'}') => {
                            self.i += 1;
                            return Ok(Json::Object(fields));
                        }
                        _ => return Err(self.err("expected `,` or `}`")),
                    }
                }
            }
            Some(b'[') => {
                self.i += 1;
                let mut items = vec![];
                self.ws();
                if self.peek() == Some(b']') {
                    self.i += 1;
                    return Ok(Json::Array(items));
                }
                loop {
                    items.push(self.value(depth + 1)?);
                    self.ws();
                    match self.peek() {
                        Some(b',') => self.i += 1,
                        Some(b']') => {
                            self.i += 1;
                            return Ok(Json::Array(items));
                        }
                        _ => return Err(self.err("expected `,` or `]`")),
                    }
                }
            }
            Some(b'"') => Ok(Json::Str(self.string()?)),
            Some(b't') => self.literal("true", Json::Bool(true)),
            Some(b'f') => self.literal("false", Json::Bool(false)),
            Some(b'n') => self.literal("null", Json::Null),
            Some(b'-' | b'0'..=b'9') => self.number(),
            None => Err(self.err("unexpected end of file")),
            Some(_) => Err(self.err("unexpected character")),
        }
    }

    fn number(&mut self) -> Result<Json, String> {
        let start = self.i;
        if self.peek() == Some(b'-') {
            self.i += 1;
        }
        let digits = self.i;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.i += 1;
        }
        if self.i == digits || (self.s[digits] == b'0' && self.i - digits > 1) {
            return Err(self.err("invalid number"));
        }
        let whole = self.i;
        if self.peek() == Some(b'.') {
            self.i += 1;
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.i += 1;
            }
            if self.i == whole + 1 {
                return Err(self.err("invalid number"));
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            return Err(self.err("numbers have no exponents"));
        }
        let text = std::str::from_utf8(&self.s[start..self.i]).unwrap();
        if self.i > whole {
            return Ok(Json::Decimal(text.into()));
        }
        text.parse().map(Json::Int).map_err(|_| self.err("number out of range"))
    }

    fn string(&mut self) -> Result<String, String> {
        self.i += 1;
        let mut out = vec![];
        loop {
            let Some(b) = self.peek() else {
                return Err(self.err("unterminated string"));
            };
            self.i += 1;
            match b {
                b'"' => return Ok(String::from_utf8(out).unwrap()),
                b'\\' => {
                    let e = self.peek().ok_or_else(|| self.err("unterminated string"))?;
                    self.i += 1;
                    let c = match e {
                        b'"' => '"',
                        b'\\' => '\\',
                        b'/' => '/',
                        b'b' => '\u{8}',
                        b'f' => '\u{c}',
                        b'n' => '\n',
                        b'r' => '\r',
                        b't' => '\t',
                        b'u' => {
                            let hex = self.s.get(self.i..self.i + 4).and_then(|h| std::str::from_utf8(h).ok());
                            let code = hex.and_then(|h| u32::from_str_radix(h, 16).ok());
                            self.i += 4;
                            code.and_then(char::from_u32).ok_or_else(|| self.err("invalid \\u escape"))?
                        }
                        _ => return Err(self.err("invalid escape")),
                    };
                    let mut buf = [0; 4];
                    out.extend(c.encode_utf8(&mut buf).bytes());
                }
                0..0x20 => return Err(self.err("control character in string")),
                _ => out.push(b),
            }
        }
    }
}

// ----- Field access with paths -----

#[derive(Default)]
struct Errors(Vec<Diagnostic>);

impl Errors {
    fn at(&mut self, file: &str, field: &str, message: impl Into<String>) {
        let path = if field.is_empty() { file.to_string() } else { format!("{file}: {field}") };
        self.0.push(Diagnostic { path, message: message.into() });
    }
}

fn join(path: &str, key: &str) -> String {
    if path.is_empty() { key.into() } else { format!("{path}.{key}") }
}

/// IDs name files and are joined with `.` and `/` in references, so they
/// use neither.
pub fn valid_id(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=32).contains(&b.len())
        && b[0].is_ascii_lowercase()
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_' || *c == b'-')
}

/// One JSON object being read. Every field must be asked for by name;
/// `finish` reports the rest as unknown.
struct Obj<'a> {
    file: &'a str,
    path: String,
    fields: &'a [(String, Json)],
    known: Vec<&'static str>,
}

impl<'a> Obj<'a> {
    fn new(file: &'a str, path: String, v: &'a Json, e: &mut Errors) -> Option<Self> {
        match v {
            Json::Object(fields) => Some(Obj { file, path, fields, known: vec![] }),
            _ => {
                e.at(file, &path, format!("expected an object, found {}", v.kind()));
                None
            }
        }
    }

    fn field(&self, key: &str) -> String {
        join(&self.path, key)
    }

    fn get(&mut self, key: &'static str) -> Option<&'a Json> {
        self.known.push(key);
        self.fields.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    fn need(&mut self, key: &'static str, e: &mut Errors) -> Option<&'a Json> {
        let v = self.get(key);
        if v.is_none() {
            e.at(self.file, &self.field(key), "missing field");
        }
        v
    }

    fn finish(self, e: &mut Errors) {
        for (k, _) in self.fields {
            if !self.known.contains(&k.as_str()) {
                e.at(self.file, &join(&self.path, k), "unknown field");
            }
        }
    }

    fn int(&mut self, key: &'static str, range: (i32, i32), e: &mut Errors) -> Option<i32> {
        let v = self.need(key, e)?;
        int_of(v, range, self.file, &self.field(key), e)
    }

    /// Absent gives the default; present but invalid gives None.
    fn int_or(&mut self, key: &'static str, range: (i32, i32), default: i32, e: &mut Errors) -> Option<i32> {
        match self.get(key) {
            None => Some(default),
            Some(v) => int_of(v, range, self.file, &self.field(key), e),
        }
    }

    fn flag(&mut self, key: &'static str, e: &mut Errors) -> Option<bool> {
        match self.get(key) {
            None => Some(false),
            Some(Json::Bool(b)) => Some(*b),
            Some(v) => {
                e.at(self.file, &self.field(key), format!("expected true or false, found {}", v.kind()));
                None
            }
        }
    }

    fn string(&mut self, key: &'static str, e: &mut Errors) -> Option<String> {
        let v = self.need(key, e)?;
        str_of(v, self.file, &self.field(key), e)
    }

    fn id(&mut self, key: &'static str, e: &mut Errors) -> Option<String> {
        let s = self.string(key, e)?;
        if !valid_id(&s) {
            e.at(self.file, &self.field(key), format!("`{s}` is not an ID: 1–32 lowercase letters, digits, `_` or `-`, starting with a letter"));
            return None;
        }
        Some(s)
    }

    /// An optional ID: absent gives Some(None), invalid gives None.
    fn id_opt(&mut self, key: &'static str, e: &mut Errors) -> Option<Option<String>> {
        if self.fields.iter().any(|(k, _)| k == key) { self.id(key, e).map(Some) } else { Some(None) }
    }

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

    fn ids(&mut self, key: &'static str, required: bool, e: &mut Errors) -> Option<Vec<String>> {
        const EMPTY: &Json = &Json::Array(vec![]);
        let v = if required { self.need(key, e)? } else { self.get(key).unwrap_or(EMPTY) };
        let path = self.field(key);
        let Json::Array(items) = v else {
            e.at(self.file, &path, format!("expected an array of IDs, found {}", v.kind()));
            return None;
        };
        let mut out: Vec<String> = vec![];
        let mut ok = true;
        for (i, item) in items.iter().enumerate() {
            let at = format!("{path}[{i}]");
            match str_of(item, self.file, &at, e) {
                Some(s) if !valid_id(&s) => {
                    e.at(self.file, &at, format!("`{s}` is not an ID"));
                    ok = false;
                }
                Some(s) if out.contains(&s) => {
                    e.at(self.file, &at, format!("duplicate ID `{s}`"));
                    ok = false;
                }
                Some(s) => out.push(s),
                None => ok = false,
            }
        }
        ok.then_some(out)
    }
}

fn int_of(v: &Json, (lo, hi): (i32, i32), file: &str, path: &str, e: &mut Errors) -> Option<i32> {
    match v {
        Json::Int(n) if (lo as i64..=hi as i64).contains(n) => Some(*n as i32),
        Json::Int(n) => {
            e.at(file, path, format!("{n} is outside {lo}..={hi}"));
            None
        }
        _ => {
            e.at(file, path, format!("expected an integer, found {}", v.kind()));
            None
        }
    }
}

fn str_of(v: &Json, file: &str, path: &str, e: &mut Errors) -> Option<String> {
    match v {
        Json::Str(s) => Some(s.clone()),
        _ => {
            e.at(file, path, format!("expected a string, found {}", v.kind()));
            None
        }
    }
}

fn triple_of(v: &Json, file: &str, path: &str, e: &mut Errors) -> Option<[i32; 3]> {
    match v {
        Json::Array(items) if items.len() == 3 => {
            let mut out = [0; 3];
            for (i, item) in items.iter().enumerate() {
                out[i] = int_of(item, (-MAX_COORD, MAX_COORD), file, &format!("{path}[{i}]"), e)?;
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
    /// An enemy of `assets/enemies`, facing south in its room's frame.
    Enemy { enemy: String, room: String, at: [i32; 3] },
    /// A cargo box standing on `at` with its [X, Y, Z] size. Without a
    /// durability it is static. `bevel` chamfers its vertical edges.
    Cargo { room: String, at: [i32; 3], size: [i32; 3], breakable: Option<Durability>, bevel: bool },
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

/// A reusable detail: a few boxes and then pipes, whether they block, and an
/// optional light.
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
        let square = self.boxes.iter().filter(|b| !b.round).count();
        match i.checked_sub(square) {
            None => format!("boxes[{i}]"),
            Some(k) => format!("pipes[{k}]"),
        }
    }
}

/// Render layers by name: [side, bottom, top].
/// `alarm` always glows red, and `none` is not drawn.
pub const MATERIALS: [(&str, [i8; 3]); 7] = [
    ("trim", [2, 2, 2]),
    ("lamp", [2, 4, 2]),
    ("wall", [1, 1, 1]),
    ("strip", [7, 7, 7]),
    ("pipe", [3, 3, 3]),
    ("alarm", [11, 11, 11]),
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
    /// Optional decoration seed of the map (default 0) and of each room.
    pub seed: u16,
    pub seeds: Vec<Option<u16>>,
    /// The theme of every enclosed room and corridor that names none, itself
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
    pub enemies: Vec<(String, Recipe)>,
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

/// Read the common header. A document of another version is not read further.
fn header<'a>(file: &'a str, v: &'a Json, id: Option<&str>, e: &mut Errors) -> Option<Obj<'a>> {
    let mut o = Obj::new(file, String::new(), v, e)?;
    match o.need("version", e)? {
        Json::Int(VERSION) => {}
        Json::Int(n) => {
            e.at(file, "version", format!("unsupported version {n}; this build reads version {VERSION}"));
            return None;
        }
        other => {
            e.at(file, "version", format!("expected an integer, found {}", other.kind()));
            return None;
        }
    }
    if let Some(stem) = id {
        let found = o.id("id", e)?;
        if found != stem {
            e.at(file, "id", format!("`{found}` does not match the file name `{stem}`"));
        }
    }
    Some(o)
}

/// Milliseconds as ticks of the game's clock.
fn ticks(o: &mut Obj, key: &'static str, e: &mut Errors) -> Option<u32> {
    let ms = o.int(key, (25, 60_000), e)?;
    if ms % 25 != 0 {
        e.at(o.file, &o.field(key), format!("{ms} ms is not a multiple of 25 ms, three ticks"));
        return None;
    }
    Some(ms as u32 / 25 * 3)
}

/// Every recipe in the `enemies` directory next to `dir`, the maps'.
fn enemies(dir: &Path, label: &str, e: &mut Errors) -> Vec<(String, Recipe)> {
    let dir = dir.with_file_name("enemies");
    let label = Path::new(label).with_file_name("enemies");
    let mut ids: Vec<String> = std::fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .filter_map(|f| f.unwrap().file_name().to_str()?.strip_suffix(".json").map(String::from))
        .collect();
    ids.sort();
    let mut out = vec![];
    for id in ids {
        if let Some((file, v)) = read(&dir, &label.to_string_lossy(), &format!("{id}.json"), e) {
            out.extend(enemy(&file, &v, &id, e).map(|r| (id, r)));
        }
    }
    out
}

fn enemy(file: &str, v: &Json, id: &str, e: &mut Errors) -> Option<Recipe> {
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
    let warning = o.need("warning", e).and_then(|v| Obj::new(file, "warning".into(), v, e)).and_then(|mut w| {
        let found = (w.int("pulses", (1, 9), e), ticks(&mut w, "every", e));
        w.finish(e);
        Some((found.0?, found.1?))
    });
    let attack = o.need("attack", e).and_then(|v| Obj::new(file, "attack".into(), v, e)).and_then(|mut a| {
        // A tick at the highest speed moves it by a third of its shortest side.
        let found = (a.int("damage", (1, 1000), e), a.int("speed", (50, 1200), e), a.int("reach", (50, 3000), e));
        a.finish(e);
        Some((found.0?, found.1?, found.2?))
    });
    let (recover, forget) = (ticks(&mut o, "recover", e), ticks(&mut o, "forget", e));
    o.finish(e);
    for (path, size) in [("size", size), ("sensor.size", sensor.map(|s| s.1))] {
        if size.is_some_and(|s| s.iter().any(|n| !(1..=300).contains(n))) {
            e.at(file, path, format!("{:?} is outside 1..=300 cm", size.unwrap()));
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
    let ((pulses, every), (damage, speed, reach)) = (warning?, attack?);
    Some(Recipe {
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
    })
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
    let themes = o.ids("themes", false, &mut e);
    o.finish(&mut e);
    let (Some(default), Some(map_ids), Some(template_ids), Some(assembly_ids), Some(fixture_ids), Some(theme_ids)) =
        (default, maps, templates, assemblies, fixtures, themes)
    else {
        return fail(e);
    };
    if fixture_ids.len() > MAX_FIXTURES {
        e.at(&file, "fixtures", format!("{} fixtures exceed {MAX_FIXTURES}", fixture_ids.len()));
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

    let mut catalog = Catalog {
        default,
        templates: vec![],
        assemblies: vec![],
        maps: vec![],
        fixtures: vec![],
        themes: vec![],
        weapons: vec![],
        enemies: enemies(dir, label, &mut e),
        file: file.clone(),
        template_files: BTreeMap::new(),
        template_decor: BTreeMap::new(),
    };
    for id in &fixture_ids {
        if let Some((file, v)) = read(dir, label, &format!("fixtures/{id}.json"), &mut e) {
            if let Some(f) = fixture(&file, &v, id, &mut e) {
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
            if let Some(m) = map(&file, &v, id, &catalog.assemblies, &mut e) {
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
            let flare = s.int("flare", (0, MAX_COORD), e);
            let strip = s.flag("strip", e);
            let ribs = match s.get("ribs") {
                None => Some(None),
                Some(v) => Obj::new(file, "shell.ribs".into(), v, e).and_then(|mut r| {
                    let first = r.int("first", SIGNED, e);
                    let count = r.int("count", (1, MAX_REPEAT), e);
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

fn fixture(file: &str, v: &Json, id: &str, e: &mut Errors) -> Option<Fixture> {
    let mut o = header(file, v, Some(id), e)?;
    let mut boxes = vec![];
    let mut ok = true;
    let pipes = o.get("pipes");
    if let Some(v) = if pipes.is_some() { o.get("boxes") } else { o.need("boxes", e) } {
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
            let bevel = b.int_or("bevel", (0, 4), 0, e).and_then(|n| match n {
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
                    boxes.push(FixtureBox { at, size, mat, bevel, round: false, solid, rest, tile, copies, step })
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
            let radius = p.int("radius", (1, 100), e);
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
                    boxes.push(FixtureBox { at: [x, y, z - r], size: [Extent::Cm(2 * r), length, Extent::Cm(2 * r)], mat: [side, cap, cap], bevel: 0, round: true, solid: None, rest: false, tile: false, copies, step });
                }
                _ => ok = false,
            }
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
    let count = r.int("count", (2, MAX_COPIES), e);
    let step = r.triple("offset", e);
    r.finish(e);
    Some((count? - 1, step?))
}

/// `mat` without the faces a box's `hide` lists.
fn hidden(o: &mut Obj, mut mat: [i8; 3], file: &str, e: &mut Errors) -> Option<[i8; 3]> {
    const FACES: [&str; 3] = ["sides", "bottom", "top"];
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
    let intensity = l.int("intensity", (1, 400), e);
    let radius = l.int("radius", (100, 3000), e);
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
                out[i] = int_of(item, (0, 255), file, &format!("{path}[{i}]"), e)? as u8;
            }
            Some(out)
        }
        _ => {
            e.at(file, path, "expected [red, green, blue] in 0–255");
            None
        }
    }
}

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
        // A step has five decimals, so 125 units of the fifth.
        let n = (fraction.len() <= 5).then(|| format!("{whole}{fraction:0<5}").parse::<u32>().unwrap());
        let Some(n) = n.filter(|n| n % 125 == 0) else {
            e.at(file, &path, format!("{text} is not a multiple of 0.00125"));
            return None;
        };
        out[i] = (n / 125 * 51) as u16;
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

/// Work out what `src` inherits: the items of the theme it extends, with
/// those of the same name replaced in place or removed, then its own. The
/// nearest `key` and `accent` colour every item, inherited ones included.
/// `ids` lists the catalog's themes, also those that failed to read.
fn resolve_theme(src: &ThemeSrc, all: &[ThemeSrc], ids: &[String], fixtures: &[Fixture], e: &mut Errors) -> Option<Theme> {
    let mut chain = vec![src];
    while let Some(base) = &chain.last().unwrap().extends {
        let names = || chain.iter().map(|t| t.id.as_str()).collect::<Vec<_>>();
        // Each mistake is reported once, for the theme that makes it.
        if chain.iter().any(|t| t.id == *base) {
            if *base == src.id {
                e.at(&src.file, "extends", format!("inheritance cycle {} → {base}", names().join(" → ")));
            }
            return None;
        }
        if chain.len() == 1 && !ids.contains(base) {
            e.at(&src.file, "extends", format!("unknown theme `{base}`"));
        }
        chain.push(all.iter().find(|t| t.id == *base)?);
    }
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
            let turn = o.int_or("turn", (0, 3), 0, e);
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
                    Some(v) => int_of(v, (1, 400), file, &o.field("intensity"), e).map(|n| Some(n as u16)),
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
            let count = o.int("count", (1, MAX_REPEAT), e);
            let vector = if op == "repeat" { o.triple("offset", e) } else { o.triple("spread", e) };
            if op == "scatter" {
                if let Some(s) = vector.filter(|s| s.iter().any(|&n| n < 0 || n % 10 != 0)) {
                    e.at(file, &o.field("spread"), format!("{s:?}: whole multiples of 10 cm, not negative"));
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
        let sill = p.int_or("sill", (0, MAX_COORD), 0, e);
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
            let turn = r.int_or("turn", (0, 3), 0, e);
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
                    match (enemy, room, at) {
                        (Some(enemy), Some(room), Some(at)) => Some(ObjectDef::Enemy { enemy, room, at }),
                        _ => None,
                    }
                }
                Some("cargo") => {
                    let room = p.string("room", e);
                    let at = p.triple("at", e);
                    let size = p.triple("size", e);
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
                    let bevel = p.int_or("bevel", (0, 2), 0, e);
                    if bevel == Some(1) {
                        e.at(file, &p.field("bevel"), "0 or 2 cm");
                    }
                    match (room, at, size, breakable, hp, armor, bevel) {
                        (Some(room), Some(at), Some(size), Some(breakable), Some(hp), Some(armor), Some(bevel)) => {
                            let breakable = breakable.then_some(Durability { hp: hp as u16, armor: armor as u8 });
                            Some(ObjectDef::Cargo { room, at, size, breakable, bevel: bevel > 0 })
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
                b.objects.push((id, object, format!("{file}: {path}")));
            }
        }
    }
    b
}

fn array<'a>(file: &str, path: &str, v: &'a Json, e: &mut Errors) -> &'a [Json] {
    match v {
        Json::Array(items) => items,
        _ => {
            e.at(file, path, format!("expected an array, found {}", v.kind()));
            &[]
        }
    }
}

/// An operator and the theme of a corridor.
fn operator(file: &str, path: &str, v: &Json, e: &mut Errors) -> Option<(Op, Option<String>)> {
    let mut o = Obj::new(file, path.into(), v, e)?;
    let name = o.string("op", e)?;
    let theme = if name == "corridor" {
        o.id_opt("theme", e)?
    } else {
        if o.get("theme").is_some() {
            e.at(file, &o.field("theme"), "themes apply to rooms and corridors");
        }
        None
    };
    let op = match name.as_str() {
        "join" => Some(Op::Join),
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
            let steps = o.int("steps", (1, 1000), e);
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
            e.at(file, &o.field("op"), format!("unknown operator `{other}`: join, door, corridor, bridge, catwalk, stairs or ramp"));
            None
        }
    };
    o.finish(e);
    op.map(|op| (op, theme))
}

fn map(file: &str, v: &Json, id: &str, assemblies: &[Assembly], e: &mut Errors) -> Option<MapSource> {
    let mut o = header(file, v, Some(id), e)?;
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
            let turn = a.int_or("turn", (0, 3), 0, e);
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
    let (spawn, exit, start, seed, loadout, routes, theme) = (spawn?, exit?, start?, seed?, loadout?, routes?, theme?);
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
        seed: seed as u16,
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

fn repeat(file: &str, path: &str, v: &Json, e: &mut Errors) -> Option<Repeat> {
    let mut o = Obj::new(file, path.into(), v, e)?;
    let count = o.int("count", (1, MAX_ROOMS as i32), e);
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
            ObjectDef::Enemy { enemy, room, at } => ObjectDef::Enemy { enemy: enemy.clone(), room: name(room), at: *at },
            ObjectDef::Cargo { room, at, size, breakable, bevel } => {
                ObjectDef::Cargo { room: name(room), at: *at, size: *size, breakable: *breakable, bevel: *bevel }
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
    /// Whether cargo has 2 cm chamfers on its vertical edges.
    pub bevel: bool,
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

/// The space kept free in front of opening `o` in a room of `volume`.
fn doorway(volume: &[i32; 6], o: &graph::Opening) -> [i32; 6] {
    let (n, c, w) = (o.face.normal(), o.center, o.width / 2);
    let span = |k: usize| match n[k] {
        1 => [volume[k + 3] - KEEP, volume[k + 3]],
        -1 => [volume[k], volume[k] + KEEP],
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
/// extents, and the spaces its details must leave free.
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
    corridor: bool,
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

/// Seeded draws for `scatter`: one stream per host.
struct Rng(u32);

impl Rng {
    fn new(seed: u16) -> Rng {
        Rng((seed as u32).wrapping_mul(0x9e37_79b9) ^ 0x5eed)
    }

    /// A multiple of 10 in ±spread.
    fn offset(&mut self, spread: i32) -> i32 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let steps = spread / 10;
        ((self.0 >> 8) % (2 * steps as u32 + 1)) as i32 * 10 - spread
    }
}

/// A fixture placed while a theme expands: its boxes and emitter in world
/// space and where it came from.
struct Placed<'a> {
    fixture: &'a Fixture,
    node: &'a Node,
    boxes: Vec<[i32; 6]>,
    /// Further copies of repeated boxes.
    copies: Vec<[i32; 6]>,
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
                        Some(o) if graph.openings[o].connector.is_none() => {
                            e.at(&field("port"), "", format!("`{port}` is sealed: a door needs a connected opening"));
                            continue;
                        }
                        Some(o) => {
                            let op = &graph.openings[o];
                            let size = if op.face.normal()[0] != 0 { [WALL, op.width, op.height] } else { [op.width, WALL, op.height] };
                            Object { id: id.clone(), kind: ObjectKind::Door, index: o, at: op.center, size, durability: Some(*durability), on: None, weapon: None, enemy: None, bevel: false }
                        }
                    }
                }
                ObjectDef::Boost { room, at: local } | ObjectDef::Health { room, at: local } | ObjectDef::Enemy { room, at: local, .. } | ObjectDef::Cargo { room, at: local, .. } | ObjectDef::Weapon { room, at: local, .. } => {
                    let Some(r) = room_of(room) else {
                        e.at(&field("room"), "", format!("unknown room `{room}`"));
                        continue;
                    };
                    let mut enemy = None;
                    let (kind, size, durability, weapon) = match def {
                        ObjectDef::Cargo { size, breakable, .. } => (ObjectKind::Cargo, *size, *breakable, None),
                        ObjectDef::Weapon { weapon, .. } => match weapon_of(weapon) {
                            Some(w) => (ObjectKind::Weapon, [0; 3], None, Some(w)),
                            None => {
                                e.at(&field("weapon"), "", format!("unknown weapon `{weapon}` (modes: {})", self.weapon_names()));
                                continue;
                            }
                        },
                        ObjectDef::Enemy { enemy: id, .. } => {
                            enemy = self.enemies.iter().find(|(name, _)| name == id).map(|(_, r)| *r);
                            let Some(r) = enemy else {
                                let known: Vec<_> = self.enemies.iter().map(|(name, _)| name.as_str()).collect();
                                e.at(&field("enemy"), "", format!("unknown enemy `{id}` (assets/enemies: {})", known.join(", ")));
                                continue;
                            };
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
                    Object { id: id.clone(), kind, index: r, at: world, size, durability, on: None, weapon, enemy, bevel }
                }
            };
            objects.push(object);
            fields.push(field("at"));
        }
        // Pickups and enemies leave every doorway, crate and each other free.
        for (i, o) in objects.iter().enumerate().filter(|(_, o)| o.clear()) {
            let r = &graph.rooms[o.index];
            let doorway = r.openings.iter().map(|&k| &graph.openings[k]).find(|k| k.connector.is_some() && overlaps(&doorway(&r.volume(), k), &o.space()));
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
        let name = |h: usize| match h.checked_sub(rooms) {
            None => format!("room `{}`", graph.rooms[h].id),
            Some(c) => {
                let e = &src.map.connections[c];
                format!("corridor `{}` → `{}`", e.from, e.to)
            }
        };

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
                None => default.clone().filter(|_| matches!(edge.op, Op::Corridor { .. })),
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
        let mut lit = vec![false; rooms];
        let mut themed = vec![];
        for (h, theme, at, seed) in jobs {
            let frame = self.frame(&graph, &objects, h);
            let mut rng = Rng::new(seed);
            let mut placed: Vec<Placed> = vec![];
            for (i, node) in theme.items.iter().enumerate() {
                let mut left = vec![];
                let result = match &node.item {
                    Item::Fill { .. } => self.fill(&frame, node, &theme.items[..i], &mut placed, &mut left),
                    _ => self.expand_node(&frame, node, [0; 3], &mut rng, &mut placed),
                };
                skipped.extend(left.into_iter().map(|why| Skipped { host: h, source: format!("{}: {}", node.file, node.path), why }));
                if let Err(Miss { path, message, .. }) = result {
                    e.at(&format!("{}: {path}", node.file), "", format!("{message} in {} ({at})", frame.name));
                    break;
                }
            }
            themed.push((h, theme.chain.clone(), seed));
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
                for (k, (b, fb)) in p.boxes.iter().zip(&p.fixture.boxes).enumerate() {
                    let solid = fb.solid.unwrap_or(p.solid);
                    let mut flags = if fb.tile { 0 } else { FIT } | if solid { SOLID } else { 0 } | if k == 0 && light.is_some() { LIGHT } else { 0 };
                    // Only the baked room has a contact map.
                    if fb.rest && baked == Some(h) {
                        flags |= REST;
                    }
                    let size = [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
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
                placements.push(Placement {
                    host: h,
                    fixture: p.fixture.id.clone(),
                    boxes: p.boxes,
                    solid: p.solid,
                    light,
                    source: format!("{}: {}", p.node.file, p.node.path),
                });
            }
        }
        if !e.0.is_empty() {
            return Err(e.0);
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
        for h in 0..hosts.len() {
            let reach: Vec<&Light> = lights.iter().filter(|l| l.cover >> h & 1 != 0).collect();
            let shadows = reach.iter().filter(|l| l.shadow).count();
            if reach.len() > HOST_LIGHTS {
                e.at(&src.file, "", format!("{} is reached by {} lights; phones shade at most {HOST_LIGHTS}", name(h), reach.len()));
            }
            if shadows > HOST_SHADOWS {
                e.at(&src.file, "", format!("{} is reached by {shadows} shadow-casting lights; phones keep at most {HOST_SHADOWS} shadow maps", name(h)));
            }
        }
        let mut parts = graph.parts_lit(|i| !lit[i]);
        let structure = parts.len();
        parts.extend(details);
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
            budget,
            secret: vec![],
            loadout: vec![],
            weapons: vec![],
            routes: vec![],
            validation: Validation::default(),
        })
    }

    /// The frame of host `h`: a room's floor centre and turn, or for a
    /// corridor the midpoint of its floor with local +Y along the written
    /// direction, local X across its width and Z up to its clearance.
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
                keep.push(Keep { space: doorway(&v, o), why: format!("blocks the doorway `{}`", o.name), doorway: true });
            }
            for o in objects.iter().filter(|o| o.kind != ObjectKind::Door && o.index == h) {
                keep.push(Keep { space: o.space(), why: format!("overlaps object `{}`", o.id), doorway: false });
            }
            let size = if r.turn % 2 == 1 { [r.size[1], r.size[0], r.size[2]] } else { r.size };
            Frame { name: format!("room `{}`", r.id), origin: r.origin, turn: r.turn, size, volume: v, outer: r.outer(), band: [true, true], shell: r.shell, keep, corridor: false }
        } else {
            let c = &graph.connectors[h - rooms];
            let v = c.volume();
            let turn = (0..4).find(|&t| graph::rotate([0, 1], t) == c.dir).unwrap();
            let origin = [c.start[0] + c.dir[0] * c.run / 2, c.start[1] + c.dir[1] * c.run / 2, c.start[2]];
            let frame = Frame { name: String::new(), origin, turn, size: [c.width, c.run, c.clearance], volume: v, outer: v, band: [true, false], shell: None, keep: vec![], corridor: true };
            for end in [-1, 1] {
                let a = frame.world([-c.width / 2, end * c.run / 2, 0]);
                let b = frame.world([c.width / 2, end * (c.run / 2 - KEEP), c.clearance]);
                keep.push(Keep { space: bounds(a, b), why: "blocks the corridor's end".to_string(), doorway: false });
            }
            let (from, to) = (&graph.openings[c.from], &graph.openings[c.to]);
            let name = format!("corridor `{}.{}` → `{}.{}`", graph.rooms[from.room].id, from.name, graph.rooms[to.room].id, to.name);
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
    /// host and what is already there.
    fn place<'a>(&self, f: &Frame, node: &'a Node, fx: &'a Fixture, solved: &[Solved], p: [i32; 3], turn: u8, out: &mut Vec<Placed<'a>>) -> Result<(), Miss> {
        let Item::Place { solid, embed, .. } = &node.item else { unreachable!() };
        let mut local: Vec<[i32; 6]> = solved.iter().map(|b| b.bounds(turn, p)).collect();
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
        // span in Z ends there.
        for (i, b) in local.iter_mut().enumerate() {
            let (x, clear) = f.inner([b[0], b[3]]);
            if matches!(fx.boxes[i].size[2], Extent::Span(_)) {
                b[5] -= f.size[2] - clear;
                if b[5] <= b[2] {
                    return miss(format!("has no Z span left for {}: the arch is {clear} cm high there", fx.field(i)), false);
                }
            }
            if !embed && b[5] > clear && b[5] <= f.size[2] {
                return miss(format!("passes the arch: it reaches {} cm where the arch is {clear} cm high, {x} cm from the centre line", b[5]), false);
            }
        }
        let boxes: Vec<[i32; 6]> = local.iter().map(|b| bounds(f.world([b[0], b[1], b[2]]), f.world([b[3], b[4], b[5]]))).collect();
        let turned = (turn + f.turn) % 4;
        let mut copies = vec![];
        for (b, fb) in boxes.iter().zip(&fx.boxes) {
            let [x, y] = graph::rotate([fb.step[0], fb.step[1]], turned);
            let step = [x, y, fb.step[2]];
            copies.extend((1..=fb.copies).map(|i| [0, 1, 2, 3, 4, 5].map(|k| b[k] + i * step[k % 3])));
        }
        let solids = fx.boxes.iter().map(|b| b.solid.unwrap_or(solid)).chain(fx.boxes.iter().flat_map(|b| (0..b.copies).map(move |_| b.solid.unwrap_or(solid))));
        let (v, outer) = (&f.volume, &f.outer);
        for (b, solid) in boxes.iter().chain(&copies).zip(solids) {
            if (0..3).any(|k| b[k] < outer[k] || b[k + 3] > outer[k + 3]) {
                return miss("leaves the clear volume".into(), false);
            }
            if let Some(k) = f.keep.iter().find(|k| overlaps(&k.space, b)) {
                return miss(k.why.clone(), true);
            }
            let near = |k: usize| b[k + 3] <= v[k] + BAND || b[k] >= v[k + 3] - BAND;
            // Local X and Y bands, turned into world axes.
            let axis = |local: usize| if f.turn % 2 == 1 { 1 - local } else { local };
            let banded = (0..2).any(|l| f.band[l] && near(axis(l)));
            if solid && !banded && b[2] < v[2] + HEADROOM {
                return miss(format!("is solid in the walking space: keep it within {BAND} cm of a wall or {HEADROOM} cm above the floor"), false);
            }
            if let Some(q) = out.iter().find(|q| !embed && q.boxes.iter().chain(&q.copies).any(|c| overlaps(c, b))) {
                return miss(format!("overlaps `{}` from {}", q.fixture.id, q.node.path), true);
            }
        }
        let under = emitter.is_none_or(|at| at[2] <= f.inner([at[0]; 2]).1);
        let emitter = emitter.map(|at| f.world(at));
        if let Some(at) = emitter {
            if !under || (0..3).any(|k| at[k] < v[k] || at[k] > v[k + 3]) {
                return miss("emits light outside the clear volume".into(), false);
            }
        }
        out.push(Placed { fixture: fx, node, boxes, copies, emitter, solid, across: turned % 2 == 1, turn: turned, along: None });
        Ok(())
    }

    /// Expand one item into `out`. A scatter copy that does not fit is drawn
    /// again.
    fn expand_node<'a>(&'a self, f: &Frame, node: &'a Node, off: [i32; 3], rng: &mut Rng, out: &mut Vec<Placed<'a>>) -> Result<(), Miss> {
        match &node.item {
            Item::Place { fixture, at, anchor, turn, .. } => {
                let fx = self.fixture(fixture).expect("checked at load");
                let p = [0, 1, 2].map(|k| {
                    let half = if k == 2 { (anchor[2] + 1) * f.size[2] / 2 } else { anchor[k] * f.size[k] / 2 };
                    half + at[k] + off[k]
                });
                self.place(f, node, fx, &Self::solve(node, fx, [None, None, Some(f.size[2])])?, p, *turn, out)
            }
            Item::Repeat { count, offset, item } => {
                for k in 0..*count {
                    self.expand_node(f, item, [0, 1, 2].map(|i| off[i] + k * offset[i]), rng, out)?;
                }
                Ok(())
            }
            Item::Scatter { count, spread, item } => {
                for k in 0..*count {
                    let mut last = None;
                    for _ in 0..SCATTER_TRIES {
                        let d = [0, 1, 2].map(|i| off[i] + rng.offset(spread[i]));
                        let mark = out.len();
                        match self.expand_node(f, item, d, rng, out) {
                            Ok(()) => {
                                last = None;
                                break;
                            }
                            Err(miss) => {
                                out.truncate(mark);
                                last = Some(miss.message);
                            }
                        }
                    }
                    if let Some(m) = last {
                        let message = format!("copy {k} found no free place in {SCATTER_TRIES} tries; the last: {m}");
                        return Err(Miss { path: node.path.clone(), message, blocked: false });
                    }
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
                match self.place(f, item, fx, &solved, at_y(y), (s.turn + turn) % 4, out) {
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
                    writeln!(s, "{kind:<7} id={}  {index}={}  at={}  size={}{durability}{}", o.id, o.index, v(o.at), v(o.size), if o.bevel { "  bevel=2" } else { "" })
                }
            }
            .unwrap();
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
        let mut busiest = (0, 0, String::new());
        for h in 0..self.hosts.len() {
            let reach = self.lights.iter().filter(|l| l.cover >> h & 1 != 0);
            let (n, shadows) = reach.fold((0, 0), |(n, s), l| (n + 1, s + l.shadow as usize));
            if (n, shadows) > (busiest.0, busiest.1) {
                busiest = (n, shadows, self.host_name(h));
            }
        }
        writeln!(
            s,
            "LIGHTS  {} in all  busiest={} with {} lights and {} shadow maps (phones: {HOST_LIGHTS} and {HOST_SHADOWS})",
            self.lights.len(), busiest.2, busiest.0, busiest.1
        )
        .unwrap();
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
pub(crate) mod tests {
    use super::super::graph::{freight, templates, Budget, Kind};
    use super::*;
    use std::path::PathBuf;

    fn assets() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps")
    }

    fn weapons() -> Vec<Weapon> {
        weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")))
    }

    fn catalog() -> Catalog {
        let mut c = load(&assets(), "assets/maps").unwrap_or_else(|e| panic!("{e:#?}"));
        c.weapons = weapons();
        c
    }

    fn compiled(id: &str) -> Compiled {
        let c = catalog();
        c.compile(c.map(id).unwrap()).unwrap_or_else(|e| panic!("{e:#?}"))
    }

    /// Copy assets/maps to a fresh directory, apply text edits, then load
    /// and compile every map. Returns the compiled maps or the diagnostics.
    fn build(edits: &[(&str, &str, &str)]) -> Result<Vec<Compiled>, Vec<String>> {
        edited_assets(edits, |dir| {
            load(dir, "maps").and_then(|mut c| {
                c.weapons = weapons();
                let (mut out, mut errors) = (vec![], vec![]);
                for m in &c.maps {
                    match c.compile(m) {
                        Ok(g) => out.push(g),
                        Err(e) => errors.extend(e),
                    }
                }
                if errors.is_empty() { Ok(out) } else { Err(errors) }
            })
        })
    }

    /// Load the edited sources without compiling them.
    fn loaded(edits: &[(&str, &str, &str)]) -> Result<Catalog, Vec<String>> {
        edited_assets(edits, |dir| load(dir, "maps"))
    }

    fn edited_assets<T>(edits: &[(&str, &str, &str)], f: impl FnOnce(&Path) -> Result<T, Vec<Diagnostic>>) -> Result<T, Vec<String>> {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let top = std::env::temp_dir().join(format!("maps-{}-{n}", std::process::id()));
        let dir = top.join("maps");
        let _ = std::fs::remove_dir_all(&top);
        for sub in ["", "rooms", "assemblies", "fixtures", "themes", "../enemies"] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
            for f in std::fs::read_dir(assets().join(sub)).unwrap() {
                let f = f.unwrap();
                if f.file_type().unwrap().is_file() {
                    std::fs::copy(f.path(), dir.join(sub).join(f.file_name())).unwrap();
                }
            }
        }
        for (file, from, to) in edits {
            let path = dir.join(file);
            let text = std::fs::read_to_string(&path).unwrap();
            assert!(text.contains(from), "`{from}` not in {file}");
            std::fs::write(&path, text.replacen(from, to, 1)).unwrap();
        }
        let result = f(&dir);
        std::fs::remove_dir_all(&top).unwrap();
        result.map_err(|e| e.iter().map(|d| d.to_string()).collect())
    }

    fn edited(edits: &[(&str, &str, &str)]) -> Vec<String> {
        build(edits).err().unwrap_or_default()
    }

    fn rejects(edits: &[(&str, &str, &str)], expected: &str) {
        let found = edited(edits);
        assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
    }

    #[test]
    fn json_parser_keeps_order_and_rejects_ambiguity() {
        let v = parse(r#" {"b": [1, -2, true, null], "a": {"s": "x\u0041\n"}} "#).unwrap();
        let Json::Object(f) = &v else { panic!() };
        assert_eq!(f[0].0, "b");
        assert_eq!(f[0].1, Json::Array(vec![Json::Int(1), Json::Int(-2), Json::Bool(true), Json::Null]));
        assert_eq!(f[1].1, Json::Object(vec![("s".into(), Json::Str("xA\n".into()))]));
        for (text, message) in [
            ("{\"a\":1,\n \"a\":2}", "line 2 column 2: duplicate field `a`"),
            ("[1.]", "line 1 column 4: invalid number"),
            ("[1e3]", "no exponents"),
            ("[1.5e3]", "no exponents"),
            ("[01]", "invalid number"),
            ("[1,]", "unexpected character"),
            ("{} {}", "unexpected characters after the document"),
            ("\"abc", "unterminated string"),
        ] {
            let err = parse(text).unwrap_err();
            assert!(err.contains(message), "{text}: {err}");
        }
    }

    #[test]
    fn the_json_freight_map_is_the_worked_example() {
        let c = catalog();
        assert_eq!(c.default, "freight");
        let ids: Vec<_> = c.maps.iter().map(|m| m.map.id.as_str()).collect();
        assert_eq!(ids, ["freight", "depot", "overpass", "gantry", "crossing", "level", "breach"]);
        // The same typed input as the in-memory fixture of #150.
        let g = compiled("freight").graph;
        let reference = graph::compile(&templates(), &freight()).unwrap();
        assert_eq!(g.records(), reference.records());
        assert_eq!(g.listing(), reference.listing());
        assert_eq!(g.budget, reference.budget);
    }

    #[test]
    fn two_layouts_from_data_alone() {
        let (freight, depot) = (compiled("freight"), compiled("depot"));
        // The depot widens the cargo hall with a template variant and places
        // the upper service route as an assembly instance.
        let hall = |c: &Compiled| c.graph.rooms.iter().find(|r| r.id == "cargo").unwrap().size;
        assert_eq!((hall(&freight), hall(&depot)), ([1000, 1200, 600], [1200, 1200, 600]));
        let ids: Vec<_> = depot.graph.rooms.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["fork", "cargo", "join", "service/a", "service/b"]);
        assert_ne!(freight.graph.records(), depot.graph.records());
        // Same openings and connector shapes: both routes still work.
        let shape = |c: &Compiled| c.graph.connectors.iter().map(|k| (k.kind, k.run, k.rise)).collect::<Vec<_>>();
        let mut a = shape(&freight);
        let mut b = shape(&depot);
        a.sort_by_key(|k| (k.1, k.2));
        b.sort_by_key(|k| (k.1, k.2));
        assert_eq!(a, b);
        for c in [&freight, &depot] {
            let g = &c.graph;
            let main: Vec<usize> =
                (0..g.connectors.len()).filter(|&i| g.connectors[i].kind == Kind::Corridor && g.connectors[i].run == 300).collect();
            let service: Vec<usize> = (0..g.connectors.len()).filter(|i| !main.contains(i)).collect();
            assert_eq!((main.len(), service.len()), (2, 3));
            for blocked in [&main, &service] {
                assert!(g.reachable(g.spawn, blocked)[g.exit]);
                assert!(g.reachable(g.exit, blocked)[g.spawn]);
            }
        }
        // Seeds and objects.
        assert_eq!(depot.seeds[1], 11);
        assert_eq!(depot.seeds[0], room_seed(7, "fork"));
        assert_eq!(freight.seeds[0], room_seed(0, "fork"));
        let kinds: Vec<_> = depot.objects.iter().map(|o| (o.id.as_str(), o.kind)).collect();
        assert_eq!(
            kinds,
            [("vault", ObjectKind::Door), ("crate", ObjectKind::Cargo), ("launcher", ObjectKind::Weapon), ("service-boost", ObjectKind::Boost)]
        );
        let door = &depot.objects[0];
        let opening = &depot.graph.openings[door.index];
        assert_eq!((opening.name.as_str(), door.at, door.size, door.durability), ("n", [0, 1800, 0], [300, WALL, 300], Some(Durability { hp: 300, armor: 3 })));
        // The boost sits at the centre of the assembly's second bend.
        let b = depot.graph.rooms.iter().position(|r| r.id == "service/b").unwrap();
        assert_eq!((depot.objects[3].index, depot.objects[3].at), (b, [-1800, 2400, 400]));
        let records = depot.records();
        assert_eq!(records[..3], [2, 5, 4]);
        assert_eq!(records.len(), 3 + 5 + 4 * 11);
        // The door: hit points, armor and no mode.
        assert_eq!(records[3 + 5 + 8..][..3], [300, 3, -1]);
        // The launcher pickup records its mode index in the last word.
        assert_eq!(records[3 + 5 + 2 * 11..][..11], [3, b as i16, -1800, 2600, 400, 0, 0, 0, -1, -1, 2]);
        // It starts with two modes, picks up the launcher in the upper bend
        // and then breaches the reinforced vault door.
        let listing = depot.listing();
        assert!(listing.contains("WEAPON  id=launcher  room=4  at=(-1800,2600,400)  mode=launcher"), "{listing}");
        assert!(listing.contains("STATE   1  opened=vault  weapons=launcher  rooms=fork,cargo,join,service/a,service/b"), "{listing}");
        assert!(listing.contains("ROUTE   loop  branches=2"), "{listing}");
        assert!(depot.listing().contains("DOOR    id=vault  opening="), "{}", depot.listing());
    }

    /// The depot after edits to its file, not walked on foot.
    fn depot(from: &str, to: &str) -> Result<Compiled, Vec<String>> {
        edited_assets(&[("depot.json", from, to)], |dir| {
            let mut c = load(dir, "maps")?;
            c.weapons = weapons();
            c.resolve(c.map("depot").unwrap())
        })
    }

    // Hit points and armor in the map JSON (#232).
    #[test]
    fn cargo_and_doors_state_their_durability() {
        const DOOR: &str = "\"reinforced\":true";
        const CRATE: &str = "\"size\":[140,140,140]";
        let of = |from: &str, to: &str| depot(from, to).unwrap().objects.iter().map(|o| o.durability.map(|d| (d.hp, d.armor))).collect::<Vec<_>>();
        assert_eq!(of("", ""), [Some((300, 3)), None, None, None], "door, static cargo, weapon and boost");
        for (fields, expected) in [
            ("\"breakable\":true", (100, 2)),
            ("\"breakable\":true,\"hp\":60,\"armor\":1", (60, 1)),
            ("\"breakable\":true,\"hp\":1000,\"armor\":0", (1000, 0)),
        ] {
            assert_eq!(of(CRATE, &format!("{CRATE},{fields}"))[1], Some(expected), "{fields}");
        }
        for (fields, expected) in [
            ("\"armor\":0", (300, 0)),
            ("\"armor\":3", (300, 3)),
            ("\"reinforced\":false", (300, 2)),
            ("\"hp\":200", (200, 2)),
            ("\"reinforced\":true,\"hp\":1", (1, 3)),
        ] {
            assert_eq!(of(DOOR, fields)[0], Some(expected), "{fields}");
        }
        let fails = |from: &str, to: &str, expected: &str| {
            let errors = depot(from, to).unwrap_err();
            assert!(errors.iter().any(|e| e.starts_with(&format!("maps/depot.json: {expected}"))), "expected `{expected}` in {errors:?}");
        };
        for (fields, expected) in [
            ("\"breakable\":true,\"hp\":0", "objects[1].hp: 0 is outside 1..=1000"),
            ("\"breakable\":true,\"hp\":1001", "objects[1].hp: 1001 is outside 1..=1000"),
            ("\"breakable\":true,\"hp\":\"60\"", "objects[1].hp: expected an integer"),
            ("\"breakable\":true,\"armor\":-1", "objects[1].armor: -1 is outside 0..=15"),
            ("\"breakable\":true,\"armor\":16", "objects[1].armor: 16 is outside 0..=15"),
            ("\"breakable\":1", "objects[1].breakable: expected true or false"),
            ("\"bevel\":1", "objects[1].bevel: 0 or 2 cm"),
            ("\"bevel\":3", "objects[1].bevel: 3 is outside 0..=2"),
            ("\"hp\":60", "objects[1].hp: only breakable cargo has it"),
            ("\"breakable\":false,\"armor\":1", "objects[1].armor: only breakable cargo has it"),
        ] {
            fails(CRATE, &format!("{CRATE},{fields}"), expected);
        }
        fails(DOOR, "\"reinforced\":true,\"armor\":3", "objects[0].armor: give `armor` or `reinforced`, not both");
        fails(DOOR, "\"reinforced\":false,\"armor\":3", "objects[0].armor: give `armor` or `reinforced`, not both");
        fails(DOOR, "\"armor\":16", "objects[0].armor: 16 is outside 0..=15");
        fails(DOOR, "\"hp\":0", "objects[0].hp: 0 is outside 1..=300");
        fails(DOOR, "\"hp\":301", "objects[0].hp: 301 is outside 1..=300");
        fails("\"id\":\"vault\"", "\"id\":\"vault\",\"breakable\":true", "objects[0].breakable: unknown field");
    }

    #[test]
    fn cargo_on_breakable_cargo_breaks_with_it() {
        const CRATE: &str = "\"size\":[140,140,140]}";
        let stack = |base: &str, fields: &str| {
            let to = format!("\"size\":[140,140,140]{base}}},\n    {{\"id\":\"top\",\"kind\":\"cargo\",\"room\":\"cargo\",{fields}}}");
            depot(CRATE, &to)
        };
        let breakable = ",\"breakable\":true";
        let on = |c: Compiled| c.objects[2].on;
        assert_eq!(on(stack(breakable, "\"at\":[320,0,140],\"size\":[100,100,100],\"breakable\":true").unwrap()), Some(1));
        assert_eq!(on(stack("", "\"at\":[320,0,140],\"size\":[100,100,100]").unwrap()), None, "on static cargo");
        assert_eq!(on(stack(breakable, "\"at\":[100,0,0],\"size\":[100,100,100]").unwrap()), None, "beside it");
        for fields in [
            "\"at\":[320,0,140],\"size\":[100,100,100]",
            "\"at\":[330,0,140],\"size\":[100,100,100],\"breakable\":true",
        ] {
            let errors = stack(breakable, fields).unwrap_err();
            assert_eq!(errors, ["maps/depot.json: objects[2].at: `top` stands on breakable `crate`: it must be breakable too and fit on its top"]);
        }
    }

    #[test]
    fn the_gantry_reuses_one_assembly_turned_in_a_second_place() {
        let gantry = compiled("gantry");
        let g = &gantry.graph;
        let room = |id: &str| g.rooms.iter().find(|r| r.id == id).unwrap();
        // The second instance is the first turned a quarter turn clockwise
        // and moved: the same rooms, platforms and connectors.
        for id in ["start", "up", "down", "end"] {
            let (a, b) = (room(&format!("a/{id}")), room(&format!("b/{id}")));
            let [x, y] = graph::rotate([a.origin[0], a.origin[1]], 3);
            assert_eq!(b.origin, [x + 600, y + 5400, a.origin[2]]);
            assert_eq!((b.turn, b.platform, b.size), (3, a.platform, [a.size[1], a.size[0], a.size[2]]));
        }
        assert_eq!(room("a/up").platform, Some(Platform { thickness: 20, railings: true }));
        let (a, b) = (&g.connectors[3..6], &g.connectors[6..9]);
        for (a, b) in a.iter().zip(b) {
            assert_eq!((b.kind, b.width, b.run, b.rise, b.thickness, b.railings), (a.kind, a.width, a.run, a.rise, a.thickness, a.railings));
            assert_eq!(b.dir, graph::rotate(a.dir, 3));
        }
        // Stairs up 400 cm, a catwalk preset, a ramp back down.
        let shape: Vec<_> = a.iter().map(|c| (c.kind, c.width, c.run, c.rise, c.thickness, c.railings)).collect();
        assert_eq!(
            shape,
            [(Kind::Stairs, 200, 1200, 400, WALL, true), (Kind::Bridge, 200, 1600, 0, 10, true), (Kind::Ramp, 200, 1200, -400, WALL, true)]
        );
        // The tunnel to the exit runs under the first catwalk with 100 cm
        // between its clear height and the catwalk's floor.
        let (tunnel, catwalk) = (&g.connectors[2], &g.connectors[4]);
        let (t, c) = (tunnel.volume(), catwalk.volume());
        assert_eq!(tunnel.kind, Kind::Corridor);
        assert!(t[0] < c[0] && c[3] < t[3] && c[1] < t[1] && t[4] < c[4], "{t:?} {c:?}");
        assert_eq!(c[2] - t[5], 100);
        // Only the tunnel reaches the exit; landings have no lamps.
        assert!(g.reachable(g.spawn, &[])[g.exit] && !g.reachable(g.spawn, &[2])[g.exit]);
        assert_eq!(g.budget, Budget { solids: 90, supports: 4, lights: 6, vertices: 4338 });
        assert!(gantry.listing().contains("BRIDGE  from=3.n  to=4.s  start=(0,1900,400)  dir=(0,1)\n        width=200  run=1600  deck=10  railings=true"));
    }

    #[test]
    fn repeated_assemblies_step_by_a_turned_offset_and_link() {
        let repeat = r#"{"id":"a","assembly":"gantry","at":[0,-6600,0],"repeat":{"count":2,"offset":[0,6600,0],"link":["end.n","start.s",{"op":"corridor","width":200}]}},"#;
        let edits = [
            ("gantry.json", r#"{"id":"a","assembly":"gantry","at":[0,0,0]},"#, repeat),
            ("gantry.json", r#""spawn":"a/start""#, r#""spawn":"a-0/start""#),
            ("gantry.json", r#"["a/end.e""#, r#"["a-1/end.e""#),
        ];
        let c = loaded(&edits).unwrap();
        let src = c.map("gantry").unwrap();
        let at = |id: &str| src.map.rooms.iter().find(|r| r.id == id).map(|r| r.at);
        assert_eq!((at("a-0/start"), at("a-1/start"), at("a/start")), (Some([0, -6600, 0]), Some([0, 0, 0]), None));
        let links: Vec<_> = src.map.connections.iter().filter(|e| e.from.starts_with("a-0")).map(|e| (e.from.as_str(), e.to.as_str())).collect();
        assert_eq!(links, [("a-0/start.n", "a-0/up.s"), ("a-0/up.n", "a-0/down.s"), ("a-0/down.n", "a-0/end.s"), ("a-0/end.n", "a-1/start.s")]);
        // Over a 96-solid budget the build refuses it; with room to spare
        // the copies connect.
        let errors = graph::compile_within(&c.templates, &src.map, graph::Budget { solids: 96, ..graph::Budget::CAPACITY }).unwrap_err();
        assert_eq!(errors[0].to_string(), "gantry: 129 solids exceed the capacity of 96");
        let g = graph::compile_within(&c.templates, &src.map, graph::Budget { solids: 200, ..graph::Budget::CAPACITY }).unwrap();
        let k = g.connectors.iter().find(|k| k.start == [0, -900, 0]).unwrap();
        assert_eq!((k.kind, k.run), (Kind::Corridor, 600));
        // A turned instance steps along its own turned axis.
        let turned = r#"{"id":"b","assembly":"gantry","at":[600,5400,0],"turn":3,"repeat":{"count":3,"offset":[0,6600,0]}}"#;
        let c = loaded(&[("gantry.json", r#"{"id":"b","assembly":"gantry","at":[600,5400,0],"turn":3}"#, turned)]).unwrap();
        let rooms = &c.map("gantry").unwrap().map.rooms;
        let starts: Vec<_> = rooms.iter().filter(|r| r.id.ends_with("/start") && r.id.starts_with('b')).map(|r| (r.id.as_str(), r.at)).collect();
        assert_eq!(starts, [("b-0/start", [600, 5400, 0]), ("b-1/start", [7200, 5400, 0]), ("b-2/start", [13800, 5400, 0])]);
        // Copies are bounded before any is made, and links name their source.
        let count = |n: &str| [("gantry.json", r#""at":[0,0,0]}"#, format!(r#""at":[0,0,0],"repeat":{{"count":{n},"offset":[0,6600,0]}}}}"#))];
        let count9 = count("9");
        let found = loaded(&[(count9[0].0, count9[0].1, count9[0].2.as_str())]).unwrap_err();
        assert_eq!(found, ["maps/gantry.json: assemblies[0].repeat.count: 9 copies of 4 rooms exceed 32 rooms"]);
        let count40 = count("40");
        let found = loaded(&[(count40[0].0, count40[0].1, count40[0].2.as_str())]).unwrap_err();
        assert_eq!(found, ["maps/gantry.json: assemblies[0].repeat.count: 40 is outside 1..=32"]);
        let broken = repeat.replace("end.n", "end.x");
        rejects(
            &[("gantry.json", edits[0].1, &broken), edits[1], edits[2]],
            "maps/gantry.json: assemblies[0].repeat.link[0]: unknown port `a-0/end.x`",
        );
    }

    #[test]
    fn catwalks_and_platforms_are_checked_presets() {
        let catwalk = r#"{"op":"catwalk","width":200}"#;
        rejects(&[("assemblies/gantry.json", catwalk, r#"{"op":"catwalk","width":300}"#)], "maps/assemblies/gantry.json: connections[1][2].width: a catwalk is at most 200 cm wide; use a bridge");
        rejects(&[("assemblies/gantry.json", catwalk, r#"{"op":"catwalk","width":200,"railings":false}"#)], "maps/assemblies/gantry.json: connections[1][2].railings: unknown field");
        rejects(
            &[("assemblies/gantry.json", catwalk, r#"{"op":"catwalk","width":200,"thickness":150}"#)],
            "maps/gantry.json: assemblies[0] → maps/assemblies/gantry.json: connections[1][2]: deck 150 cm thick is outside 5..=100 cm",
        );
        // A bridge of the same width is the general form of the preset.
        let maps = build(&[("assemblies/gantry.json", catwalk, r#"{"op":"bridge","width":200,"railings":true,"thickness":10}"#)]).unwrap();
        assert_eq!(maps[3], compiled("gantry"));
        rejects(&[("rooms/landing.json", r#""thickness":20"#, r#""thickness":200"#)], "maps/rooms/landing.json: platform.thickness: deck 200 cm thick is outside 5..=100 cm");
        rejects(&[("rooms/landing.json", r#""railings":true}"#, r#""railings":true,"rails":1}"#)], "maps/rooms/landing.json: platform.rails: unknown field");
        rejects(
            &[("rooms/landing.json", r#""n":{"face":"+Y","width":200,"height":300}"#, r#""n":{"face":"+Y","width":200,"height":280,"sill":20}"#)],
            "maps/rooms/landing.json: ports.n.sill: a platform's openings are at deck level",
        );
    }

    #[test]
    fn compilation_is_deterministic() {
        for id in ["freight", "depot", "overpass", "gantry", "crossing"] {
            let (a, b) = (compiled(id), compiled(id));
            assert_eq!(a, b);
            assert_eq!(a.graph.records(), b.graph.records());
            assert_eq!(a.records(), b.records());
            assert_eq!(a.decor_records(), b.decor_records());
            assert_eq!(a.parts, b.parts);
        }
        assert!(edited(&[]).is_empty());
    }

    #[test]
    fn a_template_edit_changes_every_map_that_uses_it() {
        // Only the hall template changes. Freight's cargo hall follows it; the
        // depot's variant sets its own size and keeps its records.
        let maps = build(&[("rooms/hall.json", "[1000,1200,600]", "[1000,1200,500]")]).unwrap();
        let cargo = |c: &Compiled| c.graph.rooms[1].size;
        assert_eq!((cargo(&maps[0]), cargo(&maps[1])), ([1000, 1200, 500], [1200, 1200, 600]));
        assert_ne!(maps[0].graph.records(), compiled("freight").graph.records());
        assert_eq!(maps[1].graph.records(), compiled("depot").graph.records());
        // A hall this long closes the gaps the corridors need.
        rejects(
            &[("rooms/hall.json", "[1000,1200,600]", "[1000,1800,600]")],
            "maps/freight.json: connections[0][2]: a corridor needs a level gap, found run 0",
        );
    }

    #[test]
    fn diagnose_versions_ids_and_fields() {
        rejects(&[("catalog.json", "\"version\":1", "\"version\":2")], "maps/catalog.json: version: unsupported version 2; this build reads version 1");
        rejects(&[("rooms/hall.json", "\"version\":1", "\"version\":0")], "maps/rooms/hall.json: version: unsupported version 0");
        rejects(&[("catalog.json", "\"default\":\"freight\"", "\"default\":\"vault\"")], "maps/catalog.json: default: `vault` is not listed in maps");
        rejects(&[("catalog.json", "\"maps\":[\"freight\",", "\"maps\":[\"freight\",\"freight\",")], "maps/catalog.json: maps[1]: duplicate ID `freight`");
        rejects(&[("catalog.json", "\"depot\",", "\"depot\",\"missing\",")], "maps/missing.json: cannot read");
        rejects(&[("rooms/hall.json", "\"id\":\"hall\"", "\"id\":\"halls\"")], "maps/rooms/hall.json: id: `halls` does not match the file name `hall`");
        rejects(&[("freight.json", "\"spawn\"", "\"spawns\":\"x\",\"spawn\"")], "maps/freight.json: spawns: unknown field");
        rejects(&[("rooms/junction.json", "\"face\":\"+Y\"", "\"face\":\"north\"")], "maps/rooms/junction.json: ports.n.face: `north` is not one of +X, +Y, -X, -Y");
        rejects(&[("rooms/junction.json", "\"height\":300}", "\"height\":300,\"depth\":5}")], "maps/rooms/junction.json: ports.n.depth: unknown field");
        rejects(&[("freight.json", "\"at\":[0,0,0]", "\"at\":[0,0]")], "maps/freight.json: rooms[0].at: expected [x, y, z]");
        rejects(&[("freight.json", "\"at\":[0,0,0]", "\"at\":[0,0,0],\"turn\":4")], "maps/freight.json: rooms[0].turn: 4 is outside 0..=3");
        rejects(&[("freight.json", "{\"op\":\"corridor\",\"width\":300}", "{\"op\":\"tunnel\"}")], "maps/freight.json: connections[0][2].op: unknown operator `tunnel`");
        rejects(&[("freight.json", "\"stepHeight\":20", "\"stepHeight\":\"20\"")], "maps/freight.json: connections[2][2].stepHeight: expected an integer, found a string");
        rejects(&[("freight.json", "\"rise\":-400", "\"rise\":-400.5")], "maps/freight.json: connections[4][2].rise: expected an integer, found a fraction");
        rejects(&[("freight.json", "{\"id\":\"a\",", "{\"id\":\"Bend A\",")], "maps/freight.json: rooms[2].id: `Bend A` is not an ID");
    }

    #[test]
    fn mutations_of_the_worked_example_name_their_source() {
        // #155: one step short of the 4 m climb, and a ramp that climbs.
        rejects(
            &[("freight.json", "\"steps\":20", "\"steps\":19")],
            "maps/freight.json: connections[2][2]: fork.w → a.e: expected +400 cm, got +380 from 19 steps of 20 cm",
        );
        rejects(
            &[("freight.json", "\"rise\":-400", "\"rise\":400")],
            "maps/freight.json: connections[4][2]: b.e → join.w: a ramp rising +400 cm from Z=400 ends at Z=800, but `join.w` is at Z=0",
        );
        rejects(
            &[("rooms/junction.json", "\"width\":300,\"height\":300}", "\"width\":300,\"height\":170}")],
            "maps/rooms/junction.json: ports.n.height: opening clearance 170 cm is below the 180 cm body height",
        );
        // Validation inputs: weapons, loadouts, routes and secrets.
        rejects(
            &[("depot.json", "\"weapon\":\"launcher\"", "\"weapon\":\"railgun\"")],
            "maps/depot.json: objects[2].weapon: unknown weapon `railgun` (modes: splitrail, longrail, launcher)",
        );
        rejects(&[("depot.json", "\"longrail\"]", "\"scope\"]")], "maps/depot.json: loadout[1]: unknown weapon `scope`");
        rejects(&[("freight.json", "[\"fork\",\"a\",\"b\"", "[\"fork\",\"a\",\"c\"")], "maps/freight.json: routes[0].branches[1][2]: unknown room `c`");
        rejects(
            &[("freight.json", "{\"id\":\"a\",", "{\"id\":\"a\",\"secret\":true,")],
            "maps/freight.json: routes[0].branches[1]: passes secret room `a`",
        );
        rejects(&[("freight.json", "{\"id\":\"a\",", "{\"id\":\"a\",\"secret\":1,")], "maps/freight.json: rooms[2].secret: expected true or false");
        rejects(&[("freight.json", "\"id\":\"loop\"", "\"id\":\"loop\",\"via\":1")], "maps/freight.json: routes[0].via: unknown field");
        // A pickup must stand inside its room, as other objects.
        rejects(
            &[("depot.json", "\"weapon\":\"launcher\",\"room\":\"service/b\",\"at\":[0,200,0]", "\"weapon\":\"launcher\",\"room\":\"service/b\",\"at\":[0,400,0]")],
            "maps/depot.json: objects[2].at: [0, 400, 0] is outside room `service/b`",
        );
        // The body on a health pickup or a boost needs a clear metre.
        let health = |at: &str| format!("\"objects\":[{{\"id\":\"health\",\"kind\":\"health\",\"room\":\"cargo\",\"at\":{at}}},");
        let rejected = |at: &str, expected: &str| rejects(&[("depot.json", "\"objects\":[", &health(at))], &format!("maps/depot.json: objects[0]{expected}"));
        rejected("[-560,0,0]", ".at: [-560, 0, 0] is outside room `cargo`");
        rejected("[0,520,0]", ".at: `health` blocks the doorway `n`: it needs 100 × 100 × 180 cm");
        rejected("[300,100,0]", ".at: `health` overlaps object `crate`: it needs 100 × 100 × 180 cm");
        rejected("[0,0]", ".at: expected [x, y, z] in centimetres");
        rejected("[0,0,0],\"hp\":50", ".hp: unknown field");
    }

    #[test]
    fn enemies_state_a_sound_recipe_and_stand_clear() {
        let c = catalog();
        let map = c.compile(c.map("level").unwrap()).unwrap();
        let o = map.objects.iter().find(|o| o.kind == ObjectKind::Enemy).unwrap();
        assert_eq!((o.id.as_str(), o.size, o.durability), ("terminal-crawler", [80, 140, 60], Some(Durability { hp: 45, armor: 1 })));
        let r = o.enemy.unwrap();
        assert_eq!((r.pulses, r.every, r.recover, r.forget), (3, 60, 180, 360), "times in ticks");
        assert_eq!((r.speed, r.reach, r.damage), (7., 8., 25));

        let recipe = |from: &str, to: &str, expected: &str| {
            let found = loaded(&[("../enemies/crawler.json", from, to)]).err().unwrap_or_default();
            assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
        };
        recipe("\"hp\":45", "\"hp\":0", "enemies/crawler.json: hp: ");
        recipe("\"hp\":45,", "", "enemies/crawler.json: hp: missing field");
        recipe("\"id\":\"crawler\"", "\"id\":\"runner\"", "enemies/crawler.json: id: ");
        recipe("\"recover\":1500", "\"recover\":1510", "enemies/crawler.json: recover: 1510 ms is not a multiple of 25 ms");
        recipe("\"reach\":800", "\"reach\":800,\"jump\":1", "enemies/crawler.json: attack.jump: unknown field");
        recipe("\"speed\":700", "\"speed\":7000", "enemies/crawler.json: attack.speed: ");
        recipe("[80,140,60]", "[80,1400,60]", "enemies/crawler.json: size: [80, 1400, 60] is outside 1..=300 cm");
        recipe("[0,70,45]", "[0,0,20]", "enemies/crawler.json: sensor.at: the sensor must stand partly out of the body, not inside it");
        recipe("[0,70,45]", "[0,90,45]", "enemies/crawler.json: sensor.at: the sensor must stand partly out of the body, not apart from it");

        let enemy = |at: &str| format!("\"objects\":[{{\"id\":\"foe\",\"kind\":\"enemy\",\"enemy\":\"crawler\",\"room\":\"cargo\",\"at\":{at}}},");
        let rejected = |at: &str, expected: &str| rejects(&[("depot.json", "\"objects\":[", &enemy(at))], &format!("maps/depot.json: objects[0]{expected}"));
        rejected("[-570,0,0]", ".at: [-570, 0, 0] is outside room `cargo`");
        rejected("[0,520,0]", ".at: `foe` blocks the doorway `n`: it needs 80 × 140 × 60 cm");
        rejected("[300,100,0]", ".at: `foe` overlaps object `crate`: it needs 80 × 140 × 60 cm");
        rejects(&[("depot.json", "\"objects\":[", &enemy("[0,0,0]").replace("\"crawler\"", "\"runner\""))], "maps/depot.json: objects[0].enemy: unknown enemy `runner` (assets/enemies: crawler)");
        assert_eq!(edited(&[("depot.json", "\"objects\":[", &enemy("[0,0,0]"))]), Vec::<String>::new());
    }

    #[test]
    fn diagnose_references_with_source_paths() {
        rejects(&[("freight.json", "\"template\":\"hall\"", "\"template\":\"crypt\"")], "maps/freight.json: rooms[1].template: unknown template `crypt`");
        rejects(&[("rooms/hall.json", "\"extends\":\"junction\"", "\"extends\":\"bend\"")], "maps/rooms/hall.json: extends: unknown template `bend`");
        rejects(&[("rooms/junction.json", "\"version\":1,", "\"version\":1,\"extends\":\"hall\",")], "maps/rooms/junction.json: extends: inheritance cycle junction → hall → junction");
        rejects(&[("freight.json", "[\"a.n\",\"b.s\"", "[\"a.x\",\"b.s\"")], "maps/freight.json: connections[3][0]: unknown port `a.x` (room `a` has n, s, e, w)");
        rejects(&[("freight.json", "\"spawn\":\"fork\"", "\"spawn\":\"lift\"")], "maps/freight.json: spawn: unknown room `lift`");
        rejects(&[("freight.json", "{\"id\":\"b\",", "{\"id\":\"a\",")], "maps/freight.json: rooms[3].id: duplicate room ID `a`");
        rejects(&[("rooms/junction.json", "\"width\":300,\"height\":300}", "\"width\":300,\"height\":500}")], "maps/rooms/junction.json: ports.n.height");
        // Errors inside an assembly name the instance and the assembly file.
        rejects(
            &[("assemblies/service.json", "[\"a.n\",\"b.s\"", "[\"a.n\",\"c.s\"")],
            "maps/depot.json: assemblies[0] → maps/assemblies/service.json: connections[0][1]: unknown room `service/c`",
        );
        rejects(&[("depot.json", "\"assembly\":\"service\"", "\"assembly\":\"tunnel\"")], "maps/depot.json: assemblies[0].assembly: unknown assembly `tunnel`");
        rejects(&[("depot.json", "\"port\":\"cargo.n\"", "\"port\":\"join.n\"")], "maps/depot.json: objects[0].port: `join.n` is sealed");
        rejects(&[("depot.json", "\"port\":\"cargo.n\"", "\"port\":\"cargo.x\"")], "maps/depot.json: objects[0].port: unknown port `cargo.x`");
        rejects(&[("depot.json", "\"at\":[300,0,0]", "\"at\":[600,0,0]")], "maps/depot.json: objects[1].at: [600, 0, 0] is outside room `cargo`");
        rejects(&[("depot.json", "\"kind\":\"cargo\"", "\"kind\":\"crate\"")], "maps/depot.json: objects[1].kind: unknown kind `crate`");
        // Volume errors point at both source locations.
        rejects(
            &[("freight.json", "\"template\":\"hall\",\"at\":[0,1200,0]", "\"template\":\"hall\",\"at\":[0,1200,0],\"size\":[3400,1200,600]")],
            "maps/freight.json: connections[3]: intersects maps/freight.json: rooms[1] with less than 20 cm",
        );
    }

    fn host(c: &Compiled, name: &str) -> usize {
        (0..c.hosts.len()).find(|&h| c.host_name(h) == name).unwrap_or_else(|| panic!("no host {name}"))
    }

    #[test]
    fn themes_place_details_and_lights_from_data() {
        let c = catalog();
        let ids = |v: Vec<&str>| v.join(" ");
        assert_eq!(ids(c.fixtures.iter().map(|f| f.id.as_str()).collect()), "strip flood pipe support panel service-sign rib beam wall-strip lamp pipe-run door-lamp spot buttress buttress-open hung-lamp cable-tray vent-5 vent-3 rack-pipes pipe-bracket pipe-collar sealed-door bay-rib");
        assert_eq!(ids(c.themes.iter().map(|t| t.id.as_str()).collect()), "maintenance cargo duct service-lamp echo-base echo-cargo echo-hall echo-service echo-junction echo-vault echo-corridor service-bay");
        let depot = compiled("depot");
        let (cargo, tunnel) = (host(&depot, "cargo"), host(&depot, "service/a.n>service/b.s"));
        assert_eq!(depot.themed, [(cargo, "cargo".into(), 11), (tunnel, "maintenance".into(), room_seed(7, "service/a.n>service/b.s"))]);
        // The cargo hall: two amber floods (the theme overrides the fixture's
        // colour), four solid supports against the walls, two panels.
        let in_host = |h: usize, f: &str| depot.placements.iter().filter(|p| p.host == h && p.fixture == f).collect::<Vec<_>>();
        assert_eq!(in_host(cargo, "flood").len(), 2);
        assert!(in_host(cargo, "support").iter().all(|p| p.solid));
        assert!(in_host(cargo, "panel").iter().all(|p| !p.solid));
        assert_eq!(in_host(cargo, "support").len(), 4);
        assert_eq!(in_host(cargo, "panel").len(), 2);
        let amber: Vec<_> = depot.lights.iter().filter(|l| l.host as usize == cargo).collect();
        assert!(amber.iter().all(|l| l.colour == lights::colour([255, 170, 80]) && l.shadow && l.radius == 900));
        // The issue's layout, anchored to the ceiling: strips every 4 m along
        // the tunnel, 10 cm under its 700 cm ceiling.
        let strips: Vec<[i32; 3]> = depot.lights.iter().filter(|l| l.host as usize == tunnel).map(|l| l.at).collect();
        assert_eq!(strips, [[-1800, 800, 690], [-1800, 1200, 690], [-1800, 1600, 690]]);
        // A room with its own lights loses the default lamp; the others keep it.
        let lamps = |c: &Compiled| c.parts.iter().filter(|p| p.size == [140, 70, 20]).count();
        assert_eq!((lamps(&depot), lamps(&compiled("freight"))), (4, 5));
        assert_eq!(depot.lights.len(), 2 + 3 + 4);
        // The budget counts the decorated parts with the runtime's expansion.
        let n = Count::of(&depot.parts);
        assert_eq!((depot.budget.solids, depot.budget.vertices, depot.budget.lights), (n.solids, n.vertices, 9));
        // Two solid boxes per support, three for the pipe and its collars.
        assert_eq!(depot.budget.solids, depot.graph.budget.solids + 4 * 2 + 3);
        // Records: header, levels, one level per host, 14 words per light.
        let r = depot.decor_records();
        assert_eq!(r[..4], [DECOR_VERSION, 2, 10, 9]);
        assert_eq!(r[4..6], [0, 400]);
        assert_eq!(r.len(), 4 + 2 + 10 + 9 * 14);
        // The undecorated maps keep their graph parts and budget.
        let freight = compiled("freight");
        assert_eq!((freight.parts.clone(), freight.budget), (freight.graph.parts(), freight.graph.budget));
    }

    /// Each themed host with its theme, in host order.
    fn themes_of(c: &Compiled) -> Vec<String> {
        c.themed.iter().map(|(h, theme, _)| format!("{}={}", c.host_name(*h), theme)).collect()
    }

    #[test]
    fn the_nearest_theme_wins() {
        let theme = |t: &str| format!("\"seed\":7, \"theme\":\"{t}\",");
        let of = |map: usize, edits: &[(&str, &str, &str)]| themes_of(&build(edits).unwrap_or_else(|e| panic!("{e:#?}"))[map]);
        let warm = "echo-cargo<echo-base";
        // The map's theme takes the rooms and corridors that name none, also
        // those of an assembly, and leaves the stairs and the ramp alone.
        let mut expected = [
            ("fork", warm), ("cargo", "cargo"), ("join", warm), ("service/a", warm), ("service/b", warm),
            ("fork.n>cargo.s", warm), ("cargo.n>join.s", warm), ("service/a.n>service/b.s", "maintenance"),
        ];
        let names = |e: &[(&str, &str)]| e.iter().map(|(h, t)| format!("{h}={t}")).collect::<Vec<_>>();
        let map = ("depot.json", "\"seed\":7,", theme("echo-cargo"));
        let map = (map.0, map.1, map.2.as_str());
        assert_eq!(of(1, &[map]), names(&expected));
        // The room's own theme over its template's, and that over the map's.
        let bay = "\"template\":\"bay\",\"at\":[0,1200,0],\"seed\":11,\"theme\":\"cargo\"";
        assert_eq!(of(1, &[map, ("depot.json", bay, "\"template\":\"service-hall\",\"at\":[0,1200,0],\"theme\":\"cargo\"")]), names(&expected));
        expected[1].1 = "maintenance";
        assert_eq!(of(1, &[map, ("depot.json", bay, "\"template\":\"service-hall\",\"at\":[0,1200,0]")]), names(&expected));
        // Platforms have no walls or ceiling to dress.
        let gantry = ("gantry.json", "\"exit\":\"l\",", "\"exit\":\"l\", \"theme\":\"duct\",");
        let lamp = ("themes/duct.json", ",\n    {\"op\":\"prefab\",\"id\":\"pipe\",\"anchor\":[1,0,1],\"at\":[-30,0,-60]}", "");
        assert_eq!(of(3, &[gantry, lamp]), names(&["r", "l", "a/start", "a/end", "b/start", "b/end", "r.w>l.e"].map(|h| (h, "duct"))));
        rejects(&[("depot.json", "\"seed\":7,", &theme("echo"))], "maps/depot.json: theme: unknown theme `echo`");
        rejects(&[("depot.json", "\"seed\":7,", "\"seed\":7, \"theme\":3,")], "maps/depot.json: theme: ");
    }

    #[test]
    fn the_terminal_is_dressed_throughout() {
        let c = compiled("level");
        let (cargo, service, junction) = ("echo-cargo<echo-base", "echo-service<echo-base", "echo-junction<echo-base");
        // The level's default theme stays out of the rooms that have their own.
        let themes = themes_of(&c);
        assert_eq!(themes[..2], ["start/corridor=echo-corridor", "start/service-bay=service-bay"]);
        assert_eq!(themes[2..5], ["passage-a", "passage-b", "first-bay"].map(|h| format!("start/{h}=service-lamp")));
        let inside = |h: &str| h.split('>').map(|h| format!("terminal/{h}")).collect::<Vec<_>>().join(">");
        assert_eq!(themes[5..], [
            ("fork", junction), ("cargo", "echo-hall<echo-cargo<echo-base"), ("join", junction), ("vault", "echo-vault<echo-cargo<echo-base"),
            ("a", service), ("node", service), ("store", service), ("b", service),
            ("fork.n>cargo.s", cargo), ("cargo.n>join.s", cargo), ("a.n>node.s", service), ("node.n>b.s", service),
        ].map(|(h, t)| format!("{}={t}", inside(h))));
        let count = |h: &str, f: &str| c.placements.iter().filter(|p| c.host_name(p.host) == inside(h) && p.fixture == f).count();
        assert_eq!(["flood", "rib", "beam", "wall-strip", "pipe-run"].map(|f| count("cargo", f)), [2, 6, 3, 12, 2]);
        let colours = |h: &str| c.lights.iter().filter(|l| c.host_name(l.host as usize) == inside(h)).map(|l| l.colour).collect::<Vec<_>>();
        let (cyan, orange) = (lights::colour([9, 124, 126]), lights::colour([180, 31, 11]));
        assert_eq!(colours("cargo"), [cyan, orange]);
        // The lamp, then the lamps over the doorways west, north and south.
        for h in ["fork", "join"] {
            assert_eq!(colours(h), [cyan, lights::colour([12, 72, 180]), orange, orange], "{h}");
        }
        assert_eq!(colours("vault"), [orange, cyan]);
        assert!(["a", "node", "store", "b", "a.n>node.s", "node.n>b.s"].iter().all(|h| colours(h) == [lights::colour([8, 84, 150])]));
        // What a phone shades in any one room.
        for h in 0..c.hosts.len() {
            let reach = || c.lights.iter().filter(move |l| l.cover >> h & 1 != 0);
            assert!(reach().count() <= lights::HOST_LIGHTS && reach().filter(|l| l.shadow).count() <= lights::HOST_SHADOWS, "{}", c.host_name(h));
        }
        // Only the ribs, against the walls, join the collision.
        assert!(c.placements.iter().filter(|p| c.host_name(p.host).starts_with("terminal")).all(|p| p.solid == (p.fixture == "rib")));
    }

    #[test]
    fn two_themes_on_one_hall_keep_its_connectivity() {
        // The issue's service hall and a warm cargo variant with the same
        // structure, in place of the depot's themed bay.
        let room = "{\"id\":\"cargo\",\"template\":\"bay\",\"at\":[0,1200,0],\"seed\":11,\"theme\":\"cargo\"}";
        let with = |template: &str, seed: &str| {
            let r = format!("{{\"id\":\"cargo\",\"template\":\"{template}\",\"at\":[0,1200,0]{seed}}}");
            build(&[("depot.json", room, &r)]).unwrap().remove(1)
        };
        let (service, cargo) = (with("service-hall", ""), with("cargo-hall", ""));
        // Only the template index differs: the same rooms, openings and connectors.
        let depot = compiled("depot");
        for c in [&service, &cargo] {
            let volumes = |c: &Compiled| c.graph.rooms.iter().map(|r| r.volume()).collect::<Vec<_>>();
            assert_eq!((volumes(c), &c.graph.openings, &c.graph.connectors), (volumes(&depot), &depot.graph.openings, &depot.graph.connectors));
        }
        let h = host(&service, "cargo");
        // cargo-hall inherits size and seed and overrides the theme.
        assert_eq!((service.seeds[h], cargo.seeds[h]), (42, 42));
        let themes = |c: &Compiled| c.themed.iter().filter(|t| t.0 == h).map(|t| t.1.clone()).collect::<Vec<_>>();
        assert_eq!((themes(&service), themes(&cargo)), (vec!["maintenance".to_string()], vec!["cargo".to_string()]));
        let colours = |c: &Compiled| c.lights.iter().filter(|l| l.host as usize == h).map(|l| l.colour).collect::<Vec<_>>();
        assert_eq!(colours(&service), [lights::colour([100, 180, 255]); 3]);
        assert_eq!(colours(&cargo), [lights::colour([255, 170, 80]); 2]);
        // Both routes still connect fork and join with either theme.
        for c in [&service, &cargo] {
            assert!(c.graph.reachable(c.graph.spawn, &[2, 3])[c.graph.exit]);
            assert!(c.graph.reachable(c.graph.spawn, &[0, 1])[c.graph.exit]);
        }
        // The same seed rebuilds the same placements; another seed moves only
        // the scattered panels.
        assert_eq!(with("cargo-hall", "").placements, cargo.placements);
        let other = with("cargo-hall", ",\"seed\":5");
        let moved: Vec<_> = other.placements.iter().zip(&cargo.placements).filter(|(a, b)| a != b).map(|(a, _)| a.fixture.as_str()).collect();
        assert!(!moved.is_empty() && moved.iter().all(|f| *f == "panel"), "{moved:?}");
    }

    #[test]
    fn placements_turn_and_move_with_their_host() {
        let c = catalog();
        turns_with_its_host(&c, c.map("crossing").unwrap());
        let (c, src) = dressed(FRAMES);
        turns_with_its_host(&c, &src);
    }

    fn turns_with_its_host(c: &Catalog, src: &MapSource) {
        let base = c.compile(src).unwrap();
        for turn in 0..4 {
            let offset = [700, -300, 100];
            let mut moved = src.clone();
            moved.map = graph::transformed(&src.map, turn, offset);
            let m = c.compile(&moved).unwrap();
            let place = |p: [i32; 3]| {
                let [x, y] = graph::rotate([p[0], p[1]], turn);
                [x + offset[0], y + offset[1], p[2] + offset[2]]
            };
            assert_eq!(m.placements.len(), base.placements.len());
            for (a, b) in base.placements.iter().zip(&m.placements) {
                assert_eq!((&a.fixture, a.solid), (&b.fixture, b.solid));
                for (ba, bb) in a.boxes.iter().zip(&b.boxes) {
                    let (p, q) = (place([ba[0], ba[1], ba[2]]), place([ba[3], ba[4], ba[5]]));
                    let expect = [p[0].min(q[0]), p[1].min(q[1]), p[2], p[0].max(q[0]), p[1].max(q[1]), q[2]];
                    assert_eq!(*bb, expect, "turn {turn}: {}", a.fixture);
                }
            }
            for (a, b) in base.lights.iter().zip(&m.lights) {
                assert_eq!((place(a.at), a.cover), (b.at, b.cover));
            }
        }
    }

    /// The theme of #219: rib and beam frames with strips between them.
    const FRAMES: &str = r#"[
        {"op":"fill","along":"sides","every":400,"skip":"blocked","item":{"op":"prefab","id":"rib"}},
        {"op":"fill","along":"ceiling","every":400,"skip":"blocked","item":{"op":"prefab","id":"beam","at":[0,0,-40]}},
        {"op":"fill","along":"walls","between":"rib","item":{"op":"prefab","id":"wall-strip","at":[0,0,112]}}
    ]"#;

    /// Pipes 60 cm off a wall, 12 cm in radius, as #221 plans them.
    const RUN: &str = r#"{"version":1,"id":"run","boxes":[{"at":[60,0,252],"size":[24,"span",24],"material":"pipe"}]}"#;

    /// The example of #218: two round pipes in front of a bevelled plate.
    const PAIR: &str = r#"{"version":1,"id":"pipe-pair",
        "boxes":[{"at":[0,0,0],"size":[30,14,90],"material":"trim","bevel":2}],
        "pipes":[{"at":[0,0,20],"radius":12,"length":360,"material":"pipe"},{"at":[0,0,65],"radius":14,"length":360,"material":"pipe"}]}"#;

    /// A solid box with no underside, then three copies of a box that is not drawn.
    const RACK: &str = r#"{"version":1,"id":"rack","boxes":[
        {"at":[0,0,0],"size":[100,20,30],"material":"trim","solid":true,"rest":true,"hide":["bottom"]},
        {"at":[0,0,300],"size":[4,4,10],"material":"none","tile":true,"repeat":{"count":3,"offset":[10,50,0]}}]}"#;

    /// Every part a fixture can have, all of them solid.
    const PARTS: &str = r#"{"version":1,"id":"parts","solid":true,
        "boxes":[
            {"at":[30,0,0],"size":[20,"span",20],"material":"strip"},
            {"at":[30,0,30],"size":[20,40,20],"material":"wall","bevel":2},
            {"at":[30,0,60],"size":[20,40,20],"material":"trim","bevel":4}],
        "pipes":[{"at":[30,0,140],"radius":10,"length":"span","material":"pipe"},{"at":[30,4,180],"radius":6,"length":{"span":-20},"material":"trim","caps":true}]}"#;

    /// The terminal assembly as a map of its own, at its own origin.
    fn terminal(c: &Catalog) -> MapSource {
        let text = std::fs::read_to_string(assets().join("assemblies/terminal.json")).unwrap();
        let head = r#""id":"terminal","spawn":"fork","exit":"vault","seed":156,
            "routes":[{"id":"terminal","branches":[["fork","cargo","join"],["fork","a","node","b","join"]]}],"#;
        let v = parse(&text.replacen("\"id\":\"terminal\",", head, 1)).unwrap();
        let mut e = Errors::default();
        let src = map("assets/maps/assemblies/terminal.json", &v, "terminal", &c.assemblies, &mut e);
        assert!(e.0.is_empty(), "{:#?}", e.0);
        src.unwrap()
    }

    /// The catalog with a theme `test` of these items, and the terminal with
    /// that theme on every room and corridor.
    pub(crate) fn dressed(items: &str) -> (Catalog, MapSource) {
        let mut c = catalog();
        let mut e = Errors::default();
        for (id, text) in [("run", RUN), ("pipe-pair", PAIR), ("parts", PARTS), ("rack", RACK)] {
            c.fixtures.push(fixture(&format!("{id}.json"), &parse(text).unwrap(), id, &mut e).unwrap());
        }
        let v = parse(&format!("{{\"version\":1,\"id\":\"test\",\"items\":{items}}}")).unwrap();
        let t = theme("test.json", &v, "test", &c.fixtures, &mut e).and_then(|t| resolve_theme(&t, &[], &[], &c.fixtures, &mut e));
        assert!(e.0.is_empty(), "{:#?}", e.0);
        c.themes.push(t.unwrap());
        let mut src = terminal(&c);
        src.themes.iter_mut().for_each(|t| *t = Some("test".into()));
        for (t, edge) in src.connection_themes.iter_mut().zip(&src.map.connections) {
            *t = matches!(edge.op, Op::Corridor { .. }).then(|| "test".into());
        }
        (c, src)
    }

    /// The same map with the theme left on one room.
    pub(crate) fn only(mut src: MapSource, room: &str) -> MapSource {
        src.theme = None;
        src.connection_themes.iter_mut().for_each(|t| *t = None);
        for (t, r) in src.themes.iter_mut().zip(&src.map.rooms) {
            *t = t.take().filter(|_| r.id == room);
        }
        src
    }

    /// The stretches of a wall that a fixture's copies take, in order and
    /// from the wall's centre. `wall` is the index of the bound it lies on:
    /// 0 west, 1 south, 3 east, 4 north.
    fn along(c: &Compiled, h: usize, fixture: &str, wall: usize) -> Vec<[i32; 2]> {
        let (v, y) = (c.hosts[h].volume, 1 - wall % 3);
        let mid = (v[y] + v[y + 3]) / 2;
        let mut out: Vec<[i32; 2]> = c
            .placements
            .iter()
            // A strip on another wall may end at this one: it reaches further out.
            .filter(|p| p.host == h && p.fixture == fixture && p.boxes[0][wall] == v[wall] && p.boxes.iter().all(|b| b[wall % 3 + 3] - b[wall % 3] <= BAND))
            .map(|p| [p.boxes.iter().map(|b| b[y]).min().unwrap() - mid, p.boxes.iter().map(|b| b[y + 3]).max().unwrap() - mid])
            .collect();
        out.sort();
        out
    }

    #[test]
    fn a_fill_fits_every_room_size() {
        let (c, src) = dressed(FRAMES);
        let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
        let ribs = |h: &str, wall| along(&m, host(&m, h), "rib", wall).iter().map(|r| (r[0] + r[1]) / 2).collect::<Vec<_>>();
        let strips = |h: &str, wall| along(&m, host(&m, h), "wall-strip", wall).iter().map(|r| r[1] - r[0]).collect::<Vec<_>>();
        let (west, south, east, north) = (0, 1, 3, 4);
        for wall in [west, east] {
            assert_eq!((ribs("cargo", wall), strips("cargo", wall)), (vec![-400, 0, 400], vec![160, 320, 320, 160]));
            // A 600 cm corridor keeps 100 cm clear at each end.
            assert_eq!((ribs("a.n>node.s", wall), strips("a.n>node.s", wall)), (vec![0], vec![160, 160]));
        }
        for wall in [south, north] {
            assert_eq!((ribs("cargo", wall), strips("cargo", wall)), (vec![], vec![344, 344]));
        }
        assert_eq!((ribs("fork", east), strips("fork", east)), (vec![-200, 200], vec![60, 320, 60]));
        // The 10 cm gaps beside the doorway stay empty.
        assert_eq!((ribs("fork", west), strips("fork", west)), (vec![-200, 200], vec![60, 60]));
        assert_eq!((ribs("store", east), strips("store", east)), (vec![], vec![100, 100]));
        // The hall's 21 details, with beams that span between the ribs.
        let hall = host(&m, "cargo");
        assert_eq!(m.placements.iter().filter(|p| p.host == hall).count(), 21);
        let beams: Vec<_> = m.placements.iter().filter(|p| p.host == hall && p.fixture == "beam").map(|p| p.boxes[0]).collect();
        assert_eq!(beams.iter().map(|b| (b[1] + b[4]) / 2 - 1500).collect::<Vec<_>>(), [-400, 0, 400]);
        assert!(beams.iter().all(|b| b[3] - b[0] == 908 && b[5] == 600));
    }

    #[test]
    fn filled_frames_line_up_and_leave_doorways_clear() {
        let (c, src) = dressed(FRAMES);
        // Compiling also walks every dressed room and both routes.
        let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
        let grid = |h: &str| match h {
            "cargo" => vec![-400, 0, 400],
            "store" | "fork.n>cargo.s" | "cargo.n>join.s" | "a.n>node.s" | "node.n>b.s" => vec![0],
            _ => vec![-200, 200],
        };
        let mut framed = 0;
        for &(h, _, _) in &m.themed {
            let name = m.host_name(h);
            let v = m.hosts[h].volume;
            let mid = (v[1] + v[4]) / 2;
            let y = |b: &[i32; 6]| (b[1] + b[4]) / 2 - mid;
            let of = |f: &str| m.placements.iter().filter(|p| p.host == h && p.fixture == f).map(|p| p.boxes[0]).collect::<Vec<_>>();
            let (ribs, beams) = (of("rib"), of("beam"));
            assert!(ribs.iter().chain(&beams).all(|b| grid(&name).contains(&y(b))), "{name}");
            // Where a rib meets a beam, it reaches the ceiling and the
            // beam ends at its inner face.
            for r in &ribs {
                assert_eq!((r[2], r[5]), (v[2], v[5]), "{name}");
                for b in beams.iter().filter(|b| y(b) == y(r)) {
                    assert!(r[3] == b[0] || r[0] == b[3], "{name}: {r:?} {b:?}");
                    framed += 1;
                }
            }
            for p in m.placements.iter().filter(|p| p.host == h) {
                for k in &c.frame(&m.graph, &m.objects, h).keep {
                    assert!(!p.boxes.iter().any(|b| overlaps(&k.space, b)), "{name}: {} {}", p.fixture, k.why);
                }
            }
        }
        assert_eq!(m.themed.len(), 12);
        assert!(framed > 20, "{framed}");
        // Nothing disappears silently.
        let listing = m.listing();
        for line in [
            "SKIPPED store  test.json: items[0]: `rib` at [200, 0, 0] blocks the doorway `e`",
            "SKIPPED fork  test.json: items[2]: `wall-strip` at [-300, -155, 112] has 10 cm, under 20 cm",
        ] {
            assert!(listing.contains(line), "`{line}` not in {listing}");
        }
    }

    #[test]
    fn a_fill_without_spacing_covers_each_free_stretch() {
        let pipes = r#"[{"op":"fill","along":"sides","item":{"op":"prefab","id":"run"}}]"#;
        let (c, src) = dressed(pipes);
        let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
        let runs = |h: &str| {
            let h = host(&m, h);
            let v = m.hosts[h].volume;
            let mut out: Vec<_> = m.placements.iter().filter(|p| p.host == h).map(|p| p.boxes[0]).map(|b| [b[0] - v[0], b[1] - v[1], b[4] - v[1]]).collect();
            out.sort();
            out
        };
        // The west doorway of the fork cuts the run in two.
        assert_eq!(runs("fork"), [[48, 0, 150], [48, 450, 600], [528, 0, 600]]);
        // The node is so narrow that its end doorways' clear space reaches
        // the pipes, so they stop 100 cm short.
        assert_eq!(runs("node"), [[48, 100, 200], [48, 400, 500], [328, 100, 500]]);
        assert_eq!(runs("cargo"), [[48, 0, 1200], [928, 0, 1200]]);
        // Ends stop short of the corner by the pipe's reach.
        let (c, src) = dressed(&pipes.replace("sides", "walls"));
        let src = only(src, "vault");
        let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
        let north = m.placements.last().unwrap().boxes[0];
        assert_eq!(north[3] - north[0], 800 - 2 * 72);
        assert_eq!(stretches([0, 100], &[[40, 60], [50, 70], [-10, 5], [90, 200]]), [[5, 40], [70, 90]]);
        assert_eq!(stretches([0, 100], &[[-10, 200]]), [[0; 2]; 0]);
    }

    /// The terminal with a theme of these items in its cargo hall, which is a
    /// vault of the starting corridor's size (#222).
    fn vaulted(items: &str) -> (Catalog, MapSource) {
        let (c, src) = dressed(items);
        let mut src = only(src, "cargo");
        src.map.rooms.iter_mut().find(|r| r.id == "cargo").unwrap().template = "vault-hall".into();
        (c, src)
    }

    #[test]
    fn decoration_ends_at_a_vaults_arch() {
        // Ribs stand on the deck's edge and reach up to the arch at their
        // inner face, 46 cm in: 320 + 300 × sqrt(1 - (454 / 600)²).
        let items = r#"[
            {"op":"light","fixture":"flood","anchor":[0,0,1],"at":[0,0,-20]},
            {"op":"fill","along":"sides","every":400,"item":{"op":"prefab","id":"rib"}},
            {"op":"fill","along":"ends","every":360,"skip":"blocked","item":{"op":"prefab","id":"rib"}},
            {"op":"fill","along":"ceiling","every":400,"skip":"blocked","item":{"op":"prefab","id":"beam","at":[0,0,-40]}}]"#;
        let (c, src) = vaulted(items);
        for turn in 0..4 {
            let mut src = src.clone();
            src.map = graph::transformed(&src.map, turn, [700, -1300, 200]);
            let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
            let r = &m.graph.rooms[host(&m, "cargo")];
            let k = turn as usize % 2;
            let tops = |side: bool| -> Vec<(i32, i32)> {
                let mut out: Vec<_> = m.placements.iter().filter(|p| p.fixture == "rib").filter_map(|p| {
                    let b = p.boxes[0];
                    let x = (b[k] - r.origin[k]).max(r.origin[k] - b[k + 3]).max(0);
                    (side == (b[k + 3] - b[k] == 46)).then_some((x, b[5] - r.origin[2]))
                }).collect();
                out.sort();
                out
            };
            assert_eq!(tops(true), [(454, 516); 6], "turn {turn}");
            // On the end walls, beside the doorways: 60 cm wide, 360 cm off the centre.
            assert_eq!(tops(false), [(330, 570); 4], "turn {turn}");
            // The beams' ends disappear in the arch.
            let beams: Vec<_> = m.placements.iter().filter(|p| p.fixture == "beam").collect();
            assert!(beams.len() >= 2 && beams.iter().all(|p| p.boxes[0][k + 3] - p.boxes[0][k] == 908 && p.boxes[0][5] == r.origin[2] + 620));
            // Lights take the room as its box, flared walls included.
            let v = m.hosts[host(&m, "cargo")].volume;
            assert_eq!((v[k + 3] - v[k], v[4 - k] - v[1 - k], v[5] - v[2]), (1200, 1200, 620));
        }
        let fails = |items: &str, expected: &str| {
            let (c, src) = vaulted(items);
            let found: Vec<_> = c.compile(&src).unwrap_err().iter().map(|d| d.to_string()).collect();
            assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
        };
        // The box's own corners are above the arch.
        fails(r#"[{"op":"prefab","id":"panel","anchor":[1,0,-1],"at":[-5,0,440]}]"#,
            "test.json: items[0]: `panel` at [495, 0, 440] passes the arch: it reaches 500 cm where the arch is 493 cm high, 490 cm from the centre line in room `cargo`");
        fails(r#"[{"op":"prefab","id":"panel","at":[0,0,570]}]"#, "leaves the clear volume");
        // The same panel fits lower down.
        let (c, src) = vaulted(r#"[{"op":"prefab","id":"panel","anchor":[1,0,-1],"at":[-5,0,420]}]"#);
        c.compile(&src).unwrap();
        // 500 cm short of the peak is above the arch out there.
        let (mut c, src) = vaulted(r#"[{"op":"prefab","id":"panel","anchor":[1,0,-1],"at":[-5,0,0]}]"#);
        c.fixtures.iter_mut().find(|f| f.id == "panel").unwrap().boxes[0].size[2] = Extent::Span(-500);
        let found = c.compile(&src).unwrap_err()[0].message.clone();
        assert!(found.starts_with("`panel` at [495, 0, 0] has no Z span left for boxes[0]: the arch is 493 cm high there"), "{found}");
    }

    #[test]
    fn cargo_stays_under_a_vaults_arch() {
        let place = |x: i32, height: i32| {
            let c = catalog();
            let mut src = c.map("freight").unwrap().clone();
            src.map.rooms[1].template = "vault-hall".into();
            src.add_object("tower", ObjectDef::Cargo { room: "cargo".into(), at: [x, 0, 0], size: [100, 100, height], breakable: None, bevel: false });
            c.resolve(&src).map(|_| ()).map_err(|e| e[0].message.clone())
        };
        assert_eq!([place(450, 485), place(-450, 485), place(0, 618)], [Ok(()), Ok(()), Ok(())]);
        for (x, height) in [(450, 487), (-450, 487), (0, 620)] {
            assert_eq!(place(x, height), Err(format!("[{x}, 0, 0] is outside room `cargo`")));
        }
    }

    #[test]
    fn diagnose_shells() {
        let hall = |from: &str, to: &str, expected: &str| rejects(&[("rooms/vault-hall.json", from, to)], &format!("maps/rooms/vault-hall.json: {expected}"));
        hall("\"spring\":320", "\"spring\":620", "shell.spring: the arch starts at 620 cm, not below its 620 cm peak");
        hall("\"spring\":320,", "", "shell.spring: missing");
        hall("\"flare\":100", "\"flare\":-1", "shell.flare: -1 is outside 0..=30000");
        hall("\"vault\"", "\"dome\"", "shell.profile: unknown profile `dome` (vault)");
        hall("\"strip\":true", "\"strip\":true,\"beams\":3", "shell.beams: unknown field");
        let ribs = |ribs: &str, expected: &str| hall("\"strip\":true", &format!("\"strip\":true,\"ribs\":{{{ribs}}}"), &format!("shell.ribs{expected}"));
        ribs("\"first\":-400,\"count\":2,\"every\":800,\"width\":61,\"depth\":35", ".width: must be even");
        ribs("\"first\":-400,\"count\":3,\"every\":800,\"width\":60,\"depth\":35", ": ribs centred at -400 to 1200 cm do not fit a 1200 cm long room");
        ribs("\"first\":-400,\"count\":3,\"every\":50,\"width\":60,\"depth\":35", ".every: 50 cm apart, but each rib is 60 cm wide");
        ribs("\"first\":0,\"count\":1,\"width\":60,\"depth\":135", ".depth: 135 cm deep ribs stand over the deck: at most the 100 cm flare");
        hall("\"ports\"", "\"platform\":{},\n  \"ports\"", "shell: a platform has no walls to shape");
        // The hall's ports, on all four faces: the curved ones cannot connect.
        let sides = ("rooms/hall.json", "\"size\"", "\"shell\":{\"profile\":\"vault\",\"spring\":320,\"flare\":100},\"size\"");
        let east = ("freight.json", "\"cargo.s\"", "\"cargo.e\"");
        rejects(&[sides, east], "maps/freight.json: connections[0][1]: `cargo.e` is in a curved side of the vault: only its two ends, +Y and -Y, can have connected ports");
    }

    #[test]
    fn diagnose_fills_and_spans() {
        let fails = |items: &str, expected: &str| {
            let (c, src) = dressed(items);
            let found: Vec<_> = c.compile(&src).unwrap_err().iter().map(|d| d.to_string()).collect();
            assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
        };
        let fill = |rest: &str, item: &str| format!("[{{\"op\":\"fill\",{rest},\"item\":{{\"op\":\"prefab\",{item}}}}}]");
        let hall = "in room `cargo` (assets/maps/assemblies/terminal.json: rooms[1].theme)";
        fails(&fill("\"along\":\"walls\",\"between\":\"rib\"", "\"id\":\"wall-strip\""), &format!("test.json: items[0]: no earlier fill places `rib` along the walls {hall}"));
        // Ribs on the sides leave no gaps on the ceiling.
        let ceiling = FRAMES.replace("\"along\":\"walls\"", "\"along\":\"ceiling\"");
        fails(&ceiling, &format!("test.json: items[2]: no earlier fill places `rib` along the ceiling {hall}"));
        // Spans with nothing to define them: X on a wall, Y between evenly
        // spaced copies, and Y outside a fill.
        fails(&fill("\"along\":\"sides\",\"every\":400", "\"id\":\"beam\""), &format!("test.json: items[0].item: `beam`: nothing defines the X span of boxes[0] {hall}"));
        fails(&fill("\"along\":\"sides\",\"every\":400", "\"id\":\"wall-strip\""), "`wall-strip`: nothing defines the Y span of boxes[0]");
        fails("[{\"op\":\"prefab\",\"id\":\"wall-strip\",\"at\":[0,0,0]}]", &format!("test.json: items[0]: `wall-strip`: nothing defines the Y span of boxes[0] {hall}"));
        fails(&fill("\"along\":\"sides\",\"every\":70", "\"id\":\"rib\""), &format!("test.json: items[0]: `rib` is 80 cm long: `every` 70 is less {hall}"));
        // Without `skip` a blocked copy is an error, as for any other item.
        fails(&fill("\"along\":\"sides\",\"every\":400", "\"id\":\"rib\""), "test.json: items[0].item: `rib` at [200, 0, 0] blocks the doorway `e` in room `store`");
        fails(&fill("\"along\":\"ends\"", "\"id\":\"wall-strip\""), "test.json: items[0]: a corridor has no end walls: use `sides` or `walls` in corridor `fork.n` → `cargo.s`");
        fails(&fill("\"along\":\"sides\",\"every\":20", "\"id\":\"service-sign\",\"at\":[5,0,0]"), "`service-sign` is 120 cm long");
        fails(&fill("\"along\":\"sides\"", "\"id\":\"service-sign\",\"at\":[5,0,0]"), "test.json: items[0]: `service-sign` at [195, 150, 0] is 120 cm long, in 100 cm in room `store`");
        // `skip` never hides a mistake in the theme itself.
        fails(&fill("\"along\":\"sides\",\"every\":400,\"skip\":\"blocked\"", "\"id\":\"rib\",\"at\":[-10,0,0]"), "leaves the clear volume");
        fails(&fill("\"along\":\"ceiling\",\"every\":20", "\"id\":\"panel\",\"turn\":1,\"at\":[0,0,-60]"), "is one too many: a theme places at most 48 details in a host");
        // Other items count together with what a fill placed: 30 panels under
        // the hall's ceiling leave room for 18 of these 30.
        let mixed = r#"[{"op":"fill","along":"ceiling","every":40,"item":{"op":"prefab","id":"panel","turn":1,"at":[0,0,-60]}},
            {"op":"repeat","count":30,"offset":[20,0,0],"item":{"op":"prefab","id":"panel","at":[-290,0,200]}}]"#;
        fails(mixed, &format!("test.json: items[1].item: `panel` at [70, 0, 200] is one too many: a theme places at most 48 details in a host {hall}"));
        // A span that its own offset uses up.
        rejects(&[("assemblies/terminal.json", "\"width\":300,\"theme\":\"echo-service\"", "\"width\":300,\"theme\":\"duct\""), ("fixtures/wall-strip.json", "\"span\"", "{\"span\":-400}"), ("themes/duct.json", "{\"op\":\"prefab\"", "{\"op\":\"fill\",\"along\":\"sides\",\"item\":{\"op\":\"prefab\",\"id\":\"wall-strip\"}},\n    {\"op\":\"prefab\"")],
            "maps/themes/duct.json: items[1].item: `wall-strip`: the Y span of boxes[0] is 0 cm, 400-400 in corridor `terminal/a.n` → `terminal/node.s` (maps/level.json: assemblies[1] → maps/assemblies/terminal.json: connections[4][2].theme)");

        // Mistakes in the sources, found before any host is known.
        let duct = |to: &str, expected: &str| rejects(&[("themes/duct.json", "{\"op\":\"prefab\",\"id\":\"pipe\",\"anchor\":[1,0,1],\"at\":[-30,0,-60]}", to)], &format!("maps/themes/duct.json: items[1]{expected}"));
        duct("{\"op\":\"fill\",\"along\":\"floor\",\"item\":{\"op\":\"prefab\",\"id\":\"rib\"}}", ".along: unknown surface `floor`");
        duct("{\"op\":\"fill\",\"along\":\"sides\",\"every\":400,\"between\":\"rib\",\"item\":{\"op\":\"prefab\",\"id\":\"rib\"}}", ".between: use `every` or `between`, not both");
        duct("{\"op\":\"fill\",\"along\":\"sides\",\"skip\":true,\"item\":{\"op\":\"prefab\",\"id\":\"rib\"}}", ".skip: expected \"blocked\"");
        duct("{\"op\":\"fill\",\"along\":\"sides\",\"item\":{\"op\":\"prefab\",\"id\":\"rib\",\"at\":[0,10,0]}}", ".item.at: the fill sets the position along the surface");
        duct("{\"op\":\"fill\",\"along\":\"sides\",\"item\":{\"op\":\"prefab\",\"id\":\"rib\",\"anchor\":[0,0,1]}}", ".item.anchor: a fill places its item on the surface");
        duct("{\"op\":\"fill\",\"along\":\"sides\",\"item\":{\"op\":\"repeat\",\"count\":2,\"offset\":[0,0,100],\"item\":{\"op\":\"prefab\",\"id\":\"rib\",\"at\":[0,0,0]}}}", ".item: a fill copies one `light` or `prefab`");
        duct("{\"op\":\"repeat\",\"count\":2,\"offset\":[0,0,100],\"item\":{\"op\":\"fill\",\"along\":\"sides\",\"item\":{\"op\":\"prefab\",\"id\":\"rib\"}}}", ".item.op: `fill` stands on its own");
        rejects(&[("fixtures/wall-strip.json", "\"span\"", "{\"span\":-41}")], "maps/fixtures/wall-strip.json: boxes[0].size: [6, span-41, 12]: positive, with even X and Y extents");
        rejects(&[("fixtures/wall-strip.json", "\"span\"", "\"full\"")], "maps/fixtures/wall-strip.json: boxes[0].size[1]: expected centimetres, \"span\" or {\"span\":n}");
    }

    #[test]
    fn fixtures_have_round_pipes_and_bevels() {
        let (c, src) = dressed(r#"[{"op":"prefab","id":"pipe-pair","at":[0,0,210]}]"#);
        let src = only(src, "cargo");
        let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
        let details = &m.parts[m.graph.parts().len()..];
        let n = Count::of(details);
        assert_eq!((details.len(), n.vertices, n.solids), (3, 60 + 60 + 84, 0));
        // The pipes run along Y around their centres.
        let p = &m.placements[0];
        assert_eq!(p.boxes[1..], [[-12, 1320, 218, 12, 1680, 242], [-14, 1320, 261, 14, 1680, 289]]);
        // A pipe takes the length of the stretch it fills.
        let (c, src) = dressed(r#"[{"op":"fill","along":"sides","item":{"op":"prefab","id":"parts"}}]"#);
        let m = c.compile(&only(src, "cargo")).unwrap_or_else(|e| panic!("{e:#?}"));
        let p = &m.placements[0];
        assert_eq!(p.boxes.iter().map(|b| b[4] - b[1]).collect::<Vec<_>>(), [1200, 40, 40, 1200, 1180]);
    }

    /// Copies, faces, solidity and placement past the deck, as the starting
    /// corridor uses them (#234).
    #[test]
    fn a_fixture_box_repeats_hides_faces_and_has_its_own_collision() {
        let (mut c, src) = vaulted(r#"[{"op":"prefab","id":"rack","anchor":[1,0,-1],"at":[50,0,0],"turn":2}]"#);
        let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
        let parts = &m.parts[m.parts.len() - 2..];
        assert_eq!((parts[0].mat, parts[0].flags, parts[0].arg), ([2, -1, 2], FIT | SOLID, [0; 4]), "only a baked room has contacts");
        // The step turns with the fixture.
        assert_eq!((parts[1].mat, parts[1].flags, parts[1].arg), ([-1; 3], 0, [2, -10, -50, 0]));
        let n = Count::of(parts);
        assert_eq!((n.vertices, n.solids), (30, 1));
        // The copies are checked like the box itself.
        c.fixtures.iter_mut().find(|f| f.id == "rack").unwrap().boxes[1].step = [0, 400, 0];
        assert!(c.compile(&src).unwrap_err()[0].message.contains("leaves the clear volume"));
        let panel = |to: &str, expected: &str| rejects(&[("fixtures/panel.json", "\"material\":\"wall\"}]", &format!("\"material\":\"wall\",{to}}}]"))], &format!("maps/fixtures/panel.json: {expected}"));
        panel("\"hide\":[\"back\"]", "boxes[0].hide[0]: unknown face `back`: sides, bottom, top");
        panel("\"repeat\":{\"count\":1,\"offset\":[0,0,1]}", "boxes[0].repeat.count: 1 is outside 2..=100");
        panel("\"repeat\":{\"count\":2}", "boxes[0].repeat.offset: missing");
    }

    #[test]
    fn a_lift_joins_two_rooms_and_never_blocks_the_way() {
        let lift = |c: &Catalog, op: Op| {
            let mut src = c.map("breach").unwrap().clone();
            let k = src.map.connections.iter().position(|e| e.from.ends_with("passage-a.n")).unwrap();
            src.map.connections[k].op = op;
            src
        };
        let c = catalog();
        let m = c.compile(&lift(&c, Op::Lift)).unwrap_or_else(|e| panic!("{e:#?}"));
        let k = m.graph.connectors.iter().rposition(|k| k.kind == Kind::Lift).unwrap();
        let slab = m.graph.lift(k, 5);
        let corners = [slab.point([0; 3]), slab.point(slab.size.map(i32::from))];
        assert_eq!(bounds(corners[0], corners[1]), [-150, 2340, 0, 150, 2360, 370]);
        assert_eq!((slab.mat, slab.target), ([6; 3], 5));
        assert!(m.listing().contains("LIFT    from="));
        // Its frame is centred on the shared plane, and leaves the doorway open.
        let frame: Vec<_> = m.parts.iter().filter(|p| p.kind == BOX && p.at[1] < 2350 && p.at[1] + p.size[1] > 2350 && p.flags & SOLID != 0).collect();
        assert_eq!(frame.len(), 4, "two walls and two jambs");
        assert!(frame.iter().all(|p| 2 * p.at[1] + p.size[1] == 4700 && (p.at[0] >= 150 || p.at[0] + p.size[0] <= -150)));
        // No door object fits there as well.
        let mut src = lift(&c, Op::Lift);
        let port = src.map.connections.iter().rfind(|e| e.op == Op::Lift).unwrap().from.clone();
        src.add_object("second", ObjectDef::Door { port: port.clone(), durability: super::super::entity::DOOR });
        assert_eq!(c.resolve(&src).unwrap_err()[0].message, format!("`{port}` already has a lift"));
        rejects(&[("assemblies/start.json", "\"kind\":\"lift\"", "\"kind\":\"hatch\"")], "unknown door `hatch`: lift. A door that breaks is an object");
    }

    #[test]
    fn a_lintel_can_differ_from_the_wall_beside_it() {
        let bay = ("rooms/first-bay.json", "\"size\"", "\"ports\":{\"n\":{\"face\":\"+Y\",\"width\":300,\"height\":370},\"s\":{\"face\":\"-Y\",\"width\":300,\"height\":370,\"wall\":\"wall\",\"lintel\":\"trim\"}},\"size\"");
        let mut maps = edited_assets(&[bay], |p| load(p, "maps")).unwrap();
        maps.weapons = weapons();
        let m = maps.resolve(maps.map("breach").unwrap()).unwrap_or_else(|e| panic!("{e:#?}"));
        // Panels beside the doorway, and one box of trim over it.
        let r = m.graph.rooms.iter().find(|r| r.id.ends_with("first-bay")).unwrap();
        let south = r.volume()[1];
        let over: Vec<_> = m.parts.iter().filter(|p| p.kind == BOX && p.at[2] == 370 && p.at[1] as i32 <= south && (p.at[1] + p.size[1]) as i32 >= south && p.size[0] == 300 && p.mat == [2, 2, -1]).collect();
        assert!(!over.is_empty(), "no lintel at {south}");
        rejects(&[("rooms/first-bay.json", bay.1, &bay.2.replace(",\"lintel\":\"trim\"", ""))], "a shared doorway needs one lintel, found `trim` and `wall`");
    }

    #[test]
    fn diagnose_pipes_and_bevels() {
        let panel = |to: &str, expected: &str| rejects(&[("fixtures/panel.json", "\"material\":\"wall\"}]", to)], &format!("maps/fixtures/panel.json: {expected}"));
        panel("\"material\":\"steel\"}]", "boxes[0].material: unknown material `steel`: trim, lamp, wall, strip, pipe, alarm, none");
        panel("\"material\":\"wall\",\"bevel\":3}]", "boxes[0].bevel: 3: 0, 2 or 4 cm");
        panel("\"material\":\"wall\",\"bevel\":6}]", "boxes[0].bevel: 6 is outside 0..=4");
        let pipe = |to: &str, expected: &str| panel(&format!("\"material\":\"wall\"}}],\"pipes\":[{to}]"), expected);
        pipe("", "pipes: list 1–8 pipes");
        pipe("{\"at\":[0,0,9],\"radius\":0,\"length\":10,\"material\":\"pipe\"}", "pipes[0].radius: 0 is outside 1..=100");
        pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":0,\"material\":\"pipe\"}", "pipes[0].length: 0: positive and even");
        pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":{\"span\":-3},\"material\":\"pipe\"}", "pipes[0].length: -3: positive and even");
        pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":\"all\",\"material\":\"pipe\"}", "pipes[0].length: expected centimetres, \"span\" or {\"span\":n}");
        pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":10,\"material\":\"copper\"}", "pipes[0].material: unknown material `copper`");
        pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":10,\"material\":\"lamp\"}", "pipes[0].material: a `lamp` glows underneath");
        pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":10,\"material\":\"pipe\",\"caps\":1}", "pipes[0].caps: ");
        pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":10,\"material\":\"pipe\",\"bevel\":2}", "pipes[0].bevel: unknown field");
        rejects(&[("fixtures/strip.json", "\"boxes\":[{\"at\":[0,0,0],\"size\":[30,180,10],\"material\":\"lamp\"}]", "\"pipes\":[{\"at\":[0,0,9],\"radius\":5,\"length\":10,\"material\":\"strip\"}]")],
            "maps/fixtures/strip.json: light: a light needs a box for its diffuser");
        let fails = |items: &str, expected: &str| {
            let (c, src) = dressed(items);
            let found: Vec<_> = c.compile(&src).unwrap_err().iter().map(|d| d.to_string()).collect();
            assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
        };
        // The plate is 30 cm wide and the pipes reach 180 cm either way.
        fails("[{\"op\":\"prefab\",\"id\":\"pipe-pair\",\"at\":[0,250,210]}]", "test.json: items[0]: `pipe-pair` at [0, 250, 210] leaves the clear volume in room `vault`");
        fails("[{\"op\":\"prefab\",\"id\":\"parts\",\"at\":[0,0,0]}]", "test.json: items[0]: `parts`: nothing defines the Y span of boxes[0]");
    }

    /// The shipped catalog with these theme files in place of its own, or
    /// the errors. A file is named after its ID.
    fn with_themes(themes: &[(&str, &str)]) -> Result<Catalog, Vec<String>> {
        let (mut c, mut e) = (catalog(), Errors::default());
        let ids: Vec<_> = themes.iter().map(|t| t.0.to_string()).collect();
        let sources: Vec<_> = themes
            .iter()
            .filter_map(|(id, rest)| {
                let v = parse(&format!("{{\"version\":1,\"id\":\"{id}\",{rest}}}")).unwrap();
                theme(&format!("{id}.json"), &v, id, &c.fixtures, &mut e)
            })
            .collect();
        c.themes = sources.iter().filter_map(|t| resolve_theme(t, &sources, &ids, &c.fixtures, &mut e)).collect();
        if e.0.is_empty() { Ok(c) } else { Err(e.0.iter().map(|d| d.to_string()).collect()) }
    }

    /// The terminal with one theme, on its cargo hall alone.
    fn hall_with(c: &Catalog, theme: &str) -> Result<Compiled, Vec<Diagnostic>> {
        let mut src = terminal(c);
        src.themes.iter_mut().for_each(|t| *t = Some(theme.into()));
        c.compile(&only(src, "cargo"))
    }

    // The example of #220.
    const BASE: (&str, &str) = ("base", r#""key":[9,124,126],"accent":[180,31,11],"items":[
        {"name":"lamp","op":"light","fixture":"flood","anchor":[0,0,1],"at":[0,0,-20],"rgb":"key"},
        {"name":"sign","op":"prefab","id":"service-sign","anchor":[-1,0,-1],"at":[20,0,230]}]"#);
    const SERVICE: (&str, &str) = ("service", r#""extends":"base","accent":[20,60,200],"items":[
        {"name":"lamp","op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,0,-10],"rgb":"accent"},
        {"op":"prefab","id":"pipe","anchor":[1,0,1],"at":[-30,0,-60]}]"#);

    #[test]
    fn a_theme_extends_another_and_recolours_it() {
        let written = ("written", r#""items":[
            {"op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,0,-10],"rgb":[20,60,200]},
            {"op":"prefab","id":"service-sign","anchor":[-1,0,-1],"at":[20,0,230]},
            {"op":"prefab","id":"pipe","anchor":[1,0,1],"at":[-30,0,-60]}]"#);
        // Only the colours change, and an inherited item goes.
        let recoloured = ("recoloured", r#""extends":"service","accent":[1,2,3],"items":[{"name":"sign","op":"none"}]"#);
        let tinted = ("tinted", r#""extends":"base","key":[4,5,6]"#);
        // Order in the catalog does not matter.
        let c = with_themes(&[recoloured, tinted, SERVICE, BASE, written]).unwrap_or_else(|e| panic!("{e:#?}"));
        let service = hall_with(&c, "service").unwrap();
        assert_eq!(service.placements.iter().map(|p| (p.fixture.as_str(), p.source.as_str())).collect::<Vec<_>>(), [
            ("strip", "service.json: items[0]"),
            ("service-sign", "base.json: items[1]"),
            ("pipe", "service.json: items[1]"),
        ]);
        let written = hall_with(&c, "written").unwrap();
        assert_eq!((&service.parts, &service.lights, service.decor_records()), (&written.parts, &written.lights, written.decor_records()));
        assert!(service.listing().contains("THEME   cargo  theme=service<base  seed="));
        let look = |theme: &str| {
            let m = hall_with(&c, theme).unwrap();
            let l = m.lights.iter().find(|l| m.host_name(l.host as usize) == "cargo").unwrap();
            (m.placements.iter().map(|p| p.fixture.clone()).collect::<Vec<_>>().join(" "), l.colour)
        };
        assert_eq!(look("base"), ("flood service-sign".into(), lights::colour([9, 124, 126])));
        assert_eq!(look("tinted"), ("flood service-sign".into(), lights::colour([4, 5, 6])));
        assert_eq!(look("recoloured"), ("strip pipe".into(), lights::colour([1, 2, 3])));
    }

    #[test]
    fn diagnose_theme_inheritance() {
        let fails = |themes: &[(&str, &str)], expected: &[&str]| assert_eq!(with_themes(themes).err().unwrap_or_default(), expected);
        let sign = r#"{"op":"prefab","id":"service-sign","anchor":[-1,0,-1],"at":[20,0,230]}"#;
        let named = |name: &str| sign.replace("{\"op\"", &format!("{{\"name\":\"{name}\",\"op\""));
        fails(&[("a", r#""extends":"b""#), ("b", r#""extends":"a""#), ("c", r#""extends":"a""#)], &[
            "a.json: extends: inheritance cycle a → b → a",
            "b.json: extends: inheritance cycle b → a → b",
        ]);
        fails(&[("a", r#""extends":"bass""#), ("b", r#""extends":"a""#)], &["a.json: extends: unknown theme `bass`"]);
        fails(&[BASE, ("a", r#""extends":"base","items":[{"name":"lamps","op":"none"}]"#)], &["a.json: items[0].name: `lamps` matches no inherited item"]);
        fails(&[("a", r#""items":[{"op":"none"}]"#)], &["a.json: items[0].name: `none` removes an inherited item by its name"]);
        fails(&[("a", &format!("\"items\":[{},{}]", named("x"), named("x")))], &["a.json: items[1].name: duplicate name `x`"]);
        fails(&[("a", r#""items":[{"op":"light","fixture":"flood","at":[0,0,300],"rgb":"accent"}]"#)], &["a.json: items[0].rgb: neither theme `a` nor one it extends defines `accent`"]);
        fails(&[("a", r#""items":[{"op":"light","fixture":"flood","at":[0,0,300],"rgb":"red"}]"#)], &["a.json: items[0].rgb: unknown colour `red`: key, accent or [red, green, blue]"]);
        fails(&[("a", &format!("\"items\":[{{\"op\":\"repeat\",\"count\":2,\"offset\":[0,0,0],\"item\":{}}}]", named("x")))], &["a.json: items[0].item.name: unknown field"]);
        fails(&[("a", r#""items":[]"#)], &["a.json: items: list 1–16 items"]);
        fails(&[BASE, ("a", r#""extends":"base","items":[{"name":"lamp","op":"none"},{"name":"sign","op":"none"}]"#)], &["a.json: items: 0 items with the inherited ones; 1–16 fit"]);
        // Limits count what is inherited.
        let many = format!("\"extends\":\"base\",\"items\":[{}]", vec![sign; 15].join(","));
        fails(&[BASE, ("a", &many)], &["a.json: items: 17 items with the inherited ones; 1–16 fit"]);
        let repeat = |n: i32| format!("{{\"op\":\"repeat\",\"count\":{n},\"offset\":[0,0,1],\"item\":{sign}}}");
        fails(&[("a", &format!("\"items\":[{}]", repeat(30))), ("b", &format!("\"extends\":\"a\",\"items\":[{}]", repeat(19)))], &["b.json: items: expands to 49 details; at most 48"]);
        // A fixture may leave its colour to the theme as well.
        rejects(&[("fixtures/strip.json", "\"rgb\":[100,180,255]", "\"rgb\":\"key\"")], "maps/themes/maintenance.json: items[0].item.fixture: neither theme `maintenance` nor one it extends defines `key`");
        assert!(build(&[("fixtures/strip.json", "\"rgb\":[100,180,255]", "\"rgb\":\"key\""), ("themes/maintenance.json", "\"items\"", "\"key\":[1,2,3],\"items\""), ("themes/duct.json", "\"items\"", "\"key\":[1,2,3],\"items\"")]).is_ok());
        // An inherited item that does not fit is the base's, in the host it was used in.
        let far = (BASE.0, BASE.1.replace("[20,0,230]", "[0,0,230]"));
        let c = with_themes(&[(far.0, &far.1), SERVICE]).unwrap();
        let e = hall_with(&c, "service").unwrap_err();
        assert_eq!(e[0].to_string(), "base.json: items[1]: `service-sign` at [-500, 0, 230] leaves the clear volume in room `cargo` (assets/maps/assemblies/terminal.json: rooms[1].theme)");
    }

    #[test]
    fn stacked_corridors_do_not_share_light() {
        let c = compiled("crossing");
        let (low, high) = (host(&c, "w.e>e.w"), host(&c, "s.n>n.s"));
        assert_eq!((c.hosts[low].level, c.hosts[high].level), (0, 1));
        // Each corridor's lights are within reach of the other through its
        // floor or ceiling, and reach only their own corridor.
        for (i, l) in c.lights.iter().enumerate() {
            let other = match l.host as usize {
                h if h == low => high,
                h if h == high => low,
                _ => continue,
            };
            assert_eq!(c.blocked(i), [other], "light {i}");
            assert_eq!(l.cover, 1 << l.host);
        }
        // Probes under the crossing take amber light and none of the blue
        // strips 5.7 m above; those above take blue and no amber.
        let mut seen = [false; 2];
        lights::bake(&c.hosts, &c.lights, c.levels.len(), |level, _, _, h, p, rgb| {
            if p[0].abs() <= 150 && p[1].abs() <= 150 {
                assert_eq!(h, [low, high][level]);
                let ratio = rgb[2] / rgb[0];
                assert!(if level == 0 { ratio < 0.4 } else { ratio > 1.5 }, "level {level}: {rgb:?}");
                seen[level] = true;
            }
        });
        assert_eq!(seen, [true, true]);
        // Without the coverage mask the floods 2.4 m below would light the
        // upper corridor's floor through the slab.
        let amber: Vec<_> = c.lights.iter().filter(|l| l.host as usize == low).copied().collect();
        let mut leaky = amber.clone();
        leaky.iter_mut().for_each(|l| l.cover = !0);
        let probe = [0, 0, 400 + lights::PROBE_HEIGHT];
        assert!(lights::direct(&leaky, high, probe)[0] > 0.5);
        assert_eq!(lights::direct(&amber, high, probe), [0.; 3]);
        // The phone limits hold everywhere.
        for h in 0..c.hosts.len() {
            let reach: Vec<_> = c.lights.iter().filter(|l| l.cover >> h & 1 != 0).collect();
            assert!(reach.len() <= HOST_LIGHTS && reach.iter().filter(|l| l.shadow).count() <= HOST_SHADOWS);
        }
        assert!(c.listing().contains("LEVEL   1  z=400"));
    }

    // The whole level as data (#234).
    #[test]
    fn the_level_joins_the_first_rooms_to_the_terminal() {
        let c = compiled("level");
        let names = |i: std::ops::Range<usize>| i.map(|h| c.host_name(h)).collect::<Vec<_>>();
        assert_eq!(names(0..6), ["start/corridor", "start/service-bay", "start/passage-a", "start/passage-b", "start/first-bay", "terminal/fork"]);
        assert_eq!((c.graph.rooms.len(), c.graph.loops()), (13, 1));
        assert_eq!((c.start, c.baked), ([0, -1000, 0], Some(0)));
        // Four joins cut each wall once, in steel; the service bay keeps
        // panels beside its doorway and puts steel over it.
        let frames = |mat: [i8; 3], height: i16| c.parts.iter().filter(|p| p.kind == crate::rooms::structure::WALL && p.arg[1] == 300 && p.arg[3] == height && p.mat == mat).count();
        assert_eq!((frames([2, 2, -1], 390), frames([1, 2, -1], 500)), (7, 1));
        assert!(c.parts.iter().any(|p| (p.at, p.size, p.mat) == ([-150, 2080, 370], [300, 20, 110], [2, 2, -1])) || c.parts.iter().any(|p| p.mat == [2, 2, -1] && p.size == [300, 20, 110]));
        // The passage's side walls end at the doorway's plane, inside the
        // bay's wall, so nothing stands in the wider room.
        assert!(c.parts.iter().any(|p| (p.at, p.size, p.turn) == ([170, 2350, -20], [250, 20, 500], 1)));
        // Only the lamps up to the first bay break, and those rooms take no
        // probes; the doorway into the fork does.
        assert_eq!(c.breakable, [&[true; 8][..], &[false; 20]].concat());
        assert!(c.hosts[..5].iter().all(|h| h.level == lights::NO_LEVEL));
        assert!(c.hosts[5..c.graph.rooms.len()].iter().all(|h| h.level < 2));
        assert_eq!(c.levels, [0, 400]);
        let listing = c.listing();
        assert_eq!(listing.matches("  breakable=1").count(), 8, "{listing}");
        assert!(listing.contains("ROUTE   terminal  branches=2"), "{listing}");
        // The bay door opens with High Power; then every room is in reach.
        // The lift never closes the way.
        assert!(listing.contains("opened=bay-door"), "{listing}");
        assert_eq!(c.validation.states[0].rooms.iter().filter(|r| **r).count(), 4);
        // The same first rooms, closed by a door only the launcher pierces.
        let b = compiled("breach");
        assert_eq!(b.hosts[..5], c.hosts[..5]);
        assert_eq!(b.objects[0].durability, Some(Durability { hp: 300, armor: 3 }));
        assert!(b.levels.is_empty());
    }

    /// The issue's own check: the bay moves 50 cm north with everything in it,
    /// from JSON alone.
    #[test]
    fn moving_the_service_bay_moves_its_mesh_collision_lamp_and_lift() {
        // The corridor is 50 cm longer and the first passage as much shorter.
        let moved = edited_assets(
            &[
                ("assemblies/start.json", "\"at\":[0,10,0]", "\"at\":[0,35,0],\"size\":[1000,2470,620]"),
                ("assemblies/start.json", "\"at\":[0,1660,0]", "\"at\":[0,1710,0]"),
                ("assemblies/start.json", "\"at\":[0,2225,0]", "\"at\":[0,2250,0],\"size\":[300,200,460]"),
            ],
            |p| {
                let mut c = load(p, "maps")?;
                c.weapons = weapons();
                // On foot as well: still walkable both ways.
                c.compile(c.map("level").unwrap())
            },
        )
        .unwrap();
        let c = compiled("level");
        let lift = |c: &Compiled| {
            let k = c.graph.connectors.iter().position(|k| k.kind == Kind::Lift).unwrap();
            c.graph.lift(k, 0)
        };
        let shift = |mut p: Part| {
            p.at[1] += 50;
            p
        };
        assert_eq!(lift(&moved), shift(lift(&c)));
        // Every record in the bay, from the bulkhead to the far doorway.
        let bay = |c: &Compiled, from: i32| {
            let inside = |p: &&Part| (0..2).all(|k| (from..=from + 925).contains(&(if k == 0 { p.at[1] as i32 } else { p.point(p.size.map(i32::from))[1] })));
            c.parts.iter().filter(inside).copied().collect::<Vec<_>>()
        };
        let (was, now) = (bay(&c, 1185), bay(&moved, 1235));
        let solids = was.iter().filter(|p| p.flags & SOLID != 0).count();
        assert!(was.len() >= 15 && solids >= 10, "{} records, {solids} solid", was.len());
        assert_eq!(now.iter().map(|p| (p.at, p.size)).collect::<Vec<_>>(), was.iter().map(|p| (shift(*p).at, p.size)).collect::<Vec<_>>());
        assert_eq!(moved.lights[4], Light { at: [0, 1750, 438], ..c.lights[4] });
        for (a, b) in moved.objects.iter().zip(&c.objects).filter(|(a, _)| a.id.starts_with("start-service")) {
            assert_eq!(a.at, [b.at[0], b.at[1] + 50, b.at[2]], "{}", a.id);
        }
    }

    #[test]
    fn diagnose_the_fields_of_the_first_rooms() {
        let passage = |from: &'static str, to: &'static str, expected: &str| rejects(&[("rooms/passage.json", from, to)], expected);
        passage("\"wall\":\"trim\"", "\"wall\":\"glass\"", "maps/rooms/passage.json: ports.n.wall: ");
        passage(",\"wall\":\"trim\"", "", "a shared doorway needs one wall, found `wall` and `trim`");
        passage("\"probes\":false", "\"probes\":0", "maps/rooms/passage.json: probes: expected true or false");
        rejects(&[("fixtures/lamp.json", "\"breakable\":true", "\"breakable\":1")], "maps/fixtures/lamp.json: light.breakable: expected true or false");
        rejects(&[("fixtures/panel.json", "\"boxes\"", "\"breakable\":true,\"boxes\"")], "maps/fixtures/panel.json: breakable: unknown field");
    }

    // The five lights the page had before they became a recipe (#227).
    #[test]
    fn the_first_five_lights_are_the_ones_shipped_before() {
        let c = compiled("level");
        let start = &c.lights[..5];
        let expected: [([i32; 3], [f32; 3], u16, u8); 5] = [
            ([-300, 400, 438], [0.03375, 0.4875, 0.495], 100, 0),
            ([300, 400, 438], [0.705, 0.12, 0.045], 75, 0),
            ([-300, -400, 438], [0.1575, 0.345, 0.405], 100, 0),
            ([300, -400, 438], [0.01875, 0.36, 0.3075], 55, 0),
            ([0, 1700, 438], [0.045, 0.3975, 0.435], 100, 1),
        ];
        assert_eq!(start.iter().map(|l| (l.at, l.tint(), l.intensity, l.host)).collect::<Vec<_>>(), expected);
        assert!(start.iter().all(|l| l.radius == 1200 && l.shadow));
        assert_eq!(start.iter().map(|l| l.flicker).collect::<Vec<_>>(), [false, false, false, true, false]);
        // Both colour forms give the float their author would write.
        for c in 0..=255 {
            assert_eq!(Light { colour: lights::colour([c; 3]), ..start[0] }.tint(), [c as f32 / 255.; 3]);
        }
        assert_eq!((written(start[0].colour), written(lights::colour([80, 255, 120]))), ("tint=(0.03375,0.4875,0.495)".into(), "rgb=(80,255,120)".into()));
    }

    #[test]
    fn a_tint_recolours_one_light() {
        let c = loaded(&[("themes/echo-corridor.json", "[0.705,0.12,0.045]", "[1,0,0.00125]")]).unwrap();
        let (ours, shipped) = (c.resolve(c.map("level").unwrap()).unwrap().lights, compiled("level").lights);
        assert_eq!(ours[1].colour, [40800, 0, 51]);
        assert_eq!(Light { colour: shipped[1].colour, ..ours[1] }, shipped[1]);
        assert!((0..ours.len()).all(|i| i == 1 || ours[i] == shipped[i]));
        // Fixtures take tints too, and a theme's `rgb` still replaces them.
        let strip = [("fixtures/strip.json", "\"rgb\":[100,180,255]", "\"tint\":[0.5,0.25,0.00125]")];
        let maps = build(&strip).unwrap();
        let depot = maps.iter().find(|m| m.graph.id == "depot").unwrap();
        assert!(depot.lights.iter().any(|l| l.colour == [20400, 10200, 51]));
        assert!(depot.listing().contains("  tint=(0.5,0.25,0.00125)  "));
    }

    #[test]
    fn diagnose_tints_and_the_baked_room() {
        let fails = |from: &str, to: &str, expected: &str| rejects(&[("themes/echo-corridor.json", from, to)], &format!("maps/themes/echo-corridor.json: {expected}"));
        fails("0.705", "0.7051", "items[3].tint[0]: 0.7051 is not a multiple of 0.00125");
        fails("0.705", "0.7050001", "items[3].tint[0]: 0.7050001 is not a multiple of 0.00125");
        fails("0.705", "1.00125", "items[3].tint[0]: 1.00125 is outside 0..=1");
        fails("0.705", "-0.5", "items[3].tint[0]: -0.5 is outside 0..=1");
        fails("0.705", "\"red\"", "items[3].tint[0]: expected a number, found a string");
        fails("[0.705,0.12,0.045]", "[0.705,0.12]", "items[3].tint: expected linear [red, green, blue] in 0–1");
        fails("\"tint\":[0.1575", "\"rgb\":[1,2,3],\"tint\":[0.1575", "items[4]: give `rgb` or `tint`, not both");
        rejects(&[("fixtures/strip.json", "\"radius\":700", "\"radius\":700,\"flicker\":true")], "maps/fixtures/strip.json: light.flicker: unknown field");
        rejects(&[("fixtures/strip.json", "\"rgb\"", "\"tint\":[0,0,1],\"rgb\"")], "maps/fixtures/strip.json: light: give `rgb` or `tint`, not both");
        // A failing tube needs the bounce light that follows its power.
        rejects(&[("themes/service-bay.json", "\"tint\"", "\"flicker\":true,\"tint\"")], "only a baked room's lights can flicker, not one in room `start/service-bay`");
        let corridor = |from: &str, to: &str, expected: &str| rejects(&[("rooms/start-corridor.json", from, to)], &format!("baked room `start/corridor` {expected}"));
        corridor("\"probes\":false,", "", "needs `\"probes\":false`");
        rejects(&[("rooms/service-bay.json", "\"probes\":false", "\"probes\":false,\"baked\":true")], "baked room `start/service-bay` is one too many: a map has one, and `start/corridor` is baked too");
        rejects(&[("rooms/service-bay.json", "\"probes\":false", "\"probes\":false,\"baked\":true")], "baked room `start/service-bay` must be a vault without a turn");
        rejects(&[("level.json", "[0,-1010,0]", "[0,-1310,0]")], "maps/level.json: spawnAt: [0, -1310, 0] is outside room `start/corridor`");
    }

    #[test]
    fn diagnose_themes_and_fixtures() {
        let theme = |from: &str, to: &str| ("themes/cargo.json", from.to_string(), to.to_string());
        let check = |edits: &[(&str, String, String)], expected: &str| {
            let e: Vec<(&str, &str, &str)> = edits.iter().map(|(f, a, b)| (*f, a.as_str(), b.as_str())).collect();
            rejects(&e, expected);
        };
        rejects(&[("depot.json", "\"theme\":\"cargo\"", "\"theme\":\"cargoes\"")], "maps/depot.json: rooms[1].theme: unknown theme `cargoes`");
        rejects(&[("rooms/service-hall.json", "\"theme\":\"maintenance\"", "\"theme\":\"blue\"")], "maps/rooms/service-hall.json: theme: unknown theme `blue`");
        rejects(
            &[("freight.json", "\"railings\":true}],\n    [\"a.n\"", "\"railings\":true,\"theme\":\"cargo\"}],\n    [\"a.n\"")],
            "maps/freight.json: connections[2][2].theme: themes apply to rooms and corridors",
        );
        rejects(&[("catalog.json", "\"themes\":[\"maintenance\",", "\"themes\":[\"maintenance\",\"tunnel\",")], "maps/themes/tunnel.json: cannot read");
        rejects(&[("themes/maintenance.json", "\"version\":1", "\"version\":2")], "maps/themes/maintenance.json: version: unsupported version 2");
        check(&[theme("\"id\":\"panel\"", "\"id\":\"crate\"")], "maps/themes/cargo.json: items[3].item.id: unknown fixture `crate`");
        check(&[theme("\"fixture\":\"flood\"", "\"fixture\":\"panel\"")], "items[0].item.fixture: fixture `panel` has no light: place it with `prefab`");
        check(&[theme("\"id\":\"panel\"", "\"id\":\"flood\"")], "items[3].item.id: fixture `flood` is a light: place it with `light`");
        check(&[theme("\"op\":\"scatter\"", "\"op\":\"sprinkle\"")], "items[3].op: unknown operation `sprinkle`");
        check(&[theme("\"spread\":[0,400,0]", "\"spread\":[0,405,0]")], "items[3].spread: [0, 405, 0]: whole multiples of 10 cm");
        check(&[theme("\"anchor\":[0,0,1]", "\"anchor\":[0,0,2]")], "items[0].item.anchor: expected [x, y, z], each −1, 0 or 1");
        check(&[theme("\"turn\":2", "\"turn\":2,\"tilt\":1")], "items[2].item.tilt: unknown field");
        let supports = "\"count\":2,\"offset\":[0,600,0],\n     \"item\":{\"op\":\"prefab\",\"id\":\"support\",\"anchor\":[";
        let more = supports.replace("\"count\":2", "\"count\":32");
        check(&[theme(&format!("{supports}-1"), &format!("{more}-1")), theme(&format!("{supports}1"), &format!("{more}1"))], "maps/themes/cargo.json: items: expands to 68 details; at most 48");
        rejects(&[("fixtures/panel.json", "\"material\":\"wall\"", "\"material\":\"glass\"")], "maps/fixtures/panel.json: boxes[0].material: unknown material `glass`");
        rejects(&[("fixtures/panel.json", "[10,80,60]", "[10,81,60]")], "maps/fixtures/panel.json: boxes[0].size: [10, 81, 60]: positive, with even X and Y extents");
        rejects(&[("fixtures/strip.json", "\"radius\":700", "\"radius\":7000")], "maps/fixtures/strip.json: light.radius: 7000 is outside 100..=3000");
        // Placement rules, each naming the theme item and where it was applied.
        check(
            &[theme("\"anchor\":[-1,0,-1],\"at\":[20,-300,0]", "\"anchor\":[0,0,-1],\"at\":[0,-300,0]")],
            "maps/themes/cargo.json: items[1].item: `support` at [0, -300, 0] is solid in the walking space: keep it within 60 cm of a wall or 200 cm above the floor in room `cargo` (maps/depot.json: rooms[1].theme)",
        );
        check(
            &[theme("\"anchor\":[-1,0,-1],\"at\":[20,-300,0]", "\"anchor\":[-1,0,-1],\"at\":[0,-300,0]")],
            "items[1].item: `support` at [-600, -300, 0] leaves the clear volume in room `cargo`",
        );
        check(
            &[theme("\"anchor\":[-1,0,-1],\"at\":[20,-300,0]", "\"anchor\":[0,-1,-1],\"at\":[0,100,0]")],
            "items[1].item: `support` at [0, -500, 0] blocks the doorway `s` in room `cargo`",
        );
        check(
            &[theme("\"anchor\":[1,0,-1],\"at\":[-20,-300,0]", "\"anchor\":[1,0,-1],\"at\":[-300,0,0]")],
            "items[2].item: `support` at [300, 0, 0] overlaps object `crate` in room `cargo`",
        );
        check(
            &[theme("\"offset\":[0,600,0],\n     \"item\":{\"op\":\"prefab\",\"id\":\"support\",\"anchor\":[-1", "\"offset\":[0,20,0],\n     \"item\":{\"op\":\"prefab\",\"id\":\"support\",\"anchor\":[-1")],
            "items[1].item: `support` at [-580, -280, 0] overlaps `support` from items[1].item",
        );
        // A themed corridor keeps both ends clear.
        rejects(
            &[("themes/maintenance.json", "\"at\":[0,-400,-10]", "\"at\":[0,-1050,-10]")],
            "maps/themes/maintenance.json: items[0].item: `strip` at [0, -1050, 290] blocks the corridor's end in corridor `s.n` → `n.s` (maps/crossing.json: connections[1][2].theme)",
        );
        check(&[theme("{\"op\":\"scatter\",\"count\":2", "{\"op\":\"scatter\",\"count\":12")], "items[3]: copy");
        // Phone limits: seven floods would reach the hall.
        check(&[theme("\"count\":2,\"offset\":[0,600,0],\n     \"item\":{\"op\":\"light\"", "\"count\":7,\"offset\":[0,100,0],\n     \"item\":{\"op\":\"light\"")], "maps/depot.json: room `cargo` is reached by 7 lights; phones shade at most 6");
        check(
            &[theme("\"count\":2,\"offset\":[0,600,0],\n     \"item\":{\"op\":\"light\"", "\"count\":6,\"offset\":[0,120,0],\n     \"item\":{\"op\":\"light\"")],
            "room `cargo` is reached by 6 shadow-casting lights; phones keep at most 5 shadow maps",
        );
    }
}
