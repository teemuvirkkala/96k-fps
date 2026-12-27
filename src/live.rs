//! Host only: which texture layers a page can draw, and why (#392). build.rs leaves the
//! programs of the others out of the page (docs/size.md#what-each-page-keeps).
use super::maps::{Compiled, Look};
use super::mesh;
use super::structure::{self, Part, Sink};
use std::fmt::Write;

pub const LAYERS: usize = 10;
const KINDS: [&str; 8] = ["box", "wall", "stairs", "ramp", "rail", "pipe", "vault", "mesh"];
/// An empty program: the operator END of src/modules/materials/materials.rs.
const EMPTY: u8 = 0;

const OWN: [[usize; 1]; 8] = [[0], [1], [2], [3], [4], [5], [6], [7]];

/// The layers that a triangle of material `m` samples, as the `layer` of
/// src/modules/level/room.frag. test/live-assets.test.mjs compares both.
pub fn sampled(m: i32) -> &'static [usize] {
    match m {
        ..0 => &[],
        // Straight walls and vaults show plates of their own.
        1 => &[1, 8, 9],
        // Slabs are steel.
        6 | 8 => &[2],
        0..=7 => &OWN[m as usize],
        // Indicators and pickups.
        9..=15 => &[7],
        // Lamps, by their number.
        16..=79 => &[4],
        80.. => &[6],
    }
}

/// The reasons to keep each layer. One without any cannot be drawn.
#[derive(Default)]
pub struct Live(pub [Vec<String>; LAYERS]);

impl Live {
    fn add(&mut self, m: i32, why: &str) {
        for &layer in sampled(m) {
            let why = match m {
                _ if layer as i32 == m => why.to_string(),
                16..=79 => format!("{why} (a lamp)"),
                _ => format!("{why} (material {m})"),
            };
            if !self.0[layer].contains(&why) {
                self.0[layer].push(why);
            }
        }
    }

    /// What the level's records and its enemies draw. `parts` has every record, and
    /// `meshes` the streams that they number.
    pub fn of(parts: &[Part], meshes: &[&[i8]], looks: &[Look]) -> Live {
        let mut live = Live::default();
        // Level::bake_planes and Lighting::gather, whatever the records are.
        live.add(0, "the baked light reads the deck");
        live.0[1].push("the baked light reads the end walls".into());
        for p in parts {
            let mut seen = Seen { meshes, materials: vec![] };
            structure::expand(p, &mut seen);
            for m in seen.materials {
                live.add(m, &format!("the level's {}", KINDS[p.kind as usize]));
            }
        }
        for look in looks {
            let own = look.shapes.iter().filter(|row| row[0] % super::entity::TWIN != super::entity::MESH).map(|row| row[1]);
            for m in own.chain(look.meshes.iter().flat_map(|m| materials(m))) {
                live.add(m as i32, "the level's enemies");
            }
        }
        live
    }

    /// Keep all layers: `why` is the reason of those that have no other.
    pub fn keep_all(&mut self, why: &str) {
        for reasons in self.0.iter_mut().filter(|r| r.is_empty()) {
            reasons.push(why.into());
        }
    }

    /// The programs `all`, whose lengths are `sizes`, with an empty one for each layer
    /// that cannot be drawn. So the others keep their numbers.
    pub fn programs(&self, all: &[u8], sizes: &[usize]) -> Vec<u8> {
        assert_eq!((sizes.len(), sizes.iter().sum()), (LAYERS, all.len()), "the materials' lengths");
        let mut from = 0;
        let mut out = vec![];
        for (size, reasons) in sizes.iter().zip(&self.0) {
            out.extend(if reasons.is_empty() { &[EMPTY] } else { &all[from..from + size] });
            from += size;
        }
        out
    }

    /// For tools/live-assets.mjs: the map of the page and what it has, as JSON.
    pub fn report(&self, map: &Compiled, maps: &[&str], enemies: &[(&str, bool)], meshes: &[(&str, bool)], parts: u32, operators: u8) -> String {
        let list = |items: &[(&str, bool)]| {
            let items: Vec<_> = items.iter().map(|(id, kept)| format!("{{\"id\":{id:?},\"kept\":{kept}}}")).collect();
            items.join(",")
        };
        let mut out = String::new();
        let kinds: Vec<_> = KINDS.iter().enumerate().map(|(i, k)| (*k, parts >> i & 1 != 0)).collect();
        let named: Vec<_> = maps.iter().map(|id| (*id, *id == map.graph.id)).collect();
        write!(
            out,
            "{{\"layers\":{:?},\"maps\":[{}],\"records\":[{}],\"enemies\":[{}],\"meshes\":[{}],\"meshOperators\":{operators}}}\n",
            self.0,
            list(&named),
            list(&kinds),
            list(enemies),
            list(meshes),
        )
        .unwrap();
        out
    }
}

/// The materials of a mesh's faces.
fn materials(stream: &[i8]) -> Vec<i8> {
    let mut found = vec![];
    mesh::build::<{ !0 }>(stream, |_, m| found.push(m));
    found
}

/// Notes the material of every face that a record expands into.
struct Seen<'a> {
    meshes: &'a [&'a [i8]],
    materials: Vec<i32>,
}

impl Sink for Seen<'_> {
    fn block(&mut self, _: [i32; 3], _: [i32; 3], mat: [i8; 3], _: u8) {
        self.materials.extend(mat.map(i32::from));
    }

    fn quad(&mut self, _: [[i32; 3]; 4], mat: i8) {
        self.materials.push(mat as i32);
    }

    fn pipe(&mut self, _: [i32; 3], _: [i32; 3], _: bool, mat: i8, cap: i8) {
        self.materials.extend([mat, cap].map(i32::from));
    }

    fn vault(&mut self, _: [i32; 3], _: [i32; 3], _: bool, _: i32, _: i32, rib: i32, mat: [i8; 3]) {
        self.materials.extend(mat[..if rib > 0 { 1 } else { 3 }].iter().map(|&m| m as i32));
    }

    fn mesh(&mut self, which: usize, _: usize, _: [i32; 3], _: u8) {
        self.materials.extend(materials(self.meshes[which]).into_iter().map(i32::from));
    }

    fn support(&mut self, _: [i32; 2], _: [i32; 2], _: [i32; 2], _: usize) {}
}

#[cfg(test)]
#[path = "tests/live.rs"]
mod tests;
