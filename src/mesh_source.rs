//! Host only: reads `assets/meshes` (#271) into the streams of
//! src/modules/level/mesh.rs. It makes every edit as it reads it, so a mistake names
//! its row. A part of src/maps.rs, whose JSON readers it uses.
use super::*;
use mesh::{DIRECTIONS, EXTRUDE, FACES, HULL, INSET, MATERIAL, SELECT};

/// A recipe of `assets/meshes`, compiled.
#[derive(Clone, Debug, PartialEq)]
pub struct Sculpture {
    pub id: String,
    pub stream: Vec<i8>,
    pub faces: usize,
    /// The box around it in centimetres.
    pub low: [f32; 3],
    pub high: [f32; 3],
}

impl Sculpture {
    /// The box around it in whole centimetres, with even X and Y as a fixture's boxes
    /// have: the centre of its base and its size. It is rounded outward.
    pub fn solid(&self) -> ([i32; 3], [i32; 3]) {
        let low = self.low.map(|n| (n + 1e-3).floor() as i32);
        let high = self.high.map(|n| (n - 1e-3).ceil() as i32);
        let [w, l, h] = [0, 1, 2].map(|k| high[k] - low[k]);
        let (w, l) = (w + w % 2, l + l % 2);
        ([low[0] + w / 2, low[1] + l / 2, low[2]], [w, l, h])
    }

    /// Its record as number `which`, with the centre of its box's base `at` a place and
    /// after `turn` quarter turns.
    pub fn part(&self, which: usize, at: [i32; 3], turn: u8, flags: u8) -> Part {
        let (centre, [w, l, h]) = self.solid();
        // The corner of the box that is its origin before the turn.
        let [x, y] = graph::rotate([-w / 2, -l / 2], turn);
        let from = centre.map(|n| -n as i16);
        Part {
            turn,
            arg: [which as i16, from[0], from[1], from[2]],
            ..Part::new(structure::MESH, [at[0] + x, at[1] + y, at[2]], [w, l, h], [self.faces as i8, -1, -1], flags)
        }
    }

    /// The corners of its triangles in the order of the vertices, for a test that
    /// compares them with Wasm's.
    pub fn corners(&self) -> Vec<u8> {
        let mut out = vec![];
        mesh::build::<{ !0 }>(&self.stream, |c, _| {
            out.extend([0, 1, 2, 0, 2, 3].iter().flat_map(|&k| c[k]).flat_map(f32::to_le_bytes));
        });
        out
    }
}

/// The rectangles of a `hull` row, x0, x1, y0, y1 and z of each, in half
/// centimetres.
pub(super) fn hull(o: &mut Obj, e: &mut Errors) -> Option<[i32; 10]> {
    let (file, before) = (o.file, e.0.len());
    let mut v = [0; 10];
    for (at, key) in [(0, "bottom"), (5, "top")] {
        let path = o.field(key);
        let Some([x0, x1, y0, y1, z]) = o.need(key, e).and_then(|v| lengths(v, "[x0, x1, y0, y1, z]", file, &path, e)) else { continue };
        if x0 >= x1 || y0 >= y1 {
            e.at(file, &path, "x1 and y1 must be more than x0 and y0");
        }
        v[at..at + 5].copy_from_slice(&[x0, x1, y0, y1, z]);
    }
    if e.0.len() == before && v[9] <= v[4] {
        e.at(file, &o.field("top"), "the top must be above the bottom");
    }
    (e.0.len() == before).then_some(v)
}

pub(super) const ROWS: [&str; 6] = ["box", "hull", "select", "inset", "extrude", "material"];
/// The sides of a `box`: up to the whole of the reach.
pub(super) const BOX_SIDE: (i32, i32) = (1, 2 * REACH);
pub(super) const INSETS: (i32, i32) = (1, REACH);
pub(super) const EXTRUSIONS: (i32, i32) = (-REACH, REACH);

/// A `box` row as the hull with two equal rectangles that it is.
fn cuboid(o: &mut Obj, e: &mut Errors) -> Option<[i32; 10]> {
    let (size, at) = (o.triple("size", e), o.triple_opt("at", e));
    let ([w, l, h], [x, y, z]) = (size?, at?.unwrap_or_default());
    if [w, l, h].iter().any(|n| !(BOX_SIDE.0..=BOX_SIDE.1).contains(n)) || w % 2 != 0 || l % 2 != 0 {
        e.at(o.file, &o.field("size"), format!("expected {} to {} cm, with an even width and length", BOX_SIDE.0, BOX_SIDE.1));
        return None;
    }
    let side = [x - w / 2, x + w / 2, y - l / 2, y + l / 2];
    if side.iter().chain(&[z, z + h]).any(|n| n.abs() > REACH) {
        e.at(o.file, &o.path, format!("outside -{REACH}..={REACH} cm"));
        return None;
    }
    let [x0, x1, y0, y1] = side;
    Some([x0, x1, y0, y1, z, x0, x1, y0, y1, z + h])
}

/// The bits of the faces that a `select` row names.
fn picks(o: &mut Obj, e: &mut Errors) -> Option<i8> {
    let (file, path) = (o.file, o.field("faces"));
    let names = match o.need("faces", e)? {
        Json::Array(names) => names.iter().enumerate().map(|(i, v)| (format!("{path}[{i}]"), v)).collect(),
        one => vec![(path.clone(), one)],
    };
    if names.is_empty() {
        e.at(file, &path, "an empty selection");
    }
    let mut bits = Some(0);
    for (path, v) in names {
        let name = str_of(v, file, &path, e);
        let found = name.as_ref().and_then(|name| DIRECTIONS.iter().find(|d| d.0 == name));
        if let (Some(name), None) = (&name, found) {
            e.at(file, &path, format!("unknown faces `{name}`: {}", DIRECTIONS.map(|d| d.0).join(", ")));
        }
        bits = bits.zip(found).map(|(bits, d)| bits | d.1);
    }
    bits.filter(|&bits| bits != 0)
}

/// Whether an inset leaves something of a face: no edge is gone or turned round.
fn shrinks(from: &mesh::Corners, to: &mesh::Corners) -> bool {
    (0..4).all(|k| {
        let [a, b] = [from, to].map(|c| mesh::add(c[(k + 1) % 4], c[k], -1.));
        mesh::dot(a, b) > 1e-3 * mesh::dot(a, a)
    })
}

/// The six faces of a block in the order of `DIRECTIONS`, each with its layer.
type Block = [(mesh::Corners, i8); 6];

/// The first of the picked faces that has reached the plane of the one opposite.
fn meets(block: &Block, picked: i8) -> Option<usize> {
    let behind = |a: usize, b: usize| {
        let (at, out) = (block[a].0[0], mesh::moved(&block[a].0, 0, false, 1.));
        block[b].0.iter().all(|&c| mesh::dot(mesh::add(c, at, -1.), mesh::add(out, at, -1.)) < -1e-3)
    };
    let opposite = [1, 0, 4, 5, 2, 3];
    (0..6).find(|&i| picked >> i & 1 != 0 && !(behind(i, opposite[i]) && behind(opposite[i], i)))
}

/// A mesh while its rows are read.
#[derive(Default)]
struct Sculptor {
    stream: Vec<i8>,
    faces: usize,
    /// The latest block, which the rows after it edit, and its selected faces.
    block: Option<Block>,
    picked: i8,
}

impl Sculptor {
    fn row(&mut self, mut o: Obj, e: &mut Errors) -> Option<()> {
        let (file, path) = (o.file, o.path.clone());
        let op = one_of(&mut o, "op", "operator", ROWS.into_iter(), e)?;
        let layer = |o: &mut Obj, e: &mut Errors| one_of(o, "material", "material", SHAPE_MATERIALS.iter().map(|m| m.0), e).map(|m| SHAPE_MATERIALS[m].1);
        let before = e.0.len();
        let mut made = 0;
        let bytes = match op {
            0 | 1 => {
                let (v, layer) = (if op == 0 { cuboid(&mut o, e) } else { hull(&mut o, e) }, layer(&mut o, e));
                o.finish(e);
                let (mut v, layer) = (v?, layer?);
                if op == 1 {
                    if v.iter().any(|n| n % 2 != 0) {
                        e.at(file, &path, "a mesh takes whole centimetres");
                    }
                    v = v.map(|n| n / 2);
                }
                self.block = Some(mesh::SIDES.map(|f| (f.map(|i| mesh::corner(&v, i).map(|n| n as f32)), layer)));
                self.picked = 0;
                made = 6;
                [HULL, layer].into_iter().chain(v.map(|n| n as i8)).collect()
            }
            2 => {
                let bits = picks(&mut o, e);
                o.finish(e);
                self.picked = bits?;
                vec![SELECT, self.picked]
            }
            _ => {
                let (code, operand) = match op {
                    3 => (INSET, o.int("by", INSETS, e)),
                    4 => (EXTRUDE, o.int("by", EXTRUSIONS, e)),
                    _ => (MATERIAL, layer(&mut o, e).map(i32::from)),
                };
                o.finish(e);
                let operand = operand?;
                if code == EXTRUDE && operand == 0 {
                    e.at(file, &format!("{path}.by"), "0 moves nothing");
                }
                if self.block.is_some() && self.picked == 0 {
                    e.at(file, &path, "an empty selection: a `select` row must come before it, after the block");
                }
                if e.0.len() == before && let Some(block) = self.block {
                    made = self.edit(block, code, operand, file, &path, e);
                }
                vec![code, operand as i8]
            }
        };
        if self.block.is_none() {
            e.at(file, &path, "no `box` or `hull` comes before it");
        }
        self.faces += made;
        if self.faces > FACES && self.faces - made <= FACES {
            e.at(file, &path, format!("{} faces exceed {FACES}", self.faces));
        }
        self.stream.extend::<Vec<i8>>(bytes);
        Some(())
    }

    /// Edit the block as src/modules/level/mesh.rs will. Returns the faces it adds.
    fn edit(&mut self, mut block: Block, code: i8, operand: i32, file: &str, path: &str, e: &mut Errors) -> usize {
        let mut made = 0;
        for (i, (face, layer)) in block.iter_mut().enumerate().filter(|(i, _)| self.picked >> i & 1 != 0) {
            if code == MATERIAL {
                *layer = operand as i8;
                continue;
            }
            let to = std::array::from_fn(|k| mesh::moved(face, k, code == INSET, operand as f32));
            if code == INSET && !shrinks(face, &to) {
                e.at(file, &format!("{path}.by"), format!("{operand} cm leaves nothing of the {} face", DIRECTIONS[i].0));
                return 0;
            }
            *face = to;
            made += 4;
        }
        if code == EXTRUDE && let Some(i) = meets(&block, self.picked) {
            e.at(file, &format!("{path}.by"), format!("{operand} cm takes the {} face through the one opposite", DIRECTIONS[i].0));
            return 0;
        }
        self.block = Some(block);
        made
    }
}

pub(super) fn sculpture(file: &str, v: &Json, id: &str, e: &mut Errors) -> Option<Sculpture> {
    let before = e.0.len();
    let mut o = header(file, v, Some(id), e)?;
    let rows = o.need("rows", e).map(|v| array(file, "rows", v, e));
    o.finish(e);
    let mut made = Sculptor::default();
    let rows = rows?;
    if rows.is_empty() {
        e.at(file, "rows", "a mesh needs a `box` or a `hull`");
    }
    for (i, v) in rows.iter().enumerate() {
        // A row is checked against those before it, so the first mistake ends it.
        let sound = e.0.len();
        Obj::new(file, format!("rows[{i}]"), v, e).and_then(|o| made.row(o, e));
        if e.0.len() > sound {
            break;
        }
    }
    if e.0.len() > before {
        return None;
    }
    let (mut low, mut high) = ([f32::MAX; 3], [f32::MIN; 3]);
    mesh::build::<{ !0 }>(&made.stream, |c, _| {
        for (k, n) in c.iter().flat_map(|p| p.iter().enumerate()) {
            (low[k], high[k]) = (low[k].min(*n), high[k].max(*n));
        }
    });
    Some(Sculpture { id: id.into(), stream: made.stream, faces: made.faces, low, high })
}

#[cfg(test)]
#[path = "tests/mesh_source.rs"]
mod tests;
