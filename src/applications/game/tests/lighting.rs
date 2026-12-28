use super::*;

// The clip test of light.glsl at gameplay point `p`.
fn inside(i: usize, p: [f32; 3]) -> f32 {
    let q = to_render(p);
    shipped().buffer.lamps[i].clips.iter().fold(0., |best, rows| {
        let w: f32 = [q[0], q[2], -q[0], -q[2]].iter().enumerate().map(|(k, v)| sat(v * rows[k] + rows[k + 4])).product();
        mx(best, if q[1] >= rows[8] - 0.1 { w } else { 0. })
    })
}

// Points on a 50 cm grid through a host, up to its walls and ceiling.
fn points(h: &lights::Host) -> Vec<[f32; 3]> {
    let v = h.volume;
    let axis = |k: usize| (v[k]..v[k + 3]).step_by(50).chain([v[k + 3]]).collect::<Vec<_>>();
    let mut out = vec![];
    for x in axis(0) {
        for y in axis(1) {
            out.extend(axis(2).iter().map(|&z| [x, y, z].map(|c| c as f32 / 100.)));
        }
    }
    out
}

#[test]
fn first_terminal_light_has_the_authored_place_and_power() {
    let l = &shipped().lights[BREAKABLE];
    assert_eq!((lpos(l), radius(l)), ([0., 4.3, -33.5], 9.));
    assert!((steady(l) - 28.8).abs() < 1e-5);
    assert_eq!(l.tint(), [9. / 255., 124. / 255., 126. / 255.]);
    assert_eq!((MAX_LIGHTS, shipped().fixed().len()), (BREAKABLE + 25, 25));
}

// A light shines fully in every host of its mask. Beyond them it spills at
// most a metre through an open end, and never onto another floor.
#[test]
fn lights_stay_in_the_hosts_they_reach() {
    let hosts = shipped().hosts();
    for (i, l) in shipped().lights.iter().enumerate() {
        let covered: Vec<_> = (0..hosts.len()).filter(|h| l.cover >> h & 1 != 0).collect();
        for (h, host) in hosts.iter().enumerate() {
            for p in points(host) {
                let w = inside(i, p);
                if covered.contains(&h) {
                    assert_eq!(w, 1., "light {i} at {p:?} in host {h}");
                    continue;
                }
                let cm = p.map(|v| (v * 100.).round() as i32);
                // Shadows bound a spill to its doorway; without them it
                // must stay within a metre of a host the light reaches.
                let mut bounds = covered.iter().map(|&c| hosts[c].volume).collect::<Vec<_>>();
                if l.shadow {
                    let side = |k: usize, f: fn(i32, i32) -> i32| bounds.iter().map(|v| v[k]).reduce(f).unwrap();
                    bounds = vec![[side(0, i32::min), side(1, i32::min), side(2, i32::min), side(3, i32::max), side(4, i32::max), side(5, i32::max)]];
                }
                let gap = bounds.iter().map(|v| lights::distance2(cm, v)).min().unwrap();
                // Lamps face down: nothing above one is lit.
                let reach = cm[2] < l.at[2] && lights::distance2(l.at, &[cm[0], cm[1], cm[2], cm[0], cm[1], cm[2]]) < (l.radius as i64).pow(2);
                assert!(!reach || gap < 100 * 100 || w == 0., "light {i} leaks to {p:?} in host {h}");
            }
        }
    }
    // The cargo hall, host 6, and the tunnels 4 m up beside it, 29 and 30:
    // the hall's lamps are lights 12 and 13, the tunnels' 30 and 31.
    for (i, h) in [(13, 29), (12, 30), (30, 6), (31, 6)] {
        assert!(points(&hosts[h]).iter().all(|&p| inside(i, p) == 0.), "light {i} in host {h}");
    }
}

// The part of a convex shape on the inner side of every plane, a normal and an offset.
fn cut(mut shape: Vec<Vec3>, planes: &[(Vec3, f32)]) -> Vec<Vec3> {
    for &(n, offset) in planes {
        let side = |p: Vec3| p[0] * n[0] + p[1] * n[1] + p[2] * n[2] + offset;
        let mut kept = vec![];
        for i in 0..shape.len() {
            let (a, b) = (shape[i], shape[(i + 1) % shape.len()]);
            let (u, v) = (side(a), side(b));
            if u > 0. {
                kept.push(a);
            }
            if (u > 0.) != (v > 0.) {
                kept.push([0, 1, 2].map(|k| lerp(a[k], b[k], u / (u - v))));
            }
        }
        shape = kept;
    }
    shape
}

fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [0, 1, 2].map(|k| a[k] - b[k])
}
fn dot(a: Vec3, b: Vec3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

// The square of the distance from `p` to a flat convex shape.
fn away(shape: &[Vec3], p: Vec3) -> f32 {
    let mut least = f32::MAX;
    for i in 0..shape.len() {
        let (a, side) = (shape[i], sub(shape[(i + 1) % shape.len()], shape[i]));
        let t = sat(dot(sub(p, a), side) / mx(dot(side, side), 1e-12));
        let d = sub(p, [0, 1, 2].map(|k| a[k] + side[k] * t));
        least = mn(least, dot(d, d));
    }
    // Over its inside, the distance to its plane.
    for i in 2..shape.len() {
        let t = [shape[0], shape[i - 1], shape[i]];
        let n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
        if dot(n, n) > 1e-12 && (0..3).all(|k| dot(cross(sub(t[(k + 1) % 3], t[k]), sub(p, t[k])), n) >= 0.) {
            let h = dot(sub(p, t[0]), n);
            least = mn(least, h * h / dot(n, n));
        }
    }
    least
}

// 1% of a standard lamp's power a metre below it.
pub(crate) const FAINT: f32 = lights::OUTPUT / 100.;

// What lamp `i` gives a surface that faces it in light.glsl, before its boxes: `far`
// is the square of the distance and `below` how far down it is.
fn falloff(i: usize, far: f32, below: f32) -> f32 {
    let l = &shipped().lights[i];
    let s = sat(1. - (far / (radius(l) * radius(l))).powi(2));
    steady(l) * s * s / (far + 1.) * mn(mx(below, 0.) / sqr(mx(far, 1e-12)), 1.)
}

// At least what lamp `i` gives any point of a flat convex shape in light.glsl,
// whichever way it faces, and 0 only if it lights none. Without shadows, which
// only take light away.
pub(crate) fn most(i: usize, shape: &[Vec3]) -> f32 {
    let at = lpos(&shipped().lights[i]);
    shipped().buffer.lamps[i].clips.iter().fold(0., |best, r| {
        // Inside the box and its fade, above its floor and below the lamp.
        let sides = [([r[0], 0., 0.], r[4]), ([0., 0., r[1]], r[5]), ([-r[2], 0., 0.], r[6]), ([0., 0., -r[3]], r[7])];
        let lit = cut(cut(shape.to_vec(), &sides), &[([0., 1., 0.], 0.1 - r[8]), ([0., -1., 0.], at[1])]);
        if lit.is_empty() {
            return best;
        }
        mx(best, falloff(i, away(&lit, at), lit.iter().map(|p| at[1] - p[1]).fold(0., mx)))
    })
}

// The lamps that are not in the lists of these hosts.
pub(crate) fn unlisted(rooms: &[usize]) -> impl Iterator<Item = usize> + use<> {
    let level = shipped();
    let list = rooms.iter().fold(0, |all, &h| all | level.buffer.lists[h][0]);
    (0..level.lights.len()).filter(move |i| list >> i & 1 == 0)
}

// Every triangle of the level against every lamp that its rooms do not list: with
// all in place and all that can go gone, and with the lifts at any height. A lamp in
// front of it must give it nothing. One behind it could light only a normal that
// the material tilts, and no more than faintly.
#[test]
fn every_surface_lists_the_lamps_that_light_it() {
    let mut s = State::fresh();
    let hosts = shipped().hosts().len();
    let (mut doorways, mut lifted) = (0, 0);
    for razed in [0, !0] {
        s.raze(razed);
        s.rebuild();
        for t in s.core.mesh.verts[..s.core.mesh.nv].chunks_exact(3) {
            let faces = faced(&t[0]);
            assert!(faces.iter().all(|&h| h < hosts && shipped().buffer.lists[h][0] != 0), "{faces:?} at {:?}", &t[0][..3]);
            assert!(t.iter().all(|v| v[8] == t[0][8]));
            doorways += (faces[0] != faces[1]) as usize;
            // room.vert raises this layer by the height of the lift.
            let lift = layer(&t[0]) == 6;
            lifted += lift as usize;
            let n = [t[0][3], t[0][4], t[0][5]];
            for step in 0..if lift { 9 } else { 1 } {
                let up = door::LIFT_HEIGHT * step as f32 / 8.;
                let corners = [0, 1, 2].map(|k| [t[k][0], t[k][1] + up, t[k][2]]);
                for i in unlisted(&faces) {
                    let power = most(i, &corners);
                    let front = dot(sub(lpos(&shipped().lights[i]), corners[0]), n) > 0.;
                    assert!(power == 0. || !front && power < FAINT, "lamp {i} gives {power} to {corners:?} along {n:?}, which faces {faces:?}");
                }
            }
        }
    }
    assert!(doorways > 0 && lifted > 0, "{doorways} triangles in doorways, {lifted} of lifts");
}

// The vertices of every weapon mode, in metres right of, above and ahead of the
// eye, as gun.vert places them for the light: on a wide screen and on a phone
// held upright. One for each 5 cm.
fn gun() -> Vec<Vec3> {
    let turn = sqr(1. - GUN_TURN * GUN_TURN);
    let mut seen = std::collections::BTreeSet::new();
    let mut out = vec![];
    for slot in 0..gameplay::MUZZLES.len() {
        for p in weapon_mesh::tests::places(slot) {
            let d = GUN_TURN * p[0] + turn * p[2];
            let z = GUN_DEPTH - d;
            for (right, tall) in [(GUN_RIGHT, 0.), (GUN_RIGHT_NARROW, -0.64)] {
                let q = [GUN_TURN * p[2] - turn * p[0] + right, p[1] - GUN_TILT * d - GUN_DOWN + tall * z, z].map(|v| v / 10.);
                if seen.insert(q.map(|v| (v * 20.).round() as i32)) {
                    out.push(q);
                }
            }
        }
    }
    out
}

// The gun takes the lamps of the room the eye is in, but reaches a metre ahead: past
// a doorway another lamp may shine on its end. Wherever the player can stand and
// look, that light must be faint.
#[test]
fn the_gun_lists_the_lamps_that_light_it() {
    let gun = gun();
    let far = sqr(gun.iter().map(|&p| dot(p, p)).fold(0., mx));
    assert!((0.8..1.3).contains(&far), "the gun reaches {far} m");
    // All doors and crates gone: the most room to stand and to see.
    let mut s = State::fresh();
    s.raze(!0);
    s.rebuild();
    let c = &s.core.collision;
    let hosts = shipped().hosts();
    let (mut eyes, mut near) = (0, 0);
    for (h, room) in hosts.iter().enumerate() {
        let v = room.volume.map(|v| v as f32 / 100.);
        let steps = |k: usize| ((v[k + 3] - v[k]) * 5.) as usize + 1;
        for n in 0..steps(0) * steps(1) {
            let p = [v[0] + (n / steps(1)) as f32 * 0.2, v[1] + (n % steps(1)) as f32 * 0.2, 0.];
            let (floor, ceiling) = collision::probe(&c.solid[..c.nsolid], &c.support[..c.nsupport], p, v[5] - BODY_HEIGHT);
            let from = [p[0], p[1], floor + EYE_HEIGHT];
            let eye = to_render(from);
            // Over nothing to stand on, the floor is far below.
            if floor < v[2] - 1. || ceiling - floor < BODY_HEIGHT || host(hosts, eye) != h {
                continue;
            }
            eyes += 1;
            // The lamps that shine less than the gun's reach from the eye.
            let around = |i: &usize| [-far, 0., far].iter().any(|y| {
                most(*i, &[[-far, -far], [far, -far], [far, far], [-far, far]].map(|q| [eye[0] + q[0], eye[1] + y, eye[2] + q[1]])) > 0.
            });
            let lamps: Vec<_> = unlisted(&[h]).filter(around).collect();
            if lamps.is_empty() {
                continue;
            }
            near += 1;
            for turn in 0..24 * 3 {
                let (yaw, pitch) = ((turn / 3) as f32 * PI / 12., (turn % 3) as f32 * 0.8 - 0.8);
                let (sy, cy, sp, cp) = (sn(yaw), cs(yaw), sn(pitch), cs(pitch));
                let (right, up, ahead) = ([cy, 0., sy], [-sy * sp, cp, cy * sp], [sy * cp, sp, -cy * cp]);
                for q in &gun {
                    let at = [0, 1, 2].map(|k| eye[k] + right[k] * q[0] + up[k] * q[1] + ahead[k] * q[2]);
                    let place = [at[0], -at[2], at[1]];
                    for &i in &lamps {
                        let to = sub(lpos(&shipped().lights[i]), at);
                        let power = falloff(i, dot(to, to), to[1]) * inside(i, place);
                        // The gun may reach through a wall. What shines there is not to light it.
                        assert!(power < FAINT || !c.clear(from, place), "lamp {i} gives {power} to the gun at {place:?}, held in host {h} at {from:?}");
                    }
                }
            }
        }
    }
    assert!(eyes > 10000 && near > 100, "{eyes} places to stand, {near} of them near a lamp of another room");
}

// Any level fits these, so a second one can be loaded over the first.
type Roomy = light_pack::Level<64, 64, 4>;

fn unpacked(data: &[u8]) -> Box<Roomy> {
    let mut level = Box::new(Roomy::EMPTY);
    level.unpack(data);
    level
}

// The page's unpacker against the host's table, for the shipped level and
// a second one (#227).
#[test]
fn every_level_unpacks_to_the_hosts_table() {
    for t in crate::rooms::light_levels() {
        let l = unpacked(&t.pack());
        let n = t.lights.len();
        assert_eq!((l.hosts().len(), l.fixed().len()), (t.hosts.len(), n - t.breakable));
        for (a, b) in l.hosts().iter().zip(&t.hosts) {
            assert_eq!((a.volume, a.level), (b.volume, b.level));
        }
        assert!(l.buffer.lists[..t.hosts.len()].iter().enumerate().all(|(h, list)| *list == [t.list(h), light_pack::floor(&t.hosts[h].volume)]), "{}", t.id);
        for (i, (a, b)) in l.lights.iter().zip(&t.lights).enumerate() {
            assert_eq!((a.at, a.colour, a.intensity, a.radius), (b.at, b.colour, b.intensity, b.radius), "{} light {i}", t.id);
            assert_eq!((a.shadow, a.flicker, a.host, a.cover), (b.shadow, b.flicker, b.host, b.cover), "{} light {i}", t.id);
            let boxes = &t.clips[i];
            for (k, rows) in l.buffer.lamps[i].clips.iter().enumerate() {
                assert_eq!(*rows, boxes[k.min(boxes.len() - 1)].rows(t.layer(i)), "{} light {i} box {k}", t.id);
            }
        }
        assert!(l.lights[n..].iter().all(|l| l.cover == 0 && l.intensity == 0));
    }
}

#[test]
fn a_level_loads_over_another() {
    let [first, second] = crate::rooms::light_levels().map(|t| t.pack());
    let alone = unpacked(&first);
    let mut level = unpacked(&second);
    assert!(level != alone);
    level.unpack(&first);
    assert!(level == alone);
    assert_eq!(first, LEVELS[0]);
}

// The terminal's shadows match the corridor's (ADR-0081): dark teal under
// lamps of any colour.
#[test]
fn bounce_light_matches_the_corridor() {
    let mut fill = Box::new([[[[0.; 4]; FILL_COLS]; FILL_ROWS]; FILL_LEVELS.len()]);
    bake_fill(&mut fill, shipped());
    // The lab behind the hall's window is bright, and so are the empty probes that
    // take their light from it. All of them lie beyond the hall's east wall.
    let lab = |x: usize, y: usize| {
        let at = [x, y].map(|i| i as i32 * lights::PROBE_STEP);
        FILL_AT[0] + at[0] > 500 && (4000..5100).contains(&(FILL_AT[1] + at[1]))
    };
    for (x, y, c) in fill.iter().flat_map(|l| l.iter().enumerate().flat_map(|(y, row)| row.iter().enumerate().map(move |(x, c)| (x, y, c)))) {
        assert!(c[3] > 0. && c[0] >= REST_LIGHT[0], "every probe holds light");
        if lab(x, y) {
            continue;
        }
        // At most twice the corridor's brightest probes at head height.
        assert!(c[0] < 2. * 0.0156 && c[1] < 2. * 0.0687 && c[2] < 2. * 0.0619 && c[1] > 1.5 * c[0], "{c:?}");
    }
    let at = |x, y, z| fill_at(&fill, [x, y, z]);
    // The hall's lamps still tint it, up to the ceiling: orange-red in the
    // south west and cyan in the north east. The tunnel is bluer, and none
    // of it shows before the terminal.
    let ratio = |c: [f32; 4], a: usize, b: usize| c[a] / c[b];
    for z in [0.1, 3., 5.9] {
        let (south, north) = (at(-2., 43.5, z), at(2., 47.5, z));
        assert!(ratio(south, 0, 2) > 1.5 * ratio(north, 0, 2), "hall at {z}: {south:?} {north:?}");
    }
    assert!(ratio(at(-18., 40., 5.), 2, 1) > ratio(at(2., 47.5, 1.), 2, 1));
    assert_eq!(at(0., 30.5, 1.)[3], 0.);
    assert_eq!(at(0., 34.5, 1.)[3], 1.);
    // Continuous along the walked routes, doorways included.
    let mut last = at(0., 31., 1.65);
    for k in 1..720 {
        let c = at(0., 31. + k as f32 * 0.05, 1.65);
        assert!((0..3).all(|j| (c[j] - last[j]).abs() < 0.01), "jump at step {k}");
        last = c;
    }
}

// The terminal's bounce light at gameplay point `p` as light.glsl blends it,
// and its share against the corridor's probes.
fn fill_at(fill: &Fill, p: [f32; 3]) -> [f32; 4] {
    let step = lights::PROBE_STEP as f32 / 100.;
    let cell = |v: f32, at: i32, n: usize| {
        let g = mx(0., mn((v - at as f32 / 100.) / step, n as f32 - 1.));
        let i = (g as usize).min(n.saturating_sub(2));
        (i, g - i as f32)
    };
    let ((x, u), (y, v)) = (cell(p[0], FILL_AT[0], FILL_COLS), cell(p[1], FILL_AT[1], FILL_ROWS));
    let mut out = [0.; 4];
    for (l, plane) in fill.iter().enumerate() {
        // Each floor takes over from those below it.
        let t = if l == 0 { 1. } else { smooth(sat(p[2] - FILL_LEVELS[l] + 1.)) };
        for k in 0..3 {
            let row = |y: usize| plane[y][x][k] * (1. - u) + plane[y][(x + 1).min(FILL_COLS - 1)][k] * u;
            let c = row(y) * (1. - v) + row((y + 1).min(FILL_ROWS - 1)) * v;
            out[k] += (c - out[k]) * t;
        }
    }
    out[3] = smooth(sat((p[1] + TERMINAL_START) / 4.));
    out
}

// The floor of a host as room.vert reads it.
fn floor_of(level: &Level, h: usize) -> f32 {
    f32::from_bits(level.buffer.lists[h][1] as u32)
}

#[test]
fn every_host_has_the_floor_of_its_volume_in_the_buffer() {
    let level = shipped();
    let hosts = level.hosts();
    for (h, host) in hosts.iter().enumerate() {
        assert_eq!(floor_of(level, h), host.volume[2] as f32 / 100., "host {h}");
    }
    assert!(level.buffer.lists[hosts.len()..].iter().all(|row| *row == [0; 2]));
    // The cargo hall is higher than the upper route's floor, the stairs and the ramp lead
    // up to it, and the starting corridor has no probes. They all stand on the ground.
    let ground = |h: usize| floor_of(level, h) == 0.;
    assert!(hosts[6].volume[5] == 600 && ground(6));
    assert!([28, 32].iter().all(|&h| hosts[h].volume[5] == 700 && ground(h)));
    assert!(hosts[0].level == lights::NO_LEVEL && ground(0));
}

// The wall and deck panels, whose layout and wear room.frag measures from the floor that
// room.vert gives their triangle: the higher one of the two hosts it faces.
#[test]
fn every_wall_stands_on_the_floor_of_its_room() {
    // Both bends, the node, the store and the ways between them (`npm run maps`).
    let upper = |h: usize| matches!(h, 9..=12 | 29..=31);
    let mut s = State::fresh();
    s.rebuild();
    let (mut raised, mut high, mut both) = (0, 0, 0);
    for t in s.core.mesh.verts[..s.core.mesh.nv].chunks_exact(3) {
        let n = [t[0][3], t[0][4], t[0][5]];
        if layer(&t[0]) > 1 || ab(n[1]) > 1e-4 {
            continue;
        }
        let faces = faced(&t[0]);
        let [a, b] = faces.map(|h| floor_of(shipped(), h));
        let floor = mx(a, b);
        assert_eq!(floor, if faces.iter().any(|&h| upper(h)) { 4. } else { 0. }, "{faces:?} at {:?}", &t[0][..3]);
        if a != b {
            // Only where the stairs and the ramp meet the bends.
            assert!(matches!(faces, [9, 28] | [12, 32]), "{faces:?}");
            both += 1;
        }
        if floor > 0. {
            // The last corner, whose flat values the triangle takes, tells that its UV
            // comes from its height, so that its panels start at the floor.
            assert_eq!((t[2][4], t[2][7] * 2.), (0., t[2][1]));
            raised += 1;
        }
        high += (faces == [6, 6] && t.iter().any(|v| v[1] > 5.)) as usize;
    }
    assert_eq!(both, 42);
    assert!(raised > both && high > 0, "{raised} on the upper floor, {high} high in the hall");
}
