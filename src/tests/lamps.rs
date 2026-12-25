use super::super::lights::NO_LEVEL;
use super::*;

const HALL: [i32; 6] = [-600, -1550, 0, 600, 1220, 630];
const BAY: [i32; 6] = [-400, 1220, 0, 400, 2100, 460];

fn light(at: [i32; 3], host: u8, cover: u64) -> Light {
    Light { at, colour: [lights::COLOUR; 3], intensity: 100, radius: 1200, shadow: true, flicker: false, host, cover }
}

// The corridor's four lights and the bay's, as shipped.
fn start() -> Vec<Light> {
    let tint = |t: [f32; 3]| t.map(|v| (v * lights::COLOUR as f32).round() as u16);
    [
        ([-300, 400, 438], [0.03375, 0.4875, 0.495], 100),
        ([300, 400, 438], [0.705, 0.12, 0.045], 75),
        ([-300, -400, 438], [0.1575, 0.345, 0.405], 100),
        ([300, -400, 438], [0.01875, 0.36, 0.3075], 55),
        ([0, 1700, 438], [0.045, 0.3975, 0.435], 100),
    ]
    .iter()
    .enumerate()
    .map(|(i, &(at, t, intensity))| Light { colour: tint(t), intensity, flicker: i == 3, ..light(at, (i == 4) as u8, 0) })
    .collect()
}

// `more` behind the corridor and the bay, which opens onto its first host.
fn level(more: Map) -> Map {
    let host = |volume| Host { volume, level: NO_LEVEL };
    let mut m = Map { id: more.id, hosts: vec![host(HALL), host(BAY)], doors: vec![vec![1], vec![0]], lights: start(), breakable: vec![true; 5], baked: Some(0), levels: more.levels };
    if !more.hosts.is_empty() {
        m.doors[1].push(2);
    }
    for (i, d) in more.doors.iter().enumerate() {
        m.doors.push(d.iter().map(|h| h + 2).chain((i == 0).then_some(1)).collect());
    }
    m.hosts.extend(more.hosts);
    m.lights.extend(more.lights.iter().map(|l| Light { host: l.host + 2, cover: l.cover << 2, ..*l }));
    m.breakable.extend(more.breakable);
    m
}

// The shader's weight at a point.
fn weight(c: &[Clip], p: [i32; 3]) -> f32 {
    let one = |c: &Clip| {
        let rows = c.rows(-1);
        let (x, z) = (p[0] as f32 / 100., -p[1] as f32 / 100.);
        let w = [x, z, -x, -z].iter().enumerate().map(|(k, v)| (v * rows[k] + rows[k + 4]).clamp(0., 1.)).product::<f32>();
        if p[2] < c.floor - light_pack::WALL.0 { 0. } else { w }
    };
    c.iter().map(one).fold(0., f32::max)
}

#[test]
fn a_level_without_a_map_keeps_the_five_fixed_lights() {
    let t = table(&level(Map::default()));
    assert_eq!((t.lights.len(), t.breakable, t.boxes()), (5, 5, 1));
    assert_eq!(t.lights[4].cover, 0b11);
    assert_eq!(t.grid(), ([0; 2], (1, 1)));
    assert!(source(&[&t]).contains("FILL_LEVELS: [f32; 1] = [0.0];"));
}

// Two rooms in a row, with a room the light does not reach beside, below
// or in the notch between them.
#[test]
fn clips_split_only_around_a_host_the_light_does_not_reach() {
    let host = |volume| Host { volume, level: 0 };
    let (a, b) = (host([0, 0, 0, 400, 400, 300]), host([0, 400, 0, 1000, 800, 300]));
    let doors = [vec![1], vec![0], vec![]];
    let l = light([200, 200, 280], 0, 0b011);
    let beside = clip(&[a, b, host([0, 900, 0, 400, 1200, 300])], &doors, &l);
    assert_eq!(beside.len(), 1);
    assert_eq!((beside[0].bounds, beside[0].open), ([0, 0, 1000, 800], [false; 4]));
    let notch = host([500, 0, 0, 1000, 350, 300]);
    let split = clip(&[a, b, notch], &doors, &l);
    assert_eq!(split.len(), 2);
    assert_eq!(weight(&split, [700, 200, 100]), 0., "the notch stays dark");
    for p in [[0, 0, 0], [200, 400, 0], [1000, 800, 300]] {
        assert_eq!(weight(&split, p), 1., "{p:?}");
    }
    // The same room on the floor below never splits the bounds, and the
    // light stops at its own floor.
    let below = clip(&[a, b, host([500, 0, -400, 1000, 350, -20])], &doors, &l);
    assert_eq!((below.len(), weight(&below, [700, 200, -20])), (1, 0.));
}

#[test]
fn a_light_fades_past_a_doorway_and_stops_at_a_wall() {
    let host = |volume| Host { volume, level: 0 };
    let hosts = [host([0, 0, 0, 400, 400, 300]), host([400, 100, 0, 700, 300, 300])];
    let c = clip(&hosts, &[vec![1], vec![0]], &light([200, 200, 280], 0, 0b01));
    assert_eq!(c[0].open, [false, false, true, false]);
    let at = |x| (weight(&c, [x, 200, 0]) * 100.).round();
    assert_eq!([at(400), at(450), at(500), at(0), at(-10), at(-15)], [100., 50., 0., 100., 100., 0.]);
}

// Each of the map's lamps shines a metre into the bay, and the bay's own into
// the room: both sides of a doorway hold what lights them.
#[test]
fn a_list_holds_the_lamps_that_fade_past_a_doorway() {
    let t = table(&level(room((0..4).map(|k| light([100 * k - 150, 2500, 400], 0, 1)).collect(), vec![false; 4])));
    assert_eq!(t.lights[5].cover, 0b110, "it opens onto the bay");
    assert_eq!([0, 1, 2].map(|h| t.list(h)), [0b11111, 0b111110011, 0b111110000]);
    assert_eq!([0, 4, 8].map(|i| t.layer(i)), [0, 4, 8]);
}

fn room(lights: Vec<Light>, breakable: Vec<bool>) -> Map {
    Map { id: "test".into(), hosts: vec![Host { volume: [-300, 2100, 0, 300, 2700, 450], level: 0 }], doors: vec![vec![]], lights, breakable, baked: None, levels: vec![0] }
}

// Too many lights for the masks, whatever they reach.
#[test]
#[should_panic(expected = "level `test`: 65 lights; a level holds 64")]
fn a_level_holds_64_lights() {
    table(&level(room(vec![light([0, 2500, 400], 0, 1); 60], vec![false; 60])));
}

#[test]
#[should_panic(expected = "level `test`: 33 breakable lights; a level holds 32")]
fn a_level_holds_32_breakable_lights() {
    table(&level(room(vec![light([0, 2500, 400], 0, 1); 28], vec![true; 28])));
}

#[test]
#[should_panic(expected = "level `test`: 32768 cm is out of the light stream's range")]
fn a_place_out_of_range_fails_the_build() {
    let mut map = room(vec![], vec![]);
    map.hosts[0].volume[3] = 32768;
    table(&level(map)).pack();
}

// The issue's worked example (#227).
#[test]
fn a_light_packs_to_its_palette_entry_and_fields() {
    let mut map = room(vec![], vec![]);
    for y in [2700, 3300, 3900, 4100] {
        map.hosts.push(Host { volume: [-300, y, 0, 300, y + 600, 600], level: 0 });
    }
    map.doors = vec![vec![]; 5];
    map.lights = vec![Light { at: [0, 4250, 580], colour: lights::colour([255, 170, 80]), intensity: 120, radius: 900, shadow: true, flicker: false, host: 4, cover: 1 << 4 }];
    map.breakable = vec![false];
    let t = table(&level(map));
    let (packed, n) = (t.pack(), 6);
    // Seven hosts, six lights of which five break, six colours, one floor and
    // the doorways from the corridor to the bay and on to the map.
    assert_eq!(packed[..light_pack::HEADER], [1, 7, n as u8, 5, 6, t.clips.iter().map(Vec::len).sum::<usize>() as u8, 1, 2]);
    let words = |at: usize, n: usize| packed[at..][..2 * n].chunks(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect::<Vec<_>>();
    let palette = light_pack::HEADER + 2 + 7 * 13 + 2 * 2;
    assert_eq!(words(palette + 5 * 6, 3), [40800, 27200, 12800]);
    let at = palette + 6 * 6;
    assert_eq!(words(at + 5 * 6, 3), [0, 4250, 580]);
    let (radius, intensity) = (at + 6 * n, at + 8 * n);
    assert_eq!((words(radius, n)[5], words(intensity, n)[5]), (900, 120));
    // Palette index, host and flags; the tube is the light that flickers.
    let bytes = |run: usize| &packed[at + 10 * n + run * n..][..n];
    assert_eq!((bytes(0)[5], bytes(1)[5], bytes(2)), (5, 6, &[1, 1, 1, 3, 1, 1][..]));
    // What the page's frame shows of it, in render metres.
    use crate::lighting;
    let mut level = crate::light_pack::Level::<8, 8, 2>::EMPTY;
    level.unpack(&packed);
    let l = &level.lights[5];
    assert_eq!((lighting::lpos(l), lighting::radius(l), l.shadow), ([0., 5.8, -42.5], 9., true));
    assert!((lighting::steady(l) - 14.4).abs() < 1e-5);
}

#[test]
fn breakable_lamps_come_first_and_are_targets() {
    let at = [[-200, 2300, 430], [200, 2300, 430]];
    let t = table(&level(room(at.map(|p| light(p, 0, 1)).to_vec(), vec![false, true])));
    assert_eq!((t.breakable, t.lights[5].at, t.lights[6].at), (6, at[1], at[0]));
    let mut parts = at.map(|p| Part::new(0, [p[0] - 70, p[1] - 35, 430], [140, 70, 20], [2, DIFFUSER, 2], LIGHT));
    t.number(&mut parts, 9);
    assert_eq!(parts.map(|p| (p.mat[1], p.target)), [(LAMP + 6, -1), (LAMP + 5, 14)]);
    assert_eq!(t.probed(), Some([-300, 2100, 300, 2700]));
}
