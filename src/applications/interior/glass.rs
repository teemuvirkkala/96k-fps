//! The rain on the window's outer pane. Each drop that hits it sticks, as water does on glass, and grows with every one that lands on it. Once it is
//! too heavy it runs down in fits and starts, takes along what is in its way and leaves small beads behind. The page
//! draws each as a lens (outside.frag). Only the picture depends on them.
use super::clock::DT;
use super::layout::*;
use super::math::*;
use super::scene::{ROOM, WINDOW};

/// The glass between the frames of the right outer sash, in metres. The left one is its mirror image.
const SASH: [[f32; 2]; 2] = [[0.056, 0.894], [WINDOW[0][2] + 0.116, WINDOW[1][2] - 0.106]];
/// Drops that land in a second while it rains as hard as it does.
const RATE: f32 = 360.;
/// The radius of the smallest and the largest that land, and how small one is gone.
const LAND: [f32; 2] = [0.0009, 0.0046];
const GONE: f32 = 0.0003;
/// The radius at which gravity tears a drop off, about: clean glass holds more in one place than in another. A running one stops once it has
/// shrunk to that part of it.
const STICK: f32 = 0.0042;
const STOP: f32 = 0.72;
/// How fast one of that radius runs, in metres a second.
const RUN: f32 = 0.13;
/// How much a radius shrinks in a second once the rain is over.
const DRY: f32 = 0.00004;
/// The most that run at the same time.
const RUNNING: usize = 160;

/// The drops are found by cells, so many to a metre, across both sashes and up.
const CELLS: f32 = 125.;
const ACROSS: usize = 226;
const UP: usize = 200;
/// The widest drop that is looked for in the cells around.
const WIDEST: f32 = 1. / CELLS;
const NONE: u16 = u16::MAX;

#[derive(Clone, Copy)]
struct Drop {
    x: f32,
    z: f32,
    /// Half as wide as it is on the glass, or 0 for a free place in the list, and how fast it runs down.
    r: f32,
    v: f32,
    /// How far until it leaves the next bead behind.
    until: f32,
    /// The next one in its cell, or in the list of free places.
    next: u16,
}

pub(super) struct Glass {
    drops: [Drop; GLASS_DROPS],
    cells: [u16; ACROSS * UP],
    free: u16,
    running: [u16; RUNNING],
    runs: usize,
    seed: u32,
    /// The part of a drop that is still to land.
    due: f32,
    /// Each drop as the page draws it: its middle to the right and up, its radius, and its speed.
    pub(super) shown: [[f32; 4]; GLASS_DROPS],
}

/// The radius of what two drops become.
fn joined(a: f32, b: f32) -> f32 {
    let (cube, mut r) = (a * a * a + b * b * b, mx(a, b));
    for _ in 0..4 {
        r -= (r * r * r - cube) / (3. * r * r);
    }
    r
}

fn cell(x: f32, z: f32) -> [usize; 2] {
    [mx((x + 0.9) * CELLS, 0.) as usize, mx((z - WINDOW[0][2]) * CELLS, 0.) as usize]
}
fn at([i, j]: [usize; 2]) -> usize {
    j.min(UP - 1) * ACROSS + i.min(ACROSS - 1)
}

/// How large a drop the glass holds at a place.
fn holds(x: f32, z: f32) -> f32 {
    STICK * (0.75 + 0.45 * rnd(flo(x * 90.) as i32, flo(z * 90.) as i32, 5))
}

impl Glass {
    // Zeros, which keep the static state out of the file.
    pub(super) const NEW: Glass = Glass {
        drops: [Drop { x: 0., z: 0., r: 0., v: 0., until: 0., next: 0 }; GLASS_DROPS],
        cells: [0; ACROSS * UP],
        free: 0,
        running: [0; RUNNING],
        runs: 0,
        seed: 0,
        due: 0.,
        shown: [[0.; 4]; GLASS_DROPS],
    };

    /// Wipe it, which it needs before the first drop.
    pub(super) fn wipe(&mut self) {
        self.cells.fill(NONE);
        for (i, d) in self.drops.iter_mut().enumerate() {
            (d.r, d.next) = (0., if i + 1 < GLASS_DROPS { i as u16 + 1 } else { NONE });
        }
        (self.free, self.runs, self.seed, self.due) = (0, 0, 0, 0.);
    }

    /// The next random number from `a` to `b`.
    fn from(&mut self, a: f32, b: f32) -> f32 {
        self.seed = self.seed.wrapping_add(0x9e37_79b9);
        lerp(a, b, (hash(self.seed) >> 8) as f32 / 16_777_216.)
    }

    fn put(&mut self, x: f32, z: f32, r: f32) {
        let i = self.free;
        if i != NONE {
            self.free = self.drops[i as usize].next;
            self.drops[i as usize] = Drop { x, z, r, v: 0., until: 0., next: NONE };
            self.enter(i);
        }
    }

    fn enter(&mut self, i: u16) {
        let d = &mut self.drops[i as usize];
        let c = &mut self.cells[at(cell(d.x, d.z))];
        d.next = core::mem::replace(c, i);
    }

    /// Take a drop out of its cell.
    fn leave(&mut self, i: u16) {
        let d = self.drops[i as usize];
        let c = at(cell(d.x, d.z));
        if self.cells[c] == i {
            self.cells[c] = d.next;
            return;
        }
        let mut before = self.cells[c];
        while self.drops[before as usize].next != i {
            before = self.drops[before as usize].next;
        }
        self.drops[before as usize].next = d.next;
    }

    /// It is gone, and its place is free. Only for one that has left its cell.
    fn clear(&mut self, i: u16) {
        (self.drops[i as usize].r, self.drops[i as usize].v, self.drops[i as usize].next) = (0., 0., self.free);
        self.free = i;
    }

    /// A drop for which `is` holds, among those that can touch one at (x, z).
    fn find(&self, x: f32, z: f32, is: impl Fn(&Drop) -> bool) -> Option<u16> {
        let [i, j] = cell(x, z);
        for (i, j) in (0..9).map(|k| ((i + k % 3).saturating_sub(1), (j + k / 3).saturating_sub(1))) {
            if i >= ACROSS || j >= UP {
                continue;
            }
            let mut k = self.cells[at([i, j])];
            while k != NONE {
                if is(&self.drops[k as usize]) {
                    return Some(k);
                }
                k = self.drops[k as usize].next;
            }
        }
        None
    }

    /// Set one off that has grown too heavy.
    fn weigh(&mut self, i: u16) {
        let d = &mut self.drops[i as usize];
        if d.v == 0. && d.r > holds(d.x, d.z) && self.runs < RUNNING {
            (d.v, d.until) = (0.004, 0.006);
            self.running[self.runs] = i;
            self.runs += 1;
        }
    }

    /// One falls onto the glass, or into a drop that is there already.
    fn land(&mut self) {
        let [[x0, x1], [z0, z1]] = SASH;
        let side = if self.from(-1., 1.) < 0. { -1. } else { 1. };
        let (x, z, u) = (side * self.from(x0 + 0.002, x1 - 0.002), self.from(z0, z1 - 0.002), self.from(0., 1.));
        let r = lerp(LAND[0], LAND[1], u * u);
        let Some(i) = self.find(x, z, |d| (d.x - x) * (d.x - x) + (d.z - z) * (d.z - z) < 0.75 * (d.r + r) * (d.r + r)) else {
            return self.put(x, z, r);
        };
        self.leave(i);
        let d = &mut self.drops[i as usize];
        let share = r * r * r / (d.r * d.r * d.r + r * r * r);
        (d.x, d.z, d.r) = (lerp(d.x, x, share), lerp(d.z, z, share), joined(d.r, r));
        self.enter(i);
        self.weigh(i);
    }

    /// Drop `i` runs down for a tick. Returns whether it goes on.
    fn run(&mut self, i: u16) -> bool {
        self.leave(i);
        let Drop { mut x, mut z, mut r, mut v, mut until, .. } = self.drops[i as usize];
        // The glass holds on to it more here and less there, and sends it aside.
        let patch = |fine: f32, seed: u32| {
            let at = z * fine;
            let row = flo(at);
            let side = flo(x * 70.) as i32;
            lerp(rnd(side, row as i32, seed), rnd(side, row as i32 + 1, seed), smooth(at - row))
        };
        let (slack, aside) = (patch(45., 1), patch(110., 2) - 0.5);
        let size = r / STICK;
        v += (RUN * size * size * (0.15 + 1.7 * slack * slack) - v) * mn(7. * DT, 1.);
        let far = v * DT;
        z -= far;
        x += far * 0.7 * aside;
        until -= far;
        if until < 0. {
            let bead = mn(self.from(0.0004, 0.0011), 0.4 * r);
            let beside = self.from(-0.3, 0.3) * r;
            self.put(x + beside, z + r + bead, bead);
            r = joined(r, -bead);
            until = self.from(0.004, 0.022);
        }
        // The film of water that it leaves.
        r -= far * 0.0009;
        // What is below or beside it joins it.
        while let Some(j) = self.find(x, z, |d| {
            let (dx, dz, reach) = (d.x - x, d.z - z, 0.92 * (d.r + r));
            dz < 0.4 * r && dx * dx + dz * dz < reach * reach
        }) {
            self.leave(j);
            let other = self.drops[j as usize];
            x += (other.x - x) * other.r * other.r * other.r / (r * r * r + other.r * other.r * other.r);
            r = mn(joined(r, other.r), WIDEST);
            v = mx(v, other.v);
            self.clear(j);
        }
        let [[x0, x1], [z0, _]] = SASH;
        let side = if x < 0. { -1. } else { 1. };
        x = side * mx(x0 + r, mn(x1 - r, x * side));
        // The frame below takes it.
        if z < z0 || r < GONE {
            self.clear(i);
            return false;
        }
        let on = r > STOP * STICK;
        self.drops[i as usize] = Drop { x, z, r, v: if on { v } else { 0. }, until, next: NONE };
        self.enter(i);
        on
    }

    /// One tick of rain that falls as hard as `falls` says, from 0 to 1.
    pub(super) fn tick(&mut self, falls: f32) {
        self.due += RATE * falls * DT;
        while self.due >= 1. {
            self.due -= 1.;
            self.land();
        }
        let mut left = 0;
        for k in 0..self.runs {
            let i = self.running[k];
            // Another one may have taken it, and its place may be a new drop's by now.
            if self.drops[i as usize].v > 0. && self.run(i) {
                self.running[left] = i;
                left += 1;
            }
        }
        self.runs = left;
        if falls == 0. {
            for i in 0..GLASS_DROPS as u16 {
                let r = &mut self.drops[i as usize].r;
                if *r > 0. {
                    *r -= DRY * DT;
                    if *r < GONE {
                        self.leave(i);
                        self.clear(i);
                    }
                }
            }
        }
    }

    /// Write what to draw `part` of the way through a tick. Returns how many there are.
    pub(super) fn show(&mut self, part: f32) -> usize {
        let mut n = 0;
        for d in self.drops.iter().filter(|d| d.r > 0.) {
            self.shown[n] = [d.x, d.z + d.v * DT * (1. - part), d.r, d.v];
            n += 1;
        }
        n
    }
}

// The outer pane is outside the room, and no place in the list is taken for none.
const _: () = assert!(GLASS_Y > ROOM[1][1] && GLASS_DROPS < NONE as usize);
