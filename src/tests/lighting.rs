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
    assert_eq!((MAX_LIGHTS, shipped().fixed().len()), (BREAKABLE + 21, 21));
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
    // The cargo hall, host 6, and the tunnels 4 m up beside it, 23 and 24:
    // the hall's lamps are lights 12 and 13, the tunnels' 27 and 28.
    for (i, h) in [(13, 23), (12, 24), (27, 6), (28, 6)] {
        assert!(points(&hosts[h]).iter().all(|&p| inside(i, p) == 0.), "light {i} in host {h}");
    }
}

// Every triangle of the level, against what light.glsl does with every lamp:
// one that lights a point of its front must be in the lists of the hosts it
// faces. Shadows would only take light away.
#[test]
fn every_surface_lists_the_lamps_that_light_it() {
    let mut s = State::fresh();
    s.rebuild();
    let Level { lights, buffer, .. } = &s.lighting.level;
    let hosts = s.lighting.level.hosts();
    let (mut lit, mut doorways) = (0, 0);
    for t in s.mesh.verts[..s.mesh.nv].chunks_exact(3) {
        let faces = faced(&t[0]);
        assert!(faces.iter().all(|&h| h < hosts.len() && buffer.lists[h][0] != 0), "{faces:?} at {:?}", &t[0][..3]);
        assert!(t.iter().all(|v| v[8] == t[0][8]));
        doorways += (faces[0] != faces[1]) as usize;
        let list = buffer.lists[faces[0]][0] | buffer.lists[faces[1]][0];
        let n = [3, 4, 5].map(|k| t[0][k]);
        // The points of the triangle, up to its sides.
        let points = (0..=6).flat_map(|a| (0..=6 - a).map(move |b| [a, b, 6 - a - b].map(|w| w as f32 / 6.)));
        let points: Vec<Vec3> = points.map(|w| [0, 1, 2].map(|k| t[0][k] * w[0] + t[1][k] * w[1] + t[2][k] * w[2])).collect();
        for (i, l) in lights.iter().enumerate().filter(|(i, _)| list >> i & 1 == 0) {
            let at = lpos(l);
            for p in &points {
                let d = [0, 1, 2].map(|k| at[k] - p[k]);
                let far = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
                let power = if far < radius(l) * radius(l) { mx(0., d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) * mx(0., d[1]) } else { 0. };
                assert!(power * inside(i, [p[0], -p[2], p[1]]) == 0., "lamp {i} lights {p:?}, which faces {faces:?} along {n:?}");
            }
        }
        lit += list.count_ones();
    }
    assert!(lit > 0 && doorways > 0, "{lit} lamps, {doorways} triangles in doorways");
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
        assert!(l.buffer.lists[..t.hosts.len()].iter().enumerate().all(|(h, list)| *list == [t.list(h), 0]), "{}", t.id);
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
    for c in fill.iter().flatten().flatten() {
        assert!(c[3] > 0. && c[0] >= REST_LIGHT[0], "every probe holds light");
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
