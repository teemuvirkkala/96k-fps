//! The level's structural records as the page carries them (#333). The host
//! packs them in rooms.rs and unpacks them again with this file to check them;
//! Wasm unpacks one at a time whenever it builds the world. Only `core` is used.
//!
//! A `Part` takes 28 bytes, and most of them repeat. So what a record looks
//! like is stored once in a table, and the rest as numbers of one to three bytes:
//!
//! - looks, 7 × u8 each: kind, turn, side, bottom and top layers, flags, and 1
//!   if the record has a target
//! - the stream, for each record: its look × 2, plus 1 if `arg` follows, in one
//!   byte; `at` less the `at` of the record before; `size`; `arg`; target u8
//!
//! Records follow each other through a room, so a step is shorter than a place
//! and repeats when a room does. Most numbers are multiples of 5 cm, so a number
//! `v` is stored as `v / 5 * 2` or else as `v * 2 + 1`, then zigzag coded and
//! written 7 bits at a time, the low bits first. The high bit of a byte says
//! that more follow.
#![allow(dead_code)]
use super::structure::Part;

pub type PartLook = [u8; 7];
/// A record's first byte has 7 bits for its look.
pub const MAX_LOOKS: usize = 128;

/// Unpacks the records in order. A clone goes on from the same record.
#[derive(Clone)]
pub struct Reader<'a> {
    looks: &'a [PartLook],
    stream: &'a [u8],
    next: usize,
    /// The place of the record before.
    at: [i16; 3],
}

impl<'a> Reader<'a> {
    pub const fn new(looks: &'a [PartLook], stream: &'a [u8]) -> Self {
        Reader { looks, stream, next: 0, at: [0; 3] }
    }

    fn byte(&mut self) -> u8 {
        self.next += 1;
        self.stream[self.next - 1]
    }

    // Kept out of line: a record calls it up to ten times.
    #[inline(never)]
    fn number(&mut self) -> i16 {
        let (mut z, mut shift) = (0, 0);
        loop {
            let b = self.byte() as i32;
            z |= (b & 127) << shift;
            shift += 7;
            if b < 128 {
                break;
            }
        }
        let w = z >> 1 ^ -(z & 1);
        (if w & 1 == 0 { (w >> 1) * 5 } else { w >> 1 }) as i16
    }
}

impl Iterator for Reader<'_> {
    type Item = Part;

    fn next(&mut self) -> Option<Part> {
        if self.next == self.stream.len() {
            return None;
        }
        let first = self.byte();
        let [kind, turn, side, bottom, top, flags, target] = self.looks[first as usize >> 1];
        for k in 0..3 {
            // A step across the whole range wraps around to the right place.
            self.at[k] = self.at[k].wrapping_add(self.number());
        }
        let mut p = Part { kind, turn, at: self.at, size: [0; 3], arg: [0; 4], mat: [side as i8, bottom as i8, top as i8], flags, target: -1 };
        for v in &mut p.size {
            *v = self.number();
        }
        if first & 1 != 0 {
            for v in &mut p.arg {
                *v = self.number();
            }
        }
        if target != 0 {
            p.target = self.byte() as i8;
        }
        Some(p)
    }
}
