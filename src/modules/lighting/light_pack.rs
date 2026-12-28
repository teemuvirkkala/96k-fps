//! One level's lights as the page carries them (#227, ADR-0083). The host
//! packs a level in src/lamps.rs and unpacks it again with this file to check
//! it; Wasm unpacks it at load. Only `core` is used.
//!
//! Little-endian, centimetres, X/Y horizontal and Z up. Each field is a run
//! of its own, which deflates better:
//!
//! - header, 8 × u8: version, hosts, lights, breakable lights, colours, clip
//!   boxes, floors, doorways
//! - floors: elevation i16
//! - hosts: volume 6 × i16; probe floor u8, 255 for none
//! - doorways: the two hosts each joins, 2 × u8
//! - colours: 3 × u16 in the units of `Light::colour`
//! - lights: position 3 × i16; radius i16; intensity i16; colour index u8;
//!   host u8; flags u8 (SHADOW, FLICKER)
//! - clip boxes in the lights' order: bounds 4 × i16; floor i16; flags u8 (one
//!   bit per open side, then LAST for the last box of its light)
//!
//! What follows from these is worked out here: the hosts a light reaches, and
//! the uniform buffer that the shaders read (src/modules/lighting/lamps.glsl), with the
//! list of lamps and the floor of each host.
#![allow(dead_code)]
use super::lights::{distance2, Host, Light};

pub const VERSION: u8 = 1;
pub const HEADER: usize = 8;
pub const SHADOW: u8 = 1;
pub const FLICKER: u8 = 2;
pub const LAST: u8 = 16;

/// Past an open end a light fades out over SPILL cm. Past a wall it goes on
/// for WALL.0 cm, inside the wall, and stops over WALL.1.
pub const SPILL: i32 = 100;
pub const WALL: (i32, i32) = (10, 5);

/// One box a light may shine in: bounds [x0, y0, x1, y1] and floor, and for
/// each bound whether it is an open end (a doorway or passage continues
/// there) or a wall.
#[derive(Clone, Debug, PartialEq)]
pub struct Clip {
    pub bounds: [i32; 4],
    pub floor: i32,
    pub open: [bool; 4],
}

/// A clip box as light.glsl takes it: scale, offset, then (floor, layer of the
/// light's shadow map or -1, broken, 0). The game fills in `broken`.
pub type Rows = [f32; 12];
/// Where `broken` is in the first box.
pub const BROKEN: usize = 10;

/// A light as the shaders take it.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Row<const B: usize> {
    /// Render metres and the radius.
    pub at: [f32; 4],
    /// Linear colour and live power, which the game fills in.
    pub colour: [f32; 4],
    /// A light with fewer boxes repeats its last one.
    pub clips: [Rows; B],
}

/// The uniform buffer, in the std140 layout of src/modules/lighting/lamps.glsl.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Buffer<const H: usize, const L: usize, const B: usize> {
    pub lamps: [Row<B>; L],
    /// Per host, a bit for each light that shines on anything in it, then its floor (`floor`).
    pub lists: [[u64; 2]; H],
}

/// The floor of a host as the second half of its row in the buffer: the lowest Z of its
/// volume in metres, as the bits of a float, and 32 bits of padding.
pub fn floor(volume: &[i32; 6]) -> u64 {
    (volume[2] as f32 / 100.).to_bits() as u64
}

/// What WebGL2 lets a uniform buffer hold on every device.
pub const BUFFER: usize = 16384;

impl Clip {
    /// Rows for light.glsl, in render metres: `clamp(vec4(P.xz, -P.xz) * r[0]
    /// + r[1], 0, 1)` is 1 inside each bound and 0 past its margin.
    pub fn rows(&self, layer: i32) -> Rows {
        let mut rows = [0., 0., 0., 0., 0., 0., 0., 0., self.floor as f32 / 100., layer as f32, 0., 0.];
        for side in 0..4 {
            let (margin, fade) = if self.open[side] { (0., SPILL as f32 / 100.) } else { (WALL.0 as f32 / 100., WALL.1 as f32 / 100.) };
            let at = self.bounds[side] as f32 / 100.;
            // Render z is -y, so the low z bound is y1: x0, y1, x1, y0.
            let k = (4 - side) % 4;
            rows[k] = 1. / fade;
            rows[k + 4] = 1. + (if side < 2 { -at } else { at } + margin) / fade;
        }
        rows
    }

    /// Whether light `l` shines on anything in the volume `v`, in this box or
    /// where it fades past it. No light goes up from a lamp.
    pub fn reaches(&self, l: &Light, v: &[i32; 6]) -> bool {
        let mut v = *v;
        for side in 0..4 {
            let margin = if self.open[side] { SPILL } else { WALL.0 + WALL.1 };
            let at = self.bounds[side];
            if side < 2 {
                v[side] = v[side].max(at - margin);
            } else {
                v[side + 1] = v[side + 1].min(at + margin);
            }
        }
        v[2] = v[2].max(self.floor - WALL.0);
        v[5] = v[5].min(l.at[2]);
        (0..3).all(|k| v[k] < v[k + 3]) && distance2(l.at, &v) < (l.radius as i64).pow(2)
    }
}

/// An unpacked level in arrays that hold up to `H` hosts, `L` lights and `B`
/// clip boxes per light. Zeroed, it is empty: a light of zeros reaches no host.
#[derive(Clone, Debug, PartialEq)]
pub struct Level<const H: usize, const L: usize, const B: usize> {
    pub host: [Host; H],
    hosts: usize,
    pub lights: [Light; L],
    count: usize,
    /// The first lights are mesh targets; those that never break follow them.
    breakable: usize,
    pub buffer: Buffer<H, L, B>,
}

/// The 16-bit word at `at`. Kept out of line: the unpacker calls it a lot.
#[inline(never)]
fn cm(data: &[u8], at: usize) -> i32 {
    i16::from_le_bytes([data[at], data[at + 1]]) as i32
}

/// The hosts of a mask and those they open onto.
#[inline(never)]
fn step(doorways: &[u8], mask: u64) -> u64 {
    let mut out = mask;
    for d in doorways.chunks_exact(2) {
        out |= (mask >> d[0] & 1) << d[1] | (mask >> d[1] & 1) << d[0];
    }
    out
}

impl<const H: usize, const L: usize, const B: usize> Level<H, L, B> {
    pub const EMPTY: Self = Level {
        host: [Host { volume: [0; 6], level: 0 }; H],
        hosts: 0,
        lights: [Light { at: [0; 3], colour: [0; 3], intensity: 0, radius: 0, shadow: false, flicker: false, host: 0, cover: 0 }; L],
        count: 0,
        breakable: 0,
        buffer: Buffer { lamps: [Row { at: [0.; 4], colour: [0.; 4], clips: [[0.; 12]; B] }; L], lists: [[0; 2]; H] },
    };

    pub fn hosts(&self) -> &[Host] {
        &self.host[..self.hosts]
    }

    /// The lights that no shot can break.
    pub fn fixed(&self) -> &[Light] {
        &self.lights[self.breakable..self.count]
    }

    /// Replace this level with the packed one in `data`. The build has checked
    /// that it fits, so a bad stream may trap but is never shipped.
    pub fn unpack(&mut self, data: &[u8]) {
        *self = Self::EMPTY;
        let count = |i: usize| data[i] as usize;
        let (hosts, lights, boxes) = (count(1), count(2), count(5));
        (self.hosts, self.count, self.breakable) = (hosts, lights, count(3));
        // Where each run starts. The page has the floors as constants.
        let volumes = HEADER + 2 * count(6);
        let levels = volumes + 12 * hosts;
        let doorways = levels + hosts;
        let colours = doorways + 2 * count(7);
        let places = colours + 6 * count(4);
        let radii = places + 6 * lights;
        let bytes = radii + 4 * lights;
        let bounds = bytes + 3 * lights;
        let doorways = &data[doorways..colours];
        for (h, host) in self.host.iter_mut().enumerate().take(hosts) {
            for (k, v) in host.volume.iter_mut().enumerate() {
                *v = cm(data, volumes + 12 * h + 2 * k);
            }
            host.level = data[levels + h];
            self.buffer.lists[h][1] = floor(&host.volume);
        }
        // The clip box to read next, and the shadow maps given out.
        let mut next = 0;
        let mut maps = 0;
        for (i, (l, row)) in self.lights.iter_mut().zip(&mut self.buffer.lamps).enumerate().take(lights) {
            for k in 0..3 {
                l.at[k] = cm(data, places + 6 * i + 2 * k);
                l.colour[k] = cm(data, colours + 6 * count(bytes + i) + 2 * k) as u16;
            }
            l.radius = cm(data, radii + 2 * i) as u16;
            l.intensity = cm(data, radii + 2 * (lights + i)) as u16;
            l.host = data[bytes + lights + i];
            let flags = data[bytes + 2 * lights + i];
            l.shadow = flags & SHADOW != 0;
            l.flicker = flags & FLICKER != 0;
            // It reaches its own host, which holds it, and those that opens onto
            // within its radius.
            let open = step(doorways, 1 << l.host);
            for (h, host) in self.host.iter().enumerate().take(hosts) {
                if open >> h & 1 != 0 && distance2(l.at, &host.volume) < (l.radius as i64).pow(2) {
                    l.cover |= 1 << h;
                }
            }
            let [x, y, z] = l.at.map(|v| v as f32 / 100.);
            row.at = [x, z, -y, l.radius as f32 / 100.];
            row.colour[..3].copy_from_slice(&l.tint());
            // Each light that casts shadows has a map of its own.
            let layer = if l.shadow { maps } else { -1 };
            maps += l.shadow as i32;
            for first in 0.. {
                let flags = data[bounds + 10 * boxes + next];
                let clip = Clip {
                    bounds: [0, 1, 2, 3].map(|side| cm(data, bounds + 8 * next + 2 * side)),
                    floor: cm(data, bounds + 8 * boxes + 2 * next),
                    open: [0, 1, 2, 3].map(|side| flags >> side & 1 != 0),
                };
                next += 1;
                // The light's next box, if any, takes over from here on.
                row.clips[first..].fill(clip.rows(layer));
                for (host, list) in self.host.iter().zip(&mut self.buffer.lists).take(hosts) {
                    list[0] |= (clip.reaches(l, &host.volume) as u64) << i;
                }
                if flags & LAST != 0 {
                    break;
                }
            }
        }
    }
}
