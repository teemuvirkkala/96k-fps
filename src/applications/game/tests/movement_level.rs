use super::*;
use crate::movement::tests::FIXTURES;

fn walkable(s: &Support) -> bool {
    let a = s[6] as usize;
    ab(s[5] - s[4]) <= SLOPE_LIMIT * (s[a + 2] - s[a]) && s[2] > s[0] && s[3] > s[1]
}

#[test]
fn level_surfaces_respect_the_limits() {
    let s = &mut *crate::State::fresh();
    s.rebuild();
    let c = &s.core.collision;
    assert!(c.support[..c.nsupport].iter().all(walkable));
    assert!(FIXTURES.iter().all(walkable));
    // The first rooms play as before: over their decks no box is low enough
    // to step onto, and lintels stay above the body. The
    // map's decks, stairs and stacked cargo are checked on foot by the map
    // validator (#155, #156).
    let level = |b: &&Solid| b[4] <= -TERMINAL_START + 1e-3 && b[5] > 0.;
    for b in c.solid[..c.nsolid].iter().filter(level) {
        // A crate on another one leaves no gap to stand in, nor does the glass on the sill
        // of a window, where each room has built its half.
        let on = |x: f32, y: f32| c.solid[..c.nsolid].iter().any(|a| a[5] == b[2] && a[0] <= x && x <= a[3] && a[1] <= y && y <= a[4]);
        let stacked = [b[0], b[3]].iter().all(|&x| on(x, b[1]) && on(x, b[4]));
        assert!((b[2] <= 0. && b[5] > STEP_HEIGHT) || b[2] >= BODY_HEIGHT || stacked, "{b:?}");
    }
    assert!(c.nsolid <= SOLIDS);
}

// The envelope the hand-written room bounds used to enforce (render z is
// -Y): the corridor width and the two ends of the level, then the
// terminal map's footprint from its rooms and connectors (#156), whose
// floors reach 4 m.
fn inside(p: &[f32; 3]) -> bool {
    let r = PLAYER_RADIUS - 1e-3;
    if -p[1] < TERMINAL_START {
        let [x0, y0, x1, y1] = TERMINAL_BOUNDS;
        return p[0] >= x0 + r && p[0] <= x1 - r && p[1] >= y0 && p[1] <= y1 - r && (0. ..=4.).contains(&p[2]);
    }
    let z = -p[1];
    p[0].abs() <= BAKED_ROOM[2] - r && z <= BAKED_ROOM[3] - r && p[2] == 0.
}

#[test]
fn walls_from_level_data_keep_the_player_inside() {
    let s = &mut *crate::State::fresh();
    // Breach the door so the walk reaches the first bay and the terminal.
    s.raze(1 << crate::FIXED_DOOR);
    s.rebuild();
    let open = s.core.collision.lift[0];
    let (mut seed, mut far) = (7u32, 0f32);
    for raised in [0., 3.94] {
        // The lift's solid at rest, then raised with the slab.
        let c = &mut s.core.collision;
        c.solid[c.moving[0]] = [open[0], open[1], open[2] + raised, open[3], open[4], open[5] + raised];
        let mut p = Player { pos: [0., -10., 0.], vz: 0., airborne: false, yaw: 0., pitch: 0. };
        let mut dir = [0., 1.];
        for i in 0..60000 {
            if i % 40 == 0 {
                // Mostly toward the bay, sometimes sideways or back.
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                let a = (seed >> 8) as f32 / 16777216. * 6.283;
                dir = [sn(a), 0.6 + cs(a)];
            }
            p.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport], [dir[0] * 0.3375, dir[1] * 0.3375], 0.05);
            assert!(inside(&p.pos), "escaped at {:?}", p.pos);
            far = mn(far, -p.pos[1]);
        }
        if raised == 0. {
            assert!(far > -12.1, "the closed lift stops the walk: {far}");
        }
    }
    // It reaches the terminal.
    assert!(far < TERMINAL_START, "the walk got only to {far}");
}
