use super::*;
use crate::{entity, State};

/// A mesh with these rows.
fn made(rows: &str) -> Result<Sculpture, Vec<String>> {
    let mut e = Errors::default();
    let v = parse(&format!("{{\"version\":1,\"id\":\"test\",\"rows\":[{rows}]}}")).unwrap();
    sculpture("meshes/test.json", &v, "test", &mut e).ok_or_else(|| e.0.iter().map(|d| d.to_string()).collect())
}

fn shipped() -> Vec<Sculpture> {
    let mut e = Errors::default();
    let found = recipes(&Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps"), "assets/maps", "meshes", &mut e, sculpture);
    assert!(e.0.is_empty(), "{:?}", e.0);
    found
}

const BOX: &str = r#"{"op":"box","size":[120,120,120],"material":"cargo-container"}"#;
const HULL_ROW: &str = r#"{"op":"hull","material":"pipe","bottom":[-25,25,-62,62,-10],"top":[-11,21,-56,22,20]}"#;

fn edit(op: &str, by: i32) -> String {
    format!(r#"{{"op":"{op}","by":{by}}}"#)
}

fn select(faces: &str) -> String {
    format!(r#"{{"op":"select","faces":{faces}}}"#)
}

/// The vertices that the game builds for a row of an enemy's shapes.
fn vertices(m: &Sculpture, op: i8, at: [i8; 3]) -> Vec<[f32; 9]> {
    let mut s = State::fresh();
    s.core.mesh.nv = 0;
    s.shapes(&[[entity::MESH + entity::COPY + op, 0, at[0], at[1], at[2], m.faces as i8, 0, 0, 0, 0, 0, 0]], &[&m.stream]);
    s.core.mesh.verts[..s.core.mesh.nv].to_vec()
}

#[test]
fn a_crate_has_recessed_panels_inside_its_cube() {
    let all = shipped();
    let m = all.iter().find(|m| m.id == "crate").unwrap();
    assert_eq!(m.stream, [mesh::HULL, 5, -60, 60, -60, 60, 0, -60, 60, -60, 60, 120, SELECT, 60, INSET, 10, EXTRUDE, -4]);
    assert_eq!((m.faces, m.low, m.high), (38, [-60., -60., 0.], [60., 60., 120.]));
    let v = vertices(m, 0, [0; 3]);
    assert_eq!(v.len(), 228);
    // In the plane of each side: a rim of four faces and the edges of the four
    // walls. 4 cm in: the panel, 100 cm wide, and the other edges of its walls.
    for (axis, sign, plane) in [(0, 1., 0.6), (0, -1., 0.6), (2, 1., 0.6), (2, -1., 0.6)] {
        let faces = |at: f32| {
            let on = v.chunks(6).filter(|f| f.iter().all(|p| (p[axis] * sign - at).abs() < 1e-6 && p[3 + axis] * sign > 0.999)).collect::<Vec<_>>();
            let size = |k: usize| on.iter().flat_map(|f| f.iter()).fold(0f32, |m, p| m.max(p[k].abs()));
            (on.len(), size(2 - axis))
        };
        assert_eq!((faces(plane), faces(0.56)), ((4, 0.6), (1, 0.5)));
    }
}

#[test]
fn every_mesh_is_closed_and_faces_outward_also_when_mirrored() {
    let mut all = shipped();
    for rows in [
        BOX.to_string(),
        HULL_ROW.to_string(),
        [HULL_ROW, &select("\"all\""), &edit("inset", 3), &edit("extrude", -2), &select("[\"front\",\"top\"]"), &edit("inset", 2), &edit("extrude", 9)].join(","),
        [HULL_ROW, &select("\"all\""), &edit("extrude", 5), BOX, &select("[\"top\",\"left\"]"), &edit("extrude", 20), &edit("inset", 30)].join(","),
    ] {
        all.push(made(&rows).unwrap());
    }
    for m in &all {
        let plain = vertices(m, 0, [5, -7, 3]);
        let twin = vertices(m, entity::TWIN, [5, -7, 3]);
        assert_eq!((plain.len(), &twin[..plain.len()]), (6 * m.faces, &plain[..]));
        let mut volumes = vec![];
        for (half, sign) in [(&plain[..], 1.), (&twin[plain.len()..], -1.)] {
            let low = half.iter().fold([f32::MAX; 3], |a, v| std::array::from_fn(|k| a[k].min(v[k])));
            let left = if sign > 0. { m.low[0] + 5. } else { -m.high[0] - 5. };
            assert!((low[0] * 100. - left).abs() < 1e-3, "{}: {low:?}", m.id);
            // Each edge is run through once in each direction.
            let mut edges = BTreeMap::new();
            let mut volume = 0f64;
            for t in half.chunks(3) {
                let p = [0, 1, 2].map(|i| [0, 1, 2].map(|k| t[i][k] as f64));
                let [u, v] = [1, 2].map(|i| [0, 1, 2].map(|k| p[i][k] - p[0][k]));
                let cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
                assert!((0..3).map(|k| cross[k] * t[0][3 + k] as f64).sum::<f64>() > 0., "{}: {t:?}", m.id);
                volume += (0..3).map(|k| cross[k] * p[0][k]).sum::<f64>() / 6.;
                for i in 0..3 {
                    let [a, b] = [t[i], t[(i + 1) % 3]].map(|v| [v[0], v[1], v[2]].map(|n| (n + 0.).to_bits()));
                    *edges.entry(a.min(b)).or_insert_with(BTreeMap::new).entry(a.max(b)).or_insert(0) += if a < b { 1 } else { -1 };
                }
            }
            assert!(edges.values().flat_map(|e| e.values()).all(|&n| n == 0), "{} is open", m.id);
            volumes.push(volume);
        }
        assert!(volumes[0] > 0. && (volumes[0] - volumes[1]).abs() < 1e-5, "{}: {volumes:?}", m.id);
    }
}

#[test]
fn the_host_counts_and_bounds_what_the_game_builds() {
    let m = made(&[HULL_ROW, &select("\"front\""), &edit("extrude", 10)].join(",")).unwrap();
    // The front leans back by 40 cm over 30: it moves 6 cm ahead and 8 up.
    assert_eq!((m.faces, m.low, m.high.map(|n| (n * 100.).round())), (10, [-25., -62., -10.], [2500., 6800., 2800.]));
    let v = vertices(&m, 0, [0; 3]);
    let corners: Vec<f32> = m.corners().chunks(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
    assert_eq!(v.iter().flat_map(|v| [v[0], v[2], v[1]]).collect::<Vec<_>>(), corners.chunks(3).flat_map(|c| [c[0] / 100., -(c[1] / 100.), c[2] / 100.]).collect::<Vec<_>>());
    // An inset stays as far from every edge, also of a face that is no rectangle.
    let [from, to] = [0, 1].map(|i| {
        let rows = [HULL_ROW.to_string(), select("\"back\""), edit("inset", 5)][..1 + 2 * i].join(",");
        let m = made(&rows).unwrap();
        let mut found = vec![];
        mesh::build::<{ !0 }>(&m.stream, |c, _| found.push(*c));
        found[if i == 0 { 2 } else { 6 }]
    });
    for k in 0..4 {
        let (a, b) = (from[k], from[(k + 1) % 4]);
        for p in [to[k], to[(k + 1) % 4]] {
            let (u, v) = (mesh::add(b, a, -1.), mesh::add(p, a, -1.));
            let along = mesh::dot(u, v) / mesh::dot(u, u);
            let off = mesh::add(v, u, -along);
            assert!((mesh::dot(off, off).sqrt() - 5.).abs() < 1e-3, "edge {k}: {off:?}");
        }
    }
}

#[test]
fn edits_start_from_the_latest_block_and_colour_what_they_make() {
    let layers = |rows: &[&str]| {
        let mut found = vec![];
        mesh::build::<{ !0 }>(&made(&rows.join(",")).unwrap().stream, |_, layer| found.push(layer));
        found
    };
    let (top, pipe) = (select("\"top\""), r#"{"op":"material","material":"pipe"}"#);
    // The rim keeps the block's material, and the walls take the panel's.
    assert_eq!(layers(&[BOX, &top, &edit("inset", 10), pipe, &edit("extrude", 1)]), [5, 5, 5, 5, 5, 3, 3, 3, 3, 3, 5, 5, 5, 5]);
    // The second block's edits leave the first alone.
    assert_eq!(layers(&[BOX, HULL_ROW, &top, r#"{"op":"material","material":"dark-metal"}"#]), [5, 5, 5, 5, 5, 5, 3, 2, 3, 3, 3, 3]);
}

#[test]
fn a_mistake_names_its_row() {
    let wrong = |rows: &[&str], expected: &str| {
        let found = made(&rows.join(",")).err().unwrap_or_default();
        assert!(found.len() == 1 && found[0].starts_with(&format!("meshes/test.json: {expected}")), "expected `{expected}` in {found:#?}");
    };
    let sides = select("\"sides\"");
    wrong(&[], "rows: a mesh needs a `box` or a `hull`");
    wrong(&[&sides], "rows[0]: no `box` or `hull` comes before it");
    wrong(&[r#"{"op":"ball"}"#], "rows[0].op: unknown operator `ball`: box, hull, select, inset, extrude, material");
    wrong(&[r#"{"op":"box","size":[121,120,120],"material":"pipe"}"#], "rows[0].size: expected 1 to 254 cm, with an even width and length");
    wrong(&[r#"{"op":"box","size":[120,120,120],"at":[70,0,0],"material":"pipe"}"#], "rows[0]: outside -127..=127 cm");
    wrong(&[r#"{"op":"box","size":[120,120,120],"material":"gold"}"#], "rows[0].material: unknown material `gold`: dark-metal, pipe, cargo-container, lens");
    wrong(&[r#"{"op":"box","size":[120,120,120],"material":"pipe","mirror":true}"#], "rows[0].mirror: unknown field");
    wrong(&[r#"{"op":"hull","material":"pipe","bottom":[0,1,0,1,0],"top":[0,1,0,1,0]}"#], "rows[0].top: the top must be above the bottom");
    wrong(&[r#"{"op":"hull","material":"pipe","bottom":[0,1,0,1,0],"top":[0,1,0,1.5,2]}"#], "rows[0]: a mesh takes whole centimetres");
    // Selections.
    wrong(&[BOX, &edit("inset", 10)], "rows[1]: an empty selection");
    wrong(&[BOX, &sides, HULL_ROW, &edit("inset", 1)], "rows[3]: an empty selection");
    wrong(&[BOX, &select("[]")], "rows[1].faces: an empty selection");
    wrong(&[BOX, &select("[\"top\",\"lid\"]")], "rows[1].faces[1]: unknown faces `lid`: bottom, top, back, right, front, left, sides, all");
    wrong(&[BOX, r#"{"op":"select"}"#], "rows[1].faces: missing field");
    // Edits that a face has no room for.
    wrong(&[BOX, &sides, &edit("inset", 60)], "rows[2].by: 60 cm leaves nothing of the back face");
    wrong(&[HULL_ROW, &select("[\"top\",\"left\"]"), &edit("inset", 16)], "rows[2].by: 16 cm leaves nothing of the top face");
    wrong(&[BOX, &sides, &edit("extrude", -60)], "rows[2].by: -60 cm takes the back face through the one opposite");
    wrong(&[BOX, &select("\"top\""), &edit("inset", 5), &edit("extrude", -120)], "rows[3].by: -120 cm takes the top face through the one opposite");
    wrong(&[BOX, &sides, &edit("extrude", 0)], "rows[2].by: 0 moves nothing");
    wrong(&[BOX, &sides, &edit("inset", 0)], "rows[2].by: 0 is outside 1..=127");
    // Faces: 6 and 24 more with each edit of all.
    let (all, one) = (select("\"all\""), edit("inset", 1));
    wrong(&[BOX, &all, &one, &one, &one, &one], "rows[5]: 102 faces exceed 100");
}
