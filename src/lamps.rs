//! The page's one light table (#217, ADR-0064), built on the host from the
//! level's map: its lamps, each with the hosts it reaches and the bounds that
//! keep it from shining through walls. Hosts are rooms and connectors, as in
//! src/modules/lighting/lights.rs, indexed the same way.
//!
//! Gameplay centimetres, X/Y horizontal and Z up.
use super::light_pack::{self, Clip, SPILL};
use super::lights::{self, distance2, Host, Light};
use super::structure::{Part, LIGHT};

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
    let mut table = Table { id: map.id.clone(), hosts: map.hosts.clone(), doorways, lights, clips: vec![], breakable, levels: map.levels.clone() };
    // The rule of src/maps.rs, which src/modules/lighting/light_pack.rs repeats at load: a
    // light reaches its own host and those it opens onto within its radius.
    let Table { hosts, lights, clips, .. } = &mut table;
    for l in lights.iter_mut() {
        l.cover |= 1 << l.host;
        for &n in &doors[l.host as usize] {
            if distance2(l.at, &hosts[n].volume) < (l.radius as i64).pow(2) {
                l.cover |= 1 << n;
            }
        }
        clips.push(clip(hosts, doors, l));
    }
    assert!(table.boxes() <= MAX_BOXES, "level `{}`: a light needs {} clip boxes; it can have {MAX_BOXES}", map.id, table.boxes());
    let bytes = 16 * (table.lights.len() * (2 + 3 * table.boxes()) + table.hosts.len());
    assert!(bytes <= light_pack::BUFFER, "level `{}`: its lights take {bytes} bytes; a uniform buffer holds {}", map.id, light_pack::BUFFER);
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

    /// The lights that shine on anything in host `h`, as a mask: those the page
    /// tries on its surfaces.
    pub fn list(&self, h: usize) -> u64 {
        let reach = |i: &usize| self.clips[*i].iter().any(|c| c.reaches(&self.lights[*i], &self.hosts[h].volume));
        (0..self.lights.len()).filter(reach).fold(0, |m, i| m | 1 << i)
    }

    /// The layer of light `i`'s shadow map, or -1 without one.
    pub fn layer(&self, i: usize) -> i32 {
        if self.lights[i].shadow { self.lights[..i].iter().filter(|l| l.shadow).count() as i32 } else { -1 }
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

    /// The level as the page carries it, in the format of src/modules/lighting/light_pack.rs.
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
        let rows = |i: usize, k: usize| self.clips[i][k.min(self.clips[i].len() - 1)].rows(self.layer(i));
        level.hosts() == self.hosts
            && level.buffer.lists.iter().enumerate().all(|(h, list)| *list == if h < self.hosts.len() { [self.list(h), light_pack::floor(&self.hosts[h].volume)] } else { [0; 2] })
            && level.lights[..n] == self.lights
            && level.lights[n..] == Unpacked::EMPTY.lights[n..]
            && level.fixed() == &self.lights[self.breakable..]
            && (0..n).all(|i| (0..MAX_BOXES).all(|k| level.buffer.lamps[i].clips[k] == rows(i, k)))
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
        "/// The arrays a level's lights unpack into (src/modules/lighting/light_pack.rs).
        pub(super) const MAX_HOSTS: usize = {};
        pub(super) const MAX_LIGHTS: usize = {};
        pub(super) const CLIP_BOXES: usize = {};
        /// Lights with a shadow map. The page keeps at least one map: only it uses this.
        #[allow(dead_code)]
        pub(super) const SHADOW_COUNT: usize = {};
        /// Lights that are mesh targets; those that never break follow them.
        #[allow(dead_code)]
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
        most(&|t| t.lights.iter().filter(|l| l.shadow).count()).max(1),
        levels[0].breakable,
        [x, y],
        floors.len(),
    )
}

#[cfg(test)]
#[path = "tests/lamps.rs"]
mod tests;
