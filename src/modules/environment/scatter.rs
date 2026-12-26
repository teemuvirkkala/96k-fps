//! Seeded decoration (#212, ADR-0092): one run in place of the records of a
//! theme's `scatter`. The host includes this file to place the copies and check
//! them, and Wasm expands the same run at load, so both make the same records.
//! Only `core` and whole numbers are used (ADR-0004).
#![allow(dead_code)]
use super::structure::{rotate, Part};

/// Seeded draws: one stream per host.
#[derive(Clone, Copy)]
pub struct Stream(pub u32);

impl Stream {
    pub fn new(seed: u16) -> Stream {
        Stream((seed as u32).wrapping_mul(0x9e37_79b9) ^ 0x5eed)
    }

    /// An offset within ±`spread` in steps of 10, in the host's frame.
    pub fn offset(&mut self, spread: [i16; 3]) -> [i32; 3] {
        spread.map(|s| {
            self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let steps = s as u32 / 10;
            ((self.0 >> 8) % (2 * steps + 1)) as i32 * 10 - s as i32
        })
    }
}

/// Draws of one run that `Run::skip` can mark.
pub const MAX_DRAWS: usize = 64;

/// The next `len` records, copied once per draw and each time moved by an
/// offset of its own. Records that stand where they are written are a run with
/// one draw and no spread.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Run {
    /// The stream before the first draw.
    pub state: u32,
    /// Draws without a copy, one bit each: the host found no room for them.
    pub skip: u64,
    pub spread: [i16; 3],
    pub len: u16,
    pub draws: u8,
    /// Quarter turns of the host's frame.
    pub turn: u8,
}

impl Run {
    pub const fn plain(len: u16) -> Run {
        Run { state: 0, skip: 0, spread: [0; 3], len, draws: 1, turn: 0 }
    }

    /// The offset of each copy in world axes, in order.
    pub fn offsets(self) -> impl Iterator<Item = [i32; 3]> {
        let mut stream = Stream(self.state);
        (0..self.draws).filter_map(move |k| {
            let [x, y, z] = stream.offset(self.spread);
            let [x, y] = rotate([x, y], self.turn);
            (self.skip >> k & 1 == 0).then_some([x, y, z])
        })
    }
}

/// `replay` for records in memory.
pub fn expand(parts: &[Part], runs: &[Run], emit: impl FnMut(&Part)) {
    replay(parts.iter().copied(), runs, emit);
}

/// Pass every record to `emit`, copies included. `runs` cover all of `parts`,
/// or are empty when there is nothing to copy: a page without scatter then
/// keeps only the plain loop. Each copy of a run reads its records again from a
/// clone, and the last one leaves off where the next run starts, so every run
/// needs a copy (`pack` in src/maps.rs makes no other).
pub fn replay(mut parts: impl Iterator<Item = Part> + Clone, runs: &[Run], mut emit: impl FnMut(&Part)) {
    if runs.is_empty() {
        return parts.for_each(|p| emit(&p));
    }
    for r in runs {
        let start = parts.clone();
        for d in r.offsets() {
            parts = start.clone();
            for p in parts.by_ref().take(r.len as usize) {
                emit(&moved(&p, d));
            }
        }
    }
}

/// The record moved by `d` centimetres.
pub fn moved(p: &Part, d: [i32; 3]) -> Part {
    Part { at: [0, 1, 2].map(|k| p.at[k].wrapping_add(d[k] as i16)), ..*p }
}
