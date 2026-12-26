//! The lock of the airlock's outer door (src/applications/game/airlock.rs): a net of nodes to take
//! one by one, from the port to the core. Taking one takes time and may set off a
//! trace, which then comes back from the core. If it reaches the port first, the
//! player is thrown out and the next try has another net. The page only draws
//! `rows` (src/applications/game/hack.js).
//!
//! It runs in ticks and draws its numbers from the try and the move, so the same
//! moves at the same times always end the same way.
use crate::*;

const COLS: usize = HACK_COLS;
const N: usize = COLS * HACK_ROWS;
/// Where the player starts, and what they are after.
const PORT: usize = COLS * (HACK_ROWS / 2);
const CORE: usize = PORT + COLS - 1;
/// Of a node, how hard it is: 0 for the port, else 1 to 4.
const RATING: usize = 0;
/// How far it is taken and how far the trace has it, from 0 to 1.
const TAKEN: usize = 1;
const TRACED: usize = 2;
/// HACK_* bits: the links to the right and down, and whether it is held.
const BITS: usize = 3;
/// Seconds the trace takes through a node, and the share of its speed through
/// one that the player holds with a second action.
const TRACE: f32 = 1.5;
const SLOWED: f32 = 0.3;
/// Ticks before the next try after the trace.
const THROWN_OUT: u32 = 2 * clock::TICKS as u32;

pub(super) struct Hack {
    /// Per node [rating, taken, traced, bits], then [open, cursor, chance that
    /// acting there sets off the trace or -1 where it does nothing, traced]
    /// (PTR_HACK).
    pub(super) rows: [[f32; 4]; N + 1],
    pub(super) open: bool,
    pub(super) solved: bool,
    traced: bool,
    cursor: usize,
    /// The node being worked on, and whether to hold it rather than take it.
    /// The port is never worked on, so it stands for none.
    busy: Option<(usize, bool)>,
    work: f32,
    tries: i32,
    moves: i32,
    wait: u32,
}

impl Hack {
    pub(super) const NEW: Hack = Hack {
        rows: [[0.; 4]; N + 1], open: false, solved: false, traced: false, cursor: 0, busy: None, work: 0., tries: 0, moves: 0, wait: 0,
    };

    fn linked(&self, a: usize, b: usize) -> bool {
        let (a, b) = if a < b { (a, b) } else { (b, a) };
        let bits = self.rows[a][BITS] as usize;
        b == a + 1 && bits & HACK_RIGHT != 0 && b % COLS != 0 || b == a + COLS && bits & HACK_DOWN != 0
    }

    /// Whether a node next to `i` is full in `field`.
    fn beside(&self, i: usize, field: usize) -> bool {
        (0..N).any(|j| self.linked(i, j) && self.rows[j][field] >= 1.)
    }

    /// A net for this try, in which every node can be reached.
    fn deal(&mut self) {
        for draw in 0.. {
            let roll = |i: usize, k: i32| rnd(i as i32, draw * 8 + k, 700 + self.tries as u32);
            for i in 0..N {
                let rating = if i == PORT { 0. } else if i == CORE { 3. } else { 1. + flo(4. * roll(i, 0)) };
                let right = i % COLS < COLS - 1 && roll(i, 1) < 0.7;
                let down = i < N - COLS && roll(i, 2) < 0.6;
                self.rows[i] = [rating, 0., 0., (right as usize * HACK_RIGHT + down as usize * HACK_DOWN) as f32];
            }
            // Let the port spread through it, for a test of the links alone.
            self.rows[PORT][TAKEN] = 1.;
            for _ in 0..N {
                for i in 0..N {
                    if self.beside(i, TAKEN) {
                        self.rows[i][TAKEN] = 1.;
                    }
                }
            }
            if self.rows[..N].iter().all(|r| r[TAKEN] == 1.) {
                break;
            }
        }
        for (i, r) in self.rows[..N].iter_mut().enumerate() {
            r[TAKEN] = (i == PORT) as u8 as f32;
            r[TRACED] = 0.;
        }
    }

    /// Leave. The next try starts over.
    fn close(&mut self) {
        self.open = false;
        self.tries += 1;
    }

    /// The chance that acting on `i` sets off the trace, if it does anything.
    fn chance(&self, i: usize) -> Option<f32> {
        let r = &self.rows[i];
        if self.busy.is_some() || i == PORT {
            None
        } else if r[TAKEN] >= 1. {
            (r[BITS] as usize & HACK_HELD == 0).then_some(0.1)
        } else {
            self.beside(i, TAKEN).then_some(0.12 * r[RATING])
        }
    }

    /// Open the lock, or act on the node under the cursor.
    pub(super) fn act(&mut self) -> usize {
        if !self.open {
            if self.wait == 0 && !self.solved {
                self.deal();
                (self.open, self.traced, self.busy, self.moves, self.cursor) = (true, false, None, 0, PORT);
            }
            return 0;
        }
        let i = self.cursor;
        if i == PORT {
            // Out again, but not by the press that follows the one that opened it.
            self.close();
        } else if let Some(chance) = self.chance(i) {
            self.busy = Some((i, self.rows[i][TAKEN] >= 1.));
            self.work = 0.;
            self.moves += 1;
            if !self.traced && rnd(self.moves, self.tries, 800) < chance {
                self.traced = true;
                self.rows[CORE][TRACED] = 1.;
                return HACK_TRACED;
            }
        }
        0
    }

    /// Put the cursor on a node.
    pub(super) fn point(&mut self, i: usize) {
        self.cursor = i.min(N - 1);
    }

    /// Move the cursor by the directions in `bits`, as `walk` has them.
    pub(super) fn steer(&mut self, bits: u32) {
        let (x, y) = (self.cursor % COLS, self.cursor / COLS);
        let step = |v: usize, n: usize, more: u32, less: u32| (v + (bits >> more & 1) as usize).saturating_sub((bits >> less & 1) as usize).min(n - 1);
        self.cursor = step(y, HACK_ROWS, 3, 2) * COLS + step(x, COLS, 0, 1);
    }

    /// One tick. Returns HACK_* events.
    pub(super) fn tick(&mut self) -> usize {
        self.wait = self.wait.saturating_sub(1);
        if !self.open {
            return 0;
        }
        let mut event = 0;
        if let Some((i, hold)) = self.busy {
            let r = &mut self.rows[i];
            self.work += DT / if hold { 0.8 } else { 0.5 + 0.3 * r[RATING] };
            if !hold {
                r[TAKEN] = mn(self.work, 1.);
            }
            if self.work >= 1. {
                self.busy = None;
                event = HACK_TOOK;
                if hold {
                    r[BITS] += HACK_HELD as f32;
                }
                if i == CORE {
                    self.solved = true;
                    self.close();
                    return HACK_SOLVED;
                }
            }
        }
        if self.traced {
            for i in 0..N {
                if self.rows[i][TRACED] < 1. && self.beside(i, TRACED) {
                    let held = self.rows[i][BITS] as usize & HACK_HELD != 0;
                    self.rows[i][TRACED] = mn(1., self.rows[i][TRACED] + DT / TRACE * if held { SLOWED } else { 1. });
                }
            }
            if self.rows[PORT][TRACED] >= 1. {
                self.close();
                self.wait = THROWN_OUT;
                return HACK_FAILED;
            }
        }
        event
    }

    /// Whether the player can start a try now.
    pub(super) fn ready(&self) -> bool {
        !self.open && !self.solved && self.wait == 0
    }

    /// What the page draws of the whole net.
    pub(super) fn draw(&mut self) {
        self.rows[N] = [self.open as u8 as f32, self.cursor as f32, self.chance(self.cursor).unwrap_or(-1.), self.traced as u8 as f32];
    }
}

#[cfg(test)]
#[path = "tests/hack.rs"]
mod tests;
