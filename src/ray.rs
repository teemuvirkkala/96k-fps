//! Rays through the world (#233, ADR-0070). Shots test the drawn triangles,
//! trim included, but skip groups they cannot reach. Sight tests only the
//! collision's solids and supports.
use crate::*;

/// Vertices per group: 64 triangles, in buffer order. Neighbours in the
/// buffer are mostly neighbours in space, so nothing is sorted.
const GROUP: usize = 3 * 64;
pub(super) const GROUPS: usize = MAX_VERTICES.div_ceil(GROUP);
/// How far the lift door rises. Its triangles (layer 6) move without a rebuild.
pub(super) const LIFT_HEIGHT: f32 = 3.94;
/// Groups grow by this much, so rounding never skips a hit.
const MARGIN: f32 = 0.01;

// Triangles that intersect() tested on this thread.
#[cfg(test)]
std::thread_local! { static TESTED: core::cell::Cell<usize> = const { core::cell::Cell::new(0) }; }

fn edge(p: Vec3, q: Vec3) -> f32 {
    p[0] * q[1] - p[1] * q[0]
}

impl Mesh {
    /// Bound every group: low then high corner. Call it whenever the
    /// triangles have changed.
    pub(super) fn bound(&mut self) {
        for (b, group) in self.bounds.iter_mut().zip(self.verts[..self.nv].chunks(GROUP)) {
            *b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
            for v in group {
                for k in 0..3 {
                    let rise = if k == 1 && v[8] == 6. { LIFT_HEIGHT } else { 0. };
                    b[k] = mn(b[k], v[k] - MARGIN);
                    b[k + 3] = mx(b[k + 3], v[k] + rise + MARGIN);
                }
            }
        }
    }
}

/// The first thing on a ray.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum Met {
    Nothing,
    /// A triangle of the level, by its first vertex.
    Level(usize),
    /// An enemy, and whether on its sensor.
    Enemy(usize, bool),
}

/// What the ray of view-projection `f` meets first within `start..end`, the
/// level or an enemy, and its depth. An enemy is met by its simulated boxes.
pub(super) fn nearest(s: &State, f: &[f32], start: f32, end: f32) -> (f32, Met) {
    let (depth, hit) = intersect(s, f, start, end);
    match s.enemies.meet(f, start, depth) {
        Some((depth, i, head)) => (depth, Met::Enemy(i, head)),
        None => (depth, if hit < s.mesh.nv { Met::Level(hit) } else { Met::Nothing }),
    }
}

// Intersect the ray of view-projection `f` with the triangles the player
// sees: the nearest depth in (start, end] and its first vertex, or `end` and
// the vertex count. In clip space the ray has x=y=0.
pub(super) fn intersect(s: &State, f: &[f32], start: f32, end: f32) -> (f32, usize) {
    let lift = s.door.height();
    let mut nearest = end;
    let mut hit = s.mesh.nv;
    let mut i = 0;
    while i < s.mesh.nv {
        // Skip a box wholly on one side of the ray in clip x or y, or beyond
        // either end of the segment. These are the rows that the triangles
        // below use: the frame's forward vector is not exactly this ray, so a
        // test along it could miss.
        let b = &s.mesh.bounds[i / GROUP];
        let outside = |(r, from, to): (usize, f32, f32)| {
            let mut lo = f[FRAME_VIEW_START + 3 * FRAME_ROW_STRIDE + r];
            let mut hi = lo;
            for k in 0..3 {
                let m = f[FRAME_VIEW_START + k * FRAME_ROW_STRIDE + r];
                lo += mn(m * b[k], m * b[k + 3]);
                hi += mx(m * b[k], m * b[k + 3]);
            }
            lo > to || hi < from
        };
        if i % GROUP == 0 && [(0, 0., 0.), (1, 0., 0.), (3, start, nearest)].into_iter().any(outside) {
            i += GROUP;
            continue;
        }
        #[cfg(test)]
        TESTED.with(|t| t.set(t.get() + 1));
        let project = |j: usize| {
            let v = &s.mesh.verts[i + j];
            let y = v[1] + if v[8] == 6. { lift } else { 0. };
            let row = |r: usize| {
                let k = FRAME_VIEW_START + r;
                f[k] * v[0]
                    + f[k + FRAME_ROW_STRIDE] * y
                    + f[k + 2 * FRAME_ROW_STRIDE] * v[2]
                    + f[k + 3 * FRAME_ROW_STRIDE]
            };
            [row(0), row(1), row(3)]
        };
        let (a, b, c) = (project(0), project(1), project(2));
        // Signed edge areas give barycentric weights without dividing by
        // depth, even for triangles that cross the eye plane.
        let (u, v, w) = (edge(b, c), edge(c, a), edge(a, b));
        if u >= 0. && v >= 0. && w >= 0. && u + v + w > 0. {
            let depth = (u * a[2] + v * b[2] + w * c[2]) / (u + v + w);
            if depth > start && depth <= nearest {
                nearest = depth;
                hit = i;
            }
        }
        i += 3;
    }
    (nearest, hit)
}

impl Collision {
    /// Whether solids and supports leave the line from `a` to `b` (gameplay
    /// metres) free. Trim, such as pipes and handrails, never blocks it, and
    /// neither does a surface that an end only touches.
    /// Enemies see the player along it (src/enemy.rs).
    pub(super) fn clear(&self, a: Vec3, b: Vec3) -> bool {
        let d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        // The part of the line, from 0 at `a` to 1 at `b`, inside a box on its
        // first `n` axes. Empty unless the first value is below the second.
        let span = |s: &[f32], n: usize| {
            let (mut from, mut to) = (0f32, 1f32);
            for k in 0..n {
                let (lo, hi) = (s[k] - a[k], s[k + n] - a[k]);
                if d[k] != 0. {
                    from = mx(from, mn(lo / d[k], hi / d[k]));
                    to = mn(to, mx(lo / d[k], hi / d[k]));
                } else if lo >= 0. || hi <= 0. {
                    to = 0.;
                }
            }
            (from, to)
        };
        let blocked = |s: &Solid| {
            let (from, to) = span(s, 3);
            from < to
        };
        // A support is linear over its footprint, so the line crosses it
        // there when its ends lie on opposite sides.
        let crossed = |s: &Support| {
            let (from, to) = span(s, 2);
            let k = s[6] as usize;
            let above = |t: f32| a[2] + d[2] * t - s[4] - (s[5] - s[4]) * (a[k] + d[k] * t - s[k]) / (s[k + 2] - s[k]);
            from < to && above(from) * above(to) < 0.
        };
        !self.solid[..self.nsolid].iter().any(blocked) && !self.support[..self.nsupport].iter().any(crossed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The loop over every triangle that intersect() replaced (#233).
    fn every_triangle(s: &State, f: &[f32], start: f32, end: f32) -> (f32, usize) {
        let mut nearest = end;
        let mut hit = s.mesh.nv;
        let lift = s.door.height();
        for i in (0..s.mesh.nv).step_by(3) {
            let project = |j: usize| {
                let v = &s.mesh.verts[i + j];
                let y = v[1] + if v[8] == 6. { lift } else { 0. };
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
        camera(yaw, pitch, to_render(eye), 16. / 9.)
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
                    let got = intersect(s, f, a, b);
                    assert_eq!(got, every_triangle(s, f, a, b), "{what}, ray {i} from {a} to {b}: {f:?}");
                    cast += 1;
                    hits += (got.1 < s.mesh.nv) as usize;
                }
            }
        };
        let mut s = level(0);
        for lift in [0., 0.5, 1.] {
            s.door.lift = lift;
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
            intersect(&s, f, 0., 60.);
        }
        let share = TESTED.get() as f64 / (rays.len() * s.mesh.nv / 3) as f64;
        println!("{} rays tested {:.1}% of {} triangles", rays.len(), 100. * share, s.mesh.nv / 3);
        assert!(share > 0. && share <= 0.2, "{:.1}% of the triangles", 100. * share);
    }

    const SPAWN: Vec3 = [0., -10., EYE_HEIGHT];

    #[test]
    fn sight_opens_with_the_lift_and_stops_at_walls() {
        let mut s = level(0);
        let c = &mut s.collision;
        assert!(c.clear(SPAWN, [0., -5., EYE_HEIGHT]), "5 m ahead");
        assert!(!c.clear(SPAWN, [0., -10., -1.]), "the deck");
        assert!(!c.clear(SPAWN, [8., -10., EYE_HEIGHT]), "the wall");
        // An end that only touches the wall or the deck still sees along it.
        assert!(c.clear(SPAWN, [5., -9., EYE_HEIGHT]) && c.clear(SPAWN, [0., -9., 0.]));
        assert!(c.clear([5., -10., 1.], [5., -9., 1.]));
        let (near, far) = ([0., 11., EYE_HEIGHT], [0., 13., EYE_HEIGHT]);
        assert!(!c.clear(near, far) && !c.clear(far, near), "the closed lift");
        // Raised as frame() does it.
        c.solid[c.moving][2] += LIFT_HEIGHT;
        c.solid[c.moving][5] += LIFT_HEIGHT;
        assert!(c.clear(near, far), "the raised lift");
        assert!(level(1 << LIFT).collision.clear(near, far), "the destroyed lift");
    }

    // The table's tunnel, in the shipped terminal (4 m up, 18 m west of the hall).
    #[test]
    fn sight_stops_at_the_floor_of_the_upper_tunnel() {
        let c = &level(0).collision;
        let tunnel = [-18., 40., 4. + EYE_HEIGHT];
        assert!(c.clear(tunnel, [-18., 38., 4.5]), "along the tunnel");
        assert!(!c.clear(tunnel, [-18., 40., EYE_HEIGHT]), "straight down");
        assert!(!c.clear(tunnel, [0., 42., EYE_HEIGHT]), "to the hall below");
    }

    // Compare with points 5 cm apart along lines between random places.
    #[test]
    fn sight_agrees_with_points_along_the_line() {
        let s = level(0);
        let c = &s.collision;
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
}
