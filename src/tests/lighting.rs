use super::*;

fn lighting() -> Box<Lighting> {
    let mut l = unsafe { Box::<Lighting>::new_zeroed().assume_init() };
    l.slots = [NO_LIGHT; SLOTS];
    l.level = shipped().clone();
    // The airlock's door is shut.
    l.hidden = [false, true];
    l
}

// The clip test of light.glsl at gameplay point `p`.
fn inside(i: usize, p: [f32; 3]) -> f32 {
    let q = to_render(p);
    shipped().clips[i].iter().fold(0., |best, rows| {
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

// Steps of 50 ms: a light changes by an eighth at most, takes a slot from
// nothing, and gives it up at nothing.
#[test]
fn slots_fade_and_never_trade_places() {
    let mut l = lighting();
    let at = |y: f32| [0., y, 0.];
    let eye = |y: f32| [0., 1.65, -y];
    l.select(at(30.), eye(30.), [0., 0., -1.], 0., true);
    assert!(l.slots.iter().all(|s| s.fade == 1.));
    // Steps each light has been short of full in a host it reaches, ahead of the eye.
    let mut late = [0; MAX_LIGHTS];
    for k in 0..340 {
        // North to the vault, then back.
        let (y, ahead) = if k < 170 { (30. + k as f32 * 0.225, -1.) } else { (68.25 - (k - 170) as f32 * 0.225, 1.) };
        let before = l.slots;
        l.select(at(y), eye(y), [0., 0., ahead], 0.05, false);
        for (a, b) in before.iter().zip(&l.slots) {
            if a.light == b.light {
                assert!((a.fade - b.fade).abs() <= 0.1251, "step {k}");
            } else {
                assert!((a.light == EMPTY || a.fade <= 0.1251) && b.fade <= 0.1251, "step {k}: {} to {}", a.light, b.light);
            }
        }
        for (i, light) in shipped().lights.iter().enumerate() {
            assert!(l.slots.iter().filter(|s| s.light == i).count() <= 1);
            // Such a light is up when the player steps into its reach, or,
            // in a room that needs every slot, once the lamp left behind
            // has faded out and it has faded in (ADR-0081).
            let up = l.slots.iter().any(|s| s.light == i && s.fade == 1.);
            let near = light.cover >> host(shipped().hosts(), at(y)) & 1 != 0 && (lpos(light)[2] + y) * ahead > 1.;
            late[i] = if near && !up { late[i] + 1 } else { 0 };
            assert!(late[i] as f32 * 0.05 <= 2. * FADE, "step {k}: light {i} is late");
        }
    }
}

// The lamp past the fork, light 24, hangs 38 m north. It reaches neither the
// passage nor the fork's south door, and still lights the floor in view there.
#[test]
fn a_lamp_ahead_keeps_its_slot_while_the_player_walks_to_it() {
    let mut l = lighting();
    let mut held = 0u64;
    let mut trades = 0;
    for k in 0..=70 {
        // 3.6 m/s, looking 0.4 rad to either side.
        let y = 24. + k as f32 * 0.18;
        let turn = 0.4 * (y * 0.8).sin();
        l.select([0.4, y, 0.], [0.4, 1.65, -y], [turn.sin(), 0., -turn.cos()], 0.05, k == 0);
        assert!(l.slots.iter().any(|s| s.light == 25 && s.fade == 1.), "dark at {y} m");
        let now = l.slots.iter().filter(|s| s.light != EMPTY).fold(0u64, |m, s| m | 1 << s.light);
        trades += if k > 0 { (now & !held).count_ones() } else { 0 };
        held = now;
    }
    // Six slots for the eleven lights along the way.
    assert!(trades <= 8, "{trades} lights took a slot");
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
        assert_eq!(l.near[..t.hosts.len()], t.near);
        for (i, (a, b)) in l.lights.iter().zip(&t.lights).enumerate() {
            assert_eq!((a.at, a.colour, a.intensity, a.radius), (b.at, b.colour, b.intensity, b.radius), "{} light {i}", t.id);
            assert_eq!((a.shadow, a.flicker, a.host, a.cover), (b.shadow, b.flicker, b.host, b.cover), "{} light {i}", t.id);
            let boxes = &t.clips[i];
            for (k, rows) in l.clips[i].iter().enumerate() {
                assert_eq!(*rows, boxes[k.min(boxes.len() - 1)].rows(b.shadow, i), "{} light {i} box {k}", t.id);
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
