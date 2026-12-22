// Host-only map validation (#155). After src/graph.rs has resolved a map and
// src/maps.rs its objects, this walks the generated world on foot. It lowers
// the graph, its doors and cargo to the same structural records the runtime
// expands, collects their solids and supports, and searches a 10 cm grid of
// feet positions with the player's own radius, body height and step limit
// from src/limits.rs. Errors name the source field, the place and the reason.
//
// Checks, in order:
// 1. Landings, secret rooms and declared routes in the graph alone.
// 2. The spawn has room to stand. Gates: doors stay closed until a held
//    weapon pierces their armor; pickups join the loadout once reached. Each
//    state is searched again until nothing more opens. Every room, secret or
//    not, must be reached in the last state. A weapon held by then must
//    pierce each breakable crate. Crates block the way as if they stood.
// 3. With the gates that opened, every room reaches every other one on foot,
//    so no connection is one-way.
// 4. Each connection is closed in turn. What is reachable on foot must equal
//    what the graph reaches without it: more is a leak, an implied connection
//    through a floor or wall; less is an obstruction.
// 5. Each branch of a declared route is walked in both directions with the
//    other branches closed.
// The build script uses only part of this API; tests use the rest.
#![allow(dead_code)]
use super::graph::{rotate, Diagnostic, Graph, WALL};
use super::maps::{Compiled, ObjectKind};
use super::structure::{expand, Part, Sink, BOX, SOLID};
use std::cell::{RefCell, RefMut};
use std::collections::HashMap;
use std::fmt::Write;
use std::rc::Rc;
use std::sync::{Arc, OnceLock};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

static SEARCHES: AtomicUsize = AtomicUsize::new(0);
static VISITED: AtomicUsize = AtomicUsize::new(0);

fn benchmarking() -> bool {
    static ENABLED: OnceLock<bool> = OnceLock::new();
    *ENABLED.get_or_init(|| std::env::var("MAP_BENCH").as_deref() == Ok("1"))
}

fn peak_rss_kib() -> usize {
    std::fs::read_to_string("/proc/self/status").ok()
        .and_then(|status| status.lines().find(|line| line.starts_with("VmHWM:")).and_then(|line| line.split_whitespace().nth(1)).and_then(|n| n.parse().ok()))
        .unwrap_or(0)
}

mod limits {
    include!("limits.rs");
}

const fn cm(metres: f32) -> i32 {
    (metres * 100. + 0.5) as i32
}

pub const RADIUS: i32 = cm(limits::PLAYER_RADIUS);
pub const BODY: i32 = cm(limits::BODY_HEIGHT);
pub const STEP: i32 = cm(limits::STEP_HEIGHT);
/// Spacing of the searched feet positions.
pub const CELL: i32 = 10;
const NONE: i32 = i32::MIN / 2;
const OPEN: i32 = i32::MAX / 2;

// ----- Inputs and results -----

/// A declared set of independent routes: every branch runs from the same
/// first room to the same last one, and no two share a connection or a room
/// between those ends.
#[derive(Clone, Debug, PartialEq)]
pub struct RouteDef {
    pub id: String,
    pub branches: Vec<Vec<String>>,
}

/// One reachable state: the doors opened to reach it, the weapons held and
/// the rooms reached.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct GateState {
    pub opened: Vec<usize>,
    pub weapons: Vec<usize>,
    pub rooms: Vec<bool>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Validation {
    pub states: Vec<GateState>,
    /// Route IDs and their branch counts, each branch walked both ways.
    pub routes: Vec<(String, usize)>,
    /// Connections closed in turn for the leak and obstruction checks.
    pub closed: usize,
}

impl Validation {
    pub fn listing(&self, c: &Compiled) -> String {
        let mut s = String::new();
        let g = &c.graph;
        for (k, st) in self.states.iter().enumerate() {
            let rooms: Vec<_> = (0..g.rooms.len()).filter(|&r| st.rooms[r]).map(|r| g.rooms[r].id.as_str()).collect();
            let opened: Vec<_> = st.opened.iter().map(|&o| c.objects[o].id.as_str()).collect();
            let weapons: Vec<_> = st.weapons.iter().map(|&w| c.weapons[w].id.as_str()).collect();
            let opened = if opened.is_empty() { "-".into() } else { opened.join(",") };
            writeln!(s, "STATE   {k}  opened={opened}  weapons={}  rooms={}", weapons.join(","), rooms.join(",")).unwrap();
        }
        for (id, n) in &self.routes {
            writeln!(s, "ROUTE   {id}  branches={n}  walked both ways with the others closed").unwrap();
        }
        writeln!(s, "CLOSED  {} connections in turn: no leaks or obstructions", self.closed).unwrap();
        s
    }
}

// ----- Geometry -----

/// A walkable surface: footprint `lo..hi`, height from `z[0]` at the low edge
/// of `axis` to `z[1]` at the high edge, level beyond (src/movement.rs).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Support {
    pub lo: [i32; 2],
    pub hi: [i32; 2],
    pub z: [i32; 2],
    pub axis: usize,
}

impl Support {
    fn height(&self, t: i32) -> i32 {
        let a = self.axis;
        let f = ((t - self.lo[a]) as f64 / (self.hi[a] - self.lo[a]) as f64).clamp(0., 1.);
        (self.z[0] as f64 + (self.z[1] - self.z[0]) as f64 * f).round() as i32
    }
}

/// The solids and supports a list of parts expands into, in centimetres.
#[derive(Clone, Debug, Default)]
pub struct Geometry {
    pub solids: Vec<[i32; 6]>,
    pub supports: Vec<Support>,
}

struct Collect<'a> {
    g: Geometry,
    open: &'a [bool],
}

impl Sink for Collect<'_> {
    fn block(&mut self, lo: [i32; 3], hi: [i32; 3], _: [i8; 3], flags: u8) {
        if flags & SOLID != 0 {
            self.g.solids.push([lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]]);
        }
    }

    fn quad(&mut self, _: [[i32; 3]; 4], _: i8) {}

    fn pipe(&mut self, _: [i32; 3], _: [i32; 3], _: bool, _: i8, _: i8) {}

    // Its upright boxes arrive as blocks.
    fn vault(&mut self, _: [i32; 3], _: [i32; 3], _: bool, _: i32, _: i32, _: i32, _: [i8; 3]) {}

    fn support(&mut self, lo: [i32; 2], hi: [i32; 2], z: [i32; 2], axis: usize) {
        self.g.supports.push(Support { lo, hi, z, axis });
    }

    // Targets are doors: an open one emits nothing.
    fn begin(&mut self, target: i8) -> bool {
        !self.open.get(target as usize).copied().unwrap_or(false)
    }
}

impl Geometry {
    /// Expand `parts` with the same code as the runtime. Target `k` is
    /// absent when `open[k]` is set.
    pub fn of(parts: &[Part], open: &[bool]) -> Geometry {
        let mut c = Collect { g: Geometry::default(), open };
        for p in parts {
            expand(p, &mut c);
        }
        c.g
    }

    fn overlaps(p: [i32; 2], lo: [i32; 2], hi: [i32; 2]) -> bool {
        p[0] > lo[0] - RADIUS && p[0] < hi[0] + RADIUS && p[1] > lo[1] - RADIUS && p[1] < hi[1] + RADIUS
    }

    /// Over the footprint at `p`: the highest support at or below `reach`
    /// and the lowest underside above it, as `probe` in src/movement.rs.
    pub fn probe(&self, p: [i32; 2], reach: i32) -> (i32, i32) {
        self.probe_in(p, reach, 0..self.solids.len() as u32, 0..self.supports.len() as u32)
    }

    fn probe_in(&self, p: [i32; 2], reach: i32, solids: impl Iterator<Item = u32>, supports: impl Iterator<Item = u32>) -> (i32, i32) {
        let (mut floor, mut ceiling) = (NONE, OPEN);
        for i in solids {
            let s = &self.solids[i as usize];
            if Self::overlaps(p, [s[0], s[1]], [s[3], s[4]]) {
                if s[5] <= reach {
                    floor = floor.max(s[5]);
                } else {
                    ceiling = ceiling.min(s[2]);
                }
            }
        }
        for i in supports {
            let s = &self.supports[i as usize];
            if Self::overlaps(p, s.lo, s.hi) {
                let t = p[s.axis];
                let centre = s.height(t);
                if centre <= reach {
                    floor = floor.max(centre);
                } else {
                    ceiling = ceiling.min(s.height(t - RADIUS).min(s.height(t + RADIUS)));
                }
            }
        }
        (floor, ceiling)
    }
}

// ----- Search -----

/// Feet positions on a grid, with the solids and supports near each column.
pub struct Nav<'a> {
    pub geo: &'a Geometry,
    origin: [i32; 2],
    n: [usize; 2],
    solids: Arc<Vec<Vec<u32>>>,
    supports: Arc<Vec<Vec<u32>>>,
    overlay_solids: HashMap<u32, Vec<u32>>,
    overlay_supports: HashMap<u32, Vec<u32>>,
    scratch: Rc<RefCell<SearchScratch>>,
}

struct NavIndex {
    origin: [i32; 2],
    n: [usize; 2],
    solids: Arc<Vec<Vec<u32>>>,
    supports: Arc<Vec<Vec<u32>>>,
    solid_count: usize,
    support_count: usize,
}

/// A feet position: grid column and floor height.
pub type Node = (u32, i32);

/// Every position reached from a start, with the step that reached it.
pub struct Reach {
    pub nodes: Vec<Node>,
    parent: Vec<u32>,
    /// (destination, source), including transitions to previously reached nodes.
    edges: Vec<(u32, u32)>,
}

#[derive(Clone, Copy, Default)]
struct Visit {
    generation: u32,
    z: i32,
    index: u32,
}

#[derive(Default)]
struct SearchScratch {
    generation: u32,
    first: Vec<Visit>,
    extra: HashMap<Node, u32>,
    reach: Reach,
}

impl Default for Reach {
    fn default() -> Self {
        Self { nodes: Vec::new(), parent: Vec::new(), edges: Vec::new() }
    }
}

impl Reach {
    /// Every chosen room representative can return to the exact spawn node.
    /// The forward search already proved spawn can reach each representative.
    fn returns_to_spawn(&self, starts: &[Option<Node>]) -> bool {
        let mut counts = vec![0usize; self.nodes.len()];
        for &(to, _) in &self.edges { counts[to as usize] += 1; }
        let mut offsets = vec![0usize; counts.len() + 1];
        for i in 0..counts.len() { offsets[i + 1] = offsets[i] + counts[i]; }
        let mut next = offsets[..counts.len()].to_vec();
        let mut incoming = vec![0u32; self.edges.len()];
        for &(to, from) in &self.edges {
            let at = &mut next[to as usize];
            incoming[*at] = from;
            *at += 1;
        }
        let mut seen = vec![false; self.nodes.len()];
        seen[0] = true;
        let mut queue = vec![0u32];
        let mut cursor = 0;
        while cursor < queue.len() {
            let i = queue[cursor] as usize;
            cursor += 1;
            for &from in &incoming[offsets[i]..offsets[i + 1]] {
                if !seen[from as usize] {
                    seen[from as usize] = true;
                    queue.push(from);
                }
            }
        }
        starts.iter().all(|start| start.is_some_and(|node| {
            self.nodes.iter().position(|&n| n == node).is_some_and(|i| seen[i])
        }))
    }
}

impl<'a> Nav<'a> {
    /// Columns cover `bounds` [x0, y0, x1, y1], aligned so one falls on `anchor`.
    pub fn new(geo: &'a Geometry, bounds: [i32; 4], anchor: [i32; 2]) -> Nav<'a> {
        let origin = [0, 1].map(|i| anchor[i] - (anchor[i] - bounds[i]).div_euclid(CELL) * CELL - CELL);
        let n = [0, 1].map(|i| ((bounds[i + 2] - origin[i]) / CELL + 2) as usize);
        let mut nav = Nav { geo, origin, n, solids: Arc::new(vec![vec![]; n[0] * n[1]]), supports: Arc::new(vec![vec![]; n[0] * n[1]]), overlay_solids: HashMap::new(), overlay_supports: HashMap::new(), scratch: Rc::new(RefCell::new(SearchScratch::default())) };
        for (i, s) in geo.solids.iter().enumerate() {
            nav.cover([s[0], s[1]], [s[3], s[4]], i as u32, false);
        }
        for (i, s) in geo.supports.iter().enumerate() {
            nav.cover(s.lo, s.hi, i as u32, true);
        }
        nav
    }

    fn with_base(geo: &'a Geometry, base: &NavIndex, scratch: Rc<RefCell<SearchScratch>>) -> Nav<'a> {
        let mut nav = Nav {
            geo, origin: base.origin, n: base.n, solids: base.solids.clone(), supports: base.supports.clone(),
            overlay_solids: HashMap::new(), overlay_supports: HashMap::new(), scratch,
        };
        for (i, s) in geo.solids.iter().enumerate().skip(base.solid_count) {
            nav.cover_overlay([s[0], s[1]], [s[3], s[4]], i as u32, false);
        }
        for (i, s) in geo.supports.iter().enumerate().skip(base.support_count) {
            nav.cover_overlay(s.lo, s.hi, i as u32, true);
        }
        nav
    }

    // Columns whose footprint overlaps `lo..hi` (strictly, as the solver).
    fn cover(&mut self, lo: [i32; 2], hi: [i32; 2], i: u32, support: bool) {
        let range = |a: usize| {
            let first = (lo[a] - RADIUS - self.origin[a]).div_euclid(CELL) + 1;
            let last = (hi[a] + RADIUS - self.origin[a] - 1).div_euclid(CELL);
            first.max(0)..=last.min(self.n[a] as i32 - 1)
        };
        for y in range(1) {
            for x in range(0) {
                let c = y as usize * self.n[0] + x as usize;
                (if support { Arc::get_mut(&mut self.supports).unwrap() } else { Arc::get_mut(&mut self.solids).unwrap() })[c].push(i);
            }
        }
    }

    fn cover_overlay(&mut self, lo: [i32; 2], hi: [i32; 2], i: u32, support: bool) {
        let range = |a: usize| {
            let first = (lo[a] - RADIUS - self.origin[a]).div_euclid(CELL) + 1;
            let last = (hi[a] + RADIUS - self.origin[a] - 1).div_euclid(CELL);
            first.max(0)..=last.min(self.n[a] as i32 - 1)
        };
        for y in range(1) {
            for x in range(0) {
                let c = (y as usize * self.n[0] + x as usize) as u32;
                if support { &mut self.overlay_supports } else { &mut self.overlay_solids }.entry(c).or_default().push(i);
            }
        }
    }

    pub fn point(&self, c: u32) -> [i32; 2] {
        let c = c as usize;
        [self.origin[0] + (c % self.n[0]) as i32 * CELL, self.origin[1] + (c / self.n[0]) as i32 * CELL]
    }

    pub fn column(&self, p: [i32; 2]) -> Option<u32> {
        let x = (p[0] - self.origin[0] + CELL / 2).div_euclid(CELL);
        let y = (p[1] - self.origin[1] + CELL / 2).div_euclid(CELL);
        ((0..self.n[0] as i32).contains(&x) && (0..self.n[1] as i32).contains(&y)).then(|| (y as usize * self.n[0] + x as usize) as u32)
    }

    fn probe(&self, c: u32, reach: i32) -> (i32, i32) {
        let p = self.point(c);
        let solids = self.solids[c as usize].iter().chain(self.overlay_solids.get(&c).into_iter().flatten()).copied();
        let supports = self.supports[c as usize].iter().chain(self.overlay_supports.get(&c).into_iter().flatten()).copied();
        self.geo.probe_in(p, reach, solids, supports)
    }

    /// Where the feet end up after stepping from `z` onto column `to`, as the
    /// solver moves the body: blocked by a solid between step and head, by a
    /// ceiling too low over the new support, or by a missing floor. A drop
    /// past the step limit falls to the floor below.
    pub fn step(&self, z: i32, to: u32) -> Option<i32> {
        for &i in self.solids[to as usize].iter().chain(self.overlay_solids.get(&to).into_iter().flatten()) {
            let s = &self.geo.solids[i as usize];
            if s[5] > z + STEP && s[2] < z + BODY {
                return None;
            }
        }
        let (floor, ceiling) = self.probe(to, z + STEP);
        (floor != NONE && ceiling >= floor.max(z) + BODY).then_some(floor)
    }

    /// A free standing position in `room`, nearest its floor centre.
    pub fn stand(&self, g: &Graph, room: usize) -> Option<Node> {
        let [x0, y0, z, x1, y1, _] = g.rooms[room].volume();
        let centre = [g.rooms[room].origin[0], g.rooms[room].origin[1]];
        let mut best: Option<(i64, Node)> = None;
        for y in (y0 + RADIUS..=y1 - RADIUS).step_by(CELL as usize) {
            for x in (x0 + RADIUS..=x1 - RADIUS).step_by(CELL as usize) {
                let Some(c) = self.column([x, y]) else { continue };
                let p = self.point(c);
                let d = ((p[0] - centre[0]) as i64).pow(2) + ((p[1] - centre[1]) as i64).pow(2);
                if best.is_some_and(|b| b.0 <= d) {
                    continue;
                }
                let (floor, ceiling) = self.probe(c, z + STEP);
                if (z..=z + STEP).contains(&floor) && ceiling - floor >= BODY {
                    best = Some((d, (c, floor)));
                }
            }
        }
        best.map(|b| b.1)
    }

    pub fn search(&self, start: Node) -> RefMut<'_, Reach> {
        self.search_options(start, false, false)
    }

    pub fn search_with_path(&self, start: Node) -> RefMut<'_, Reach> {
        self.search_options(start, true, false)
    }

    fn search_with_edges(&self, start: Node) -> RefMut<'_, Reach> {
        self.search_options(start, false, true)
    }

    fn search_options(&self, start: Node, parents: bool, edges: bool) -> RefMut<'_, Reach> {
        let mut s = self.scratch.borrow_mut();
        s.generation = s.generation.wrapping_add(1);
        if s.generation == 0 {
            s.first.fill(Visit::default());
            s.generation = 1;
        }
        if s.first.len() != self.n[0] * self.n[1] {
            s.first.resize(self.n[0] * self.n[1], Visit::default());
        }
        s.extra.clear();
        s.reach.nodes.clear();
        s.reach.parent.clear();
        s.reach.edges.clear();
        s.reach.nodes.push(start);
        if parents { s.reach.parent.push(u32::MAX); }
        let generation = s.generation;
        s.first[start.0 as usize] = Visit { generation, z: start.1, index: 0 };
        let mut cursor = 0;
        let nx = self.n[0] as i64;
        let cols = (self.n[0] * self.n[1]) as i64;
        while cursor < s.reach.nodes.len() {
            let i = cursor as u32;
            cursor += 1;
            let (c, z) = s.reach.nodes[i as usize];
            let x = c as i64 % nx;
            for (d, ok) in [(1, x + 1 < nx), (-1, x > 0), (nx, true), (-nx, true)] {
                let to = c as i64 + d;
                if !ok || to < 0 || to >= cols {
                    continue;
                }
                if let Some(fz) = self.step(z, to as u32) {
                    let node = (to as u32, fz);
                    let slot = s.first[to as usize];
                    let found = if slot.generation == generation && slot.z == fz {
                        Some(slot.index)
                    } else if slot.generation == generation {
                        s.extra.get(&node).copied()
                    } else { None };
                    let target = if let Some(found) = found { found } else {
                        let at = s.reach.nodes.len() as u32;
                        s.reach.nodes.push(node);
                        if parents { s.reach.parent.push(i); }
                        if slot.generation == generation { s.extra.insert(node, at); }
                        else { s.first[to as usize] = Visit { generation, z: fz, index: at }; }
                        at
                    };
                    if edges {
                        s.reach.edges.push((target, i));
                    }
                }
            }
        }
        if benchmarking() {
            SEARCHES.fetch_add(1, Ordering::Relaxed);
            VISITED.fetch_add(s.reach.nodes.len(), Ordering::Relaxed);
        }
        RefMut::map(s, |s| &mut s.reach)
    }

    /// For each room, the reached position nearest its floor centre.
    pub fn starts(&self, g: &Graph, r: &Reach) -> Vec<Option<Node>> {
        let mut best: Vec<Option<(i64, Node)>> = vec![None; g.rooms.len()];
        for &n in &r.nodes {
            if let Some(room) = self.room_of(g, n) {
                let (p, o) = (self.point(n.0), g.rooms[room].origin);
                let d = ((p[0] - o[0]) as i64).pow(2) + ((p[1] - o[1]) as i64).pow(2);
                if best[room].is_none_or(|b| d < b.0) {
                    best[room] = Some((d, n));
                }
            }
        }
        best.into_iter().map(|b| b.map(|b| b.1)).collect()
    }

    /// The node's room: its feet on the room's floor inside its walls.
    pub fn room_of(&self, g: &Graph, (c, z): Node) -> Option<usize> {
        let p = self.point(c);
        g.rooms.iter().position(|r| {
            let v = r.volume();
            p[0] >= v[0] && p[0] <= v[3] && p[1] >= v[1] && p[1] <= v[4] && (v[2]..=v[2] + STEP).contains(&z)
        })
    }

    pub fn rooms(&self, g: &Graph, r: &Reach) -> Vec<bool> {
        let mut out = vec![false; g.rooms.len()];
        for &n in &r.nodes {
            if let Some(room) = self.room_of(g, n) {
                out[room] = true;
            }
        }
        out
    }

    /// Steps from the start to the first node in `room`.
    pub fn path(&self, g: &Graph, r: &Reach, room: usize) -> Option<Vec<Node>> {
        let mut i = r.nodes.iter().position(|&n| self.room_of(g, n) == Some(room))? as u32;
        let mut out = vec![];
        while i != u32::MAX {
            out.push(r.nodes[i as usize]);
            i = r.parent[i as usize];
        }
        out.reverse();
        Some(out)
    }

    /// The rooms a path passes, in order, without repeats in a row.
    pub fn rooms_along(&self, g: &Graph, path: &[Node]) -> Vec<usize> {
        let mut out: Vec<usize> = vec![];
        for &n in path {
            if let Some(r) = self.room_of(g, n) {
                if out.last() != Some(&r) {
                    out.push(r);
                }
            }
        }
        out
    }

    pub fn at(&self, (c, z): Node) -> [i32; 3] {
        let [x, y] = self.point(c);
        [x, y, z]
    }
}

// ----- The world of a compiled map -----

/// A thin solid across a connection's first doorway: closes it for a check.
pub fn plug(g: &Graph, connector: usize) -> Part {
    let o = &g.openings[g.connectors[connector].from];
    let n = o.face.normal();
    let t = rotate(n, 1);
    let half = o.width / 2 + WALL;
    let a = [o.center[0] - t[0] * half - n[0] * 10, o.center[1] - t[1] * half - n[1] * 10];
    let b = [o.center[0] + t[0] * half + n[0] * 10, o.center[1] + t[1] * half + n[1] * 10];
    let lo = [a[0].min(b[0]), a[1].min(b[1]), o.center[2] - WALL];
    Part::new(BOX, lo, [(a[0] - b[0]).abs(), (a[1] - b[1]).abs(), o.height + 2 * WALL], [-1; 3], SOLID)
}

/// Everything that blocks or carries the body: the lowered graph, each door
/// as target `k` (its index among the doors), the cargo, then `extra`.
pub fn parts(c: &Compiled, extra: &[Part]) -> Vec<Part> {
    // The graph and every placed detail, as the map would be generated.
    let mut out = c.parts.clone();
    for (k, &d) in doors(c).iter().enumerate() {
        out.push(c.graph.door(c.objects[d].index, k as i8));
    }
    for o in c.objects.iter().filter(|o| o.kind == ObjectKind::Cargo) {
        let lo = [o.at[0] - o.size[0] / 2, o.at[1] - o.size[1] / 2, o.at[2]];
        out.push(Part::new(BOX, lo, o.size, [-1; 3], SOLID));
    }
    out.extend_from_slice(extra);
    out
}

/// Object indices of the doors, in order: door `k` is target `k`.
pub fn doors(c: &Compiled) -> Vec<usize> {
    (0..c.objects.len()).filter(|&i| c.objects[i].kind == ObjectKind::Door).collect()
}

/// Bounds of every room and connector, with a margin for walls.
pub fn bounds(g: &Graph) -> [i32; 4] {
    let mut b = [i32::MAX, i32::MAX, i32::MIN, i32::MIN];
    let volumes = g.rooms.iter().map(|r| r.volume()).chain(g.connectors.iter().map(|c| c.volume()));
    for v in volumes {
        b = [b[0].min(v[0]), b[1].min(v[1]), b[2].max(v[3]), b[3].max(v[4])];
    }
    let m = WALL + RADIUS + 2 * CELL;
    [b[0] - m, b[1] - m, b[2] + m, b[3] + m]
}

/// Armor of a breakable object: the value compiled into the page.
fn armor(c: &Compiled, object: usize) -> u32 {
    c.objects[object].durability.expect("a door or breakable cargo").armor as u32
}

fn port(g: &Graph, o: usize) -> String {
    format!("{}.{}", g.rooms[g.openings[o].room].id, g.openings[o].name)
}

fn link(g: &Graph, k: usize) -> String {
    let c = &g.connectors[k];
    format!("{} → {}", port(g, c.from), port(g, c.to))
}

fn ends(g: &Graph, k: usize) -> (usize, usize) {
    let c = &g.connectors[k];
    (g.openings[c.from].room, g.openings[c.to].room)
}

fn v3(p: [i32; 3]) -> String {
    format!("({},{},{})", p[0], p[1], p[2])
}

/// Connected components of the graph without the `blocked` connectors.
fn components(g: &Graph, blocked: &[usize]) -> Vec<Vec<bool>> {
    let mut seen = vec![false; g.rooms.len()];
    let mut out = vec![];
    for r in 0..g.rooms.len() {
        if !seen[r] {
            let reach = g.reachable(r, blocked);
            for (i, &x) in reach.iter().enumerate() {
                seen[i] |= x;
            }
            out.push(reach);
        }
    }
    out
}

struct World<'c> {
    c: &'c Compiled,
    static_geo: Geometry,
    dynamic_parts: Vec<Part>,
    index: NavIndex,
    scratch: Rc<RefCell<SearchScratch>>,
}

impl World<'_> {
    fn new<'c>(c: &'c Compiled, parts: Vec<Part>, bounds: [i32; 4], anchor: [i32; 2]) -> World<'c> {
        let (fixed, dynamic_parts): (Vec<_>, Vec<_>) = parts.into_iter().partition(|p| p.target < 0);
        let static_geo = Geometry::of(&fixed, &[]);
        let nav = Nav::new(&static_geo, bounds, anchor);
        let index = NavIndex {
            origin: nav.origin, n: nav.n, solids: nav.solids.clone(), supports: nav.supports.clone(),
            solid_count: static_geo.solids.len(), support_count: static_geo.supports.len(),
        };
        let scratch = nav.scratch.clone();
        drop(nav);
        World { c, static_geo, dynamic_parts, index, scratch }
    }

    fn geometry(&self, open: &[bool], closed: &[usize]) -> Geometry {
        let mut geo = self.static_geo.clone();
        let mut overlay = Geometry::of(&self.dynamic_parts, open);
        let plugs: Vec<_> = closed.iter().map(|&k| plug(&self.c.graph, k)).collect();
        let plug_geo = Geometry::of(&plugs, &[]);
        overlay.solids.extend(plug_geo.solids);
        overlay.supports.extend(plug_geo.supports);
        geo.solids.extend(overlay.solids);
        geo.supports.extend(overlay.supports);
        geo
    }

    fn nav<'a>(&self, geo: &'a Geometry) -> Nav<'a> {
        Nav::with_base(geo, &self.index, self.scratch.clone())
    }

    /// Why `from` cannot walk to `to` through connector `k`: sample the
    /// feet along room centre, both doorways and the next room's centre, and
    /// name the first stretch without a floor at the expected height or
    /// without room for the body above it.
    fn blocked_hop(&self, geo: &Geometry, k: usize, from: usize, closed_doors: &[usize]) -> String {
        let g = &self.c.graph;
        let c = &g.connectors[k];
        let (a, b) = if g.openings[c.from].room == from { (c.from, c.to) } else { (c.to, c.from) };
        let to = g.openings[b].room;
        let head = format!("`{}` → `{}` ({} → {})", g.rooms[from].id, g.rooms[to].id, port(g, a), port(g, b));
        if let Some(&d) = closed_doors.iter().find(|&&d| g.openings[self.c.objects[d].index].connector == Some(k)) {
            return format!("{head} is shut by door `{}`", self.c.objects[d].id);
        }
        let stops = [g.rooms[from].origin, g.openings[a].center, g.openings[b].center, g.rooms[to].origin];
        let mut bad: Option<([i32; 3], [i32; 3], i32, bool)> = None;
        'walk: for w in stops.windows(2) {
            let d = (0..2).map(|i| (w[1][i] - w[0][i]).abs()).max().unwrap();
            let n = (d / CELL).max(1);
            for i in 0..=n {
                let p = [0, 1, 2].map(|j| w[0][j] + (w[1][j] - w[0][j]) * i / n);
                let (floor, ceiling) = geo.probe([p[0], p[1]], p[2] + STEP);
                let clear = (ceiling - floor.max(p[2])).max(0);
                let floored = floor != NONE && (floor - p[2]).abs() <= STEP;
                let fails = !floored || clear < BODY;
                match (&mut bad, fails) {
                    (None, true) => bad = Some((p, p, clear, floored)),
                    (Some(s), true) => {
                        s.1 = p;
                        s.2 = s.2.min(clear);
                        s.3 &= floored;
                    }
                    (Some(_), false) => break 'walk,
                    (None, false) => {}
                }
            }
        }
        match bad {
            Some((p, q, _, false)) => format!("{head} is blocked: no floor within {STEP} cm of the walking line from {} to {}", v3(p), v3(q)),
            Some((p, q, clear, true)) => {
                format!("{head} is blocked: clearance {clear} cm, needs {BODY} cm, from {} to {}", v3(p), v3(q))
            }
            None => format!("{head} has no walkable path for a body {} cm wide", 2 * RADIUS),
        }
    }

    /// Explain why rooms the graph reaches from a reached room were not
    /// reached on foot: the first connector from reached to unreached space.
    fn obstruction(&self, geo: &Geometry, reached: &[bool], expected: &[bool], blocked: &[usize], closed_doors: &[usize]) -> Option<(usize, String)> {
        let g = &self.c.graph;
        (0..g.connectors.len()).filter(|k| !blocked.contains(k)).find_map(|k| {
            let (a, b) = ends(g, k);
            let from = if reached[a] && !reached[b] && expected[b] {
                a
            } else if reached[b] && !reached[a] && expected[a] {
                b
            } else {
                return None;
            };
            Some((k, self.blocked_hop(geo, k, from, closed_doors)))
        })
    }
}

#[derive(Default)]
struct Errors(Vec<Diagnostic>);

impl Errors {
    fn at(&mut self, path: String, message: String) {
        let d = Diagnostic { path, message };
        if !self.0.contains(&d) {
            self.0.push(d);
        }
    }

    fn check(self) -> Result<(), Vec<Diagnostic>> {
        if self.0.is_empty() { Ok(()) } else { Err(self.0) }
    }
}

/// A route resolved to room and connector indices.
struct Branch {
    rooms: Vec<usize>,
    connectors: Vec<usize>,
}

fn resolve_routes(c: &Compiled, e: &mut Errors) -> Vec<Vec<Branch>> {
    let g = &c.graph;
    let m = &g.id;
    let mut out = vec![];
    for (i, route) in c.routes.iter().enumerate() {
        let path = format!("{m}.routes[{i}]");
        if c.routes[..i].iter().any(|r| r.id == route.id) {
            e.at(format!("{path}.id"), format!("duplicate route ID `{}`", route.id));
        }
        if route.branches.len() < 2 {
            e.at(format!("{path}.branches"), "list at least two branches".into());
        }
        let mut branches = vec![];
        for (k, names) in route.branches.iter().enumerate() {
            let at = format!("{path}.branches[{k}]");
            let mut b = Branch { rooms: vec![], connectors: vec![] };
            for (j, name) in names.iter().enumerate() {
                match g.rooms.iter().position(|r| r.id == *name) {
                    Some(r) => b.rooms.push(r),
                    None => e.at(format!("{at}[{j}]"), format!("unknown room `{name}`")),
                }
            }
            if b.rooms.len() != names.len() {
                continue;
            }
            if b.rooms.len() < 2 {
                e.at(at.clone(), "a branch passes at least two rooms".into());
                continue;
            }
            for (j, w) in b.rooms.windows(2).enumerate() {
                let joined: Vec<usize> = (0..g.connectors.len())
                    .filter(|&k| {
                        let (x, y) = ends(g, k);
                        (x, y) == (w[0], w[1]) || (y, x) == (w[0], w[1])
                    })
                    .collect();
                if joined.is_empty() {
                    e.at(format!("{at}[{}]", j + 1), format!("no connection joins `{}` and `{}`", g.rooms[w[0]].id, g.rooms[w[1]].id));
                }
                b.connectors.extend(joined);
            }
            for &r in &b.rooms {
                if c.secret[r] {
                    e.at(at.clone(), format!("passes secret room `{}`: routes use required rooms only", g.rooms[r].id));
                }
            }
            if let Some(first) = branches.first() {
                let first: &Branch = first;
                if (b.rooms[0], b.rooms.last()) != (first.rooms[0], first.rooms.last()) {
                    e.at(at.clone(), "every branch starts and ends in the same rooms as branch 0".into());
                }
            }
            branches.push(b);
        }
        // Independent: no shared connection, and no shared room but the ends.
        for x in 0..branches.len() {
            for y in 0..x {
                let (a, b) = (&branches[x], &branches[y]);
                let inner = |b: &Branch| b.rooms[1..b.rooms.len() - 1].to_vec();
                let shared_room = inner(a).into_iter().find(|r| b.rooms.contains(r));
                let shared_link = a.connectors.iter().find(|k| b.connectors.contains(k));
                if let Some(r) = shared_room {
                    e.at(format!("{path}.branches[{x}]"), format!("shares room `{}` with branch {y}: branches must be independent", g.rooms[r].id));
                } else if let Some(&k) = shared_link {
                    e.at(format!("{path}.branches[{x}]"), format!("shares {} with branch {y}: branches must be independent", link(g, k)));
                }
            }
        }
        out.push(branches);
    }
    out
}

/// Validate a compiled map on foot. `extra` parts join the world, such as a
/// test's blocker. Diagnostics use the same paths as src/graph.rs, which
/// src/maps.rs rewrites to source files and fields.
pub fn check(c: &Compiled, extra: &[Part]) -> Result<Validation, Vec<Diagnostic>> {
    check_world(c, parts(c, extra))
}

/// Validate with a complete list of parts in place of `parts(c, ..)`, as a
/// test that removes a wall or a railing needs. Door `k` is target `k`.
pub fn check_world(c: &Compiled, world: Vec<Part>) -> Result<Validation, Vec<Diagnostic>> {
    let begin = Instant::now();
    if benchmarking() {
        SEARCHES.store(0, Ordering::Relaxed);
        VISITED.store(0, Ordering::Relaxed);
    }
    let g = &c.graph;
    let m = &g.id;
    let mut e = Errors::default();
    let room = |r: usize| format!("{m}.rooms[{r}]");
    let connection = |k: usize| format!("{m}.connections[{k}]");
    let object = |o: usize| format!("{m}.objects[{o}]");

    // 1. Graph checks. A doorway above its room's floor needs a landing.
    for o in &g.openings {
        let sill = o.center[2] - g.rooms[o.room].origin[2];
        if let (Some(k), true) = (o.connector, sill > STEP) {
            let id = &g.rooms[o.room].id;
            e.at(connection(k), format!("`{id}.{}` opens {sill} cm above the floor of `{id}` with no landing or steps: a one-way drop", o.name));
        }
    }
    for (label, r, field) in [("spawn", g.spawn, "spawn"), ("exit", g.exit, "exit")] {
        if c.secret[r] {
            e.at(format!("{m}.{field}"), format!("the {label} `{}` cannot be secret", g.rooms[r].id));
        }
    }
    // Secret rooms are optional detours: nothing required lies only beyond one.
    let into_secret: Vec<usize> = (0..g.connectors.len()).filter(|&k| c.secret[ends(g, k).0] || c.secret[ends(g, k).1]).collect();
    let open_reach = g.reachable(g.spawn, &into_secret);
    for r in 0..g.rooms.len() {
        if !c.secret[r] && !open_reach[r] {
            e.at(room(r), format!("room `{}` is reachable only through secret rooms", g.rooms[r].id));
        }
    }
    let routes = resolve_routes(c, &mut e);
    e.check()?;
    let graph_ms = begin.elapsed().as_millis();
    let mut e = Errors::default();

    // 2. Gates.
    let spawn_at = c.start;
    let world = World::new(c, world, bounds(g), [spawn_at[0], spawn_at[1]]);
    let initial_ms = begin.elapsed().as_millis();
    let doors = doors(c);
    let mut open = vec![false; doors.len()];
    let mut held = vec![false; c.weapons.len()];
    for &w in &c.loadout {
        held[w] = true;
    }
    let mut states: Vec<GateState> = vec![];
    let mut opened: Vec<usize> = vec![];
    let mut gained: Vec<usize> = c.loadout.clone();
    let (geo, rooms, starts, mutual) = loop {
        let geo = world.geometry(&open, &[]);
        let nav = world.nav(&geo);
        let start = nav.column([spawn_at[0], spawn_at[1]]).map(|col| (col, nav.probe(col, spawn_at[2] + STEP)));
        let Some((col, (floor, _))) = start.filter(|(_, (f, c))| (spawn_at[2]..=spawn_at[2] + STEP).contains(f) && c - f >= BODY) else {
            let clear = start.map_or(0, |(_, (f, c))| (c - f.max(spawn_at[2])).max(0));
            e.at(format!("{m}.spawn"), format!("the spawn in `{}` at {} is obstructed: clearance {clear} cm, needs {BODY} cm", g.rooms[g.spawn].id, v3(spawn_at)));
            return Err(e.0);
        };
        let reach = nav.search_with_edges((col, floor));
        let rooms = nav.rooms(g, &reach);
        states.push(GateState { opened: std::mem::take(&mut opened), weapons: std::mem::take(&mut gained), rooms: rooms.clone() });
        for o in &c.objects {
            // A door's index is an opening, not a room.
            if let Some(w) = o.weapon.filter(|_| rooms[o.index]) {
                if !held[w] {
                    held[w] = true;
                    gained.push(w);
                }
            }
        }
        let best = (0..held.len()).filter(|&w| held[w]).map(|w| c.weapons[w].piercing).max().unwrap_or(0);
        for (k, &d) in doors.iter().enumerate() {
            let o = &g.openings[c.objects[d].index];
            let (a, b) = ends(g, o.connector.unwrap());
            if !open[k] && (rooms[a] || rooms[b]) && best >= armor(c, d) {
                open[k] = true;
                opened.push(d);
            }
        }
        if opened.is_empty() {
            if !gained.is_empty() {
                // New pickups opened nothing: record them in the last state.
                states.last_mut().unwrap().weapons.append(&mut gained);
            }
            let starts = nav.starts(g, &reach);
            let mutual = reach.returns_to_spawn(&starts);
            drop(reach);
            drop(nav);
            break (geo, rooms, starts, mutual);
        }
    };
    let closed_doors: Vec<usize> = (0..doors.len()).filter(|&k| !open[k]).map(|k| doors[k]).collect();
    if rooms.iter().any(|r| !r) {
        let best = (0..held.len()).filter(|&w| held[w]).map(|w| c.weapons[w].piercing).max().unwrap_or(0);
        let mut gated = false;
        for &d in &closed_doors {
            let o = &g.openings[c.objects[d].index];
            let (a, b) = ends(g, o.connector.unwrap());
            if !(rooms[a] || rooms[b]) {
                continue;
            }
            gated = true;
            let need = armor(c, d);
            let mut message = format!("door `{}` (armor {need}) stays shut: the weapons in reach pierce at most {best}", c.objects[d].id);
            let beyond = c.objects.iter().find(|w| w.weapon.is_some_and(|w| c.weapons[w].piercing >= need) && !rooms[w.index]);
            if let Some(w) = beyond {
                let name = &c.weapons[w.weapon.unwrap()].id;
                write!(message, "; the {name} that pierces it lies beyond, in room `{}`", g.rooms[w.index].id).unwrap();
            }
            e.at(object(d), message);
        }
        if !rooms[g.exit] {
            e.at(format!("{m}.exit"), format!("exit `{}` is unreachable from spawn `{}`", g.rooms[g.exit].id, g.rooms[g.spawn].id));
        }
        for r in (0..g.rooms.len()).filter(|&r| !rooms[r] && r != g.exit) {
            let kind = if c.secret[r] { "secret room" } else { "room" };
            e.at(room(r), format!("{kind} `{}` is unreachable from the spawn", g.rooms[r].id));
        }
        if !gated {
            if let Some((k, why)) = world.obstruction(&geo, &rooms, &vec![true; g.rooms.len()], &[], &closed_doors) {
                e.at(connection(k), why);
            }
        }
        return Err(e.0);
    }
    let best = (0..held.len()).filter(|&w| held[w]).map(|w| c.weapons[w].piercing).max().unwrap_or(0);
    for (i, o) in c.objects.iter().enumerate() {
        if o.kind == ObjectKind::Cargo && o.durability.is_some() && armor(c, i) > best {
            e.at(format!("{}.armor", object(i)), format!("breakable cargo `{}` (armor {}) never breaks: the weapons in reach pierce at most {best}", o.id, armor(c, i)));
        }
    }
    let shut: Vec<usize> = closed_doors.iter().filter_map(|&d| g.openings[c.objects[d].index].connector).collect();
    let gate_ms = begin.elapsed().as_millis();
    let gate_searches = SEARCHES.load(Ordering::Relaxed);

    // 3. No one-way connections: every room reaches every room.
    let nav = world.nav(&geo);
    let all = g.reachable(g.spawn, &shut);
    // Searches start where the spawn's search reached each room, so a
    // pocket cut off inside a room is not mistaken for the room.
    for r in 0..g.rooms.len() {
        if mutual { break; }
        let reached = nav.rooms(g, &nav.search(starts[r].unwrap()));
        if let Some((k, why)) = world.obstruction(&geo, &reached, &all, &shut, &closed_doors) {
            // One-way if the far side comes back through this connection alone.
            let (a, b) = ends(g, k);
            let (front, back) = if reached[a] { (a, b) } else { (b, a) };
            let others: Vec<usize> = (0..g.connectors.len()).filter(|&j| j != k).collect();
            let alone = world.geometry(&open, &others);
            let nav = world.nav(&alone);
            let one_way = nav.rooms(g, &nav.search(starts[back].unwrap()))[front];
            let why = if one_way { format!("one-way: {why}") } else { why };
            e.at(connection(k), why);
        }
    }
    e.check()?;
    let one_way_ms = begin.elapsed().as_millis();
    let one_way_searches = SEARCHES.load(Ordering::Relaxed) - gate_searches;
    let mut e = Errors::default();

    // 4. Close each connection in turn: walking must match the graph.
    let mut closed = 0;
    // Report each obstructed connection once, with the first closure that shows it.
    let mut obstructed = vec![];
    for k in 0..g.connectors.len() {
        if shut.contains(&k) {
            continue;
        }
        closed += 1;
        let mut blocked = shut.clone();
        blocked.push(k);
        let geo = world.geometry(&open, &[k]);
        let nav = world.nav(&geo);
        for part in components(g, &blocked) {
            let Some(r) = (0..g.rooms.len()).find(|&r| part[r]) else { continue };
            let reach = nav.search(starts[r].unwrap());
            let reached = nav.rooms(g, &reach);
            if let Some(leak) = (0..g.rooms.len()).find(|&x| reached[x] && !part[x]) {
                // Parents are only needed for a failing leak diagnostic.
                drop(reach);
                let path_reach = nav.search_with_path(starts[r].unwrap());
                let at = leak_point(g, &nav, &nav.path(g, &path_reach, leak).unwrap(), &part, &blocked);
                e.at(
                    connection(k),
                    format!(
                        "with {} closed, room `{}` is still reachable from `{}` at {}: an unintended connection",
                        link(g, k),
                        g.rooms[leak].id,
                        g.rooms[r].id,
                        v3(at)
                    ),
                );
            } else if let Some((j, why)) = world.obstruction(&geo, &reached, &part, &blocked, &closed_doors) {
                if !obstructed.contains(&j) {
                    obstructed.push(j);
                    e.at(connection(j), format!("with {} closed, {why}", link(g, k)));
                }
            }
        }
    }
    let closure_ms = begin.elapsed().as_millis();
    let closure_searches = SEARCHES.load(Ordering::Relaxed) - gate_searches - one_way_searches;

    // 5. Declared routes: each branch on its own, both ways.
    let mut checked = vec![];
    for (i, branches) in routes.iter().enumerate() {
        for (b, branch) in branches.iter().enumerate() {
            let others: Vec<usize> =
                branches.iter().enumerate().filter(|&(x, _)| x != b).flat_map(|(_, o)| o.connectors.clone()).filter(|k| !branch.connectors.contains(k)).collect();
            let geo = world.geometry(&open, &others);
            let nav = world.nav(&geo);
            let names: Vec<_> = branch.rooms.iter().map(|&r| g.rooms[r].id.as_str()).collect();
            for forward in [true, false] {
                let order: Vec<usize> = if forward { branch.rooms.clone() } else { branch.rooms.iter().rev().copied().collect() };
                let reached = nav.rooms(g, &nav.search(starts[order[0]].unwrap()));
                if reached[*order.last().unwrap()] {
                    continue;
                }
                let stop = order.iter().position(|&r| !reached[r]).unwrap();
                let (x, y) = (order[stop - 1], order[stop]);
                let k = *branch.connectors.iter().find(|&&k| ends(g, k) == (x, y) || ends(g, k) == (y, x)).unwrap();
                let why = world.blocked_hop(&geo, k, x, &closed_doors);
                let dir = if forward { "" } else { " in reverse" };
                e.at(
                    format!("{m}.routes[{i}].branches[{b}]"),
                    format!("route `{}` branch {b} ({}) fails{dir} with the other branches closed: {why}", c.routes[i].id, names.join(" → ")),
                );
                break;
            }
        }
        checked.push((c.routes[i].id.clone(), branches.len()));
    }
    e.check()?;
    if benchmarking() {
        eprintln!(
            "validate {}: graph={}ms static_geometry_index={}ms gates={}ms/{} searches one_way={}ms/{} searches closures={}ms/{} searches routes={}ms/{} searches total={}ms visited={} nodes proof={} peak_rss={}KiB",
            m, graph_ms, initial_ms - graph_ms, gate_ms - initial_ms, gate_searches,
            one_way_ms - gate_ms, one_way_searches, closure_ms - one_way_ms, closure_searches,
            begin.elapsed().as_millis() - closure_ms,
            SEARCHES.load(Ordering::Relaxed) - gate_searches - one_way_searches - closure_searches,
            begin.elapsed().as_millis(), VISITED.load(Ordering::Relaxed), mutual, peak_rss_kib(),
        );
    }
    Ok(Validation { states, routes: checked, closed })
}

/// The first point of a path outside the rooms and connections of `part`.
fn leak_point(g: &Graph, nav: &Nav, path: &[Node], part: &[bool], blocked: &[usize]) -> [i32; 3] {
    let inside = |p: [i32; 3]| {
        let rooms = (0..g.rooms.len()).filter(|&x| part[x]).map(|x| g.rooms[x].volume());
        let links = (0..g.connectors.len()).filter(|j| !blocked.contains(j) && part[ends(g, *j).0]).map(|j| g.connectors[j].volume());
        // The body may hang over an edge by its radius and still stand.
        let m = [RADIUS + CELL, RADIUS + CELL, 0];
        rooms.chain(links).any(|v| (0..3).all(|i| p[i] >= v[i] - m[i] && p[i] <= v[i + 3] + m[i]))
    };
    path.iter().map(|&n| nav.at(n)).find(|&p| !inside(p)).unwrap_or(nav.at(*path.last().unwrap()))
}

#[cfg(test)]
mod tests {
    use super::super::graph::Op;
    use super::super::maps::{self, Catalog, ObjectDef};
    use crate::rooms::entity::Durability;
    use super::*;
    use std::path::Path;
    use std::collections::{HashMap, VecDeque};

    fn reference_search(nav: &Nav, start: Node) -> Reach {
        let mut index = HashMap::new();
        let mut r = Reach { nodes: vec![start], parent: vec![u32::MAX], edges: vec![] };
        index.insert(start, 0u32);
        let mut queue = VecDeque::from([0u32]);
        let nx = nav.n[0] as i64;
        let cols = (nav.n[0] * nav.n[1]) as i64;
        while let Some(i) = queue.pop_front() {
            let (c, z) = r.nodes[i as usize];
            let x = c as i64 % nx;
            for (d, ok) in [(1, x + 1 < nx), (-1, x > 0), (nx, true), (-nx, true)] {
                let to = c as i64 + d;
                if !ok || to < 0 || to >= cols { continue; }
                if let Some(fz) = nav.step(z, to as u32) {
                    let node = (to as u32, fz);
                    if !index.contains_key(&node) {
                        index.insert(node, r.nodes.len() as u32);
                        r.parent.push(i);
                        queue.push_back(r.nodes.len() as u32);
                        r.nodes.push(node);
                    }
                }
            }
        }
        r
    }

    #[test]
    fn reverse_proof_uses_edges_outside_the_forward_tree() {
        // The parent tree is spawn -> a -> b; only the extra b -> spawn
        // transition makes every selected room position mutually reachable.
        let mut reach = Reach {
            nodes: vec![(0, 0), (1, 0), (2, 0)], parent: vec![],
            edges: vec![(1, 0), (2, 1), (0, 2)],
        };
        let starts = [Some((0, 0)), Some((1, 0)), Some((2, 0))];
        assert!(reach.returns_to_spawn(&starts));
        reach.edges.pop();
        assert!(!reach.returns_to_spawn(&starts));
    }

    #[test]
    fn indexed_overlay_and_dense_search_match_full_reconstruction() {
        let catalog = catalog();
        for id in ["depot", "overpass", "gantry"] {
            let c = catalog.compile(catalog.map(id).unwrap()).unwrap();
            let g = &c.graph;
            let w = World::new(&c, parts(&c, &[]), bounds(g), [g.rooms[g.spawn].origin[0], g.rooms[g.spawn].origin[1]]);
            for closed in [vec![], vec![0]] {
                let open = vec![true; doors(&c).len()];
                let geo = w.geometry(&open, &closed);
                let mut all = parts(&c, &[]);
                all.extend(closed.iter().map(|&k| plug(g, k)));
                let full = Geometry::of(&all, &open);
                let nav = w.nav(&geo);
                let original = Nav::new(&full, bounds(g), [g.rooms[g.spawn].origin[0], g.rooms[g.spawn].origin[1]]);
                let start = nav.stand(g, g.spawn).unwrap();
                let reached = nav.search_with_path(start);
                let expected = reference_search(&original, start);
                assert_eq!(reached.nodes, expected.nodes, "{id} {closed:?}");
                assert_eq!(reached.parent, expected.parent, "{id} {closed:?}");
                for &(col, z) in &reached.nodes {
                    assert_eq!(nav.probe(col, z + STEP), full.probe(nav.point(col), z + STEP), "{id} {closed:?}");
                }
            }
        }
    }

    fn catalog() -> Catalog {
        let mut c = maps::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps"), "assets/maps").unwrap();
        c.weapons = maps::weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")));
        c
    }

    fn source(id: &str) -> maps::MapSource {
        catalog().map(id).unwrap().clone()
    }

    fn compile(src: &maps::MapSource, extra: &[Part]) -> Result<Compiled, Vec<String>> {
        catalog().compile_with(src, extra).map_err(|e| e.iter().map(|d| d.to_string()).collect())
    }

    fn rejects(src: &maps::MapSource, extra: &[Part], expected: &[&str]) -> Vec<String> {
        let found = compile(src, extra).err().unwrap_or_default();
        for x in expected {
            assert!(found.iter().any(|f| f.contains(x)), "expected `{x}` in {found:#?}");
        }
        found
    }

    fn connector(g: &Graph, from: &str) -> usize {
        g.connectors.iter().position(|c| port(g, c.from) == from).unwrap()
    }

    // The rooms a player passes from the spawn to the exit with the listed
    // connections closed, and the feet heights on the way.
    fn walk(c: &Compiled, closed: &[usize]) -> Option<(Vec<String>, Vec<i32>)> {
        let g = &c.graph;
        let w = World::new(c, parts(c, &[]), bounds(g), [0, 0]);
        let geo = w.geometry(&[true; 8], closed);
        let nav = w.nav(&geo);
        let reach = nav.search_with_path(nav.stand(g, g.spawn).unwrap());
        let path = nav.path(g, &reach, g.exit)?;
        let rooms = nav.rooms_along(g, &path).iter().map(|&r| g.rooms[r].id.clone()).collect();
        Some((rooms, path.iter().map(|n| n.1).collect()))
    }

    #[test]
    fn the_shipped_maps_pass_and_list_what_was_checked() {
        let c = catalog();
        for src in &c.maps {
            let compiled = c.compile(src).unwrap_or_else(|e| panic!("{e:#?}"));
            let v = &compiled.validation;
            assert!(v.states.last().unwrap().rooms.iter().all(|&r| r), "{}", src.map.id);
            assert_eq!(v.closed, compiled.graph.connectors.len());
            assert!(compiled.listing().contains("CLOSED  "));
        }
        let freight = c.compile(c.map("freight").unwrap()).unwrap();
        assert_eq!(freight.validation.routes, [("loop".to_string(), 2)]);
        // Travel cycles are valid: the loop is a cycle of five connections.
        assert_eq!(freight.graph.loops(), 1);
    }

    #[test]
    fn closing_each_branch_leaves_the_other_walkable() {
        let c = catalog().compile(&source("freight")).unwrap();
        let g = &c.graph;
        let (north, west) = (connector(g, "fork.n"), connector(g, "fork.w"));
        // Close fork.n: up the stairs, through both bends and down the ramp.
        let (rooms, heights) = walk(&c, &[north]).unwrap();
        assert_eq!(rooms, ["fork", "a", "b", "join"]);
        assert_eq!(*heights.iter().max().unwrap(), 400);
        // Close fork.w: through the cargo hall at Z=0.
        let (rooms, heights) = walk(&c, &[west]).unwrap();
        assert_eq!(rooms, ["fork", "cargo", "join"]);
        assert!(heights.iter().all(|&z| z == 0));
        // Close both: the exit is out of reach.
        assert!(walk(&c, &[north, west]).is_none());
    }

    #[test]
    fn a_blocked_tunnel_fails_its_route_although_the_graph_connects() {
        let src = source("freight");
        let g = catalog().resolve(&src).unwrap().graph;
        // A wall across the upper tunnel at its midpoint, Y=1200.
        let blocker = Part::new(BOX, [-1950, 1190, 380], [300, 20, 340], [-1; 3], SOLID);
        assert!(g.reachable(g.spawn, &[connector(&g, "fork.n")])[g.exit], "the graph still connects");
        rejects(
            &src,
            &[blocker],
            &[
                "assets/maps/freight.json: routes[0].branches[1]: route `loop` branch 1 (fork → a → b → join) fails with the other branches closed: \
                 `a` → `b` (a.n → b.s) is blocked: clearance 0 cm, needs 180 cm, from (-1800,1160,400) to (-1800,1240,400)",
            ],
        );
    }

    #[test]
    fn a_low_beam_reports_the_obstructed_interval_and_clearance() {
        let mut src = source("freight");
        // A beam 150 cm over bend A's floor, across the head of the stairs.
        src.add_object("beam", ObjectDef::Cargo { room: "a".into(), at: [0, 0, 150], size: [600, 300, 100], breakable: None, bevel: false });
        let found = rejects(&src, &[], &["`fork` → `a` (fork.w → a.e) is blocked: clearance 150 cm, needs 180 cm, from (-1470,0,390) to (-1800,0,400)"]);
        assert!(found.iter().any(|f| f.starts_with("assets/maps/freight.json: routes[0].branches[1]")), "{found:#?}");
    }

    #[test]
    fn the_overpass_crosses_with_no_automatic_transfer() {
        let c = catalog().compile(&source("overpass")).unwrap();
        let g = &c.graph;
        let stairs = connector(g, "e.n");
        // Lower floor and deck pass each other; only the stairs join them.
        let w = World::new(&c, parts(&c, &[]), bounds(g), [0, 0]);
        let geo = w.geometry(&[], &[stairs]);
        let nav = w.nav(&geo);
        for (from, to, other) in [("w", "e", "n"), ("s", "n", "w")] {
            let r = |id: &str| g.rooms.iter().position(|r| r.id == id).unwrap();
            let reached = nav.rooms(g, &nav.search(nav.stand(g, r(from)).unwrap()));
            assert!(reached[r(to)] && !reached[r(other)], "{from} → {to}");
        }
    }

    #[test]
    fn a_deck_without_railings_leaks_onto_the_path_below() {
        let src = source("overpass");
        let compiled = catalog().resolve(&src).unwrap();
        let mut world = compiled.parts.clone();
        // Drop the deck's two railings: 5 cm wide, 100 cm tall, at Z=400.
        let before = world.len();
        world.retain(|p| !(p.size[2] == 100 && p.at[2] == 400 && p.flags & SOLID != 0));
        assert_eq!(before - world.len(), 2);
        let mut c = compiled.clone();
        c.objects.clear();
        let w = World::new(&c, world, bounds(&c.graph), [0, 0]);
        let g = &c.graph;
        let stairs = connector(g, "e.n");
        let geo = w.geometry(&[], &[stairs]);
        let nav = w.nav(&geo);
        let s = g.rooms.iter().position(|r| r.id == "s").unwrap();
        let reached = nav.rooms(g, &nav.search(nav.stand(g, s).unwrap()));
        assert!(reached[0], "walking off the deck lands on the lower bridge");
        // The validator names it as a leak through the closed stairs.
        let mut parts = c.parts.clone();
        parts.retain(|p| !(p.size[2] == 100 && p.at[2] == 400 && p.flags & SOLID != 0));
        let errors = check_world(&c, parts).unwrap_err();
        let text: Vec<_> = errors.iter().map(|d| d.to_string()).collect();
        assert!(
            text.iter().any(|t| t == "overpass.connections[2]: with e.n → ne.s closed, room `w` is still reachable from `s` at (-190,-180,100): an unintended connection"),
            "{text:#?}"
        );
    }

    #[test]
    fn gates_open_in_states_and_need_a_weapon_in_reach() {
        // Both routes leave the fork through reinforced doors.
        let mut src = source("freight");
        for (id, port) in [("north", "fork.n"), ("west", "fork.w")] {
            src.add_object(id, ObjectDef::Door { port: port.into(), durability: Durability { hp: 300, armor: 3 } });
        }
        src.loadout = Some(vec!["splitrail".into(), "longrail".into()]);
        // The launcher lies at the spawn: breach both, then reach everything.
        let mut at_spawn = src.clone();
        at_spawn.add_object("launcher", ObjectDef::Weapon { weapon: "launcher".into(), room: "fork".into(), at: [100, 0, 0] });
        let c = catalog().compile(&at_spawn).unwrap();
        let states = &c.validation.states;
        assert_eq!(states.len(), 2);
        assert_eq!(states[0].rooms, [true, false, false, false, false]);
        // State 1 picked up the launcher and breached both doors with it.
        assert_eq!((states[0].weapons.clone(), states[1].weapons.clone(), states[1].opened.clone()), (vec![0, 1], vec![2], vec![0, 1]));
        assert!(states[1].rooms.iter().all(|&r| r));
        let listing = c.listing();
        assert!(listing.contains("STATE   0  opened=-  weapons=splitrail,longrail  rooms=fork\n"), "{listing}");
        assert!(listing.contains("STATE   1  opened=north,west  weapons=launcher  rooms=fork,cargo,a,b,join"), "{listing}");
        // The launcher only beyond its own gate: the exit is out of reach.
        let mut beyond = src.clone();
        beyond.add_object("launcher", ObjectDef::Weapon { weapon: "launcher".into(), room: "cargo".into(), at: [0, 0, 0] });
        rejects(
            &beyond,
            &[],
            &[
                "door `north` (armor 3) stays shut: the weapons in reach pierce at most 2; the launcher that pierces it lies beyond, in room `cargo`",
                "assets/maps/freight.json: exit: exit `join` is unreachable from spawn `fork`",
            ],
        );
        // A plain door opens with High Power shots.
        let mut plain = beyond.clone();
        for o in &mut plain.objects {
            if let ObjectDef::Door { durability, .. } = &mut o.1 {
                durability.armor = 2;
            }
        }
        assert!(catalog().compile(&plain).is_ok());
    }

    #[test]
    fn breakable_cargo_needs_a_weapon_that_pierces_it() {
        let crate_with = |armor| ObjectDef::Cargo {
            room: "cargo".into(),
            at: [-320, 0, 0],
            size: [120; 3],
            breakable: Some(Durability { hp: 60, armor }),
            bevel: false,
        };
        // The launcher pierces 3, High Power 2.
        for (armor, launcher, best) in [(2, false, None), (3, true, None), (3, false, Some(2)), (4, true, Some(3))] {
            let mut src = source("freight");
            src.loadout = Some(vec!["splitrail".into(), "longrail".into()]);
            src.add_object("crate", crate_with(armor));
            if launcher {
                // A pickup in reach counts, as it does for doors.
                src.add_object("launcher", ObjectDef::Weapon { weapon: "launcher".into(), room: "b".into(), at: [0, 0, 0] });
            }
            match best {
                None => assert_eq!(super::armor(&compile(&src, &[]).unwrap(), 0), armor as u32),
                Some(best) => {
                    rejects(&src, &[], &[&format!(
                        "assets/maps/freight.json: objects[0].armor: breakable cargo `crate` (armor {armor}) never breaks: the weapons in reach pierce at most {best}"
                    )]);
                }
            }
        }
    }

    #[test]
    fn secrets_are_optional_and_required_rooms_are_not_behind_them() {
        // Bend A and B as secrets: the exit and the hall need neither, but
        // the declared route may not pass them.
        let mut src = source("freight");
        src.secret[2] = true;
        src.secret[3] = true;
        rejects(&src, &[], &["routes[0].branches[1]: passes secret room `a`"]);
        src.routes.clear();
        let c = catalog().compile(&src).unwrap();
        assert!(c.validation.states[0].rooms[2] && c.validation.states[0].rooms[3], "secrets are still reached");
        // The cargo hall as a secret: the route through it is required.
        let mut src = source("freight");
        src.routes.clear();
        src.secret[1] = true;
        assert!(catalog().compile(&src).is_ok(), "join is still reachable by the service route");
        src.secret[2] = true;
        rejects(&src, &[], &["room `b` is reachable only through secret rooms"]);
        let mut src = source("freight");
        src.secret[0] = true;
        rejects(&src, &[], &["assets/maps/freight.json: spawn: the spawn `fork` cannot be secret"]);
    }

    #[test]
    fn spawns_landings_and_routes_are_checked() {
        // A crate on the spawn.
        let mut src = source("freight");
        src.add_object("crate", ObjectDef::Cargo { room: "fork".into(), at: [0, 0, 0], size: [140, 140, 140], breakable: None, bevel: false });
        rejects(&src, &[], &["assets/maps/freight.json: spawn: the spawn in `fork` at (0,0,0) is obstructed: clearance 0 cm, needs 180 cm"]);
        // Branches must be independent and connected.
        let mut src = source("freight");
        src.routes[0].branches[1] = vec!["fork".into(), "cargo".into(), "join".into()];
        rejects(&src, &[], &["routes[0].branches[1]: shares room `cargo` with branch 0: branches must be independent"]);
        src.routes[0].branches[1] = vec!["fork".into(), "b".into(), "join".into()];
        rejects(&src, &[], &["routes[0].branches[1][1]: no connection joins `fork` and `b`"]);
        src.routes[0].branches[1] = vec!["fork".into(), "a".into(), "b".into()];
        rejects(&src, &[], &["every branch starts and ends in the same rooms as branch 0"]);
    }

    #[test]
    fn a_doorway_above_the_floor_needs_a_landing() {
        // Bend A gets a 100 cm sill under its east doorway and sinks 100 cm,
        // so the stairs still meet it at Z=400 but stop above its floor. The
        // upper route follows it down; the ramp loses 300 cm instead.
        let mut cat = catalog();
        let mut ledge = cat.templates[0].clone();
        ledge.id = "ledge".into();
        ledge.size = Some([600, 600, 500]);
        ledge.ports.as_mut().unwrap()[2].sill = 100;
        cat.templates.push(ledge);
        let mut src = source("freight");
        src.map.rooms[2].template = "ledge".into();
        for r in [2, 3] {
            src.map.rooms[r].at[2] = 300;
        }
        src.map.connections[4].op = Op::Ramp { width: 300, length: 1200, rise: -300, railings: true };
        let found: Vec<String> = cat.compile(&src).unwrap_err().iter().map(|d| d.to_string()).collect();
        assert_eq!(found, ["assets/maps/freight.json: connections[2]: `a.e` opens 100 cm above the floor of `a` with no landing or steps: a one-way drop"]);
    }
}
