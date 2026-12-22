//! Light coverage and probes per elevation for room graphs (#154). The host
//! includes this file to check and print what themed maps light; Wasm
//! compiles it as a module and bakes the same probes in runtime tests. Only
//! `core` is used, so both sides compute the same numbers.
//!
//! Coordinates are integer centimetres, X/Y horizontal and Z up. A host is
//! a room or a connector, indexed rooms first. A light reaches only the
//! hosts in its coverage mask: its own host and the neighbours it opens
//! onto within its radius. A host behind an opaque floor or wall gets
//! nothing even if it is within reach, so stacked passages do not leak.
#![allow(dead_code)]

/// Lights that may reach one host. Phones shade every light that reaches
/// the player's host in one fragment loop.
pub const HOST_LIGHTS: usize = 6;
/// Shadow-casting lights that may reach one host: each needs a 1024² depth
/// layer (4 MiB) and a depth pass when the scene changes.
/// The starting corridor has five: its own four lamps and the service bay's.
pub const HOST_SHADOWS: usize = 5;
/// Probe spacing and height above each level's floor.
pub const PROBE_STEP: i32 = 150;
pub const PROBE_HEIGHT: i32 = 120;
/// Hosts per level: 32 rooms and 32 connectors, one bit each.
pub const MAX_HOSTS: usize = 64;
/// Lights per level: the slots are picked from a mask with a bit for each.
pub const MAX_LIGHTS: usize = 64;
/// Lamps per level that a shot can break: `broken_lights` has a bit for each.
pub const MAX_BREAKABLE: usize = 32;
/// Hosts that take no probes, such as a shared doorway.
pub const NO_LEVEL: u8 = 255;
/// Output of a light at 100 % intensity: the standard panel's `LI` in
/// src/lighting.rs.
pub const OUTPUT: f32 = 12.;
/// Units of full brightness in `Light::colour`: 160 to a step of 0-255 and 51
/// to a tint's step of 0.00125, so both forms are exact (ADR-0083).
pub const COLOUR: u16 = 40800;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Light {
    /// Emitter position in world centimetres.
    pub at: [i32; 3],
    /// Linear red, green and blue in units of 1/COLOUR.
    pub colour: [u16; 3],
    /// Percent of the standard panel's output.
    pub intensity: u16,
    /// Reach in centimetres: the light fades to zero there.
    pub radius: u16,
    pub shadow: bool,
    /// A failing tube: it goes dark in bursts.
    pub flicker: bool,
    /// The host the light hangs in, and one bit per host it reaches.
    pub host: u8,
    pub cover: u64,
}

impl Light {
    /// Linear colour, 1 at full brightness.
    pub fn tint(&self) -> [f32; 3] {
        self.colour.map(|c| c as f32 / COLOUR as f32)
    }
}

/// A colour of 0-255 in the units of `Light::colour`.
pub fn colour(rgb: [u8; 3]) -> [u16; 3] {
    rgb.map(|c| c as u16 * (COLOUR / 255))
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Host {
    /// Clear volume [x0, y0, z0, x1, y1, z1].
    pub volume: [i32; 6],
    /// Index of the floor elevation its probes sit on, or NO_LEVEL.
    pub level: u8,
}

/// Squared distance in centimetres from a point to a box.
pub fn distance2(p: [i32; 3], v: &[i32; 6]) -> i64 {
    let mut d = 0;
    for k in 0..3 {
        let e = (v[k] - p[k]).max(p[k] - v[k + 3]).max(0) as i64;
        d += e * e;
    }
    d
}

/// Light arriving at `p` inside host `h` from every direction, linear RGB.
/// The falloff matches the panels in src/lighting.rs without the cosine
/// terms: `OUTPUT × (1 - d²/r²)² / (d² + 1)` in metres.
pub fn direct(lights: &[Light], h: usize, p: [i32; 3]) -> [f32; 3] {
    let mut out = [0.; 3];
    for l in lights {
        if l.cover >> h & 1 == 0 {
            continue;
        }
        let mut d2 = 0.;
        for k in 0..3 {
            let d = (p[k] - l.at[k]) as f32 / 100.;
            d2 += d * d;
        }
        let r = l.radius as f32 / 100.;
        let f = 1. - d2 / (r * r);
        if f <= 0. {
            continue;
        }
        let s = OUTPUT * l.intensity as f32 / 100. * f * f / (d2 + 1.);
        let tint = l.tint();
        for j in 0..3 {
            out[j] += s * tint[j];
        }
    }
    out
}

/// The host whose footprint holds `(x, y)` on `level`, if any.
pub fn host_at(hosts: &[Host], level: u8, x: i32, y: i32) -> Option<usize> {
    hosts.iter().position(|h| {
        let v = &h.volume;
        h.level == level && x >= v[0] && x <= v[3] && y >= v[1] && y <= v[4] && v[3] > v[0] && v[4] > v[1]
    })
}

/// Bake one probe plane per level: a grid of `PROBE_STEP` over the level's
/// hosts, `PROBE_HEIGHT` above each host's floor. Each probe takes light
/// only from the lights that reach its host. `emit(level, column, row, host,
/// position, rgb)` receives the probes row by row, south to north; points
/// outside every host are skipped.
pub fn bake(hosts: &[Host], lights: &[Light], levels: usize, mut emit: impl FnMut(usize, usize, usize, usize, [i32; 3], [f32; 3])) {
    for level in 0..levels {
        let Some(e) = extent(hosts, level as u8) else { continue };
        sheet(hosts, lights, level, [e[0], e[1]], grid(e), &mut emit);
    }
}

/// `bake` with one grid for every level: `cols` × `rows` probes from the
/// corner `at`, so the page keeps the levels as layers of one texture.
pub fn plane(hosts: &[Host], lights: &[Light], levels: usize, at: [i32; 2], size: (usize, usize), mut emit: impl FnMut(usize, usize, usize, usize, [i32; 3], [f32; 3])) {
    for level in 0..levels {
        sheet(hosts, lights, level, at, size, &mut emit);
    }
}

fn sheet(hosts: &[Host], lights: &[Light], level: usize, [x0, y0]: [i32; 2], (cols, rows): (usize, usize), emit: &mut impl FnMut(usize, usize, usize, usize, [i32; 3], [f32; 3])) {
    for row in 0..rows {
        for col in 0..cols {
            let (x, y) = (x0 + col as i32 * PROBE_STEP, y0 + row as i32 * PROBE_STEP);
            if let Some(h) = host_at(hosts, level as u8, x, y) {
                let p = [x, y, hosts[h].volume[2] + PROBE_HEIGHT];
                emit(level, col, row, h, p, direct(lights, h, p));
            }
        }
    }
}

/// Footprint [x0, y0, x1, y1] of a level's hosts.
pub fn extent(hosts: &[Host], level: u8) -> Option<[i32; 4]> {
    let mut e: Option<[i32; 4]> = None;
    for h in hosts.iter().filter(|h| h.level == level) {
        let v = h.volume;
        e = Some(match e {
            None => [v[0], v[1], v[3], v[4]],
            Some(e) => [e[0].min(v[0]), e[1].min(v[1]), e[2].max(v[3]), e[3].max(v[4])],
        });
    }
    e
}

/// Probe columns and rows over a footprint.
pub fn grid(e: [i32; 4]) -> (usize, usize) {
    (((e[2] - e[0]) / PROBE_STEP + 1) as usize, ((e[3] - e[1]) / PROBE_STEP + 1) as usize)
}
