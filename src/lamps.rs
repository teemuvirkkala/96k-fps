//! The page's one light table (#217, ADR-0064), built on the host from the
//! level's map: its lamps, each with the hosts it reaches and the bounds that
//! keep it from shining through walls. Hosts are rooms and connectors, as in
//! src/lights.rs, indexed the same way.
//!
//! Gameplay centimetres, X/Y horizontal and Z up.
use super::light_pack::{self, Clip, SPILL};
use super::lights::{self, distance2, Host, Light};
use super::structure::{Part, LIGHT};

/// Lights one frame shades. A host's own lights always get a slot, so no
/// more than this may reach it.
pub const SLOTS: usize = lights::HOST_LIGHTS;
/// Layer of a lamp's diffuser in map parts, and of light 0's in the page's
/// mesh: a diffuser carries its light's index as LAMP + index.
const DIFFUSER: i8 = 4;
pub const LAMP: i8 = 16;
/// Clip boxes one light may have. Every box is tested per pixel.
const MAX_BOXES: usize = 8;

/// A map's hosts and lights.
#[derive(Clone, Debug, Default)]
pub struct Map {
    pub id: String,
    pub hosts: Vec<Host>,
    /// Hosts each host opens onto, by index in `hosts`.
    pub doors: Vec<Vec<usize>>,
    pub lights: Vec<Light>,
    /// Whether a shot can break each light's lamp.
    pub breakable: Vec<bool>,
    /// The room with the dense bake, whose lights come first.
    pub baked: Option<usize>,
    /// Floor elevation of each probe level.
    pub levels: Vec<i32>,
}

pub struct Table {
    /// The map's ID, for messages.
    pub id: String,
    pub hosts: Vec<Host>,
    /// Hosts within two doorways of each host, itself included, as a mask.
    pub near: Vec<u64>,
    /// The two hosts each doorway joins, low index first.
    pub doorways: Vec<[u8; 2]>,
    pub lights: Vec<Light>,
    pub clips: Vec<Vec<Clip>>,
    /// The first lights are the breakable ones: they are mesh targets.
    pub breakable: usize,
    pub levels: Vec<i32>,
}

pub fn table(map: &Map) -> Table {
    let doors = &map.doors;
    let breakable = map.breakable.iter().filter(|b| **b).count();
    for (what, n, max) in [
        ("rooms and connectors", map.hosts.len(), lights::MAX_HOSTS),
        ("lights", map.lights.len(), lights::MAX_LIGHTS),
        ("breakable lights", breakable, lights::MAX_BREAKABLE),
    ] {
        assert!(n <= max, "level `{}`: {n} {what}; a level holds {max}", map.id);
    }
    let doorways = doors.iter().enumerate().flat_map(|(a, d)| d.iter().filter(move |&&b| a < b).map(move |&b| [a as u8, b as u8])).collect();
    // The breakable lamps first, and of those the baked room's, whose bounce
    // follows their power. Each group keeps the map's order.
    let mut order: Vec<usize> = (0..map.lights.len()).collect();
    order.sort_by_key(|&i| (!map.breakable[i], map.baked != Some(map.lights[i].host as usize)));
    let lights = order.iter().map(|&i| map.lights[i]).collect();
    let mut table = Table { id: map.id.clone(), hosts: map.hosts.clone(), near: vec![], doorways, lights, clips: vec![], breakable, levels: map.levels.clone() };
    // The rule of src/maps.rs, which src/light_pack.rs repeats at load: a
    // light reaches its own host and those it opens onto within its radius.
    let Table { hosts, lights, near, clips, .. } = &mut table;
    for l in lights.iter_mut() {
        l.cover |= 1 << l.host;
        for &n in &doors[l.host as usize] {
            if distance2(l.at, &hosts[n].volume) < (l.radius as i64).pow(2) {
                l.cover |= 1 << n;
            }
        }
        clips.push(clip(hosts, doors, l));
    }
    for h in 0..hosts.len() {
        let step = |m: u64| doors.iter().enumerate().filter(|(n, _)| m >> n & 1 != 0).flat_map(|(_, d)| d).fold(m, |m, n| m | 1 << n);
        near.push(step(step(1 << h)));
        let n = lights.iter().filter(|l| l.cover >> h & 1 != 0).count();
        assert!(n <= SLOTS, "level `{}`: {n} lights reach host {h}; the page shades {SLOTS}", map.id);
    }
    assert!(table.boxes() <= MAX_BOXES, "level `{}`: a light needs {} clip boxes; it can have {MAX_BOXES}", map.id, table.boxes());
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

    /// The level as the page carries it, in the format of src/light_pack.rs.
    /// The page's own unpacker must give this table back.
    pub fn pack(&self) -> Vec<u8> {
        let mut colours: Vec<[u16; 3]> = vec![];
        let index: Vec<u8> = self
            .lights
            .iter()
            .map(|l| colours.iter().position(|c| *c == l.colour).unwrap_or_else(|| {
                colours.push(l.colour);
                colours.len() - 1
            }) as u8)
            .collect();
        let boxes: Vec<(&Clip, bool)> = self.clips.iter().flat_map(|c| c.iter().enumerate().map(|(k, b)| (b, k + 1 == c.len()))).collect();
        let counts = [self.hosts.len(), self.lights.len(), self.breakable, colours.len(), boxes.len(), self.levels.len(), self.doorways.len()];
        let mut out = vec![light_pack::VERSION];
        out.extend(counts.map(|n| u8::try_from(n).unwrap_or_else(|_| panic!("level `{}`: {n} records; a list of the light stream holds 255", self.id))));
        let words = |out: &mut Vec<u8>, v: &[i32]| {
            for &n in v {
                let n = i16::try_from(n).unwrap_or_else(|_| panic!("level `{}`: {n} cm is out of the light stream's range", self.id));
                out.extend(n.to_le_bytes());
            }
        };
        words(&mut out, &self.levels);
        self.hosts.iter().for_each(|h| words(&mut out, &h.volume));
        out.extend(self.hosts.iter().map(|h| h.level));
        out.extend(self.doorways.iter().flatten());
        out.extend(colours.iter().flatten().flat_map(|c| c.to_le_bytes()));
        self.lights.iter().for_each(|l| words(&mut out, &l.at));
        self.lights.iter().for_each(|l| words(&mut out, &[l.radius as i32]));
        self.lights.iter().for_each(|l| words(&mut out, &[l.intensity as i32]));
        out.extend(index);
        out.extend(self.lights.iter().map(|l| l.host));
        out.extend(self.lights.iter().map(|l| l.shadow as u8 * light_pack::SHADOW + l.flicker as u8 * light_pack::FLICKER));
        boxes.iter().for_each(|(b, _)| words(&mut out, &b.bounds));
        boxes.iter().for_each(|(b, _)| words(&mut out, &[b.floor]));
        out.extend(boxes.iter().map(|(b, last)| (0..4).map(|k| (b.open[k] as u8) << k).sum::<u8>() + *last as u8 * light_pack::LAST));
        let mut level = Unpacked::EMPTY;
        level.unpack(&out);
        assert!(self.matches(&level), "level `{}`: its light stream does not unpack to its table", self.id);
        out
    }

    /// Whether an unpacked level holds this table and nothing else.
    fn matches(&self, level: &Unpacked) -> bool {
        let n = self.lights.len();
        let rows = |i: usize, k: usize| self.clips[i][k.min(self.clips[i].len() - 1)].rows(self.lights[i].shadow, i);
        level.hosts() == self.hosts
            && level.near[..self.hosts.len()] == self.near
            && level.lights[..n] == self.lights
            && level.lights[n..] == Unpacked::EMPTY.lights[n..]
            && level.fixed() == &self.lights[self.breakable..]
            && (0..n).all(|i| (0..MAX_BOXES).all(|k| level.clips[i][k] == rows(i, k)))
    }
}

/// Room for any level.
type Unpacked = light_pack::Level<{ lights::MAX_HOSTS }, { lights::MAX_LIGHTS }, MAX_BOXES>;

/// Rust source of the sizes that hold the largest of `levels`, and of the
/// first one's probe grid.
pub fn source(levels: &[&Table]) -> String {
    let most = |f: &dyn Fn(&Table) -> usize| levels.iter().map(|t| f(t)).max().unwrap();
    let ([x, y], (cols, rows)) = levels[0].grid();
    let floors: Vec<_> = if levels[0].levels.is_empty() { vec![0.] } else { levels[0].levels.iter().map(|&z| z as f32 / 100.).collect() };
    format!(
        "/// The arrays a level's lights unpack into (src/light_pack.rs).
        pub(super) const MAX_HOSTS: usize = {};
        pub(super) const MAX_LIGHTS: usize = {};
        pub(super) const CLIP_BOXES: usize = {};
        /// Lights that are mesh targets; those that never break follow them.
        pub(super) const BREAKABLE: usize = {};
        /// The map's bounce probes: low corner in gameplay centimetres,
        /// columns, rows and floor elevations in metres.
        pub(super) const FILL_AT: [i32; 2] = {:?};
        pub(super) const FILL_COLS: usize = {cols};
        pub(super) const FILL_ROWS: usize = {rows};
        pub(super) const FILL_LEVELS: [f32; {}] = {floors:?};
        ",
        most(&|t| t.hosts.len()),
        most(&|t| t.lights.len()),
        most(&Table::boxes),
        levels[0].breakable,
        [x, y],
        floors.len(),
    )
}

#[cfg(test)]
mod tests {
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
            let rows = c.rows(false, 0);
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

    #[test]
    #[should_panic(expected = "level `test`: 7 lights reach host 1; the page shades 6")]
    fn more_lights_than_slots_fail_the_build() {
        // The bay takes the corridor's two near lamps, its own and four of the map's.
        table(&level(room((0..4).map(|k| light([100 * k, 2500, 400], 0, 1)).collect(), vec![false; 4])));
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
}
