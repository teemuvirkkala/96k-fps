// Host-only room graph compiler (#150). Integer centimetres, X/Y horizontal,
// +Y north and Z up. Rooms are template instances with named openings;
// connections pair two openings with a straight connector. The compiler
// resolves inheritance, transforms, joins and volumes, then emits dense,
// bounded records that carry no source names.
// The build script uses only part of this API; tests and #153 use the rest.
#![allow(dead_code)]
use super::structure::{Count, Part, BOX, FIT, LIGHT, RAIL, RAMP, REST, SOLID, STAIRS, VAULT, VAULT_SLOPE, VAULT_STRIP, WALK, WALL as WALL_KIND};
use std::collections::BTreeMap;
use std::fmt::{self, Write};

#[allow(dead_code)]
mod limits {
    include!("limits.rs");
}

/// Wall, floor and ceiling thickness kept between unrelated volumes, such as
/// an overpass deck (380–400 cm) above a 300 cm lower passage.
pub const WALL: i32 = 20;
pub const MAX_TEMPLATES: usize = 32;
pub const MAX_ROOMS: usize = 32;
pub const MAX_PORTS: usize = 8;
pub const MAX_CONNECTORS: usize = 32;
/// Every coordinate fits an i16 record word with margin.
pub const MAX_COORD: i32 = 30000;
pub const RECORD_VERSION: i16 = 2;
/// Deck slabs of platforms and bridges: 5 cm grating to a 1 m girder.
pub const DECK: (i32, i32) = (5, 100);
/// Railings on platforms and bridges: solid bars outside the clear width,
/// too tall to step over.
pub const RAILING: i32 = 5;
pub const RAILING_HEIGHT: i32 = 100;
/// A lift's jambs and the lintel over it are this wide, stand this far out of
/// the plane, and leave a slot this far from it for the slab.
pub const LIFT_JAMB: i32 = 40;
pub const LIFT_DEPTH: i32 = 35;
pub const LIFT_SLOT: i32 = 16;
/// The widest catwalk: a narrow bridge preset (src/maps.rs).
pub const CATWALK_WIDTH: i32 = 200;

/// Room faces in counterclockwise order, so a quarter turn adds one.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Face {
    East,
    North,
    West,
    South,
}

impl Face {
    const ALL: [Face; 4] = [Face::East, Face::North, Face::West, Face::South];

    pub fn parse(s: &str) -> Option<Face> {
        let i = ["+X", "+Y", "-X", "-Y"].iter().position(|f| *f == s)?;
        Some(Self::ALL[i])
    }

    pub fn label(self) -> &'static str {
        ["+X", "+Y", "-X", "-Y"][self as usize]
    }

    pub fn normal(self) -> [i32; 2] {
        [[1, 0], [0, 1], [-1, 0], [0, -1]][self as usize]
    }

    pub fn turned(self, turn: u8) -> Face {
        Self::ALL[(self as usize + turn as usize) % 4]
    }

    pub fn opposite(self) -> Face {
        self.turned(2)
    }
}

/// Rotate a horizontal vector by quarter turns counterclockwise about +Z.
pub fn rotate([x, y]: [i32; 2], turn: u8) -> [i32; 2] {
    match turn % 4 {
        0 => [x, y],
        1 => [-y, x],
        2 => [-x, -y],
        _ => [y, -x],
    }
}

// ----- Source definitions, shared with the JSON loader of #153 -----

#[derive(Clone, Debug)]
pub struct PortDef {
    pub name: String,
    pub face: Face,
    /// Clear width and height of the opening.
    pub width: i32,
    pub height: i32,
    /// Offset of the opening centre along the face, toward the face's
    /// counterclockwise side. Default 0, the wall centre.
    pub offset: i32,
    /// Opening floor above the room floor. Default 0.
    pub sill: i32,
    /// Render layer of the wall this opening is cut through while it is
    /// connected: wall panels (default) or steel trim.
    pub wall: i8,
    /// Render layer of the part above the opening. Default `wall`.
    pub lintel: i8,
}

/// The wall layers a port can name.
pub const WALLS: [(&str, i8); 2] = [("wall", 1), ("trim", 2)];

impl PortDef {
    pub fn new(name: &str, face: Face, width: i32, height: i32) -> Self {
        PortDef { name: name.into(), face, width, height, offset: 0, sill: 0, wall: WALLS[0].1, lintel: WALLS[0].1 }
    }
}

/// An open floor without walls or ceiling: a landing or an elevated
/// platform. Its deck slab hangs `thickness` below the floor, so a path
/// below keeps that much more distance. Railings stand outside the clear
/// area, broken only by connected openings.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Platform {
    pub thickness: i32,
    pub railings: bool,
}

/// A vaulted room along its own Y, with the starting corridor's
/// cross-section over the deck of the room's `size` (#222): lower walls that
/// slope `flare` out over the first metre, upright walls to `spring` and an
/// arch up to the clear height. Openings connect only in its two flat ends.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shell {
    pub spring: i32,
    pub flare: i32,
    /// Light strips above the slopes and along the crown.
    pub strip: bool,
    pub ribs: Option<Ribs>,
}

/// Bands that follow the vault's upright walls and arch: `count` of them,
/// `every` cm apart along the room's Y from the centre of the first.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ribs {
    pub first: i32,
    pub count: i32,
    pub every: i32,
    pub width: i32,
    /// How far they stand out of the wall.
    pub depth: i32,
}

/// Clear height `x` cm from the centre line of a room of local `size`, rounded
/// down: up to the arch, or the ceiling without a shell. 0 past the walls.
pub fn clear_height(shell: Option<Shell>, size: [i32; 3], x: i32) -> i32 {
    let Some(s) = shell else { return size[2] };
    let t = x as f64 / (size[0] / 2 + s.flare) as f64;
    if t.abs() > 1. {
        return 0;
    }
    s.spring + ((size[2] - s.spring) as f64 * (1. - t * t).sqrt()) as i32
}

#[derive(Clone, Debug, Default)]
pub struct Template {
    pub id: String,
    pub extends: Option<String>,
    /// [X extent, Y extent, clear height]. Inherited when None.
    pub size: Option<[i32; 3]>,
    /// Replaced as a unit. Inherited when None. Face centres are recomputed
    /// from the resolved size.
    pub ports: Option<Vec<PortDef>>,
    /// Makes the room an open platform. Inherited when None.
    pub platform: Option<Platform>,
    /// Makes the room a vault. Inherited when None.
    pub shell: Option<Shell>,
}

#[derive(Clone, Debug)]
pub struct RoomDef {
    pub id: String,
    pub template: String,
    /// Floor centre in world space.
    pub at: [i32; 3],
    /// Counterclockwise quarter turns about +Z, 0–3.
    pub turn: u8,
    /// Instance override of the template size.
    pub size: Option<[i32; 3]>,
}

impl RoomDef {
    pub fn new(id: &str, template: &str, at: [i32; 3]) -> Self {
        RoomDef { id: id.into(), template: template.into(), at, turn: 0, size: None }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Op {
    /// Two openings in the same plane: rooms that share a doorway.
    Join,
    /// A join closed by a lift: a door that the player raises and lowers, in
    /// its own frame. Anyone can raise it, so it never blocks a route.
    Lift,
    /// Level enclosed corridor. Its length is inferred from the gap.
    Corridor { width: i32 },
    Stairs { width: i32, steps: i32, step_height: i32, step_depth: i32, railings: bool },
    /// Signed rise relative to the written direction.
    Ramp { width: i32, length: i32, rise: i32, railings: bool },
    /// Level open deck: a slab `thickness` deep without walls or ceiling,
    /// so whatever passes below sees its underside. Railings are solid
    /// blockers outside the clear width. A catwalk is a narrow preset.
    Bridge { width: i32, railings: bool, thickness: i32 },
}

impl Op {
    fn width(&self) -> Option<i32> {
        match *self {
            Op::Join | Op::Lift => None,
            Op::Corridor { width } | Op::Stairs { width, .. } | Op::Ramp { width, .. } | Op::Bridge { width, .. } => {
                Some(width)
            }
        }
    }
}

/// `[from, to, operator]`, with endpoints written `room.port`. Both
/// directions are walkable.
#[derive(Clone, Debug)]
pub struct Edge {
    pub from: String,
    pub to: String,
    pub op: Op,
}

impl Edge {
    pub fn new(from: &str, to: &str, op: Op) -> Self {
        Edge { from: from.into(), to: to.into(), op }
    }
}

#[derive(Clone, Debug)]
pub struct Map {
    pub id: String,
    pub spawn: String,
    pub exit: String,
    pub rooms: Vec<RoomDef>,
    pub connections: Vec<Edge>,
}

// ----- Diagnostics -----

/// A source field path and what is wrong with it.
#[derive(Clone, Debug, PartialEq)]
pub struct Diagnostic {
    pub path: String,
    pub message: String,
}

impl fmt::Display for Diagnostic {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{}: {}", self.path, self.message)
    }
}

#[derive(Default)]
struct Report(Vec<Diagnostic>);

impl Report {
    fn error(&mut self, path: impl Into<String>, message: impl Into<String>) {
        self.0.push(Diagnostic { path: path.into(), message: message.into() });
    }

    fn check(self) -> Result<(), Vec<Diagnostic>> {
        if self.0.is_empty() { Ok(()) } else { Err(self.0) }
    }
}

// ----- Resolved graph -----

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Join,
    Corridor,
    Stairs,
    Ramp,
    Bridge,
    Lift,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Room {
    pub id: String,
    pub template: usize,
    pub origin: [i32; 3],
    pub turn: u8,
    /// World-space [X extent, Y extent, clear height] after the turn.
    pub size: [i32; 3],
    pub openings: Vec<usize>,
    /// An open platform instead of an enclosed room.
    pub platform: Option<Platform>,
    /// A vault instead of a box.
    pub shell: Option<Shell>,
}

impl Room {
    /// Clear volume as [x0, y0, z0, x1, y1, z1]. A vault's is the box over its
    /// deck: the arch cuts its top edges off (`height`).
    pub fn volume(&self) -> [i32; 6] {
        let [x, y, z] = self.origin;
        let [sx, sy, sz] = self.size;
        [x - sx / 2, y - sy / 2, z, x + sx / 2, y + sy / 2, z + sz]
    }

    /// The volume with a vault's flared walls: what other rooms keep clear of
    /// and lights shine in.
    pub fn outer(&self) -> [i32; 6] {
        let mut v = self.volume();
        let (k, flare) = (self.across(), self.shell.map_or(0, |s| s.flare));
        v[k] -= flare;
        v[k + 3] += flare;
        v
    }

    /// The world axis across the room, its own X.
    fn across(&self) -> usize {
        self.turn as usize % 2
    }

    /// Clear height at a world point.
    pub fn height(&self, p: [i32; 2]) -> i32 {
        let k = self.across();
        clear_height(self.shell, [self.size[k], self.size[1 - k], self.size[2]], p[k] - self.origin[k])
    }

    /// Whether a world face is one of a vault's curved sides.
    fn curved(&self, face: Face) -> bool {
        self.shell.is_some() && face.normal()[self.across()] != 0
    }

    /// Floor slab depth: a platform's deck, or the standard wall thickness.
    pub fn deck(&self) -> i32 {
        self.platform.map_or(WALL, |p| p.thickness)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Opening {
    pub room: usize,
    pub name: String,
    /// World face after the room's turn.
    pub face: Face,
    /// Centre of the opening's floor edge, in world space.
    pub center: [i32; 3],
    pub width: i32,
    pub height: i32,
    /// The connector through this opening; None is sealed.
    pub connector: Option<usize>,
    /// Render layers of the wall beside and above it.
    pub wall: i8,
    pub lintel: i8,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Connector {
    pub kind: Kind,
    pub from: usize,
    pub to: usize,
    /// Floor centre at the `from` opening.
    pub start: [i32; 3],
    /// Unit direction of travel from `from` to `to`.
    pub dir: [i32; 2],
    pub width: i32,
    /// Horizontal length and signed rise from `from` to `to`.
    pub run: i32,
    pub rise: i32,
    /// Clear height above the walking surface: the smaller opening height.
    pub clearance: i32,
    pub steps: i32,
    pub tread: i32,
    pub step_rise: i32,
    pub railings: bool,
    /// Floor slab depth of a corridor or bridge.
    pub thickness: i32,
}

impl Connector {
    /// Whether its rooms share a doorway in one plane.
    pub fn joined(&self) -> bool {
        matches!(self.kind, Kind::Join | Kind::Lift)
    }

    pub fn end(&self) -> [i32; 3] {
        let [x, y, z] = self.start;
        [x + self.dir[0] * self.run, y + self.dir[1] * self.run, z + self.rise]
    }

    /// Conservative clear volume: the footprint between both openings, from
    /// the lower floor to the clearance above the higher one.
    pub fn volume(&self) -> [i32; 6] {
        let (a, b) = (self.start, self.end());
        let side = rotate(self.dir, 1).map(|n| n.abs() * self.width / 2);
        let low = a[2].min(b[2]);
        let high = a[2].max(b[2]) + self.clearance;
        [
            a[0].min(b[0]) - side[0],
            a[1].min(b[1]) - side[1],
            low,
            a[0].max(b[0]) + side[0],
            a[1].max(b[1]) + side[1],
            high,
        ]
    }
}

/// What the lowered parts generate, counted by the expansion that builds
/// them (src/structure.rs), checked against the capacity the map is
/// compiled for.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Budget {
    pub solids: usize,
    pub supports: usize,
    pub lights: usize,
    pub vertices: usize,
}

impl Budget {
    /// The runtime's collision capacity in src/lib.rs and the vertices left
    /// free in its buffer by the connected level.
    pub const CAPACITY: Budget = Budget { solids: 256, supports: 8, lights: 32, vertices: 32000 };
}

#[derive(Clone, Debug, PartialEq)]
pub struct Graph {
    pub id: String,
    pub templates: Vec<String>,
    pub rooms: Vec<Room>,
    pub openings: Vec<Opening>,
    pub connectors: Vec<Connector>,
    pub spawn: usize,
    pub exit: usize,
    pub budget: Budget,
}

// ----- Compilation -----

struct Resolved {
    size: [i32; 3],
    ports: Vec<PortDef>,
    platform: Option<Platform>,
    shell: Option<Shell>,
}

fn resolve_templates(
    templates: &[Template],
    report: &mut Report,
) -> BTreeMap<String, (usize, Resolved)> {
    let mut index = BTreeMap::new();
    if templates.len() > MAX_TEMPLATES {
        report.error("templates", format!("{} templates exceed {MAX_TEMPLATES}", templates.len()));
    }
    for (i, t) in templates.iter().enumerate() {
        if index.insert(t.id.as_str(), i).is_some() {
            report.error(format!("templates.{}", t.id), "duplicate template ID");
        }
    }
    let mut out = BTreeMap::new();
    for (i, t) in templates.iter().enumerate() {
        let path = format!("templates.{}", t.id);
        // Walk the inheritance chain; the nearest definition of a field wins.
        let mut chain = vec![i];
        let mut cur = t;
        let mut broken = false;
        while let Some(parent) = &cur.extends {
            let Some(&p) = index.get(parent.as_str()) else {
                report.error(format!("templates.{}.extends", cur.id), format!("unknown template `{parent}`"));
                broken = true;
                break;
            };
            if chain.contains(&p) {
                let names: Vec<_> = chain.iter().map(|&c| templates[c].id.as_str()).collect();
                report.error(
                    format!("{path}.extends"),
                    format!("inheritance cycle {} → {parent}", names.join(" → ")),
                );
                broken = true;
                break;
            }
            chain.push(p);
            cur = &templates[p];
        }
        if broken {
            continue;
        }
        let size = chain.iter().find_map(|&c| templates[c].size);
        let ports = chain.iter().find_map(|&c| templates[c].ports.clone());
        let platform = chain.iter().find_map(|&c| templates[c].platform);
        let shell = chain.iter().find_map(|&c| templates[c].shell);
        let Some(size) = size else {
            report.error(format!("{path}.size"), "no size in the template or its parents");
            continue;
        };
        let ports = ports.unwrap_or_default();
        if ports.len() > MAX_PORTS {
            report.error(format!("{path}.ports"), format!("{} ports exceed {MAX_PORTS}", ports.len()));
        }
        for (j, p) in ports.iter().enumerate() {
            if ports[..j].iter().any(|q| q.name == p.name) {
                report.error(format!("{path}.ports.{}", p.name), "duplicate port name");
            }
        }
        if let Some(p) = platform {
            if !(DECK.0..=DECK.1).contains(&p.thickness) {
                report.error(format!("{path}.platform.thickness"), format!("deck {} cm thick is outside {}..={} cm", p.thickness, DECK.0, DECK.1));
            }
            for q in &ports {
                if q.sill != 0 {
                    report.error(format!("{path}.ports.{}.sill", q.name), "a platform's openings are at deck level");
                }
                if q.wall != WALLS[0].1 {
                    report.error(format!("{path}.ports.{}.wall", q.name), "a platform has no walls");
                } else if q.lintel != q.wall {
                    report.error(format!("{path}.ports.{}.lintel", q.name), "a platform has no walls");
                }
            }
        }
        if platform.is_some() && shell.is_some() {
            report.error(format!("{path}.shell"), "a platform has no walls to shape: use `shell` or `platform`");
        }
        out.insert(t.id.clone(), (i, Resolved { size, ports, platform, shell }));
    }
    out
}

fn check_size(size: [i32; 3], path: &str, report: &mut Report) -> bool {
    let ok = size.iter().all(|&n| n > 0 && n % 2 == 0 && n <= MAX_COORD)
        && size[2] >= (limits::BODY_HEIGHT * 100.) as i32;
    if !ok {
        report.error(path, format!("invalid size {size:?}: positive even extents with at least body height"));
    }
    ok
}

fn check_port(p: &PortDef, size: [i32; 3], path: &str, report: &mut Report) {
    let face = if p.face.normal()[0] != 0 { size[1] } else { size[0] };
    let body = (limits::BODY_HEIGHT * 100.) as i32;
    let reach = (limits::PLAYER_RADIUS * 200.) as i32;
    if p.width < reach || p.width % 2 != 0 || p.offset.abs() + p.width / 2 > face / 2 {
        report.error(format!("{path}.width"), format!("opening {} wide at offset {} does not fit a {face} cm face", p.width, p.offset));
    }
    if p.height < body {
        report.error(format!("{path}.height"), format!("opening clearance {} cm is below the {body} cm body height", p.height));
    } else if p.sill < 0 || p.sill + p.height > size[2] {
        report.error(format!("{path}.height"), format!("opening {}..{} does not fit a {} cm room", p.sill, p.sill + p.height, size[2]));
    }
}

/// A shell over a room of local `size`. `at` turns a field of the shell into
/// its path, and `port` a port's name.
fn check_shell(s: Shell, size: [i32; 3], ports: &[PortDef], at: impl Fn(&str) -> String, port: impl Fn(&str) -> String, report: &mut Report) {
    let low = VAULT_SLOPE + VAULT_STRIP;
    if s.spring >= size[2] {
        report.error(at("spring"), format!("the arch starts at {} cm, not below its {} cm peak", s.spring, size[2]));
        return;
    }
    if s.spring <= low {
        report.error(at("spring"), format!("the arch starts at {} cm, not above the {low} cm of the sloped walls and strips", s.spring));
        return;
    }
    // The body stops at the deck's edge and must not touch the curve there.
    let (edge, body) = (clear_height(Some(s), size, size[0] / 2), (limits::BODY_HEIGHT * 100.) as i32);
    if edge < body {
        report.error(at("spring"), format!("the arch is {edge} cm high at the deck's edge, below the {body} cm body height"));
    }
    if let Some(r) = s.ribs {
        let ends = [r.first, r.first + (r.count - 1) * r.every];
        if ends.iter().any(|y| y.abs() + r.width / 2 > size[1] / 2) {
            report.error(at("ribs"), format!("ribs centred at {} to {} cm do not fit a {} cm long room", ends[0], ends[1], size[1]));
        }
        if r.count > 1 && r.every < r.width {
            report.error(at("ribs.every"), format!("{} cm apart, but each rib is {} cm wide", r.every, r.width));
        }
        if r.depth > s.flare {
            report.error(at("ribs.depth"), format!("{} cm deep ribs stand over the deck: at most the {} cm flare", r.depth, s.flare));
        }
    }
    for p in ports.iter().filter(|p| p.face.normal()[0] == 0) {
        let (corner, top) = (p.offset.abs() + p.width / 2, p.sill + p.height);
        let clear = clear_height(Some(s), size, corner);
        if top > clear {
            report.error(port(&p.name), format!("opening up to {top} cm passes the arch, {clear} cm high at its corner {corner} cm from the centre line"));
        }
    }
}

fn gap(a: &[i32; 6], b: &[i32; 6]) -> bool {
    (0..3).any(|i| a[i + 3] + WALL <= b[i] || b[i + 3] + WALL <= a[i])
}

pub fn compile(templates: &[Template], map: &Map) -> Result<Graph, Vec<Diagnostic>> {
    compile_within(templates, map, Budget::CAPACITY)
}

pub fn compile_within(
    templates: &[Template],
    map: &Map,
    capacity: Budget,
) -> Result<Graph, Vec<Diagnostic>> {
    let mut report = Report::default();
    let resolved = resolve_templates(templates, &mut report);
    for (id, (_, t)) in &resolved {
        if check_size(t.size, &format!("templates.{id}.size"), &mut report) {
            for p in &t.ports {
                check_port(p, t.size, &format!("templates.{id}.ports.{}", p.name), &mut report);
            }
            if let Some(s) = t.shell {
                let at = |field: &str| format!("templates.{id}.shell.{field}");
                check_shell(s, t.size, &t.ports, at, |p| format!("templates.{id}.ports.{p}.height"), &mut report);
            }
        }
    }
    report.check()?;

    // Rooms and their openings, in source order.
    let m = &map.id;
    let mut report = Report::default();
    let mut rooms: Vec<Room> = vec![];
    let mut openings: Vec<Opening> = vec![];
    let mut room_index = BTreeMap::new();
    if map.rooms.len() > MAX_ROOMS {
        report.error(format!("{m}.rooms"), format!("{} rooms exceed {MAX_ROOMS}", map.rooms.len()));
    }
    for (i, r) in map.rooms.iter().enumerate() {
        let path = format!("{m}.rooms[{i}]");
        if room_index.insert(r.id.clone(), rooms.len()).is_some() {
            report.error(format!("{path}.id"), format!("duplicate room ID `{}`", r.id));
            continue;
        }
        let Some((template, t)) = resolved.get(&r.template) else {
            report.error(format!("{path}.template"), format!("unknown template `{}`", r.template));
            room_index.remove(&r.id);
            continue;
        };
        if r.turn > 3 {
            report.error(format!("{path}.turn"), "turn must be 0–3 quarter turns");
        }
        if r.at.iter().any(|c| c.abs() > MAX_COORD) {
            report.error(format!("{path}.at"), format!("{:?} is out of range", r.at));
        }
        let size = r.size.unwrap_or(t.size);
        if r.size.is_some() {
            if !check_size(size, &format!("{path}.size"), &mut report) {
                room_index.remove(&r.id);
                continue;
            }
            for p in &t.ports {
                check_port(p, size, &format!("{path}.size (port {})", p.name), &mut report);
            }
            if let Some(s) = t.shell {
                check_shell(s, size, &t.ports, |field| format!("{path}.size (shell.{field})"), |p| format!("{path}.size (port {p}.height)"), &mut report);
            }
        }
        let turn = r.turn % 4;
        let mut room = Room {
            id: r.id.clone(),
            template: *template,
            origin: r.at,
            turn,
            size: if turn % 2 == 1 { [size[1], size[0], size[2]] } else { size },
            openings: vec![],
            platform: t.platform,
            shell: t.shell,
        };
        for p in &t.ports {
            let n = p.face.normal();
            let half = if n[0] != 0 { size[0] / 2 } else { size[1] / 2 };
            let t = rotate(n, 1);
            let local = [n[0] * half + t[0] * p.offset, n[1] * half + t[1] * p.offset];
            let [dx, dy] = rotate(local, turn);
            room.openings.push(openings.len());
            openings.push(Opening {
                room: rooms.len(),
                name: p.name.clone(),
                face: p.face.turned(turn),
                center: [r.at[0] + dx, r.at[1] + dy, r.at[2] + p.sill],
                width: p.width,
                height: p.height,
                connector: None,
                wall: p.wall,
                lintel: p.lintel,
            });
        }
        rooms.push(room);
    }
    let room_of = |name: &str, path: &str, report: &mut Report| -> Option<usize> {
        let r = room_index.get(name).copied();
        if r.is_none() {
            report.error(path, format!("unknown room `{name}`"));
        }
        r
    };
    let spawn = room_of(&map.spawn, &format!("{m}.spawn"), &mut report);
    let exit = room_of(&map.exit, &format!("{m}.exit"), &mut report);

    // Pair openings.
    let mut connectors = vec![];
    if map.connections.len() > MAX_CONNECTORS {
        report.error(format!("{m}.connections"), format!("{} connections exceed {MAX_CONNECTORS}", map.connections.len()));
    }
    for (i, e) in map.connections.iter().enumerate() {
        let path = format!("{m}.connections[{i}]");
        let mut end = |k: usize, name: &str, report: &mut Report| -> Option<usize> {
            let path = format!("{path}[{k}]");
            let Some((room, port)) = name.split_once('.') else {
                report.error(path, format!("`{name}` is not `room.port`"));
                return None;
            };
            let r = room_of(room, &path, report)?;
            let Some(&o) = rooms[r].openings.iter().find(|&&o| openings[o].name == port) else {
                let names: Vec<_> = rooms[r].openings.iter().map(|&o| openings[o].name.as_str()).collect();
                report.error(path, format!("unknown port `{name}` (room `{room}` has {})", names.join(", ")));
                return None;
            };
            if let Some(c) = openings[o].connector {
                report.error(path, format!("`{name}` is already connected by connections[{c}]"));
                return None;
            }
            if rooms[r].curved(openings[o].face) {
                report.error(path, format!("`{name}` is in a curved side of the vault: only its two ends, +Y and -Y, can have connected ports"));
                return None;
            }
            openings[o].connector = Some(i);
            Some(o)
        };
        let (Some(a), Some(b)) = (end(0, &e.from, &mut report), end(1, &e.to, &mut report)) else {
            connectors.push(None);
            continue;
        };
        let (oa, ob) = (&openings[a], &openings[b]);
        let path2 = format!("{path}[2]");
        let mut bad = |message: String| report.error(&path2, message);
        if ob.face != oa.face.opposite() {
            bad(format!("`{}` faces {} but `{}` faces {}: openings must face each other", e.from, oa.face.label(), e.to, ob.face.label()));
            connectors.push(None);
            continue;
        }
        let n = oa.face.normal();
        let d = [ob.center[0] - oa.center[0], ob.center[1] - oa.center[1]];
        let run = d[0] * n[0] + d[1] * n[1];
        let lateral = d[0] * -n[1] + d[1] * n[0];
        let rise = ob.center[2] - oa.center[2];
        let clearance = oa.height.min(ob.height);
        let mut c = Connector {
            kind: Kind::Join,
            from: a,
            to: b,
            start: oa.center,
            dir: n,
            width: oa.width,
            run,
            rise,
            clearance,
            steps: 0,
            tread: 0,
            step_rise: 0,
            railings: false,
            thickness: WALL,
        };
        if lateral != 0 {
            bad(format!("openings are offset {lateral} cm sideways; use an explicit bend room"));
        }
        if oa.width != ob.width {
            bad(format!("opening widths {} and {} differ", oa.width, ob.width));
        }
        if let Some(w) = e.op.width().filter(|&w| w != oa.width) {
            bad(format!("connector width {w} does not match the {} cm openings", oa.width));
        }
        let step_limit = (limits::STEP_HEIGHT * 100.) as i32;
        match e.op {
            Op::Join | Op::Lift => {
                if run != 0 || rise != 0 {
                    bad(format!("a join needs coincident openings, found a {run} cm gap and {rise} cm rise"));
                } else if oa.height != ob.height {
                    bad(format!("a shared doorway needs one height, found {} and {}", oa.height, ob.height));
                } else if e.op == Op::Lift {
                    c.kind = Kind::Lift;
                    for (name, o) in [(&e.from, oa), (&e.to, ob)] {
                        let r = &rooms[o.room];
                        if o.center[2] != r.origin[2] {
                            bad(format!("`{name}` has a sill; a lift stands on the floor"));
                        }
                        if r.platform.is_some() {
                            bad(format!("`{name}` is on a platform; a lift needs a wall"));
                        }
                    }
                } else {
                    // Both rooms draw the wall in the same place. One no wider
                    // than the doorway has none beside it.
                    let name = |w| WALLS.iter().find(|x| x.1 == w).unwrap().0;
                    let beside = |o: &Opening| rooms[o.room].size[(n[0] != 0) as usize] > o.width;
                    if oa.wall != ob.wall && beside(oa) && beside(ob) {
                        bad(format!("a shared doorway needs one wall, found `{}` and `{}`", name(oa.wall), name(ob.wall)));
                    }
                    if oa.lintel != ob.lintel {
                        bad(format!("a shared doorway needs one lintel, found `{}` and `{}`", name(oa.lintel), name(ob.lintel)));
                    }
                }
            }
            Op::Corridor { .. } | Op::Bridge { .. } => {
                if let Op::Bridge { railings, thickness, .. } = e.op {
                    (c.kind, c.railings, c.thickness) = (Kind::Bridge, railings, thickness);
                    if !(DECK.0..=DECK.1).contains(&thickness) {
                        bad(format!("deck {thickness} cm thick is outside {}..={} cm", DECK.0, DECK.1));
                    }
                } else {
                    c.kind = Kind::Corridor;
                }
                if run <= 0 || rise != 0 {
                    bad(format!("a corridor needs a level gap, found run {run} and rise {rise}"));
                }
            }
            Op::Stairs { steps, step_height, step_depth, railings, .. } => {
                c.kind = Kind::Stairs;
                (c.steps, c.tread, c.step_rise, c.railings) = (steps, step_depth, rise.signum() * step_height, railings);
                // Stairs climb toward the higher opening, so the authored
                // steps give the rise's size and the openings its sign.
                let (along, up) = (steps * step_depth, rise.signum() * steps * step_height);
                if steps <= 0 || step_height <= 0 || step_depth <= 0 || step_height > step_limit {
                    bad(format!("{steps} steps of {step_height} × {step_depth} cm exceed the {step_limit} cm step limit or are empty"));
                } else if step_height as f32 > limits::SLOPE_LIMIT * step_depth as f32 {
                    bad(format!("{step_height} cm steps on {step_depth} cm treads are steeper than the walkable limit"));
                } else if rise == 0 || up != rise {
                    bad(format!(
                        "{} → {}: expected {rise:+} cm, got {:+} from {steps} steps of {step_height} cm",
                        e.from,
                        e.to,
                        if rise == 0 { steps * step_height } else { up }
                    ));
                } else if along != run {
                    bad(format!("{} → {}: the openings are {run} cm apart, but {steps} steps of {step_depth} cm cover {along}", e.from, e.to));
                }
            }
            Op::Ramp { length, rise: authored, railings, .. } => {
                c.kind = Kind::Ramp;
                c.railings = railings;
                let (from_z, to_z) = (oa.center[2], ob.center[2]);
                if authored != rise {
                    bad(format!(
                        "{} → {}: a ramp rising {authored:+} cm from Z={from_z} ends at Z={}, but `{}` is at Z={to_z}",
                        e.from,
                        e.to,
                        from_z + authored,
                        e.to
                    ));
                } else if length != run {
                    bad(format!("{} → {}: the openings are {run} cm apart, but the ramp is {length} cm long", e.from, e.to));
                } else if rise == 0 || rise.abs() as f32 > limits::SLOPE_LIMIT * run as f32 {
                    bad(format!("ramp rise {rise} over {run} cm is level or steeper than the walkable limit"));
                }
            }
        }
        connectors.push(Some(c));
    }
    // The wall around a lift is part of its frame, so it is alone on its face.
    for (i, c) in connectors.iter().enumerate() {
        let Some(c) = c.as_ref().filter(|c| c.kind == Kind::Lift) else { continue };
        for o in [c.from, c.to] {
            let (r, face) = (openings[o].room, openings[o].face);
            if rooms[r].openings.iter().any(|&k| k != o && openings[k].face == face && openings[k].connector.is_some()) {
                report.error(format!("{m}.connections[{i}]"), format!("the lift shares a face of `{}` with a connected opening", rooms[r].id));
            }
        }
    }
    report.check()?;
    let connectors: Vec<Connector> = connectors.into_iter().map(Option::unwrap).collect();
    let (spawn, exit) = (spawn.unwrap(), exit.unwrap());

    // Volumes: nothing touches unless a connection joins it.
    let mut report = Report::default();
    // Each volume lists the earlier volumes it may touch.
    // A deck thicker than a wall hangs lower: what passes below keeps
    // WALL from its slab instead of from the floor.
    let slab = |mut v: [i32; 6], deck: i32| {
        v[2] -= (deck - WALL).max(0);
        v
    };
    let mut volumes: Vec<([i32; 6], String, Vec<usize>)> = rooms
        .iter()
        .enumerate()
        .map(|(i, r)| (slab(r.outer(), r.deck()), format!("{m}.rooms[{i}]"), vec![]))
        .collect();
    for (i, c) in connectors.iter().enumerate() {
        let (a, b) = (openings[c.from].room, openings[c.to].room);
        if c.joined() {
            // Rooms that share a doorway touch.
            volumes[a.max(b)].2.push(a.min(b));
        } else {
            volumes.push((slab(c.volume(), c.thickness), format!("{m}.connections[{i}]"), vec![a, b]));
        }
    }
    for (i, (a, pa, touches)) in volumes.iter().enumerate() {
        if a.iter().any(|c| c.abs() > MAX_COORD) {
            report.error(pa, "extends out of range");
        }
        for (j, (b, pb, _)) in volumes[..i].iter().enumerate() {
            if !touches.contains(&j) && !gap(a, b) {
                report.error(pa, format!("intersects {pb} with less than {WALL} cm between them: an unintended connection"));
            }
        }
    }

    // Travel runs both ways, so every room must be reachable from the spawn.
    let graph = Graph {
        id: map.id.clone(),
        templates: templates.iter().map(|t| t.id.clone()).collect(),
        rooms,
        openings,
        connectors,
        spawn,
        exit,
        budget: Budget::default(),
    };
    let reach = graph.reachable(spawn, &[]);
    for (i, r) in graph.rooms.iter().enumerate() {
        if !reach[i] {
            report.error(format!("{m}.rooms[{i}]"), format!("room `{}` is unreachable from the spawn", r.id));
        }
    }
    report.check()?;
    let mut graph = graph;
    graph.budget = graph.estimate();
    let b = graph.budget;
    let mut report = Report::default();
    for (name, used, cap) in [
        ("solids", b.solids, capacity.solids),
        ("supports", b.supports, capacity.supports),
        ("lights", b.lights, capacity.lights),
        ("vertices", b.vertices, capacity.vertices),
    ] {
        if used > cap {
            report.error(m, format!("{used} {name} exceed the capacity of {cap}"));
        }
    }
    report.check()?;
    Ok(graph)
}

impl Graph {
    /// Rooms reachable from `from` while the listed connectors are blocked.
    pub fn reachable(&self, from: usize, blocked: &[usize]) -> Vec<bool> {
        let mut seen = vec![false; self.rooms.len()];
        let mut stack = vec![from];
        seen[from] = true;
        while let Some(r) = stack.pop() {
            for (i, c) in self.connectors.iter().enumerate() {
                if blocked.contains(&i) {
                    continue;
                }
                let (a, b) = (self.openings[c.from].room, self.openings[c.to].room);
                for (x, y) in [(a, b), (b, a)] {
                    if x == r && !seen[y] {
                        seen[y] = true;
                        stack.push(y);
                    }
                }
            }
        }
        seen
    }

    /// Independent loops: connections minus rooms plus one connected graph.
    pub fn loops(&self) -> usize {
        self.connectors.len() + 1 - self.rooms.len()
    }

    /// What the lowered parts generate, counted by their own expansion.
    fn estimate(&self) -> Budget {
        let n = Count::of(&self.parts());
        Budget { solids: n.solids, supports: n.supports, lights: n.lights, vertices: n.vertices }
    }

    /// Lower the resolved graph to structural records (src/structure.rs).
    /// Each room has a solid deck and ceiling slab, a lamp and four walls
    /// outside its clear volume, cut by its connected openings; sealed ones
    /// stay wall. A vault has its shell in place of the ceiling and the two
    /// side walls. A platform has only its deck and optional railings. Each
    /// connector adds its walking surface and, unless it is a bridge, side
    /// walls and a ceiling over the higher floor's clearance: the
    /// conservative volume the compiler checked.
    pub fn parts(&self) -> Vec<Part> {
        self.parts_lit(|_| true)
    }

    /// The parts with the default lamp only in the rooms `lamp` selects: a
    /// themed room brings its own light fixtures (#154).
    pub fn parts_lit(&self, lamp: impl Fn(usize) -> bool) -> Vec<Part> {
        let mut out = vec![];
        for (i, r) in self.rooms.iter().enumerate() {
            let [x0, y0, z0, x1, y1, z1] = r.volume();
            if let Some(deck) = r.platform {
                let t = deck.thickness;
                out.push(Part::new(BOX, [x0, y0, z0 - t], [x1 - x0, y1 - y0, t], [1, 2, 0], SOLID));
                if deck.railings {
                    self.railings(i, &mut out);
                }
                continue;
            }
            out.push(Part::new(BOX, [x0, y0, z0 - WALL], [x1 - x0, y1 - y0, WALL], [1, 2, 0], SOLID));
            if let Some(s) = r.shell {
                // In the room's frame, from the deck's own low corner.
                let k = r.across();
                let size = [r.size[k], r.size[1 - k], r.size[2]];
                let [dx, dy] = rotate([-size[0] / 2, -size[1] / 2], r.turn);
                let mut p = Part::new(VAULT, [r.origin[0] + dx, r.origin[1] + dy, z0], size, [1, 2, if s.strip { 7 } else { -1 }], SOLID);
                p.turn = r.turn;
                p.arg = [s.spring as i16, s.flare as i16, WALL as i16, 0];
                out.push(p);
                if let Some(b) = s.ribs {
                    for i in 0..b.count {
                        let along = b.first + i * b.every - b.width / 2;
                        let [dx, dy] = rotate([-size[0] / 2, along], r.turn);
                        let mut p = Part::new(VAULT, [r.origin[0] + dx, r.origin[1] + dy, z0], [size[0], b.width, size[2]], [2, -1, -1], REST);
                        p.turn = r.turn;
                        p.arg = [s.spring as i16, s.flare as i16, 0, b.depth as i16];
                        out.push(p);
                    }
                }
            } else {
                out.push(Part::new(BOX, [x0, y0, z1], [x1 - x0, y1 - y0, WALL], [1, 2, -1], SOLID));
            }
            if lamp(i) {
                out.push(self.lamp(i));
            }
            for face in Face::ALL {
                self.wall(i, face, &mut out);
            }
        }
        for c in &self.connectors {
            self.lower(c, &mut out);
        }
        out
    }

    // One face's wall, split between its connected openings so each piece
    // cuts one. East and west walls run over the corners, except beside a
    // join, whose room begins there. A wall shared by a join straddles the
    // plane, half into each room, and both rooms emit it. A vault has walls
    // only at its ends, as wide as its flared sides and up to its crown.
    fn wall(&self, room: usize, face: Face, out: &mut Vec<Part>) {
        let r = &self.rooms[room];
        if r.curved(face) {
            return;
        }
        let [x0, y0, z0, x1, y1, z1] = r.volume();
        let n = face.normal();
        let t = rotate(n, 1);
        let joins = |o: &Opening| o.connector.is_some_and(|c| self.connectors[c].joined());
        // How far the wall runs from its centre against and along `t`.
        let flared = r.shell.map(|s| r.size[r.across()] / 2 + s.flare);
        let reach = |dir: [i32; 2]| match n[0] {
            _ if flared.is_some() => flared.unwrap(),
            0 => (x1 - x0) / 2,
            _ if r.openings.iter().map(|&o| &self.openings[o]).any(|o| o.face.normal() == dir && joins(o)) => (y1 - y0) / 2,
            _ => (y1 - y0) / 2 + WALL,
        };
        let (back, length) = (reach(t.map(|v| -v)), reach(t.map(|v| -v)) + reach(t));
        let open: Vec<&Opening> = r
            .openings
            .iter()
            .map(|&o| &self.openings[o])
            .filter(|o| o.face == face && o.connector.is_some())
            .collect();
        // A lift's frame is the whole wall.
        if open.iter().any(|o| self.connectors[o.connector.unwrap()].kind == Kind::Lift) {
            return;
        }
        let joined = open.iter().any(|o| joins(o));
        let out_by = if joined { WALL / 2 } else { WALL };
        let [cx, cy, _] = r.origin;
        let centre = [cx + n[0] * (x1 - x0) / 2, cy + n[1] * (y1 - y0) / 2];
        let start = [centre[0] - t[0] * back + n[0] * out_by, centre[1] - t[1] * back + n[1] * out_by];
        let along = |c: [i32; 3]| (c[0] - start[0]) * t[0] + (c[1] - start[1]) * t[1];
        // The wall's layer follows the cut, so sorting by offset keeps them together.
        let mut cuts: Vec<([i32; 4], [i8; 2])> = open
            .iter()
            .map(|o| {
                // A doorway at floor level is cut through the wall's base too:
                // the connector's own floor or support fills it.
                let sill = if o.center[2] == z0 { 0 } else { o.center[2] - z0 + WALL };
                ([along(o.center) - o.width / 2, o.width, sill, o.center[2] + o.height - (z0 - WALL) - sill], [o.wall, o.lintel])
            })
            .collect();
        cuts.sort();
        let turn = (face as u8 + 1) % 4;
        let mut from = 0;
        for (k, (cut, [layer, lintel])) in cuts.iter().enumerate() {
            let to = cuts.get(k + 1).map_or(length, |(next, _)| (cut[0] + cut[1] + next[0]) / 2);
            let mut p = Part::new(WALL_KIND, [start[0] + t[0] * from, start[1] + t[1] * from, z0 - WALL], [to - from, WALL, z1 - z0 + 2 * WALL], [*layer, 2, -1], SOLID);
            p.turn = turn;
            p.arg = [(cut[0] - from) as i16, cut[1] as i16, cut[2] as i16, cut[3] as i16];
            if lintel != layer {
                // Of its own material: cut the wall to the top and put it there.
                let (low, high) = (cut[2] + cut[3], z1 - z0 + 2 * WALL);
                p.arg[3] = (high - cut[2]) as i16;
                let mut l = Part::new(BOX, [start[0] + t[0] * cut[0], start[1] + t[1] * cut[0], z0 - WALL + low], [cut[1], WALL, high - low], [*lintel, 2, -1], SOLID);
                l.turn = turn;
                out.push(l);
            }
            out.push(p);
            from = to;
        }
        if cuts.is_empty() {
            let mut p = Part::new(BOX, [start[0], start[1], z0 - WALL], [length, WALL, z1 - z0 + 2 * WALL], [1, 2, -1], SOLID);
            p.turn = turn;
            out.push(p);
        }
    }

    // A platform's railings, just outside its clear area and broken by each
    // connected opening, where a connector's own railings or walls continue.
    // East and west railings run over the corners.
    fn railings(&self, room: usize, out: &mut Vec<Part>) {
        let r = &self.rooms[room];
        let v = r.volume();
        for face in Face::ALL {
            let n = face.normal();
            // The axis the railing runs along, and the one it faces.
            let (along, across) = if n[0] != 0 { (1, 0) } else { (0, 1) };
            let over = if along == 1 { RAILING } else { 0 };
            let (start, end) = (v[along] - over, v[along + 3] + over);
            // An opening that reaches a corner takes the overrun with it.
            let mut cuts: Vec<(i32, i32)> = r
                .openings
                .iter()
                .map(|&o| &self.openings[o])
                .filter(|o| o.face == face && o.connector.is_some())
                .map(|o| (o.center[along] - o.width / 2, o.center[along] + o.width / 2))
                .map(|(a, b)| (if a <= v[along] { start } else { a }, if b >= v[along + 3] { end } else { b }))
                .collect();
            cuts.sort();
            cuts.push((end, end));
            let edge = if n[across] > 0 { v[across + 3] } else { v[across] - RAILING };
            let mut from = start;
            for (a, b) in cuts {
                if a > from {
                    let (mut lo, mut size) = ([0, 0, v[2]], [0, 0, RAILING_HEIGHT]);
                    (lo[along], size[along]) = (from, a - from);
                    (lo[across], size[across]) = (edge, RAILING);
                    out.push(Part::new(BOX, lo, size, [2; 3], SOLID));
                }
                from = from.max(b);
            }
        }
    }

    // A connector in its own frame: local X climbs (stairs and ramps are
    // written from their low end), local Y spans the clear width.
    fn lower(&self, c: &Connector, out: &mut Vec<Part>) {
        if c.kind == Kind::Lift {
            return self.lift_frame(c, out);
        }
        if c.kind == Kind::Join {
            return;
        }
        let (start, dir, rise) = if c.rise < 0 { (c.end(), c.dir.map(|d| -d), -c.rise) } else { (c.start, c.dir, c.rise) };
        let turn = Face::ALL.iter().position(|f| f.normal() == dir).unwrap() as u8;
        let left = rotate(dir, 1);
        let (w, run) = (c.width, c.run);
        let origin = [start[0] - left[0] * w / 2, start[1] - left[1] * w / 2, start[2]];
        let part = |kind, lo: [i32; 3], size, mat, flags, arg| {
            let [x, y] = rotate([lo[0], lo[1]], turn);
            let mut p = Part::new(kind, [origin[0] + x, origin[1] + y, origin[2] + lo[2]], size, mat, flags);
            (p.turn, p.arg) = (turn, arg);
            p
        };
        let none = [0; 4];
        out.push(match c.kind {
            Kind::Stairs => part(STAIRS, [0; 3], [run, w, rise], [2, -1, 0], WALK, [c.steps as i16, 0, 0, 0]),
            Kind::Ramp => part(RAMP, [0; 3], [run, w, rise], [2, 2, 0], WALK, none),
            _ => part(BOX, [0, 0, -c.thickness], [run, w, c.thickness], [1, 2, 0], SOLID, none),
        });
        if c.kind == Kind::Bridge {
            if c.railings {
                for y in [-RAILING, w] {
                    out.push(part(BOX, [0, y, 0], [run, RAILING, RAILING_HEIGHT], [2; 3], SOLID, none));
                }
            }
            return;
        }
        let height = rise + c.clearance;
        for y in [-WALL, w] {
            out.push(part(BOX, [0, y, -WALL], [run, WALL, height + 2 * WALL], [1, -1, -1], SOLID, none));
        }
        out.push(part(BOX, [0, 0, height], [run, w, WALL], [1, 2, -1], SOLID, none));
        // Over a stair or ramp's low end the shaft is taller than the lower
        // room's wall: cap the gap between that wall's top and the ceiling,
        // or the room's lamp-lit shaft opens onto the void (#156). Out of
        // reach, so drawn only.
        if rise > 0 {
            let low = &self.rooms[self.openings[if c.rise < 0 { c.to } else { c.from }].room];
            let top = low.volume()[5] + WALL - start[2];
            if top < height + WALL {
                out.push(part(BOX, [-WALL, -WALL, top], [WALL, w + 2 * WALL, height + WALL - top], [1, -1, -1], 0, none));
            }
        }
        // Handrails along the walls are trim: the walls already block.
        if c.railings {
            for y in [5, w - 5] {
                out.push(part(RAIL, [0, y, 0], [run, 0, rise], [2, -1, -1], 0, [90, 5, 0, 0]));
            }
        }
    }

    // The wall and frame of a lift, centred on the plane its rooms share: a
    // bulkhead as wide and tall as the larger room, jambs with a guide light
    // through each, and a strip of trim on each side of the slab's slot.
    fn lift_frame(&self, c: &Connector, out: &mut Vec<Part>) {
        let rooms = [c.from, c.to].map(|o| &self.rooms[self.openings[o].room]);
        let across = (c.dir[0] != 0) as usize;
        let [a, b] = rooms.map(|r| r.outer());
        let wall = [a[across].min(b[across]), a[across + 3].max(b[across + 3])];
        let (floor, top) = (c.start[2], a[5].max(b[5]) + WALL);
        let (centre, half) = (c.start[across], c.width / 2);
        let (jamb, frame, height) = (half + LIFT_JAMB, c.clearance + LIFT_JAMB, c.clearance);
        // `span` runs across the way and `depth` along it, from the plane.
        let mut part = |span: [i32; 2], depth: [i32; 2], z: [i32; 2], mat, flags| {
            let (mut at, mut size) = ([0, 0, floor + z[0]], [0, 0, z[1] - z[0]]);
            (at[across], size[across]) = (span[0], span[1] - span[0]);
            (at[1 - across], size[1 - across]) = (c.start[1 - across] + depth[0], depth[1] - depth[0]);
            out.push(Part::new(BOX, at, size, mat, flags));
        };
        for span in [[wall[0], centre - jamb], [centre + jamb, wall[1]]] {
            part(span, [-WALL, WALL], [0, top - floor], [1, -1, -1], SOLID);
        }
        part([centre - jamb, centre + jamb], [-WALL, WALL], [frame, top - floor], [1, 2, -1], 0);
        for side in [-1, 1] {
            let beside = |from: i32, to: i32| if side > 0 { [centre + from, centre + to] } else { [centre - to, centre - from] };
            part(beside(half, jamb), [-LIFT_DEPTH, LIFT_DEPTH], [0, frame], [2, -1, 2], SOLID | REST);
            // The light shows on both faces of its jamb.
            part(beside(half + 12, half + 28), [-LIFT_DEPTH - 2, LIFT_DEPTH + 2], [40, height - 40], [9; 3], FIT);
            let strip = if side > 0 { [LIFT_SLOT, LIFT_DEPTH] } else { [-LIFT_DEPTH, -LIFT_SLOT] };
            part([centre - half, centre + half], strip, [height, frame], [2, 2, -1], 0);
        }
    }

    /// The closed slab of the lift through connector `c`, which rises out of
    /// its doorway. Layer 6 tells the vertex shaders to move it.
    pub fn lift(&self, c: usize, target: i8) -> Part {
        let mut p = self.door(self.connectors[c].from, target);
        p.mat = [6; 3];
        p
    }

    /// A room's default lamp: trim under the ceiling's centre.
    pub fn lamp(&self, room: usize) -> Part {
        let r = &self.rooms[room];
        let [cx, cy, _] = r.origin;
        Part::new(BOX, [cx - 70, cy - 35, r.volume()[5] - 20], [140, 70, 20], [2, 4, 2], FIT | LIGHT)
    }

    /// A closed destructible door filling `opening`'s doorway in the wall
    /// plane: drawn, hit and solid until target `target` is destroyed. Like
    /// the wall, it straddles the plane where two rooms share the doorway.
    pub fn door(&self, opening: usize, target: i8) -> Part {
        let o = &self.openings[opening];
        let n = o.face.normal();
        let t = rotate(n, 1);
        let joined = o.connector.is_some_and(|c| self.connectors[c].joined());
        let out_by = if joined { WALL / 2 } else { WALL };
        let at = [o.center[0] - t[0] * o.width / 2 + n[0] * out_by, o.center[1] - t[1] * o.width / 2 + n[1] * out_by, o.center[2]];
        let mut p = Part::new(BOX, at, [o.width, WALL, o.height], [8, -1, 8], FIT | SOLID);
        p.turn = (o.face as u8 + 1) % 4;
        p.target = target;
        p
    }

    /// Dense i16 records with no source names. Header, then one record per
    /// room, opening and connector in source order:
    /// - header: version, rooms, openings, connectors, spawn, exit
    /// - room: template, turn, x, y, z, X extent, Y extent, clear height,
    ///   platform deck thickness or 0 for an enclosed room, railings. A
    ///   vault's shell is only in `parts` and the listing.
    /// - opening: room, face, x, y, z, width, height, connector or -1
    /// - connector: kind, from, to, x, y, z, dx, dy, width, run, rise,
    ///   clearance, steps, tread, step rise, railings, floor thickness
    pub fn records(&self) -> Vec<i16> {
        let mut out: Vec<i32> = vec![
            RECORD_VERSION as i32,
            self.rooms.len() as i32,
            self.openings.len() as i32,
            self.connectors.len() as i32,
            self.spawn as i32,
            self.exit as i32,
        ];
        for r in &self.rooms {
            out.extend([r.template as i32, r.turn as i32]);
            out.extend(r.origin);
            out.extend(r.size);
            out.extend(r.platform.map_or([0, 0], |p| [p.thickness, p.railings as i32]));
        }
        for o in &self.openings {
            out.extend([o.room as i32, o.face as i32]);
            out.extend(o.center);
            out.extend([o.width, o.height, o.connector.map_or(-1, |c| c as i32)]);
        }
        for c in &self.connectors {
            out.extend([c.kind as i32, c.from as i32, c.to as i32]);
            out.extend(c.start);
            out.extend(c.dir);
            out.extend([c.width, c.run, c.rise, c.clearance, c.steps, c.tread, c.step_rise, c.railings as i32, c.thickness]);
        }
        out.into_iter().map(|w| i16::try_from(w).expect("record word range")).collect()
    }

    /// Readable listing for diagnostics, keyed by dense room index and port.
    pub fn listing(&self) -> String {
        let mut s = String::new();
        let v = |p: [i32; 3]| format!("({},{},{})", p[0], p[1], p[2]);
        for (i, r) in self.rooms.iter().enumerate() {
            let deck = r.platform.map_or(String::new(), |p| format!("  platform deck={} railings={}", p.thickness, p.railings));
            let shell = r.shell.map_or(String::new(), |s| format!("  shell=vault spring={} flare={} strip={}", s.spring, s.flare, s.strip));
            writeln!(s, "ROOM    {i}  id={}  template={}  at={}  turn={}  size={}{deck}{shell}", r.id, self.templates[r.template], v(r.origin), r.turn, v(r.size)).unwrap();
        }
        let port = |o: usize| format!("{}.{}", self.openings[o].room, self.openings[o].name);
        for o in self.openings.iter().filter(|o| o.connector.is_none()) {
            writeln!(s, "SEALED  {}.{}  face={}  center={}", o.room, o.name, o.face.label(), v(o.center)).unwrap();
        }
        for c in &self.connectors {
            let head = format!(
                "from={}  to={}  start={}  dir=({},{})\n        width={}",
                port(c.from), port(c.to), v(c.start), c.dir[0], c.dir[1], c.width
            );
            match c.kind {
                Kind::Join => writeln!(s, "JOIN    from={}  to={}  at={}", port(c.from), port(c.to), v(c.start)),
                Kind::Lift => writeln!(s, "LIFT    from={}  to={}  at={}", port(c.from), port(c.to), v(c.start)),
                Kind::Corridor => writeln!(s, "CORRIDOR {head}  run={}  clearance={}", c.run, c.clearance),
                Kind::Stairs => writeln!(
                    s,
                    "STAIRS  {head}  count={}  tread={}  risePerStep={}\n        end={}",
                    c.steps, c.tread, c.step_rise, v(c.end())
                ),
                Kind::Ramp => writeln!(s, "RAMP    {head}  run={}  rise={}\n        end={}", c.run, c.rise, v(c.end())),
                Kind::Bridge => writeln!(s, "BRIDGE  {head}  run={}  deck={}  railings={}", c.run, c.thickness, c.railings),
            }
            .unwrap();
        }
        writeln!(s, "SPAWN   {}  EXIT {}", self.spawn, self.exit).unwrap();
        s
    }
}

// ----- In-memory fixtures -----

/// The junction and hall templates of #153.
pub fn templates() -> Vec<Template> {
    let port = |name, face| PortDef::new(name, face, 300, 300);
    vec![
        Template {
            id: "junction".into(),
            size: Some([600, 600, 450]),
            ports: Some(vec![
                port("n", Face::North),
                port("s", Face::South),
                port("e", Face::East),
                port("w", Face::West),
            ]),
            ..Template::default()
        },
        Template { id: "hall".into(), extends: Some("junction".into()), size: Some([1000, 1200, 600]), ..Template::default() },
    ]
}

pub const CORRIDOR: Op = Op::Corridor { width: 300 };
pub const BRIDGE: Op = Op::Bridge { width: 300, railings: true, thickness: WALL };

/// The five-room freight loop of #153: a main route through the cargo hall
/// and an enclosed service tunnel 4 m up, climbed by stairs and left by a
/// ramp. Both rejoin at `join`.
pub fn freight() -> Map {
    let room = RoomDef::new;
    Map {
        id: "freight".into(),
        spawn: "fork".into(),
        exit: "join".into(),
        rooms: vec![
            room("fork", "junction", [0, 0, 0]),
            room("cargo", "hall", [0, 1200, 0]),
            room("a", "junction", [-1800, 0, 400]),
            room("b", "junction", [-1800, 2400, 400]),
            room("join", "junction", [0, 2400, 0]),
        ],
        connections: vec![
            Edge::new("fork.n", "cargo.s", CORRIDOR),
            Edge::new("cargo.n", "join.s", CORRIDOR),
            Edge::new(
                "fork.w",
                "a.e",
                Op::Stairs { width: 300, steps: 20, step_height: 20, step_depth: 60, railings: true },
            ),
            Edge::new("a.n", "b.s", CORRIDOR),
            Edge::new("b.e", "join.w", Op::Ramp { width: 300, length: 1200, rise: -400, railings: true }),
        ],
    }
}

/// The overpass of #151 as a graph: a lower walkway runs east–west at Z=0
/// under a deck that crosses north–south at Z=400 through the origin. Both
/// are open bridges, so the lower path sees the deck's underside. The floors
/// connect only through stairs at the north-east corner.
pub fn overpass(deck: i32) -> Map {
    let room = RoomDef::new;
    let steps = deck / 20;
    Map {
        id: "overpass".into(),
        spawn: "w".into(),
        exit: "n".into(),
        rooms: vec![
            room("w", "junction", [-1500, 0, 0]),
            room("e", "junction", [1500, 0, 0]),
            room("s", "junction", [0, -1500, deck]),
            room("n", "junction", [0, 1500, deck]),
            room("ne", "junction", [1500, 1500, deck]),
        ],
        connections: vec![
            Edge::new("w.e", "e.w", BRIDGE),
            Edge::new("s.n", "n.s", BRIDGE),
            Edge::new(
                "e.n",
                "ne.s",
                Op::Stairs { width: 300, steps, step_height: 20, step_depth: 900 / steps, railings: true },
            ),
            Edge::new("ne.w", "n.e", CORRIDOR),
        ],
    }
}

/// Rotate a whole map by quarter turns about the world origin, then move it.
pub fn transformed(map: &Map, turn: u8, offset: [i32; 3]) -> Map {
    let mut map = map.clone();
    for r in &mut map.rooms {
        let [x, y] = rotate([r.at[0], r.at[1]], turn);
        r.at = [x + offset[0], y + offset[1], r.at[2] + offset[2]];
        r.turn = (r.turn + turn) % 4;
    }
    map
}

#[cfg(test)]
mod tests {
    use super::*;

    fn freight_graph() -> Graph {
        compile(&templates(), &freight()).unwrap()
    }

    fn errors(templates: &[Template], map: &Map) -> Vec<String> {
        compile(templates, map).unwrap_err().iter().map(|d| d.to_string()).collect()
    }

    fn rejects(edit: impl FnOnce(&mut Vec<Template>, &mut Map), expected: &str) {
        let (mut t, mut m) = (templates(), freight());
        edit(&mut t, &mut m);
        let found = errors(&t, &m);
        assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
    }

    fn room(g: &Graph, id: &str) -> usize {
        g.rooms.iter().position(|r| r.id == id).unwrap()
    }

    #[test]
    fn freight_loop_resolves_the_worked_example() {
        let g = freight_graph();
        assert_eq!((g.rooms.len(), g.openings.len(), g.connectors.len(), g.loops()), (5, 20, 5, 1));
        // The hall inherits its ports and recomputes the face centres.
        let cargo = &g.rooms[1];
        let s = &g.openings[cargo.openings[1]];
        assert_eq!((s.name.as_str(), s.center), ("s", [0, 600, 0]));
        let runs: Vec<_> = g.connectors.iter().map(|c| (c.kind, c.run, c.rise)).collect();
        assert_eq!(
            runs,
            [
                (Kind::Corridor, 300, 0),
                (Kind::Corridor, 300, 0),
                (Kind::Stairs, 1200, 400),
                (Kind::Corridor, 1800, 0),
                (Kind::Ramp, 1200, -400),
            ]
        );
        // Ten openings are used, the other ten are sealed.
        assert_eq!(g.openings.iter().filter(|o| o.connector.is_none()).count(), 10);
        let listing = g.listing();
        let stairs = "STAIRS  from=0.w  to=2.e  start=(-300,0,0)  dir=(-1,0)\n        \
                      width=300  count=20  tread=60  risePerStep=20\n        end=(-1500,0,400)";
        assert!(listing.contains(stairs), "{listing}");
        // Counted by expanding the lowered parts: per room a deck, ceiling and
        // lamp, walls, and per doorway a lintel and two jambs; the stairs and
        // ramp each cap their shaft over the lower room, and they
        // are the only sloped supports.
        assert_eq!(g.budget, Budget { solids: 68, supports: 2, lights: 5, vertices: 2814 });
    }

    #[test]
    fn each_route_connects_while_the_other_is_blocked() {
        let g = freight_graph();
        let (fork, join) = (room(&g, "fork"), room(&g, "join"));
        let main = [0, 1];
        let service = [2, 3, 4];
        for blocked in [&main[..], &service[..]] {
            assert!(g.reachable(fork, blocked)[join]);
            assert!(g.reachable(join, blocked)[fork], "backwards");
        }
        // Blocking one edge of each route cuts the loop.
        assert!(!g.reachable(fork, &[1, 3])[join]);
        assert!(!g.reachable(join, &[0, 4])[fork]);
    }

    #[test]
    fn compilation_is_deterministic() {
        let (a, b) = (freight_graph(), freight_graph());
        assert_eq!(a, b);
        assert_eq!(a.records(), b.records());
        assert_eq!(a.records()[..6], [2, 5, 20, 5, 0, 4]);
        assert_eq!(a.records().len(), 6 + 5 * 10 + 20 * 8 + 5 * 17);
    }

    #[test]
    fn rotated_and_translated_maps_keep_their_connections() {
        let base = freight_graph();
        for turn in 0..4 {
            let offset = [700, -1300, 200];
            let g = compile(&templates(), &transformed(&freight(), turn, offset)).unwrap();
            for (a, b) in base.openings.iter().zip(&g.openings) {
                let [x, y] = rotate([a.center[0], a.center[1]], turn);
                assert_eq!(b.center, [x + offset[0], y + offset[1], a.center[2] + offset[2]]);
                assert_eq!((b.face, b.connector), (a.face.turned(turn), a.connector));
            }
            for (a, b) in base.connectors.iter().zip(&g.connectors) {
                assert_eq!((b.run, b.rise, b.dir), (a.run, a.rise, rotate(a.dir, turn)));
            }
            assert_eq!(g.budget, base.budget);
        }
    }

    #[test]
    fn overpass_crosses_without_connecting_floors() {
        for turn in 0..4 {
            let map = transformed(&overpass(400), turn, [-900, 2500, 100]);
            let g = compile(&templates(), &map).unwrap();
            let (lower, deck) = (&g.connectors[0], &g.connectors[1]);
            let (a, b) = (lower.volume(), deck.volume());
            // The deck passes over the lower passage with room for its slab.
            assert!(b[2] - a[5] >= WALL && a[2] == 100 && b[2] == 500);
            // Blocking the stairs leaves the floors disconnected.
            let (w, n) = (room(&g, "w"), room(&g, "n"));
            assert!(g.reachable(w, &[])[n]);
            assert!(!g.reachable(w, &[2])[n] && !g.reachable(n, &[2])[w]);
        }
        // Lowering the deck by a metre runs it into the passage below.
        let low = errors(&templates(), &overpass(300));
        assert_eq!(low, ["overpass.connections[1]: intersects overpass.connections[0] with less than 20 cm between them: an unintended connection"]);
    }

    #[test]
    fn diagnose_missing_endpoints() {
        rejects(|_, m| m.connections[2].to = "a.x".into(), "freight.connections[2][1]: unknown port `a.x` (room `a` has n, s, e, w)");
        rejects(|_, m| m.connections[0].from = "nowhere.n".into(), "freight.connections[0][0]: unknown room `nowhere`");
        rejects(|_, m| m.connections[0].from = "fork".into(), "is not `room.port`");
        rejects(|_, m| m.connections[1].to = "join.w".into(), "freight.connections[4][1]: `join.w` is already connected by connections[1]");
        rejects(|_, m| m.spawn = "lift".into(), "freight.spawn: unknown room `lift`");
        rejects(|_, m| m.rooms[2].template = "bend".into(), "freight.rooms[2].template: unknown template `bend`");
        rejects(|_, m| m.rooms[3].id = "a".into(), "freight.rooms[3].id: duplicate room ID `a`");
    }

    #[test]
    fn diagnose_incompatible_joins() {
        // Facing the same way.
        rejects(|_, m| m.rooms[2].turn = 2, "`fork.w` faces -X but `a.e` faces -X");
        // Shift the upper tunnel sideways.
        rejects(|_, m| m.rooms[3].at[0] += 100, "offset");
        rejects(|_, m| m.connections[0].op = Op::Corridor { width: 250 }, "connector width 250 does not match the 300 cm openings");
        rejects(|_, m| m.rooms[3].at[2] = 420, "freight.connections[3][2]: a corridor needs a level gap");
        rejects(
            |_, m| m.connections[2].op = Op::Stairs { width: 300, steps: 10, step_height: 40, step_depth: 120, railings: false },
            "exceed the 30 cm step limit",
        );
        rejects(
            |_, m| m.connections[2].op = Op::Stairs { width: 300, steps: 20, step_height: 20, step_depth: 50, railings: false },
            "freight.connections[2][2]: fork.w → a.e: the openings are 1200 cm apart, but 20 steps of 50 cm cover 1000",
        );
        // Written backwards, the ramp climbs.
        rejects(|_, m| m.connections[4] = Edge::new("join.w", "b.e", m.connections[4].op), "join.w → b.e: a ramp rising -400 cm from Z=0 ends at Z=-400, but `b.e` is at Z=400");
        // One step short of the 4 m climb (#155).
        rejects(
            |_, m| m.connections[2].op = Op::Stairs { width: 300, steps: 19, step_height: 20, step_depth: 60, railings: true },
            "freight.connections[2][2]: fork.w → a.e: expected +400 cm, got +380 from 19 steps of 20 cm",
        );
        rejects(
            |_, m| m.connections[4].op = Op::Ramp { width: 300, length: 1200, rise: 400, railings: true },
            "freight.connections[4][2]: b.e → join.w: a ramp rising +400 cm from Z=400 ends at Z=800, but `join.w` is at Z=0",
        );
        rejects(|t, _| t[0].ports.as_mut().unwrap()[3].width = 280, "opening widths 300 and 280 differ");
    }

    #[test]
    fn diagnose_templates_and_volumes() {
        rejects(|t, _| t[0].extends = Some("hall".into()), "templates.junction.extends: inheritance cycle junction → hall → junction");
        rejects(|t, _| t[1].extends = Some("bend".into()), "templates.hall.extends: unknown template `bend`");
        rejects(|t, _| t[0].ports.as_mut().unwrap()[1].name = "n".into(), "templates.junction.ports.n: duplicate port name");
        rejects(|t, _| t[0].ports.as_mut().unwrap()[0].offset = 200, "templates.junction.ports.n.width");
        rejects(|t, _| t[0].ports.as_mut().unwrap()[0].height = 460, "templates.junction.ports.n.height");
        rejects(|t, _| t[1].size = Some([1000, 1201, 600]), "templates.hall.size");
        // A hall wide enough to reach the upper tunnel would open a lateral
        // shortcut between the routes.
        rejects(
            |_, m| m.rooms[1].size = Some([3400, 1200, 600]),
            "freight.connections[3]: intersects freight.rooms[1] with less than 20 cm",
        );
        // A dead end with no connection is unreachable.
        rejects(|_, m| m.rooms.push(RoomDef::new("store", "junction", [-4000, 0, 400])), "room `store` is unreachable from the spawn");
        let errors = compile_within(&templates(), &freight(), Budget { lights: 4, ..Budget::CAPACITY }).unwrap_err();
        assert_eq!(errors[0].to_string(), "freight: 5 lights exceed the capacity of 4");
        // Counts come from the generated parts, so one solid too many fails the build.
        let errors = compile_within(&templates(), &freight(), Budget { solids: 67, ..Budget::CAPACITY }).unwrap_err();
        assert_eq!(errors[0].to_string(), "freight: 68 solids exceed the capacity of 67");
    }

    #[test]
    fn decks_keep_their_slab_clear_of_paths_below() {
        // At 360 cm the deck clears the 300 cm passage by 60 cm: room for a
        // 50 cm girder but not a 70 cm one.
        let with = |thickness| {
            let mut map = overpass(360);
            map.connections[1].op = Op::Bridge { width: 300, railings: true, thickness };
            compile(&templates(), &map)
        };
        assert!(with(WALL).is_ok() && with(50).is_ok());
        let errors: Vec<_> = with(70).unwrap_err().iter().map(|d| d.to_string()).collect();
        assert_eq!(errors, ["overpass.connections[1]: intersects overpass.connections[0] with less than 20 cm between them: an unintended connection"]);
        let errors = with(0).unwrap_err();
        assert!(errors[0].to_string().contains("deck 0 cm thick is outside 5..=100 cm"), "{errors:?}");
        // The deck hangs from the walking surface, so the listing and the
        // part both carry the depth.
        let g = with(50).unwrap();
        assert!(g.listing().contains("BRIDGE  from=2.n  to=3.s  start=(0,-1200,360)  dir=(0,1)\n        width=300  run=2400  deck=50  railings=true"));
        assert!(g.parts().iter().any(|p| p.at[2] == 310 && p.size[2] == 50));
    }

    #[test]
    fn platforms_are_open_decks_with_railings_around_their_openings() {
        let mut t = templates();
        let port = |name, face| PortDef::new(name, face, 300, 300);
        t.push(Template {
            id: "landing".into(),
            size: Some([600, 600, 300]),
            ports: Some(vec![port("n", Face::North), port("s", Face::South), port("e", Face::East)]),
            platform: Some(Platform { thickness: 30, railings: true }),
            ..Template::default()
        });
        // Bend B of the freight loop as an open landing: the tunnel arrives
        // from the south, the ramp leaves east, and the north stays railed.
        let mut map = freight();
        map.rooms[3].template = "landing".into();
        let g = compile(&t, &map).unwrap();
        let b = &g.rooms[3];
        assert_eq!(b.platform, Some(Platform { thickness: 30, railings: true }));
        assert!(g.listing().contains("size=(600,600,300)  platform deck=30 railings=true"));
        let [x0, y0, z0, x1, y1, _] = b.volume();
        let inside = |p: &Part| (x0 - 5..=x1 + 5).contains(&(p.at[0] as i32)) && (y0 - 5..=y1 + 5).contains(&(p.at[1] as i32)) && p.at[2] as i32 >= z0 - 30 && (p.at[2] as i32) <= z0;
        let mine: Vec<_> = g.parts().into_iter().filter(|p| inside(p) && p.kind == BOX && p.turn == 0).collect();
        // A deck 30 cm deep and five railings: the full west side, the
        // north side, the east side either side of the ramp and the south
        // side either side of the tunnel. No walls, ceiling or lamp.
        let sizes: Vec<_> = mine.iter().map(|p| (p.at.map(i32::from), p.size.map(i32::from))).collect();
        assert_eq!(
            sizes,
            [
                ([-2100, 2100, 370], [600, 600, 30]),
                ([-1500, 2095, 400], [5, 155, 100]),
                ([-1500, 2550, 400], [5, 155, 100]),
                ([-2100, 2700, 400], [600, 5, 100]),
                ([-2105, 2095, 400], [5, 610, 100]),
                ([-2100, 2095, 400], [150, 5, 100]),
                ([-1650, 2095, 400], [150, 5, 100]),
            ]
        );
        assert!(mine.iter().all(|p| p.flags & SOLID != 0 && p.flags & LIGHT == 0));
        assert_eq!(g.budget.lights, 4);
        // A platform's openings are at deck level, and its deck is bounded.
        let n = &mut t[2].ports.as_mut().unwrap()[0];
        (n.sill, n.height) = (20, 280);
        t[2].platform = Some(Platform { thickness: 120, railings: false });
        let errors: Vec<_> = compile(&t, &map).unwrap_err().iter().map(|d| d.to_string()).collect();
        assert_eq!(
            errors,
            [
                "templates.landing.platform.thickness: deck 120 cm thick is outside 5..=100 cm",
                "templates.landing.ports.n.sill: a platform's openings are at deck level",
            ]
        );
    }

    #[test]
    fn stairs_stay_within_the_walkable_slope() {
        rejects(
            |_, m| {
                m.rooms[2].at[0] = -600;
                m.rooms[3].at[0] = -600;
                m.connections[2].op = Op::Stairs { width: 300, steps: 20, step_height: 20, step_depth: 0, railings: false };
            },
            "20 steps of 20 × 0 cm exceed the 30 cm step limit or are empty",
        );
        // 15 cm treads under 20 cm risers climb at 53 degrees.
        let mut map = freight();
        for r in &mut map.rooms[2..4] {
            r.at[0] = -600;
        }
        map.connections[2].op = Op::Stairs { width: 300, steps: 20, step_height: 20, step_depth: 15, railings: false };
        let found = errors(&templates(), &map);
        assert!(found.contains(&"freight.connections[2][2]: 20 cm steps on 15 cm treads are steeper than the walkable limit".into()), "{found:#?}");
    }

    #[test]
    fn optional_dead_end_and_join_rooms() {
        let mut map = freight();
        // A store off the upper tunnel's bend, sharing a doorway with it.
        map.rooms.push(RoomDef::new("store", "junction", [-2400, 0, 400]));
        map.connections.push(Edge::new("a.w", "store.e", Op::Join));
        let g = compile(&templates(), &map).unwrap();
        assert_eq!((g.connectors[5].kind, g.connectors[5].run, g.loops()), (Kind::Join, 0, 1));
        assert!(g.listing().contains("JOIN    from=2.w  to=5.e  at=(-2100,0,400)"));
        // The store hangs off the service route only.
        assert!(!g.reachable(room(&g, "store"), &[2, 3])[0]);
    }

    /// The freight loop with its cargo hall as a vault of the corridor's size.
    fn vaulted() -> (Vec<Template>, Map) {
        let (mut t, m) = (templates(), freight());
        t[1].size = Some([1000, 1200, 620]);
        t[1].shell = Some(Shell { spring: 320, flare: 100, strip: true, ribs: None });
        (t, m)
    }

    #[test]
    fn a_vault_lowers_to_a_deck_a_shell_and_two_wide_end_walls() {
        let (t, m) = vaulted();
        let box_hall = Shell { spring: 320, flare: 0, strip: false, ribs: None };
        assert_eq!([0, 300, 500, 600, 601, -500].map(|x| clear_height(t[1].shell, [1000, 1200, 620], x)), [620, 579, 485, 320, 0, 485]);
        assert_eq!(clear_height(None, [1000, 1200, 620], 700), 620);
        for turn in 0..4 {
            let g = compile(&t, &transformed(&m, turn, [700, -1300, 200])).unwrap();
            let r = &g.rooms[1];
            // The clear volume stays the box over the deck; other rooms and
            // the lights see the flared walls too.
            let (v, o) = (r.volume(), r.outer());
            let k = turn as usize % 2;
            assert_eq!((v[k + 3] - v[k], v[4 - k] - v[1 - k]), (1000, 1200));
            assert_eq!((o[k + 3] - o[k], o[4 - k] - o[1 - k], o[5]), (1200, 1200, v[5]));
            let mine: Vec<_> = g.parts().into_iter().filter(|p| {
                let far = p.point(p.size.map(i32::from));
                (0..2).all(|k| p.at[k] as i32 + far[k] > 2 * v[k] - 40 && p.at[k] as i32 + far[k] < 2 * v[k + 3] + 40)
            }).collect();
            let kinds: Vec<_> = mine.iter().map(|p| (p.kind, p.size.map(i32::from))).collect();
            let deck = if k == 0 { [1000, 1200, 20] } else { [1200, 1000, 20] };
            let end = (WALL_KIND, [1200, 20, 660]);
            assert_eq!(kinds, [(BOX, deck), (VAULT, [1000, 1200, 620]), (BOX, [140, 70, 20]), end, end], "turn {turn}");
            assert_eq!((mine[1].arg, mine[1].turn), ([320, 100, 20, 0], turn));
            // Two boxes stand beside the deck, each 100 cm of slope and a wall wide.
            let c = Count::of(&mine[1..2]);
            assert_eq!((c.vertices, c.solids), (6 * 31, 2));
            assert!(g.listing().contains("  shell=vault spring=320 flare=100 strip=true\n"));
        }
        // Without strips there are two quads less. Without a flare the boxes
        // still stand a wall thick.
        let (mut t, m) = vaulted();
        t[1].shell = Some(box_hall);
        let g = compile(&t, &m).unwrap();
        let c = Count::of(&g.parts().into_iter().filter(|p| p.kind == VAULT).collect::<Vec<_>>());
        assert_eq!((c.vertices, c.solids), (6 * 29, 2));
    }

    #[test]
    fn flared_walls_keep_clear_of_other_rooms() {
        // A store beside the hall, as far as a wall allows, then 2 cm closer.
        let near = |shell: bool, x: i32| {
            let (mut t, mut m) = vaulted();
            if !shell {
                t[1].shell = None;
            }
            m.rooms.push(RoomDef::new("store", "junction", [x, 1200, 0]));
            errors(&t, &m).iter().any(|e| e == "freight.rooms[5]: intersects freight.rooms[1] with less than 20 cm between them: an unintended connection")
        };
        let clear = 600 + WALL + 300;
        assert_eq!([near(true, clear), near(true, clear - 2), near(true, -clear), near(true, 2 - clear)], [false, true, false, true]);
        // Only the flared walls touch: the box hall leaves room there.
        assert!(!near(false, clear - 2));
        // In front of its ends the vault is as long as its deck.
        let (t, mut m) = vaulted();
        m.connections.remove(0);
        m.connections[0].from = "cargo.n".into();
        m.rooms[0].at = [0, 1200 - 600 - WALL - 300, 0];
        assert!(!errors(&t, &m).iter().any(|e| e.contains("freight.rooms[1]: intersects freight.rooms[0]")));
    }

    #[test]
    fn diagnose_vaults() {
        let fails = |edit: &dyn Fn(&mut Vec<Template>, &mut Map), expected: &str| {
            let (mut t, mut m) = vaulted();
            edit(&mut t, &mut m);
            let found = errors(&t, &m);
            assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
        };
        let shell = |spring, flare| Some(Shell { spring, flare, strip: true, ribs: None });
        fails(&|t, _| t[1].shell = shell(620, 100), "templates.hall.shell.spring: the arch starts at 620 cm, not below its 620 cm peak");
        fails(&|t, _| t[1].shell = shell(112, 100), "templates.hall.shell.spring: the arch starts at 112 cm, not above the 112 cm");
        fails(&|t, _| (t[1].size, t[1].shell) = (Some([1000, 1200, 200]), shell(120, 0)), "templates.hall.shell.spring: the arch is 120 cm high at the deck's edge, below the 180 cm body height");
        fails(&|_, m| m.rooms[1].size = Some([1000, 1200, 300]), "freight.rooms[1].size (shell.spring): the arch starts at 320 cm, not below its 300 cm peak");
        fails(&|t, _| t[1].platform = Some(Platform { thickness: 20, railings: true }), "templates.hall.shell: a platform has no walls to shape");
        // A doorway must fit under the arch, not only under the peak.
        let tall = |t: &mut Vec<Template>, width, height| t[1].ports = Some(vec![PortDef::new("n", Face::North, width, height), PortDef::new("s", Face::South, 300, 300)]);
        fails(&|t, _| tall(t, 1000, 490), "templates.hall.ports.n.height: opening up to 490 cm passes the arch, 485 cm high at its corner 500 cm");
        fails(&|t, m| (t[1].shell, m.rooms[1].size) = (shell(200, 100), Some([400, 1200, 310])), "freight.rooms[1].size (port n.height): opening up to 300 cm passes the arch, 295 cm high at its corner 150 cm");
        // The curved sides take no connection, also in a turned room.
        for turn in 0..4 {
            let (t, mut m) = vaulted();
            m.rooms.push(RoomDef::new("store", "junction", [1300, 1200, 0]));
            m.connections.push(Edge::new("cargo.e", "store.w", Op::Corridor { width: 300 }));
            let found = errors(&t, &transformed(&m, turn, [0; 3]));
            assert_eq!(found, ["freight.connections[5][0]: `cargo.e` is in a curved side of the vault: only its two ends, +Y and -Y, can have connected ports"]);
        }
    }
}
