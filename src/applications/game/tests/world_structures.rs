// Room graphs lowered on the host (src/graph.rs) and expanded into the
// runtime's own buffers: walking, aiming and drawing all read what the
// records produced, with no bounds written by hand.
use super::*;
use crate::rooms::{graph, structure as host};
use graph::{transformed, Graph};
use shapes::sub;
use structure::rotate;

fn convert(p: &host::Part) -> Part {
    level::numbered(&Part { kind: p.kind, turn: p.turn, at: p.at, size: p.size, arg: p.arg, mat: p.mat, flags: p.flags, target: p.target })
}

fn host_meshes() -> Vec<crate::rooms::maps::Sculpture> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps");
    crate::rooms::maps::load(&dir, "assets/maps").unwrap().meshes
}

fn compile(map: &graph::Map) -> Graph {
    graph::compile(&graph::templates(), map).unwrap()
}

fn world(parts: &[host::Part], destroyed: u64) -> Box<State> {
    let mut s = State::fresh();
    s.raze(destroyed);
    for p in parts {
        structure::expand(&convert(p), &mut s.core);
    }
    s
}

fn player(p: [f32; 3]) -> Player {
    Player { pos: p, vz: 0., airborne: false, yaw: 0., pitch: 0. }
}

fn cm(p: [i32; 3]) -> [f32; 3] {
    p.map(|v| v as f32 / 100.)
}

// Walk straight toward `to` at boosted speed in 50 ms frames. Returns
// whether the feet got within a centimetre.
fn walk(s: &State, p: &mut Player, to: [f32; 2]) -> bool {
    let c = &s.core.collision;
    for _ in 0..2000 {
        let d = [to[0] - p.pos[0], to[1] - p.pos[1]];
        let l = sqr(d[0] * d[0] + d[1] * d[1]);
        if l < 0.01 {
            return true;
        }
        let k = mn(6.75 * 0.05, l) / l;
        p.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport], [d[0] * k, d[1] * k], 0.05);
    }
    false
}

// Distance along a gameplay ray to the nearest drawn triangle.
fn aim(s: &State, from: [f32; 3], dir: [f32; 3]) -> f32 {
    hit(s, from, dir).0
}

// That distance and the triangle's index.
fn hit(s: &State, from: [f32; 3], dir: [f32; 3]) -> (f32, usize) {
    let (o, d) = (to_render(from), to_render(dir));
    let mut best = (1e9, usize::MAX);
    for (i, t) in s.core.mesh.verts[..s.core.mesh.nv].chunks(3).enumerate() {
        let (a, b, c) = (t[0], t[1], t[2]);
        let e1 = sub([b[0], b[1], b[2]], [a[0], a[1], a[2]]);
        let e2 = sub([c[0], c[1], c[2]], [a[0], a[1], a[2]]);
        let cross = |u: [f32; 3], v: [f32; 3]| [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let dot = |u: [f32; 3], v: [f32; 3]| u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
        let p = cross(d, e2);
        let det = dot(e1, p);
        if ab(det) < 1e-9 {
            continue;
        }
        let q = sub(o, [a[0], a[1], a[2]]);
        let (u, w) = (dot(q, p) / det, dot(d, cross(q, e1)) / det);
        let t = dot(e2, cross(q, e1)) / det;
        if u >= 0. && w >= 0. && u + w <= 1. && t > 1e-4 && t < best.0 {
            best = (t, i);
        }
    }
    best
}

fn near(a: f32, b: f32) -> bool {
    ab(a - b) < 0.011
}

fn opening(g: &Graph, port: &str) -> usize {
    let (room, name) = port.split_once('.').unwrap();
    let r = g.rooms.iter().position(|r| r.id == room).unwrap();
    g.rooms[r].openings.iter().copied().find(|&o| g.openings[o].name == name).unwrap()
}

// Room centres and doorways along a route, as feet positions.
fn route(g: &Graph, stops: &[&str]) -> Vec<[f32; 3]> {
    stops
        .iter()
        .map(|s| match s.contains('.') {
            true => cm(g.openings[opening(g, s)].center),
            false => cm(g.rooms.iter().find(|r| r.id == *s).unwrap().origin),
        })
        .collect()
}

// Walk the stops in order. At each one the feet stand on its floor; on
// the way the grounded body follows the stairs and the ramp.
fn follow(s: &State, stops: &[[f32; 3]]) {
    let mut p = player(stops[0]);
    for pair in stops.windows(2) {
        let [a, b] = [pair[0], pair[1]];
        let mid = [(a[0] + b[0]) / 2., (a[1] + b[1]) / 2.];
        assert!(walk(s, &mut p, mid), "blocked between {a:?} and {b:?} at {:?}", p.pos);
        if a[2] != b[2] {
            assert!(near(p.pos[2], (a[2] + b[2]) / 2.) && !p.airborne, "halfway up: {:?}", p.pos);
        }
        assert!(walk(s, &mut p, [b[0], b[1]]), "blocked before {b:?} at {:?}", p.pos);
        assert!(near(p.pos[2], b[2]) && !p.airborne, "landed at {b:?}: {:?}", p.pos);
    }
}

#[test]
fn freight_loop_walks_both_routes_in_both_directions() {
    let main = ["fork", "fork.n", "cargo.s", "cargo", "cargo.n", "join.s", "join"];
    let service = ["fork", "fork.w", "a.e", "a", "a.n", "b.s", "b", "b.e", "join.w", "join"];
    let mut resized = graph::freight();
    // The second hall of #153: wider, the same ports.
    resized.rooms[1].size = Some([1200, 1200, 600]);
    for (turn, offset) in [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])] {
        for map in [graph::freight(), resized.clone()] {
            let g = compile(&transformed(&map, turn, offset));
            let parts = g.parts();
            let s = world(&parts, 0);
            // The host's budget is exactly what the runtime emitted.
            let c = &s.core.collision;
            assert_eq!((s.core.mesh.nv, c.nsolid, c.nsupport), (g.budget.vertices, g.budget.solids, g.budget.supports));
            for stops in [&main[..], &service[..]] {
                let mut stops = route(&g, stops);
                follow(&s, &stops);
                stops.reverse();
                follow(&s, &stops);
            }
        }
    }
}

// Pipes, bevels and strips (#218) on every wall, so along both axes.
#[test]
fn fixture_parts_expand_as_the_host_counts_them_in_every_turn() {
    use crate::rooms::maps::tests::{dressed, only};
    let (catalog, source) = dressed(r#"[{"op":"fill","along":"sides","item":{"op":"prefab","id":"parts"}}]"#);
    let source = only(source, "cargo");
    for (turn, offset) in [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])] {
        let mut source = source.clone();
        source.map = transformed(&source.map, turn, offset);
        let m = catalog.resolve(&source).unwrap();
        let s = world(&m.parts, 0);
        let c = &s.core.collision;
        assert_eq!((s.core.mesh.nv, c.nsolid, c.nsupport), (m.budget.vertices, m.budget.solids, m.budget.supports));
        // Part by part: a pipe's normals point away from its axis, one per
        // side edge, and out of its ends if it is closed. Its triangles
        // face the same way.
        let pipes: Vec<_> = m.parts.iter().filter(|p| p.kind == host::PIPE).collect();
        assert!(pipes.iter().any(|p| p.mat[1] < 0) && pipes.iter().any(|p| p.mat[1] >= 0));
        assert!(pipes.iter().all(|p| (p.turn % 2 == 1) == (turn % 2 == 1)));
        for p in pipes {
            let s = world(&[*p], 0);
            let ends = if p.mat[1] < 0 { 0 } else { 2 };
            assert_eq!((s.core.mesh.nv, s.core.collision.nsolid), (6 * (host::PIPE_SIDES + ends * host::PIPE_CAP) as usize, 1));
            let (a, b) = (cm(p.at.map(i32::from)), cm(p.point(p.size.map(i32::from))));
            let centre = to_render([0, 1, 2].map(|k| (a[k] + b[k]) / 2.));
            let r = p.size[0] as f32 / 200.;
            let along = if turn % 2 == 1 { 0 } else { 2 };
            let mut normals = std::collections::HashSet::new();
            let mut closed = 0.;
            for t in s.core.mesh.verts[..s.core.mesh.nv].chunks(3) {
                let end = ab(t[0][3 + along]) > 0.5;
                for v in t {
                    let mut out = sub([v[0], v[1], v[2]], centre);
                    assert!((ab(out[along]) - p.size[1] as f32 / 200.).abs() < 1e-3);
                    if end {
                        assert!(out[along] * v[3 + along] > 0.);
                    }
                    out[along] = 0.;
                    assert!((out.iter().map(|c| c * c).sum::<f32>().sqrt() - r).abs() < 1e-3);
                    for k in 0..3 {
                        assert!(end || (out[k] - r * v[3 + k]).abs() < 1e-3, "{out:?} {v:?}");
                    }
                    assert_eq!(v[8], p.mat[0] as f32);
                    normals.insert([3, 4, 5].map(|k| (v[k] * 100.).round() as i32));
                }
                let [e, f] = [1, 2].map(|k| sub([t[k][0], t[k][1], t[k][2]], [t[0][0], t[0][1], t[0][2]]));
                let facing = (0..3).map(|k| (e[(k + 1) % 3] * f[(k + 2) % 3] - e[(k + 2) % 3] * f[(k + 1) % 3]) * t[0][3 + k]).sum::<f32>();
                assert!(facing > 0.);
                closed += if end { facing / 2. } else { 0. };
            }
            assert_eq!(normals.len(), (host::PIPE_SIDES + ends) as usize);
            // Two regular polygons.
            let area = ends as f32 * host::PIPE_SIDES as f32 / 2. * r * r * (2. * PI / host::PIPE_SIDES as f32).sin();
            assert!((closed - area).abs() < 1e-4, "{closed} {area}");
        }
    }
}

// The freight loop with the template of #222 as its cargo hall.
fn vaulted(turn: u8, offset: [i32; 3]) -> crate::rooms::maps::Compiled {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps");
    let catalog = crate::rooms::maps::load(&dir, "assets/maps").unwrap();
    let mut source = catalog.map("freight").unwrap().clone();
    source.map.rooms[1].template = "vault-hall".into();
    source.map = transformed(&source.map, turn, offset);
    // On foot: no leaks and no obstructions.
    catalog.compile(&source).unwrap_or_else(|e| panic!("{e:#?}"))
}

const TURNS: [(u8, [i32; 3]); 4] = [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])];

#[test]
fn a_vault_has_the_corridors_cross_section() {
    let mut corridor = State::fresh();
    structure::expand(&records().nth(BAKED).unwrap(), &mut corridor.core);
    let end = corridor.core.mesh.nv;
    let g = vaulted(0, [0; 3]).graph;
    let vault = *g.parts().iter().find(|p| p.kind == host::VAULT).unwrap();
    for turn in 0..4 {
        let mut p = vault;
        (p.turn, p.at) = (turn, [0; 3]);
        let s = world(&[p], 0);
        assert_eq!(s.core.mesh.nv, 186);
        for (v, c) in s.core.mesh.verts[..186].iter().zip(&corridor.core.mesh.verts[end - 186..end]) {
            // Back into the room's own frame, centred on its deck.
            let local = |x: f32, z: f32| [rotate([1, 0], turn), rotate([0, 1], turn)].map(|[i, j]| x * i as f32 - z * j as f32);
            let ([x, y], [nx, ny]) = (local(v[0], v[2]), local(v[3], v[5]));
            // The section is symmetric, and turns 2 and 3 mirror it.
            let side = if turn > 1 { -1. } else { 1. };
            assert!(ab((x - 5.) * side - c[0]) < 0.01 && ab(v[1] - c[1]) < 0.01, "turn {turn}: {v:?} {c:?}");
            assert!(ab(nx * side - c[3]) < 1e-3 && ab(v[4] - c[4]) < 1e-3 && ab(ny) < 1e-3, "turn {turn}: {v:?} {c:?}");
            assert_eq!((v[7], v[8]), (c[7], c[8]));
            assert!(near(y, 0.) || near(y, 12.), "{y}");
        }
    }
    // The numbers of the issue.
    let mut s = world(&[vault], 0);
    s.core.mesh.verts[..186].iter_mut().for_each(|v| v[0] -= (vault.at[0] as f32 + 500.) / 100.);
    let at = |f: &dyn Fn(&[f32; 9]) -> bool| s.core.mesh.verts[..186].iter().filter(|v| f(*v)).count();
    assert!(at(&|v| near(ab(v[0]), 6.) && near(v[1], 1.)) > 0 && at(&|v| near(ab(v[0]), 6.) && near(v[1], 3.2)) > 0);
    assert_eq!(at(&|v| ab(v[0]) > 6.001 || v[1] > 6.201), 0);
    assert!(s.core.mesh.verts[..186].iter().map(|v| v[1]).fold(0., mx) > 6.19);
}

#[test]
fn a_vault_is_closed_and_walks_like_the_corridor_in_every_turn() {
    let stops = ["fork", "fork.n", "cargo.s", "cargo", "cargo.n", "join.s", "join"];
    for (turn, offset) in TURNS {
        let m = vaulted(turn, offset);
        let g = &m.graph;
        let s = world(&m.parts, 0);
        let c = &s.core.collision;
        assert_eq!((s.core.mesh.nv, c.nsolid, c.nsupport), (m.budget.vertices, m.budget.solids, m.budget.supports));
        let mut stops = route(g, &stops);
        follow(&s, &stops);
        stops.reverse();
        follow(&s, &stops);
        // Sideways the body stops at the deck's edge, all along the room.
        let hall = cm(g.rooms[1].origin);
        for along in [-5.6, -3., 0., 4., 5.6] {
            for side in [-1., 1.] {
                let world = |x: f32, y: f32| {
                    let ([i, j], [k, l]) = (rotate([1, 0], turn), rotate([0, 1], turn));
                    [hall[0] + x * i as f32 + y * k as f32, hall[1] + x * j as f32 + y * l as f32]
                };
                let [x, y] = world(0., along);
                let mut p = player([x, y, hall[2]]);
                assert!(!walk(&s, &mut p, world(side * 9., along)));
                let edge = world(side * 4.65, along);
                assert!(near(p.pos[0], edge[0]) && near(p.pos[1], edge[1]) && p.pos[2] == hall[2], "{:?} {edge:?}", p.pos);
            }
        }
        // Closed: from inside, every ray meets a surface that faces it, on
        // the profile or an end wall if the doorways are sealed. The lamp
        // hangs in the way of neither.
        let mut sealed = g.clone();
        sealed.openings.iter_mut().for_each(|o| o.connector = None);
        sealed.connectors.clear();
        let alone = world(&sealed.parts_lit(|_| false), 0);
        let across = rotate([1, 0], turn);
        for (s, sealed) in [(&s, false), (&alone, true)] {
            for (dx, height) in [(0., EYE_HEIGHT), (4.5, 0.3), (-3., 4.)] {
                let from = [hall[0] + dx * across[0] as f32, hall[1] + dx * across[1] as f32, hall[2] + height];
                for i in 0..60 {
                    for j in 0..120 {
                        // Never exactly along a face or an edge.
                        let (a, b) = ((i as f32 + 0.37) * PI / 60., (j as f32 + 0.41) * PI / 60.);
                        let dir = [a.sin() * b.cos(), a.sin() * b.sin(), a.cos()];
                        let (t, k) = hit(s, from, dir);
                        assert!(t < 50., "turn {turn}: a gap toward {dir:?}");
                        let (n, d) = (&s.core.mesh.verts[3 * k], to_render(dir));
                        assert!(n[3] * d[0] + n[4] * d[1] + n[5] * d[2] < 0., "turn {turn}: a back face toward {dir:?}");
                        if sealed {
                            let p = [0, 1, 2].map(|k| from[k] + dir[k] * t - hall[k]);
                            let [x, y] = [0, 1].map(|k| ab([across, rotate([0, 1], turn)][k].iter().zip(p).map(|(a, b)| *a as f32 * b).sum::<f32>()));
                            let z = p[2];
                            let arch = ab(sqr(x * x / 36. + (z - 3.2) * (z - 3.2) / 9.) - 1.) * 3. < 0.02;
                            assert!(near(y, 6.) || near(z, 0.) && x < 5.01 || near(x - 5., z) && z < 1.01 || near(x, 6.) && (0.99..3.21).contains(&z) || z > 3.19 && arch,
                                "turn {turn}: {x} {y} {z}");
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn sealed_openings_and_walls_stop_the_body() {
    let g = compile(&graph::freight());
    let s = world(&g.parts(), 0);
    // Fork's east and south openings are sealed. The lamp above is trim.
    for to in [[5., 0.], [0., -5.], [5., -5.]] {
        let mut p = player([0., 0., 0.]);
        let reached = walk(&s, &mut p, to);
        assert!(!reached && p.pos[0].abs() <= 3. - PLAYER_RADIUS + 1e-3 && p.pos[1].abs() <= 3. - PLAYER_RADIUS + 1e-3, "{to:?}: {:?}", p.pos);
    }
    // Looking east from the eye: the sealed wall's inner face, 3 m out.
    assert!(near(aim(&s, [0., 0., EYE_HEIGHT], [1., 0., 0.]), 3.));
}

#[test]
fn the_overpass_stacks_two_paths_in_any_orientation() {
    for deck in [400, 500] {
        for turn in 0..4 {
            let offset = [-900, 2500, 100];
            let g = compile(&transformed(&graph::overpass(deck), turn, offset));
            let s = world(&g.parts(), 0);
            let base = offset[2] as f32 / 100.;
            let top = base + deck as f32 / 100.;
            let centre = [offset[0] as f32 / 100., offset[1] as f32 / 100.];
            let at = |id: &str| route(&g, &[id])[0];
            // Below: west to east under the deck, staying at the lower floor.
            let mut low = player(at("w"));
            assert!(walk(&s, &mut low, centre) && low.pos[2] == base, "{:?}", low.pos);
            assert!(walk(&s, &mut low, [at("e")[0], at("e")[1]]) && low.pos[2] == base);
            // Above: south to north over the same point, staying on the deck.
            let mut high = player(at("s"));
            assert!(walk(&s, &mut high, centre) && near(high.pos[2], top), "{:?}", high.pos);
            assert!(walk(&s, &mut high, [at("n")[0], at("n")[1]]) && near(high.pos[2], top));
            // A shot from below meets the slab's underside, 20 cm under the
            // deck; one from above meets the deck.
            let up = aim(&s, [centre[0], centre[1], base + EYE_HEIGHT], [0., 0., 1.]);
            assert!(near(up, top - 0.2 - base - EYE_HEIGHT), "{up}");
            let down = aim(&s, [centre[0], centre[1], top + EYE_HEIGHT], [0., 0., -1.]);
            assert!(near(down, EYE_HEIGHT), "{down}");
            // A pickup on the deck is out of reach from the path below.
            let (lo, hi) = ([centre[0] - 0.8, centre[1] - 0.8, top + 0.3], [centre[0] + 0.8, centre[1] + 0.8, top + 1.]);
            let mut below = player([centre[0], centre[1], base]);
            let mut above = player([centre[0], centre[1], top]);
            assert!(!below.within(lo, hi) && above.within(lo, hi));
            // The deck's railings block a step off its edge; the floors
            // meet only by the stairs, so the route round is still walkable.
            let side = rotate([0, 1], turn).map(|v| v as f32 * 5.);
            assert!(!walk(&s, &mut above, [centre[0] + side[1], centre[1] - side[0]]) && near(above.pos[2], top));
            follow(&s, &route(&g, &["w", "w.e", "e.w", "e", "e.n", "ne.s", "ne", "ne.w", "n.e", "n"]));
            follow(&s, &route(&g, &["n", "n.s", "s.n", "s"]));
            below.pos = at("e");
            assert!(walk(&s, &mut below, [at("w")[0], at("w")[1]]) && below.pos[2] == base);
        }
    }
}

// The gantry of #152 from assets/maps: stairs up, a catwalk over the
// tunnel to the exit and a ramp down, then the same assembly turned a
// quarter turn. The runtime expands both through the same records.
#[test]
fn the_gantry_walks_over_and_under_its_catwalk_both_ways_in_any_orientation() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps");
    let catalog = crate::rooms::maps::load(&dir, "assets/maps").unwrap();
    let source = &catalog.map("gantry").unwrap().map;
    let gantry = |at: &str| ["start", "start.n", "up.s", "up", "up.n", "down.s", "down", "down.n", "end.s", "end"].map(|s| format!("{at}/{s}"));
    let mut stops: Vec<String> = gantry("a").into();
    stops.extend(gantry("b"));
    stops.extend(["b/end.e", "r", "r.w", "l.e", "l"].map(String::from));
    let stops: Vec<&str> = stops.iter().map(String::as_str).collect();
    for (turn, offset) in [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])] {
        let g = graph::compile(&catalog.templates, &transformed(source, turn, offset)).unwrap();
        let s = world(&g.parts(), 0);
        let c = &s.core.collision;
        assert_eq!((s.core.mesh.nv, c.nsolid, c.nsupport), (g.budget.vertices, g.budget.solids, g.budget.supports));
        let mut stops = route(&g, &stops);
        follow(&s, &stops);
        stops.reverse();
        follow(&s, &stops);
        // Over and under the first catwalk's midpoint.
        let base = offset[2] as f32 / 100.;
        let [x, y] = rotate([0, 2700], turn);
        let mid = [(x + offset[0]) as f32 / 100., (y + offset[1]) as f32 / 100.];
        let (l, r) = (route(&g, &["l"])[0], route(&g, &["r"])[0]);
        let mut low = player(l);
        assert!(walk(&s, &mut low, mid) && low.pos[2] == base, "{:?}", low.pos);
        // The tunnel's ceiling is 3 m up; from the catwalk, its grating.
        assert!(near(aim(&s, [mid[0], mid[1], base + EYE_HEIGHT], [0., 0., 1.]), 3. - EYE_HEIGHT));
        assert!(walk(&s, &mut low, [r[0], r[1]]) && low.pos[2] == base);
        let mut high = player(route(&g, &["a/up"])[0]);
        assert!(walk(&s, &mut high, mid) && near(high.pos[2], base + 4.), "{:?}", high.pos);
        assert!(near(aim(&s, [mid[0], mid[1], base + 4. + EYE_HEIGHT], [0., 0., -1.]), EYE_HEIGHT));
        // Railings stop a step off the catwalk or the landing, either side.
        let side = rotate([1, 0], turn).map(|v| v as f32 * 3.);
        for k in [-1., 1.] {
            let mut p = player(high.pos);
            assert!(!walk(&s, &mut p, [mid[0] + k * side[0], mid[1] + k * side[1]]) && near(p.pos[2], base + 4.));
            assert!((p.pos[0] - mid[0]).abs().max((p.pos[1] - mid[1]).abs()) <= 1. - PLAYER_RADIUS + 1e-3, "{:?}", p.pos);
            let landing = route(&g, &["b/down"])[0];
            let mut p = player(landing);
            let across = rotate([0, 1], turn).map(|v| v as f32 * 3.);
            assert!(!walk(&s, &mut p, [landing[0] + k * across[0], landing[1] + k * across[1]]) && near(p.pos[2], landing[2]));
        }
    }
}

#[test]
fn a_breached_door_opens_the_path_for_walking_aiming_and_drawing() {
    for turn in [0, 1] {
        let g = compile(&transformed(&graph::freight(), turn, [300, -200, 0]));
        let o = opening(&g, "fork.n");
        let mut parts = g.parts();
        parts.push(g.door(o, 0));
        let (from, to) = (route(&g, &["fork"])[0], route(&g, &["cargo"])[0]);
        let dir = rotate([0, 1], turn).map(|v| v as f32);
        let ahead = [dir[0], dir[1], 0.];
        let eye = [from[0], from[1], EYE_HEIGHT];
        let intact = world(&parts, 0);
        let mut p = player(from);
        assert!(!walk(&intact, &mut p, [to[0], to[1]]));
        // Stopped at the door's face, 3 m out; the bolt hits the slab there.
        let travelled = (p.pos[0] - from[0]) * dir[0] + (p.pos[1] - from[1]) * dir[1];
        assert!(near(travelled, 3. - PLAYER_RADIUS), "{:?}", p.pos);
        assert!(near(aim(&intact, eye, ahead), 3.));
        let (start, end) = intact.core.mesh.targets[0];
        assert_eq!(end - start, 30, "four sides and the top");
        // One rebuild with the target destroyed updates every output.
        let breached = world(&parts, 1);
        assert_eq!(breached.core.mesh.nv, intact.core.mesh.nv - 30);
        assert_eq!(breached.core.collision.nsolid, intact.core.collision.nsolid - 1);
        assert_eq!(breached.core.mesh.targets[0].0, breached.core.mesh.targets[0].1);
        let mut p = player(from);
        assert!(walk(&breached, &mut p, [to[0], to[1]]));
        assert!(aim(&breached, eye, ahead) > 15., "the bolt now crosses the hall");
    }
}

#[test]
fn sloped_faces_point_out_of_their_wedge_in_every_turn() {
    for turn in 0..4 {
        let mut ramp = host::Part::new(host::RAMP, [100, -200, 50], [1200, 300, 400], [2, 2, 0], host::WALK);
        ramp.turn = turn;
        let mut rail = host::Part::new(host::RAIL, [100, -200, 50], [1200, 0, 400], [2, -1, -1], 0);
        (rail.turn, rail.arg) = (turn, [90, 5, 0, 0]);
        let s = world(&[ramp], 0);
        // The wedge's centroid, in render space.
        let c = to_render(cm(ramp.point([800, 150, 133])));
        assert_eq!(s.core.mesh.nv, 30);
        for v in &s.core.mesh.verts[..s.core.mesh.nv] {
            let out = (v[0] - c[0]) * v[3] + (v[1] - c[1]) * v[4] + (v[2] - c[2]) * v[5];
            assert!(out > 0., "turn {turn}: {v:?}");
        }
        // The support climbs along the turned axis from the low end.
        let sup = s.core.collision.support[0];
        let low = cm(ramp.point([0, 150, 0]));
        assert!(near(probe(&[], &[sup], low, 10.).0, 0.5));
        assert!(near(probe(&[], &[sup], cm(ramp.point([600, 150, 0])), 10.).0, 2.5));
        // A rail is a two-sided strip: one face each way.
        let s = world(&[rail], 0);
        assert_eq!(s.core.mesh.nv, 12);
        assert!(s.core.mesh.verts[0][3] * s.core.mesh.verts[6][3] + s.core.mesh.verts[0][5] * s.core.mesh.verts[6][5] < -0.99);
    }
}

#[test]
fn trim_is_drawn_and_hit_but_never_blocks() {
    let g = compile(&graph::freight());
    let mut parts = g.parts();
    // A pipe run across the fork at waist height, declared without SOLID.
    parts.push(host::Part::new(host::BOX, [-300, -10, 80], [600, 20, 20], [3; 3], 0));
    let s = world(&parts, 0);
    let mut p = player([0., -1., 0.]);
    assert!(walk(&s, &mut p, [0., 1.]) && p.pos[2] == 0.);
    assert!(near(aim(&s, [0., -1., 0.9], [0., 1., 0.]), 0.9));
    // The stairs' handrails are trim too: only the walls and the smooth
    // support decide where the body goes.
    let rails = g.parts().iter().filter(|p| p.kind == host::RAIL).count();
    assert_eq!(rails, 4);
    assert!(g.parts().iter().filter(|p| p.kind == host::RAIL).all(|p| p.flags & host::SOLID == 0));
}

// Sight (src/modules/level/ray.rs) follows the same solids and supports as walking.
#[test]
fn sight_passes_trim_and_railings_but_no_deck_or_slope() {
    let g = compile(&graph::overpass(400));
    let s = world(&g.parts(), 0);
    let eye = 4. + EYE_HEIGHT;
    assert!(!s.core.collision.clear([0., 0., eye], [0., 0., EYE_HEIGHT]), "through the bridge's deck");
    // The bridge is 3 m wide. Its railings are solid bars 1 m tall.
    assert!(s.core.collision.clear([0., 0., eye], [2.5, 0., eye]), "over the railing");
    assert!(!s.core.collision.clear([0., 0., 4.5], [2.5, 0., 4.5]), "through the bar");
    let g = compile(&graph::freight());
    let mut parts = g.parts();
    // A pipe across the fork at eye height: a shot hits it, sight does not.
    parts.push(host::Part::new(host::BOX, [-300, -10, 155], [600, 20, 20], [3; 3], 0));
    let s = world(&parts, 0);
    assert!(near(aim(&s, [0., -1., EYE_HEIGHT], [0., 1., 0.]), 0.9));
    assert!(s.core.collision.clear([0., -1., EYE_HEIGHT], [0., 1., EYE_HEIGHT]), "past the pipe");
    // Halfway up a flight, across its handrail (5 cm off the wall, 90 to
    // 95 cm up) and through its smooth slope.
    let stairs = g.parts().into_iter().find(|p| p.kind == host::STAIRS).unwrap();
    let [run, width, rise] = stairs.size.map(i32::from);
    let at = |y: i32, z: i32| cm(stairs.point([run / 2, y, rise / 2 + z]));
    assert!(s.core.collision.clear(at(2, 92), at(width / 2, 92)), "across the handrail");
    assert!(!s.core.collision.clear(at(width / 2, 100), at(width / 2, -100)), "through the stairs");
    assert!(s.core.collision.clear(at(width / 2, 100), at(width / 2 + 50, 10)), "above the stairs");
}

// Themed maps (#154): the details and lights compiled on the host from
// assets/maps, expanded into the runtime's own buffers in every
// orientation. The routes stay walkable around solid details, which
// block and take shots, and the runtime bakes the same probes.
// The terminal's stairs and ramp with ribs, beams and strips.
#[test]
fn dressed_slopes_walk_both_ways_and_draw_what_the_host_counts() {
    use crate::rooms::maps::tests::{sloped, FRAMES};
    for turn in 0..4 {
        let (catalog, mut source) = sloped(FRAMES, turn % 2 == 1);
        source.map = transformed(&source.map, turn, [700, -1300, 200]);
        let m = catalog.resolve(&source).unwrap();
        let s = world(&m.parts, 0);
        let c = &s.core.collision;
        assert_eq!((s.core.mesh.nv, c.nsolid, c.nsupport), (m.budget.vertices, m.budget.solids, m.budget.supports), "turn {turn}");
        for stops in [["fork", "fork.w", "a.e", "a"], ["b", "b.e", "join.w", "join"]] {
            let mut stops = route(&m.graph, &stops);
            follow(&s, &stops);
            stops.reverse();
            follow(&s, &stops);
            // Two metres up from the middle, 118 cm above the floor, both
            // walls have a strip there, 6 cm in.
            let (low, high) = if stops[1][2] < stops[2][2] { (stops[1], stops[2]) } else { (stops[2], stops[1]) };
            let at = [0, 1, 2].map(|k| lerp(low[k], high[k], 800. / 1200.) + if k == 2 { 1.18 } else { 0. });
            let across = if ab(high[0] - low[0]) > 1. { 1 } else { 0 };
            for side in [-1., 1.] {
                let mut dir = [0.; 3];
                dir[across] = side;
                let (far, triangle) = hit(&s, at, dir);
                assert!(near(far, 1.44) && s.core.mesh.verts[3 * triangle][8] == 7., "turn {turn}: {far}");
            }
        }
    }
}

// Meshes as fixtures (#272): the host counts what Wasm builds in all four turns, and
// the box around a mesh blocks where its triangles are.
#[test]
fn a_mesh_fixture_draws_and_blocks_in_every_turn() {
    use crate::rooms::maps::tests::{dressed, only};
    for own in 0..4 {
        let item = |id: &str, at: &str| format!(r#"[{{"op":"prefab","id":"{id}","at":{at},"turn":{own}}}]"#);
        let (catalog, plain) = dressed(&item("crate-panel", "[200,30,230]"));
        for turn in 0..4 {
            let mut source = only(plain.clone(), "cargo");
            source.map = transformed(&source.map, turn, [700, -1300, 200]);
            let m = catalog.resolve(&source).unwrap();
            let s = world(&m.parts, 0);
            let c = &s.core.collision;
            assert_eq!((s.core.mesh.nv, c.nsolid, c.nsupport), (m.budget.vertices, m.budget.solids, m.budget.supports), "turns {own} and {turn}");
            let part = m.parts.iter().find(|p| p.kind == host::MESH).unwrap();
            let one = world(&[*part], 0);
            let b = m.placements[0].boxes[0].map(|v| v as f32 / 100.);
            assert_eq!((one.core.mesh.nv, one.core.collision.nsolid, one.core.collision.solid[0]), (228, 1, b));
            assert_eq!([0, 1, 2].map(|k| m.placements[0].boxes[0][k + 3] - m.placements[0].boxes[0][k]), [120; 3]);
            // A shot at the middle of a side meets the panel, 4 cm in, and one at its rim the box.
            let middle = [0, 1, 2].map(|k| (b[k] + b[k + 3]) / 2.);
            for (axis, sign) in [(0, 1.), (0, -1.), (1, 1.), (1, -1.)] {
                let (mut from, mut dir) = (middle, [0.; 3]);
                from[axis] -= sign * 1.6;
                dir[axis] = sign;
                assert!(near(aim(&one, from, dir), 1.04), "turns {own} and {turn}");
                from[2] = b[5] - 0.05;
                assert!(near(aim(&one, from, dir), 1.));
            }
        }
        // A mesh beside its origin: its triangles fill the box that the host checks.
        let (catalog, plain) = dressed(&item("wedge", "[200,30,230]"));
        let base = catalog.meshes.iter().position(|m| m.id == "wedge").unwrap();
        for turn in 0..4 {
            let mut source = only(plain.clone(), "cargo");
            source.map = transformed(&source.map, turn, [700, -1300, 200]);
            let m = catalog.resolve(&source).unwrap();
            let part = m.parts.iter().find(|p| p.kind == host::MESH).unwrap();
            assert_eq!((part.arg[0] as usize, 6 * part.mat[0] as usize), (base, 60));
            let mut core = State::fresh();
            let at = convert(part).point([part.size[0] as i32 / 2 + part.arg[1] as i32, part.size[1] as i32 / 2 + part.arg[2] as i32, part.arg[3] as i32]);
            core.core.sculpt(&catalog.meshes[base].stream, at, part.turn, 1);
            let v = &core.core.mesh.verts[..core.core.mesh.nv];
            assert_eq!(v.len(), 60);
            let b = m.placements[0].boxes[1].map(|v| v as f32 / 100.);
            // Render axes are X, Z and -Y.
            for (k, get) in [(0, (|p: &[f32; 9]| p[0]) as fn(&[f32; 9]) -> f32), (1, |p| -p[2]), (2, |p| p[1])] {
                let (low, high) = v.iter().map(get).fold((1e9, -1e9), |(l, h): (f32, f32), x| (l.min(x), h.max(x)));
                assert!(low > b[k] - 1e-4 && low < b[k] + 0.0201 && high < b[k + 3] + 1e-4 && high > b[k + 3] - 0.0201, "axis {k}: {low}..{high} in {b:?}");
            }
        }
    }
}

// The box stops the body, flush with where one of its size would, and a target takes
// its triangles, solid and footprint along.
#[test]
fn a_mesh_crate_blocks_like_its_box_and_goes_in_one_rebuild() {
    let meshes = host_meshes();
    let which = meshes.iter().position(|m| m.id == "crate").unwrap();
    let mesh = |target| host::Part { target, ..meshes[which].part(which, [300, 100, 0], 1, host::SOLID | host::REST) };
    let boxed = |target| host::Part { target, ..host::Part::new(host::BOX, [240, 40, 0], [120; 3], [5, -1, 5], host::SOLID | host::REST) };
    let state = |p: host::Part, gone| {
        let s = world(&[p], gone);
        let c = &s.core.collision;
        (s.core.mesh.nv, c.solid[..c.nsolid].to_vec(), s.core.contact.feet[..s.core.contact.nfeet].to_vec())
    };
    let (sculpted, plain) = (state(mesh(3), 0), state(boxed(3), 0));
    assert_eq!((sculpted.0, plain.0), (228, 30));
    assert!(sculpted.1.len() == 1 && sculpted.2.len() == 1);
    assert_eq!((sculpted.1, sculpted.2), (plain.1, plain.2));
    assert_eq!(state(mesh(3), 1 << 3), (0, vec![], vec![]));
    let stop = |p: host::Part| {
        let floor = host::Part::new(host::BOX, [-500, -500, -20], [1500, 1500, 20], [2; 3], host::SOLID);
        let s = world(&[floor, p], 0);
        let mut body = player([0., 1., 0.]);
        assert!(!walk(&s, &mut body, [5., 1.]));
        body.pos
    };
    assert_eq!(stop(mesh(-1)), stop(boxed(-1)));
}

#[test]
fn themed_maps_stay_walkable_and_bake_the_same_probes() {
    use crate::rooms::{lights as host_lights, maps};
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps");
    let mut catalog = maps::load(&dir, "assets/maps").unwrap();
    catalog.weapons = maps::weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")));
    let routes: [(&str, &[&[&str]]); 2] = [
        ("depot", &[&["fork", "fork.n", "cargo.s", "cargo", "cargo.n", "join.s", "join"], &["fork", "fork.w", "service/a.e", "service/a", "service/a.n", "service/b.s", "service/b", "service/b.e", "join.w", "join"]]),
        ("crossing", &[&["w", "w.e", "e.w", "e", "e.n", "ne.s", "ne", "ne.w", "n.e", "n"], &["n", "n.s", "s.n", "s"]]),
    ];
    for (id, stops) in routes {
        for (turn, offset) in [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])] {
            let mut src = catalog.map(id).unwrap().clone();
            src.map = transformed(&src.map, turn, offset);
            let m = catalog.compile(&src).unwrap();
            let s = world(&m.parts, 0);
            let c = &s.core.collision;
            assert_eq!((s.core.mesh.nv, c.nsolid, c.nsupport), (m.budget.vertices, m.budget.solids, m.budget.supports), "{id} turn {turn}");
            for stops in stops {
                let mut stops = route(&m.graph, stops);
                follow(&s, &stops);
                stops.reverse();
                follow(&s, &stops);
            }
            // Walk at a support: the body stops at its face and a shot
            // from there meets it.
            let support = m.placements.iter().find(|p| p.fixture == "support" && p.solid).unwrap();
            let b = support.boxes[0];
            let host = m.hosts[support.host].volume;
            let centre = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2];
            // It stands against the nearest wall: approach from the
            // other side, starting 1 m out from its face.
            let gap = |k: usize| [b[k] - host[k], host[k + 3] - b[k + 3]];
            let axis = (0..2).min_by_key(|&k| gap(k)[0].min(gap(k)[1])).unwrap();
            let sign = if gap(axis)[1] < gap(axis)[0] { -1 } else { 1 };
            let face = if sign > 0 { b[axis + 3] } else { b[axis] };
            let mut from = [centre[0], centre[1], b[2]];
            from[axis] = face + sign * 100;
            let mut p = player(cm(from));
            let target = cm([centre[0], centre[1], b[2]]);
            assert!(!walk(&s, &mut p, [target[0], target[1]]), "{id} turn {turn}: walked through {b:?}");
            let face = face as f32 / 100.;
            assert!(near(ab(p.pos[axis] - face), PLAYER_RADIUS), "{id} turn {turn}: {:?} {face}", p.pos);
            let mut dir = [0.; 3];
            dir[axis] = -sign as f32;
            let eye = [cm(from)[0], cm(from)[1], b[2] as f32 / 100. + 1.];
            assert!(near(aim(&s, eye, dir), 1.), "{id} turn {turn}");
            // The runtime's lights module bakes the host's probes.
            let hosts: Vec<_> = m.hosts.iter().map(|h| crate::lights::Host { volume: h.volume, level: h.level }).collect();
            let lights: Vec<_> = m
                .lights
                .iter()
                .map(|l| crate::lights::Light { at: l.at, colour: l.colour, intensity: l.intensity, radius: l.radius, shadow: l.shadow, flicker: l.flicker, host: l.host, cover: l.cover })
                .collect();
            let (mut ours, mut theirs) = (vec![], vec![]);
            crate::lights::bake(&hosts, &lights, m.levels.len(), |level, x, y, h, p, rgb| ours.push((level, x, y, h, p, rgb)));
            host_lights::bake(&m.hosts, &m.lights, m.levels.len(), |level, x, y, h, p, rgb| theirs.push((level, x, y, h, p, rgb)));
            assert!(!ours.is_empty() && ours == theirs, "{id} turn {turn}");
        }
    }
}

// The window of the service bay: glass on the plane that the bay shares with the lab.
#[test]
fn a_window_stops_shots_and_bodies_and_never_breaks() {
    let mut s = State::fresh();
    s.rebuild();
    let (d, i) = hit(&s, [0., 16.6, 1.8], [1., 0., 0.]);
    assert!(near(d, 3.99), "{d}");
    // The glass comes first in the mesh, two panes of one box each, and is no target.
    let glass = |v: usize| s.core.mesh.verts[v][8] as usize % layout::LAYER_SPAN == layout::GLASS;
    let panes = (0..s.core.mesh.nv).take_while(|&v| glass(v)).count();
    assert!(i * 3 < panes && panes % 3 == 0);
    assert!((panes..s.core.mesh.nv).all(|v| !glass(v)));
    // Nor does a body that jumps get through.
    let c = &s.core.collision;
    for z in [0., 1.3] {
        let mut p = player([3., 16.6, z]);
        p.airborne = z > 0.;
        for _ in 0..40 {
            p.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport], [0.2, 0.], 0.01);
        }
        assert!(p.pos[0] < 4., "{:?}", p.pos);
    }
}
