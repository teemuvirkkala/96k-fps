// Host-only map sources (#153). Reads the versioned JSON in assets/maps,
// resolves catalog references, assembly instances and overrides into the
// typed definitions of src/graph.rs, and reports every error with its file
// and field path. Only compact records leave the host: the page carries no
// JSON parser, no source names and no editor metadata.
// The build script uses only part of this API; tests and tools use the rest.
#![allow(dead_code)]
use super::graph::{self, Diagnostic, Edge, Face, Graph, Map, Op, PortDef, RoomDef, Template, MAX_COORD, WALL};
use super::validate::{self, RouteDef, Validation};
use std::collections::BTreeMap;
use std::fmt::Write;
use std::path::Path;

/// The only source version this build reads.
pub const VERSION: i64 = 1;
pub const OBJECT_VERSION: i16 = 1;
pub const MAX_MAPS: usize = 16;
pub const MAX_ASSEMBLIES: usize = 16;
pub const MAX_OBJECTS: usize = 32;
pub const MAX_ROUTES: usize = 8;

// ----- JSON -----

/// A parsed JSON value. Objects keep their source order, which fixes the
/// order of ports and therefore of the compiled openings. Numbers are
/// integers: every length is in whole centimetres.
#[derive(Clone, Debug, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Int(i64),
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
        if matches!(self.peek(), Some(b'.' | b'e' | b'E')) {
            return Err(self.err("numbers are whole centimetres or counts: no fractions or exponents"));
        }
        let text = std::str::from_utf8(&self.s[start..self.i]).unwrap();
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

// ----- Source definitions -----

/// A gameplay object placed by a map. Positions are in the room's own
/// frame: centimetres from its floor centre before its turn.
#[derive(Clone, Debug, PartialEq)]
pub enum ObjectDef {
    /// A destructible door filling a connected opening `room.port`.
    Door { port: String, reinforced: bool },
    /// A speed boost pickup.
    Boost { room: String, at: [i32; 3] },
    /// A breakable cargo box standing on `at` with its [X, Y, Z] size.
    Cargo { room: String, at: [i32; 3], size: [i32; 3] },
    /// A weapon mode pickup, by its ID in assets/weapons.
    Weapon { weapon: String, room: String, at: [i32; 3] },
}

/// Rooms, connections and objects as written in a map or an assembly, each
/// with the source location that diagnostics point to.
#[derive(Clone, Debug, Default)]
struct Body {
    /// Room, optional seed, secret flag and source location.
    rooms: Vec<(RoomDef, Option<u16>, bool, String)>,
    connections: Vec<(Edge, String)>,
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
    pub objects: Vec<(String, ObjectDef)>,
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
    /// Every weapon mode in catalog order, from the weapon compiler's
    /// `weapons.txt`. Empty until the caller sets it.
    pub weapons: Vec<Weapon>,
    file: String,
    template_files: BTreeMap<String, String>,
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
    o.finish(&mut e);
    let (Some(default), Some(map_ids), Some(template_ids), Some(assembly_ids)) = (default, maps, templates, assemblies) else {
        return fail(e);
    };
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
        weapons: vec![],
        file: file.clone(),
        template_files: BTreeMap::new(),
    };
    for id in &template_ids {
        let rel = format!("rooms/{id}.json");
        if let Some((file, v)) = read(dir, label, &rel, &mut e) {
            if let Some(t) = template(&file, &v, id, &mut e) {
                catalog.template_files.insert(id.clone(), file);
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
                catalog.maps.push(m);
            }
        }
    }
    if e.0.is_empty() { Ok(catalog) } else { fail(e) }
}

fn template(file: &str, v: &Json, id: &str, e: &mut Errors) -> Option<Template> {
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
    o.finish(e);
    Some(Template { id: id.into(), extends: extends?, size: size?, ports: ports? })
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
        p.finish(e);
        match (face, width, height, offset, sill) {
            (Some(face), Some(width), Some(height), Some(offset), Some(sill)) => {
                out.push(PortDef { name: name.clone(), face, width, height, offset, sill })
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
            let seed = match r.get("seed") {
                None => Some(None),
                Some(v) => int_of(v, SEED, file, &r.field("seed"), e).map(|s| Some(s as u16)),
            };
            let secret = r.flag("secret", e);
            r.finish(e);
            if let (Some(id), Some(template), Some(at), Some(turn), Some(size), Some(seed), Some(secret)) =
                (id, template, at, turn, size, seed, secret)
            {
                let room = RoomDef { id, template, at, turn: turn as u8, size };
                b.rooms.push((room, seed, secret, format!("{file}: {path}")));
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
                    if let (Some(from), Some(to), Some(op)) = (from, to, op) {
                        b.connections.push((Edge { from, to, op }, format!("{file}: {path}")));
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
                    port.zip(reinforced).map(|(port, reinforced)| ObjectDef::Door { port, reinforced })
                }
                Some("boost") => {
                    let room = p.string("room", e);
                    let at = p.triple("at", e);
                    room.zip(at).map(|(room, at)| ObjectDef::Boost { room, at })
                }
                Some("cargo") => {
                    let room = p.string("room", e);
                    let at = p.triple("at", e);
                    let size = p.triple("size", e);
                    match (room, at, size) {
                        (Some(room), Some(at), Some(size)) => Some(ObjectDef::Cargo { room, at, size }),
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
                    e.at(file, &p.field("kind"), format!("unknown kind `{other}`: door, boost, cargo or weapon"));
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

fn operator(file: &str, path: &str, v: &Json, e: &mut Errors) -> Option<Op> {
    let mut o = Obj::new(file, path.into(), v, e)?;
    let name = o.string("op", e)?;
    let op = match name.as_str() {
        "join" => Some(Op::Join),
        "corridor" => o.int("width", LENGTH, e).map(|width| Op::Corridor { width }),
        "bridge" => {
            let width = o.int("width", LENGTH, e);
            let railings = o.flag("railings", e);
            width.zip(railings).map(|(width, railings)| Op::Bridge { width, railings })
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
            e.at(file, &o.field("op"), format!("unknown operator `{other}`: join, corridor, bridge, stairs or ramp"));
            None
        }
    };
    o.finish(e);
    op
}

fn map(file: &str, v: &Json, id: &str, assemblies: &[Assembly], e: &mut Errors) -> Option<MapSource> {
    let mut o = header(file, v, Some(id), e)?;
    let spawn = o.string("spawn", e);
    let exit = o.string("exit", e);
    let seed = o.int_or("seed", SEED, 0, e);
    let loadout = match o.get("loadout") {
        None => Some(None),
        Some(_) => o.ids("loadout", true, e).map(Some),
    };
    let routes = match o.get("routes") {
        None => Some(vec![]),
        Some(v) => routes(file, v, e),
    };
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
            a.finish(e);
            let (Some(name), Some(which), Some(at), Some(turn)) = (name, which, at, turn) else { continue };
            if names.contains(&name) {
                e.at(file, &format!("{path}.id"), format!("duplicate assembly instance `{name}`"));
                continue;
            }
            names.push(name.clone());
            let Some(asm) = assemblies.iter().find(|x| x.id == which) else {
                e.at(file, &format!("{path}.assembly"), format!("unknown assembly `{which}`"));
                continue;
            };
            expand(&name, asm, at, turn as u8, &format!("{file}: {path} → "), &mut body);
        }
    }
    o.finish(e);
    let (spawn, exit, seed, loadout, routes) = (spawn?, exit?, seed?, loadout?, routes?);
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
            rooms: body.rooms.iter().map(|r| r.0.clone()).collect(),
            connections: body.connections.iter().map(|c| c.0.clone()).collect(),
        },
        file: file.into(),
        seed: seed as u16,
        seeds: body.rooms.iter().map(|r| r.1).collect(),
        objects,
        secret: body.rooms.iter().map(|r| r.2).collect(),
        loadout,
        routes,
        rooms_at: body.rooms.into_iter().map(|r| r.3).collect(),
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

/// Prefix an assembly's room IDs with `instance/`, turn its rooms about its
/// origin, then move them to `at`. Positions of objects stay room-local.
fn expand(instance: &str, asm: &Assembly, at: [i32; 3], turn: u8, via: &str, out: &mut Body) {
    let name = |id: &str| format!("{instance}/{id}");
    let port = |p: &str| match p.split_once('.') {
        Some((room, port)) => format!("{}.{port}", name(room)),
        None => name(p),
    };
    for (r, seed, secret, src) in &asm.body.rooms {
        let [x, y] = graph::rotate([r.at[0], r.at[1]], turn);
        let room = RoomDef {
            id: name(&r.id),
            template: r.template.clone(),
            at: [at[0] + x, at[1] + y, at[2] + r.at[2]],
            turn: (r.turn + turn) % 4,
            size: r.size,
        };
        out.rooms.push((room, *seed, *secret, format!("{via}{src}")));
    }
    for (c, src) in &asm.body.connections {
        let edge = Edge { from: port(&c.from), to: port(&c.to), op: c.op };
        out.connections.push((edge, format!("{via}{src}")));
    }
    for (id, o, src) in &asm.body.objects {
        let o = match o {
            ObjectDef::Door { port: p, reinforced } => ObjectDef::Door { port: port(p), reinforced: *reinforced },
            ObjectDef::Boost { room, at } => ObjectDef::Boost { room: name(room), at: *at },
            ObjectDef::Cargo { room, at, size } => ObjectDef::Cargo { room: name(room), at: *at, size: *size },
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
    pub reinforced: bool,
    /// A weapon pickup's mode index in `Compiled::weapons`.
    pub weapon: Option<usize>,
}

/// A compiled map: the graph of src/graph.rs, one decoration seed per room
/// and the gameplay objects.
#[derive(Clone, Debug, PartialEq)]
pub struct Compiled {
    pub graph: Graph,
    pub seeds: Vec<u16>,
    pub objects: Vec<Object>,
    /// Validation inputs (#155): secret rooms, the modes held at the spawn,
    /// every weapon mode, and the declared routes.
    pub secret: Vec<bool>,
    pub loadout: Vec<usize>,
    pub weapons: Vec<Weapon>,
    pub routes: Vec<RouteDef>,
    /// What the validator found: gate states and checked routes.
    pub validation: Validation,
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
        let mut objects = vec![];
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
                    && at[2] + size[2] <= v[5];
                (at, size, inside)
            };
            let weapon_of = |id: &str| self.weapons.iter().position(|w| w.id == id);
            let object = match def {
                ObjectDef::Door { port, reinforced } => {
                    let found = port.split_once('.').and_then(|(room, name)| {
                        let r = room_of(room)?;
                        graph.rooms[r].openings.iter().copied().find(|&o| graph.openings[o].name == name)
                    });
                    match found {
                        None => {
                            e.at(&field("port"), "", format!("unknown port `{port}`"));
                            continue;
                        }
                        Some(o) if graph.openings[o].connector.is_none() => {
                            e.at(&field("port"), "", format!("`{port}` is sealed: a door needs a connected opening"));
                            continue;
                        }
                        Some(o) => {
                            let op = &graph.openings[o];
                            let size = if op.face.normal()[0] != 0 { [WALL, op.width, op.height] } else { [op.width, WALL, op.height] };
                            Object { id: id.clone(), kind: ObjectKind::Door, index: o, at: op.center, size, reinforced: *reinforced, weapon: None }
                        }
                    }
                }
                ObjectDef::Boost { room, at: local } | ObjectDef::Cargo { room, at: local, .. } | ObjectDef::Weapon { room, at: local, .. } => {
                    let Some(r) = room_of(room) else {
                        e.at(&field("room"), "", format!("unknown room `{room}`"));
                        continue;
                    };
                    let (kind, size, weapon) = match def {
                        ObjectDef::Cargo { size, .. } => (ObjectKind::Cargo, *size, None),
                        ObjectDef::Weapon { weapon, .. } => match weapon_of(weapon) {
                            Some(w) => (ObjectKind::Weapon, [0; 3], Some(w)),
                            None => {
                                e.at(&field("weapon"), "", format!("unknown weapon `{weapon}` (modes: {})", self.weapon_names()));
                                continue;
                            }
                        },
                        _ => (ObjectKind::Boost, [0; 3], None),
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
                    Object { id: id.clone(), kind, index: r, at: world, size, reinforced: false, weapon }
                }
            };
            objects.push(object);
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
        let seeds = graph.rooms.iter().zip(&src.seeds).map(|(r, s)| s.unwrap_or_else(|| room_seed(src.seed, &r.id))).collect();
        Ok(Compiled {
            graph,
            seeds,
            objects,
            secret: src.secret.clone(),
            loadout,
            weapons: self.weapons.clone(),
            routes: src.routes.clone(),
            validation: Validation::default(),
        })
    }

    fn weapon_names(&self) -> String {
        let names: Vec<_> = self.weapons.iter().map(|w| w.id.as_str()).collect();
        if names.is_empty() { "none loaded".into() } else { names.join(", ") }
    }
}

impl Compiled {
    /// Dense i16 records next to the graph's, with no names:
    /// - header: version, rooms, objects
    /// - one decoration seed per room, as its 16 bits
    /// - object: kind, opening or room, x, y, z, X size, Y size, Z size, then
    ///   reinforced for a door or the catalog mode index for a weapon
    pub fn records(&self) -> Vec<i16> {
        let mut out = vec![OBJECT_VERSION, self.seeds.len() as i16, self.objects.len() as i16];
        out.extend(self.seeds.iter().map(|&s| s as i16));
        for o in &self.objects {
            out.extend([o.kind as i16, o.index as i16]);
            out.extend(o.at.iter().chain(&o.size).map(|&n| n as i16));
            out.push(o.weapon.map_or(o.reinforced as i16, |w| w as i16));
        }
        out
    }

    pub fn listing(&self) -> String {
        let mut s = self.graph.listing();
        let seeds: Vec<_> = self.seeds.iter().map(|n| n.to_string()).collect();
        writeln!(s, "SEEDS   {}", seeds.join(" ")).unwrap();
        for o in &self.objects {
            let v = |p: [i32; 3]| format!("({},{},{})", p[0], p[1], p[2]);
            let kind = ["DOOR", "BOOST", "CARGO", "WEAPON"][o.kind as usize];
            let index = if o.kind == ObjectKind::Door { "opening" } else { "room" };
            match o.weapon {
                Some(w) => writeln!(s, "{kind:<7} id={}  {index}={}  at={}  mode={}", o.id, o.index, v(o.at), self.weapons[w].id),
                None => writeln!(s, "{kind:<7} id={}  {index}={}  at={}  size={}  reinforced={}", o.id, o.index, v(o.at), v(o.size), o.reinforced),
            }
            .unwrap();
        }
        s.push_str(&self.validation.listing(self));
        s
    }
}

#[cfg(test)]
mod tests {
    use super::super::graph::{freight, templates, Kind};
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
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("maps-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for sub in ["", "rooms", "assemblies"] {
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
        let result = load(&dir, "maps").and_then(|mut c| {
            c.weapons = weapons();
            let (mut out, mut errors) = (vec![], vec![]);
            for m in &c.maps {
                match c.compile(m) {
                    Ok(g) => out.push(g),
                    Err(e) => errors.extend(e),
                }
            }
            if errors.is_empty() { Ok(out) } else { Err(errors) }
        });
        std::fs::remove_dir_all(&dir).unwrap();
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
            ("[1.5]", "line 1 column 3: numbers are whole centimetres"),
            ("[1e3]", "no fractions or exponents"),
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
        assert_eq!(ids, ["freight", "depot", "overpass"]);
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
        assert_eq!((opening.name.as_str(), door.at, door.size, door.reinforced), ("n", [0, 1800, 0], [300, WALL, 300], true));
        // The boost sits at the centre of the assembly's second bend.
        let b = depot.graph.rooms.iter().position(|r| r.id == "service/b").unwrap();
        assert_eq!((depot.objects[3].index, depot.objects[3].at), (b, [-1800, 2400, 400]));
        let records = depot.records();
        assert_eq!(records[..3], [1, 5, 4]);
        assert_eq!(records.len(), 3 + 5 + 4 * 9);
        // The launcher pickup records its mode index in the last word.
        assert_eq!(records[3 + 5 + 2 * 9..][..9], [3, b as i16, -1800, 2600, 400, 0, 0, 0, 2]);
        // It starts with two modes, picks up the launcher in the upper bend
        // and then breaches the reinforced vault door.
        let listing = depot.listing();
        assert!(listing.contains("WEAPON  id=launcher  room=4  at=(-1800,2600,400)  mode=launcher"), "{listing}");
        assert!(listing.contains("STATE   1  opened=vault  weapons=launcher  rooms=fork,cargo,join,service/a,service/b"), "{listing}");
        assert!(listing.contains("ROUTE   loop  branches=2"), "{listing}");
        assert!(depot.listing().contains("DOOR    id=vault  opening="), "{}", depot.listing());
    }

    #[test]
    fn compilation_is_deterministic() {
        for id in ["freight", "depot", "overpass"] {
            let (a, b) = (compiled(id), compiled(id));
            assert_eq!(a, b);
            assert_eq!(a.graph.records(), b.graph.records());
            assert_eq!(a.records(), b.records());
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
        rejects(&[("freight.json", "\"rise\":-400", "\"rise\":-400.5")], "maps/freight.json: line ");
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
    }

    #[test]
    fn diagnose_references_with_source_paths() {
        rejects(&[("freight.json", "\"template\":\"hall\"", "\"template\":\"vault\"")], "maps/freight.json: rooms[1].template: unknown template `vault`");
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
}
