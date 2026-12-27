use super::*;

// The loop over every triangle that intersect() replaced (#233).
fn every_triangle(s: &State, f: &[f32], start: f32, end: f32) -> (f32, usize) {
    let mut nearest = end;
    let mut hit = s.core.mesh.nv;
    let lift = s.core.doors[0].height();
    for i in (0..s.core.mesh.nv).step_by(3) {
        let project = |j: usize| {
            let v = &s.core.mesh.verts[i + j];
            let y = v[1] + if lighting::layer(v) == 6 { lift } else { 0. };
            let row = |r: usize| f[r] * v[0] + f[r + 4] * y + f[r + 8] * v[2] + f[r + 12];
            [row(0), row(1), row(3)]
        };
        let (a, b, c) = (project(0), project(1), project(2));
        let (u, v, w) = (edge(b, c), edge(c, a), edge(a, b));
        if u >= 0. && v >= 0. && w >= 0. && u + v + w > 0. {
            let depth = (u * a[2] + v * b[2] + w * c[2]) / (u + v + w);
            if depth > start && depth <= nearest {
                nearest = depth;
                hit = i;
            }
        }
    }
    (nearest, hit)
}

// The game's camera, for an eye in gameplay metres.
fn view(eye: Vec3, yaw: f32, pitch: f32) -> [f32; FRAME_VIEW_LEN] {
    camera(yaw, pitch, to_render(eye), 16. / 9., FAR)
}

fn level(destroyed: u64) -> Box<State> {
    let mut s = State::fresh();
    s.raze(destroyed);
    s.rebuild();
    s
}

// About `total` rays, shared by every room and connector, in all
// directions. The first six from each run straight along an axis from
// the middle.
fn rays(total: usize) -> Vec<[f32; FRAME_VIEW_LEN]> {
    let n = total.div_ceil(shipped().hosts().len()) as i32;
    let mut rays = vec![];
    for (h, host) in shipped().hosts().iter().enumerate() {
        let v = host.volume.map(|cm| cm as f32 / 100.);
        for i in 0..n {
            let r = |k| rnd(i, k, 233 + h as u32);
            rays.push(if i < 6 {
                let eye = [(v[0] + v[3]) / 2., (v[1] + v[4]) / 2., v[2] + EYE_HEIGHT];
                view(eye, if i < 4 { i as f32 * PI / 2. } else { 0. }, [0., 0., 0., 0., 1.5, -1.5][i as usize])
            } else {
                let at = |k: usize| lerp(v[k], v[k + 3], r(k as i32));
                view([at(0), at(1), at(2)], r(3) * 2. * PI, (r(4) - 0.5) * 3.)
            });
        }
    }
    rays
}

#[test]
fn rays_hit_what_the_loop_over_every_triangle_hits() {
    let rays = rays(420);
    let (mut cast, mut hits) = (0, 0);
    let mut check = |s: &State, what: &str| {
        for (i, f) in rays.iter().enumerate() {
            // The whole sight, then one step of a bolt.
            let start = rnd(i as i32, 9, 5) * 10.;
            for (a, b) in [(0., 60.), (start, start + 2.)] {
                let got = intersect(&s.core, f, a, b);
                assert_eq!(got, every_triangle(s, f, a, b), "{what}, ray {i} from {a} to {b}: {f:?}");
                cast += 1;
                hits += (got.1 < s.core.mesh.nv) as usize;
            }
        }
    };
    let mut s = level(0);
    for lift in [0., 0.5, 1.] {
        s.core.doors[0].lift = lift;
        check(&s, &format!("lift at {lift}"));
    }
    // The crates, then the doors, then the lamps.
    for destroyed in [(1 << LIGHT) - 1, (1 << LIGHT) - 1 | 1 << LIFT | 1 << FIXED_DOOR, (1 << TARGETS) - 1] {
        check(&level(destroyed), &format!("destroyed {destroyed:#x}"));
    }
    assert!(cast >= 2000 && hits > cast / 2, "{hits} hits of {cast} rays");
}

#[test]
fn rays_test_at_most_a_fifth_of_the_triangles() {
    let s = level(0);
    let rays = rays(1050);
    TESTED.set(0);
    for f in &rays {
        intersect(&s.core, f, 0., 60.);
    }
    let share = TESTED.get() as f64 / (rays.len() * s.core.mesh.nv / 3) as f64;
    println!("{} rays tested {:.1}% of {} triangles", rays.len(), 100. * share, s.core.mesh.nv / 3);
    assert!(share > 0. && share <= 0.2, "{:.1}% of the triangles", 100. * share);
}

const SPAWN: Vec3 = [0., -10., EYE_HEIGHT];

#[test]
fn sight_opens_with_the_lift_and_stops_at_walls() {
    let mut s = level(0);
    let c = &mut s.core.collision;
    assert!(c.clear(SPAWN, [0., -5., EYE_HEIGHT]), "5 m ahead");
    assert!(!c.clear(SPAWN, [0., -10., -1.]), "the deck");
    assert!(!c.clear(SPAWN, [8., -10., EYE_HEIGHT]), "the wall");
    // An end that only touches the wall or the deck still sees along it.
    assert!(c.clear(SPAWN, [5., -9., EYE_HEIGHT]) && c.clear(SPAWN, [0., -9., 0.]));
    assert!(c.clear([5., -10., 1.], [5., -9., 1.]));
    let (near, far) = ([0., 11., EYE_HEIGHT], [0., 13., EYE_HEIGHT]);
    assert!(!c.clear(near, far) && !c.clear(far, near), "the closed lift");
    // Raised as frame() does it.
    c.solid[c.moving[0]][2] += door::LIFT_HEIGHT;
    c.solid[c.moving[0]][5] += door::LIFT_HEIGHT;
    assert!(c.clear(near, far), "the raised lift");
    assert!(level(1 << LIFT).core.collision.clear(near, far), "the destroyed lift");
}

// The table's tunnel, in the shipped terminal (4 m up, 18 m west of the hall).
#[test]
fn sight_stops_at_the_floor_of_the_upper_tunnel() {
    let c = &level(0).core.collision;
    let tunnel = [-18., 40., 4. + EYE_HEIGHT];
    assert!(c.clear(tunnel, [-18., 38., 4.5]), "along the tunnel");
    assert!(!c.clear(tunnel, [-18., 40., EYE_HEIGHT]), "straight down");
    assert!(!c.clear(tunnel, [0., 42., EYE_HEIGHT]), "to the hall below");
}

// Compare with points 5 cm apart along lines between random places.
#[test]
fn sight_agrees_with_points_along_the_line() {
    let s = level(0);
    let c = &s.core.collision;
    let (mut free, mut shut) = (0, 0);
    for i in 0..600 {
        let hosts = shipped().hosts();
        let from = hosts[i as usize % hosts.len()].volume;
        let a: Vec3 = core::array::from_fn(|k| lerp(from[k] as f32, from[k + 3] as f32, rnd(i, k as i32, 1)) / 100.);
        let b: Vec3 = core::array::from_fn(|k| a[k] + (rnd(i, k as i32, 2) - 0.5) * [16., 16., 4.][k]);
        // Whether a point is inside a solid grown by `m`.
        let inside = |m: f32| (0..=240).any(|j| {
            let p: Vec3 = core::array::from_fn(|k| lerp(a[k], b[k], j as f32 / 240.));
            c.solid[..c.nsolid].iter().any(|s| (0..3).all(|k| p[k] > s[k] - m && p[k] < s[k + 3] + m))
        });
        let stairs = c.support[..c.nsupport].iter().any(|s| (0..2).all(|k| mx(a[k], b[k]) > s[k] && mn(a[k], b[k]) < s[k + 2]));
        if inside(-1e-3) {
            assert!(!c.clear(a, b), "{a:?} to {b:?}");
            shut += 1;
        } else if !stairs && !inside(0.05) {
            assert!(c.clear(a, b), "{a:?} to {b:?}");
            free += 1;
        }
    }
    assert!(free > 50 && shut > 50, "{free} free, {shut} blocked");
}
