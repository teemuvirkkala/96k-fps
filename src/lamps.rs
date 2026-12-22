//! The page's one light table (#217, ADR-0064), built on the host: the
//! corridor and bay lamps and then the attached map's, each with the hosts it
//! reaches and the bounds that keep it from shining through walls. Hosts are
//! rooms and connectors, as in src/lights.rs, indexed the same way: corridor,
//! bay, then the map's.
//!
//! Gameplay centimetres, X/Y horizontal and Z up.
use super::lights::{self, distance2, Host, Light, NO_LEVEL};
use super::structure::{Part, LIGHT};
use std::fmt::Write;

/// Lights one frame shades. A host's own lights always get a slot, so no
/// more than this may reach it.
pub const SLOTS: usize = lights::HOST_LIGHTS;
/// Layer of a lamp's diffuser in map parts, and of light 0's in the page's
/// mesh: a diffuser carries its light's index as LAMP + index.
const DIFFUSER: i8 = 4;
pub const LAMP: i8 = 16;
/// Past an open end a light fades out over SPILL cm. Past a wall it goes on
/// for WALL.0 cm, inside the wall, and stops over WALL.1.
const SPILL: i32 = 100;
const WALL: (i32, i32) = (10, 5);

/// The corridor and bay lamps' positions, linear tints (Hadal Echo) and
/// output in percent.
const FIXED: [([i32; 3], [f32; 3], u16); 5] = [
    ([-300, 400, 438], [0.03375, 0.4875, 0.495], 100),
    ([300, 400, 438], [0.705, 0.12, 0.045], 75),
    ([-300, -400, 438], [0.1575, 0.345, 0.405], 100),
    ([300, -400, 438], [0.01875, 0.36, 0.3075], 55),
    ([0, 1700, 438], [0.045, 0.3975, 0.435], 100),
];

/// The attached map's hosts and lights, already turned and moved.
#[derive(Clone, Debug, Default)]
pub struct Map {
    pub hosts: Vec<Host>,
    /// Hosts each host opens onto, by index in `hosts`.
    pub doors: Vec<Vec<usize>>,
    pub lights: Vec<Light>,
    /// Whether a shot can break each light's lamp.
    pub breakable: Vec<bool>,
    /// The room at the entry.
    pub entry: usize,
    /// Floor elevation of each probe level.
    pub levels: Vec<i32>,
}

/// One box a light may shine in: bounds [x0, y0, x1, y1] and floor, and for
/// each bound whether it is an open end (a doorway or passage continues
/// there) or a wall.
#[derive(Clone, Debug, PartialEq)]
pub struct Clip {
    pub bounds: [i32; 4],
    pub floor: i32,
    pub open: [bool; 4],
}

impl Clip {
    /// Rows for light.glsl, in render metres: `clamp(vec4(P.xz, -P.xz) * r[0]
    /// + r[1], 0, 1)` is 1 inside each bound and 0 past its margin.
    fn rows(&self) -> [[f32; 4]; 2] {
        let [x0, y0, x1, y1] = self.bounds.map(|v| v as f32 / 100.);
        // Render z is -y, so the low z bound is y1.
        let (mut scale, mut offset) = ([0.; 4], [0.; 4]);
        for (k, (bound, open)) in [(-x0, 0), (y1, 3), (x1, 2), (-y0, 1)].into_iter().enumerate() {
            let (margin, fade) = if self.open[open] { (0., SPILL as f32 / 100.) } else { (WALL.0 as f32 / 100., WALL.1 as f32 / 100.) };
            scale[k] = 1. / fade;
            offset[k] = 1. + (bound + margin) / fade;
        }
        [scale, offset]
    }

    /// The shader's weight at a point, for tests.
    #[cfg(test)]
    pub fn weight(&self, p: [i32; 3]) -> f32 {
        let [s, o] = self.rows();
        let (x, z) = (p[0] as f32 / 100., -p[1] as f32 / 100.);
        let w = [x, z, -x, -z].iter().enumerate().map(|(k, v)| (v * s[k] + o[k]).clamp(0., 1.)).product::<f32>();
        if p[2] < self.floor - WALL.0 { 0. } else { w }
    }
}

pub struct Table {
    pub hosts: Vec<Host>,
    /// Hosts within two doorways of each host, itself included, as a mask.
    pub near: Vec<u64>,
    pub lights: Vec<Light>,
    /// Exact linear colours; `Light::rgb` is the nearest byte.
    pub tints: Vec<[f32; 3]>,
    pub clips: Vec<Vec<Clip>>,
    /// The first lights are the breakable ones: they are mesh targets.
    pub breakable: usize,
    pub levels: Vec<i32>,
}

/// `hall` and `bay` are clear volumes. The bay opens onto the map's entry.
pub fn table(hall: [i32; 6], bay: [i32; 6], map: &Map) -> Table {
    let mut hosts: Vec<Host> = [hall, bay].iter().map(|&volume| Host { volume, level: NO_LEVEL }).collect();
    let first = hosts.len();
    let mut doors = vec![vec![1], vec![0]];
    hosts.extend(&map.hosts);
    doors.extend(map.doors.iter().map(|d| d.iter().map(|h| h + first).collect()));
    if !map.hosts.is_empty() {
        doors[first - 1].push(first + map.entry);
        doors[first + map.entry].push(first - 1);
    }
    assert!(hosts.len() <= lights::MAX_HOSTS, "the light masks hold {} rooms and connectors", lights::MAX_HOSTS);

    let breakable = FIXED.len() + map.breakable.iter().filter(|b| **b).count();
    let mut table = Table { hosts, near: vec![], lights: vec![], tints: vec![], clips: vec![], breakable, levels: map.levels.clone() };
    for (host, at, tint, intensity) in FIXED.iter().enumerate().map(|(i, &(at, c, n))| (i / 4, at, c, n)) {
        let rgb = tint.map(|v: f32| (v * 255.).round() as u8);
        table.lights.push(Light { at, rgb, intensity, radius: 1200, shadow: true, host: host as u8, cover: 0 });
        table.tints.push(tint);
    }
    // The breakable lamps first, each group in the map's order.
    let of = |kind: bool| map.lights.iter().zip(&map.breakable).filter(move |(_, b)| **b == kind).map(|(l, _)| l);
    for l in of(true).chain(of(false)) {
        table.lights.push(Light { host: l.host + first as u8, cover: l.cover << first, ..*l });
        table.tints.push(l.rgb.map(|v| v as f32 / 255.));
    }
    // The rule of src/maps.rs: a light reaches its own host and those it
    // opens onto within its radius. It also joins the bay to the map.
    let Table { hosts, lights, near, clips, .. } = &mut table;
    for l in lights.iter_mut() {
        l.cover |= 1 << l.host;
        for &n in &doors[l.host as usize] {
            if distance2(l.at, &hosts[n].volume) < (l.radius as i64).pow(2) {
                l.cover |= 1 << n;
            }
        }
        clips.push(clip(hosts, &doors, l));
    }
    for h in 0..hosts.len() {
        let step = |m: u64| doors.iter().enumerate().filter(|(n, _)| m >> n & 1 != 0).flat_map(|(_, d)| d).fold(m, |m, n| m | 1 << n);
        near.push(step(step(1 << h)));
        let n = lights.iter().filter(|l| l.cover >> h & 1 != 0).count();
        assert!(n <= SLOTS, "{n} lights reach host {h}; the page shades {SLOTS}");
    }
    table
}

/// Where a light may shine: the hosts it reaches, merged into as few boxes as
/// hold no other host the light could shine into.
fn clip(hosts: &[Host], doors: &[Vec<usize>], l: &Light) -> Vec<Clip> {
    let covered: Vec<usize> = (0..hosts.len()).filter(|&h| l.cover >> h & 1 != 0).collect();
    // Uncovered hosts the light's radius reaches.
    let others: Vec<usize> = (0..hosts.len()).filter(|h| !covered.contains(h) && distance2(l.at, &hosts[*h].volume) < (l.radius as i64).pow(2)).collect();
    let overlaps = |a: &[i32; 6], b: &[i32; 6]| (0..3).all(|k| a[k] < b[k + 3] && b[k] < a[k + 3]);
    let mut boxes: Vec<[i32; 6]> = vec![];
    for &h in &covered {
        let mut b = hosts[h].volume;
        // Start over after each merge: a larger box may now take an earlier one.
        while let Some((i, union)) = boxes.iter().enumerate().find_map(|(i, a)| {
            let u = [a[0].min(b[0]), a[1].min(b[1]), a[2].min(b[2]), a[3].max(b[3]), a[4].max(b[4]), a[5].max(b[5])];
            others.iter().all(|&o| !overlaps(&hosts[o].volume, &u)).then_some((i, u))
        }) {
            boxes.remove(i);
            b = union;
        }
        boxes.push(b);
    }
    boxes
        .iter()
        .map(|b| {
            let mut open = [false; 4];
            for (side, open) in open.iter_mut().enumerate() {
                let k = side % 2;
                let high = side >= 2;
                let face = |v: &[i32; 6]| if high { v[k + 3] } else { v[k] };
                // Does the way go on past this side, from a host it bounds?
                let past = |n: usize| if high { hosts[n].volume[k] >= face(b) } else { hosts[n].volume[k + 3] <= face(b) };
                let next: Vec<usize> = covered
                    .iter()
                    .filter(|&&h| face(&hosts[h].volume) == face(b) && overlaps(&hosts[h].volume, b))
                    .flat_map(|&h| doors[h].iter().copied())
                    .filter(|&n| !covered.contains(&n) && past(n))
                    .collect();
                // The spill may touch nothing but the hosts the way leads to.
                let mut band = *b;
                (band[k], band[k + 3]) = if high { (face(b), face(b) + SPILL) } else { (face(b) - SPILL, face(b)) };
                *open = !next.is_empty() && others.iter().all(|h| next.contains(h) || !overlaps(&hosts[*h].volume, &band));
            }
            Clip { bounds: [b[0], b[1], b[3], b[4]], floor: b[2], open }
        })
        .collect()
}

impl Table {
    /// Boxes per light in the frame: one unless some light needs more.
    pub fn boxes(&self) -> usize {
        self.clips.iter().map(Vec::len).max().unwrap()
    }

    /// Give each diffuser face its light's index: the nearest light, which
    /// hangs within 1.5 m of its fixture. A breakable lamp is a target too:
    /// entity `first` is light 0.
    pub fn number(&self, parts: &mut [Part], first: usize) {
        for p in parts.iter_mut().filter(|p| p.flags & LIGHT != 0) {
            let far = p.point(p.size.map(i32::from));
            let centre = [0, 1, 2].map(|k| (p.at[k] as i32 + far[k]) / 2);
            let gap = |l: &Light| (0..3).map(|k| (l.at[k] - centre[k]).pow(2)).sum::<i32>();
            let i = (0..self.lights.len()).min_by_key(|&i| gap(&self.lights[i])).unwrap();
            assert!(gap(&self.lights[i]) < 150 * 150, "the lamp at {centre:?} has no light");
            for m in p.mat.iter_mut().filter(|m| **m == DIFFUSER) {
                *m = LAMP + i as i8;
            }
            if i < self.breakable {
                p.target = (first + i) as i8;
            }
        }
    }

    /// Footprint [x0, y0, x1, y1] of the hosts with probes, if any.
    pub fn probed(&self) -> Option<[i32; 4]> {
        (0..self.levels.len()).filter_map(|l| lights::extent(&self.hosts, l as u8)).reduce(|a, b| [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])])
    }

    /// The probe grid's low corner, columns and rows (one of each without
    /// probes).
    fn grid(&self) -> ([i32; 2], (usize, usize)) {
        self.probed().map_or(([0; 2], (1, 1)), |e| ([e[0], e[1]], lights::grid(e)))
    }

    /// Rust source of the runtime's tables.
    pub fn source(&self) -> String {
        let n = self.lights.len();
        let boxes = self.boxes();
        let clips: Vec<Vec<_>> = self
            .clips
            .iter()
            .map(|c| (0..boxes).map(|k| &c[k.min(c.len() - 1)]).map(|c| (c.rows(), c.floor as f32 / 100.)).collect())
            .collect();
        let ([x, y], (cols, rows)) = self.grid();
        let levels: Vec<_> = if self.levels.is_empty() { vec![0.] } else { self.levels.iter().map(|&z| z as f32 / 100.).collect() };
        let mut s = String::new();
        write!(
            s,
            "pub(super) const LIGHTS: [Light; {n}] = {:?};
        pub(super) const TINTS: [[f32; 3]; {n}] = {:?};
        pub(super) const CLIP_BOXES: usize = {boxes};
        /// Per light and box: scale and offset rows, and the floor.
        pub(super) const CLIPS: [[([[f32; 4]; 2], f32); CLIP_BOXES]; {n}] = {clips:?};
        /// Lights that are mesh targets; those that never break follow them.
        pub(super) const BREAKABLE: usize = {};
        pub(super) const HOSTS: [Host; {h}] = {:?};
        pub(super) const NEAR: [u64; {h}] = {:?};
        /// The map's bounce probes: low corner in gameplay centimetres,
        /// columns, rows and floor elevations in metres.
        pub(super) const FILL_AT: [i32; 2] = {:?};
        pub(super) const FILL_COLS: usize = {cols};
        pub(super) const FILL_ROWS: usize = {rows};
        pub(super) const FILL_LEVELS: [f32; {}] = {levels:?};
        ",
            self.lights,
            self.tints,
            self.breakable,
            self.hosts,
            self.near,
            [x, y],
            levels.len(),
            h = self.hosts.len(),
        )
        .unwrap();
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HALL: [i32; 6] = [-600, -1550, 0, 600, 1220, 630];
    const BAY: [i32; 6] = [-400, 1220, 0, 400, 2100, 460];

    fn light(at: [i32; 3], host: u8, cover: u64) -> Light {
        Light { at, rgb: [255; 3], intensity: 100, radius: 1200, shadow: true, host, cover }
    }

    fn weight(c: &[Clip], p: [i32; 3]) -> f32 {
        c.iter().map(|c| c.weight(p)).fold(0., f32::max)
    }

    #[test]
    fn a_level_without_a_map_keeps_the_five_fixed_lights() {
        let t = table(HALL, BAY, &Map::default());
        assert_eq!((t.lights.len(), t.breakable, t.boxes()), (5, 5, 1));
        assert_eq!(t.lights[4].cover, 0b11);
        assert_eq!(t.grid(), ([0; 2], (1, 1)));
        assert!(t.source().contains("FILL_LEVELS: [f32; 1] = [0.0];"));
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
        let at = |x| (c[0].weight([x, 200, 0]) * 100.).round();
        assert_eq!([at(400), at(450), at(500), at(0), at(-10), at(-15)], [100., 50., 0., 100., 100., 0.]);
    }

    #[test]
    #[should_panic(expected = "7 lights reach host 1; the page shades 6")]
    fn more_lights_than_slots_fail_the_build() {
        // The bay takes the corridor's two near lamps, its own and four of the map's.
        table(HALL, BAY, &room((0..4).map(|k| light([100 * k, 2500, 400], 0, 1)).collect(), vec![false; 4]));
    }

    fn room(lights: Vec<Light>, breakable: Vec<bool>) -> Map {
        Map { hosts: vec![Host { volume: [-300, 2100, 0, 300, 2700, 450], level: 0 }], doors: vec![vec![]], lights, breakable, entry: 0, levels: vec![0] }
    }

    #[test]
    fn breakable_lamps_come_first_and_are_targets() {
        let at = [[-200, 2300, 430], [200, 2300, 430]];
        let t = table(HALL, BAY, &room(at.map(|p| light(p, 0, 1)).to_vec(), vec![false, true]));
        assert_eq!((t.breakable, t.lights[5].at, t.lights[6].at), (6, at[1], at[0]));
        let mut parts = at.map(|p| Part::new(0, [p[0] - 70, p[1] - 35, 430], [140, 70, 20], [2, DIFFUSER, 2], LIGHT));
        t.number(&mut parts, 9);
        assert_eq!(parts.map(|p| (p.mat[1], p.target)), [(LAMP + 6, -1), (LAMP + 5, 14)]);
        assert_eq!(t.probed(), Some([-300, 2100, 300, 2700]));
    }
}
