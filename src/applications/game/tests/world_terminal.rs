// The terminal of the shipped map (#156, #234), walked in the
// runtime's own collision with one branch closed by a blocker at a time.
use super::*;
use crate::rooms::maps;

// Floor centres of the terminal's rooms in gameplay metres.
fn room(id: &str) -> [f32; 3] {
    let catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
    let c = catalog.resolve(catalog.map("level").unwrap()).unwrap();
    let r = c.graph.rooms.iter().find(|r| r.id.strip_prefix("terminal/") == Some(id)).unwrap();
    r.origin.map(|v| v as f32 / 100.)
}

// The level with the bay door breached, plus an optional blocker.
fn level(blocker: Option<Solid>) -> Box<State> {
    let mut s = State::fresh();
    s.raze(1 << FIXED_DOOR);
    s.rebuild();
    if let Some(b) = blocker {
        let c = &mut s.core.collision;
        c.solid[c.nsolid] = b;
        c.nsolid += 1;
    }
    s
}

// Walk room centre to room centre in 50 ms frames; the feet must arrive
// on each room's floor. Returns the first leg that fails.
fn route(s: &State, ids: &[&str]) -> Result<(), String> {
    let c = &s.core.collision;
    let mut p = Player { pos: room(ids[0]), vz: 0., airborne: false, yaw: 0., pitch: 0. };
    for pair in ids.windows(2) {
        let to = room(pair[1]);
        let mut arrived = false;
        for _ in 0..2000 {
            let d = [to[0] - p.pos[0], to[1] - p.pos[1]];
            let l = sqr(d[0] * d[0] + d[1] * d[1]);
            if l < 0.01 {
                arrived = true;
                break;
            }
            let k = mn(4.5 * 0.05, l) / l;
            p.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport], [d[0] * k, d[1] * k], 0.05);
        }
        if !arrived || ab(p.pos[2] - to[2]) > 0.01 {
            return Err(format!("{} → {} stopped at {:?}", pair[0], pair[1], p.pos));
        }
    }
    Ok(())
}

const MAIN: [&str; 5] = ["fork", "cargo", "join", "vault", "join"];
const SERVICE: [&str; 6] = ["fork", "a", "node", "b", "join", "vault"];

fn back(r: &[&'static str]) -> Vec<&'static str> {
    r.iter().rev().copied().collect()
}

#[test]
fn each_branch_walks_both_ways_with_the_other_closed() {
    let open = level(None);
    for r in [&MAIN[..], &SERVICE[..]] {
        route(&open, r).unwrap();
        route(&open, &back(r)).unwrap();
    }
    // Close the corridor from the fork into the cargo hall.
    let fork = room("fork");
    let main = level(Some([-1.5, fork[1] + 4., 0., 1.5, fork[1] + 4.2, 3.]));
    route(&main, &SERVICE).unwrap();
    route(&main, &back(&SERVICE)).unwrap();
    assert!(route(&main, &MAIN[..2]).is_err(), "the cargo route is closed");
    // Close the upper tunnel between bend A and the node.
    let a = room("a");
    let service = level(Some([a[0] - 1.5, a[1] + 4., a[2], a[0] + 1.5, a[1] + 4.2, a[2] + 3.]));
    route(&service, &MAIN).unwrap();
    route(&service, &back(&MAIN)).unwrap();
    assert!(route(&service, &SERVICE).is_err(), "the maintenance route is closed");
    // The store is a detour off the tunnel, on its floor.
    route(&open, &["fork", "a", "node", "store", "node", "b", "join"]).unwrap();
}

#[test]
fn no_lateral_shortcut_between_the_routes() {
    let s = level(None);
    let c = &s.core.collision;
    // From the hall west and east, 2 m short of its midpoint between the
    // crates and the supports, and from the tunnel node east. The hall shares its
    // east wall with the room behind the window, so half of it stands in the hall.
    let hall = room("cargo");
    let hall = [hall[0], hall[1] - 2., hall[2]];
    for (from, dir, wall) in [(hall, -1., -5.), (hall, 1., 4.9), (room("node"), 1., -16.)] {
        let mut p = Player { pos: from, vz: 0., airborne: false, yaw: 0., pitch: 0. };
        for _ in 0..200 {
            p.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport], [dir * 0.225, 0.], 0.05);
        }
        let stop = wall - dir * PLAYER_RADIUS;
        assert!(ab(p.pos[0] - stop) < 0.02 && p.pos[2] == from[2], "{:?}", p.pos);
    }
    // The two centrelines are 18 m apart at the midpoint.
    assert_eq!(room("cargo")[0] - room("node")[0], 18.);
}

#[test]
fn the_boost_stands_on_the_store_floor() {
    let boosts: Vec<_> = State::fresh().entities.iter().filter(|e| e.kind == Boost).map(|e| e.at).collect();
    assert_eq!(boosts, [room("store")]);
}
