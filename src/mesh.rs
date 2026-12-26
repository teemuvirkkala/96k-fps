//! Sculpted meshes (#271, ADR-0099): blocks whose faces are selected, inset and
//! extruded. `src/mesh_source.rs` compiles `assets/meshes` to a stream of bytes
//! on the host, and Wasm builds the faces from it. The host counts and checks them
//! with this code too, so the two cannot disagree. Only `core` is used.
//!
//! Lengths are centimetres right, ahead and up of the mesh's origin.
#![allow(dead_code)]

// A builtin that becomes one instruction in Wasm, as in src/applications/game/lib.rs.
unsafe extern "C" {
    safe fn sqrtf(x: f32) -> f32;
}

type Point = [f32; 3];
/// The corners of a face, counterclockwise from outside.
pub type Corners = [Point; 4];

/// A stream is an opcode and one operand after another. HULL starts a block of
/// layer `operand` and takes ten more: x0, x1, y0, y1 and z of its bottom and of
/// its top. SELECT picks faces by the bits of DIRECTIONS, and the rest change
/// those: INSET and EXTRUDE by whole centimetres, MATERIAL to a layer.
pub const HULL: i8 = 0;
pub const SELECT: i8 = 1;
pub const INSET: i8 = 2;
pub const EXTRUDE: i8 = 3;
pub const MATERIAL: i8 = 4;

/// Faces a mesh may have, or 600 vertices. A row of an enemy's shapes counts
/// them in one byte. Measure a phone before raising it.
pub const FACES: usize = 100;

/// What SELECT can pick, as recipes name it: single faces, then groups.
pub const DIRECTIONS: [(&str, i8); 8] =
    [("bottom", 1), ("top", 2), ("back", 4), ("right", 8), ("front", 16), ("left", 32), ("sides", 60), ("all", 63)];

fn cross(a: Point, b: Point) -> Point {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

pub fn dot(a: Point, b: Point) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// `a` with `b` times `by` added.
pub fn add(a: Point, b: Point, by: f32) -> Point {
    [a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by]
}

fn length(v: Point) -> f32 {
    sqrtf(dot(v, v))
}

/// The direction from corner `k` of a face to the next.
#[inline(never)]
fn edge(c: &Corners, k: usize) -> Point {
    let v = add(c[(k + 1) % 4], c[k % 4], -1.);
    let l = length(v);
    [v[0] / l, v[1] / l, v[2] / l]
}

/// The corners of a block's faces, in the order of DIRECTIONS.
pub const SIDES: [[usize; 4]; 6] = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];

/// Corner `i` of a block between two level rectangles, `v`: x0, x1, y0, y1 and z of
/// its bottom and then of its top.
pub fn corner<T: Copy>(v: &[T], i: usize) -> [T; 3] {
    let b = if i < 4 { &v[..5] } else { &v[5..] };
    [b[(i + 1) / 2 % 2], b[2 + i / 2 % 2], b[4]]
}

/// Where corner `k` of a face goes: `by` away from both of its edges, or else out by
/// it.
#[inline(never)]
pub fn moved(c: &Corners, k: usize, inset: bool, by: f32) -> Point {
    let (a, b) = (edge(c, k + 3), edge(c, k));
    // The normal, as long as the sine of the corner's angle. An inset corner goes
    // 1 / sine along both edges.
    let n = cross(a, b);
    add(c[k], if inset { add(b, a, -1.) } else { n }, by / length(n))
}

/// Build the faces of a stream with the operators whose bits are in `OPS`: the
/// page leaves out those that none of its meshes uses. Each face of a block runs
/// alone through the edits that follow it, so there is only ever one to keep. A face
/// made around another is final at once.
#[inline(always)]
pub fn build<const OPS: u8>(stream: &[i8], mut emit: impl FnMut(&Corners, i8)) {
    let uses = |op: i8| OPS >> op & 1 != 0;
    let mut start = 0;
    while start < stream.len() {
        let mut at = start;
        for i in 0..6 {
            let mut layer = stream[start + 1];
            let mut face = [[0.; 3]; 4];
            for k in 0..4 {
                face[k] = corner(&stream[start + 2..], SIDES[i][k]).map(|cm| cm as f32);
            }
            let mut picked = false;
            at = start + 12;
            while at < stream.len() && stream[at] != HULL {
                let (op, operand) = (stream[at], stream[at + 1]);
                at += 2;
                if op == SELECT {
                    picked = operand >> i & 1 != 0;
                } else if !picked {
                    continue;
                } else if uses(MATERIAL) && op == MATERIAL {
                    layer = operand;
                } else if uses(INSET) || uses(EXTRUDE) {
                    let from = face;
                    for k in 0..4 {
                        face[k] = moved(&from, k, uses(INSET) && (!uses(EXTRUDE) || op == INSET), operand as f32);
                    }
                    // A rim or side walls: a face from each edge to where it went.
                    for k in 0..4 {
                        let l = (k + 1) % 4;
                        emit(&[from[k], from[l], face[l], face[k]], layer);
                    }
                }
            }
            emit(&face, layer);
        }
        start = at;
    }
}

/// A bit for each operator in a stream, or None if it is malformed.
pub fn operators(mut stream: &[i8]) -> Option<u8> {
    let mut bits = 0;
    while let [op, ..] = *stream {
        stream = stream.get(if op == HULL { 12 } else { 2 }..)?;
        // What comes first starts a block.
        if !(HULL..=MATERIAL).contains(&op) || bits == 0 && op != HULL {
            return None;
        }
        bits |= 1 << op as u8;
    }
    (bits != 0).then_some(bits)
}

/// Faces of a stream.
pub fn faces(stream: &[i8]) -> usize {
    let mut n = 0;
    build::<{ !0 }>(stream, |_, _| n += 1);
    n
}
