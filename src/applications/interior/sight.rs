//! What of the outside can be seen through the window: which rocks and tufts, and how much of the grids
//! that the ground and the sea are drawn on. The page asks before each frame, and nothing is found again while the view
//! stays the same. Whatever is left out would not have changed the picture. Places are in render axes: Y up, -Z out to sea.
use super::layout::*;
use super::math::*;
use super::scene::{PANES, WINDOW};
use super::shore::{Shore, LISTS, STONES, TUFTS};

/// How high all waves together reach (outside.rs), up and down, and how far they carry a point sideways.
const SWELL: f32 = 2.5;
const CARRY: f32 = SEA_SHARP * SWELL;
/// Room for what the graphics card rounds: metres, and shares of half the screen.
const SLACK: f32 = 0.1;
const EDGE: f32 = 0.005;
/// The cells of the grid along a row and outwards, and the rows of a part of a strip.
const CELLS: [usize; 2] = [GRID_ACROSS - 1, GRID_OUT - 1];
const BAND: usize = 20;
const BANDS: usize = CELLS[1].div_ceil(BAND);

/// Some cells of a grid that lie together: their corners, how low and high they are, and how far around those they reach.
#[derive(Clone, Copy)]
struct Part {
    corners: [[f32; 2]; 4],
    low: f32,
    high: f32,
    reach: f32,
}
type Grid = [[Part; BANDS]; GRID_STRIPS];

/// A side of what is in view: how far inside of it a point is, from its X, Y and Z.
type Side = [f32; 4];

pub(super) struct Sight {
    /// The rocks and tufts to draw, list after list as shore.rs has them.
    pub(super) shown: [[f32; 8]; STONES + TUFTS],
    /// How many each list has. Then for each strip of the ground, and of the sea, its first index and how many.
    pub(super) counts: [f32; LISTS + 2 + 4 * GRID_STRIPS],
    /// The ground, then the sea.
    grids: [Grid; 2],
    /// The view that all this is for, and the share of the grass.
    view: [f32; FRAME_VIEW_LEN + 1],
}

/// A row of a grid's points is this far from its middle.
fn away(row: usize, first: f32, grow: f32) -> f32 {
    (0..row).fold(first, |r, _| r * grow)
}
/// Point `i` of a row, as `ring` of outside.vert has it: X and Z.
fn ring(i: usize, r: f32) -> [f32; 2] {
    let turn = (i as f32 / CELLS[0] as f32 - 0.5) * GRID_TURN;
    [sn(turn) * r, -cs(turn) * r - GRID_BACK]
}
/// The first cell of a strip, and how many are beside each other in it.
fn strip(i: usize) -> [usize; 2] {
    [i * GRID_STRIP, (CELLS[0] - i * GRID_STRIP).min(GRID_STRIP)]
}

/// The sides of the part of the picture that the window takes up, or None where it takes up none.
fn sides(v: &[f32]) -> Option<[Side; 4]> {
    let row = |i: usize| [v[i], v[4 + i], v[8 + i], v[12 + i]];
    let (rows, w) = ([row(0), row(1)], row(3));
    let [low, high] = WINDOW;
    let mut out = [[0.; 4]; 4];
    for (axis, row) in rows.iter().enumerate() {
        let (mut from, mut to, mut behind) = (1f32, -1f32, false);
        // How many corners are past the screen's edge on either side.
        let mut past = [0; 2];
        for i in 0..4 {
            let p = [if i & 1 == 0 { low[0] } else { high[0] }, if i & 2 == 0 { low[2] } else { high[2] }, -PANES[0], 1.];
            let at = |r: &Side| (0..4).map(|k| r[k] * p[k]).sum::<f32>();
            let (x, w) = (at(row), at(&w));
            past[0] += (x < -w) as usize;
            past[1] += (x > w) as usize;
            behind |= w < 0.01;
            from = mn(from, x / w);
            to = mx(to, x / w);
        }
        if past.contains(&4) {
            return None;
        }
        // With a corner behind the eye, the window may reach any edge.
        let [from, to] = if behind { [-1., 1.] } else { [mx(from - EDGE, -1.), mn(to + EDGE, 1.)] };
        for (k, (edge, sign)) in [(from, 1.), (to, -1.)].into_iter().enumerate() {
            let side: Side = core::array::from_fn(|i| sign * (row[i] - edge * w[i]));
            let long = sqr(side[..3].iter().map(|x| x * x).sum());
            out[2 * axis + k] = side.map(|x| x / long);
        }
    }
    Some(out)
}

/// Whether some of a ball may be in view.
fn sees(sides: &[Side; 4], [x, y, z]: [f32; 3], r: f32) -> bool {
    sides.iter().all(|s| s[0] * x + s[1] * y + s[2] * z + s[3] > -r)
}

impl Part {
    const NEW: Part = Part { corners: [[0.; 2]; 4], low: 0., high: 0., reach: 0. };

    fn seen(&self, sides: &[Side; 4]) -> bool {
        sides.iter().all(|s| {
            let far = self.corners.iter().fold(-1e9, |far, [x, z]| mx(far, s[0] * x + s[2] * z));
            far + mx(s[1] * self.low, s[1] * self.high) + s[3] > -self.reach
        })
    }
}

impl Sight {
    pub(super) const NEW: Sight = Sight {
        shown: [[0.; 8]; STONES + TUFTS],
        counts: [0.; LISTS + 2 + 4 * GRID_STRIPS],
        grids: [[[Part::NEW; BANDS]; GRID_STRIPS]; 2],
        view: [0.; FRAME_VIEW_LEN + 1],
    };

    /// Measure the grids, and show all there is.
    pub(super) fn build(&mut self, shore: &Shore) {
        let bases = [(LAND_FIRST, LAND_GROW), (SEA_FIRST, SEA_GROW)];
        for (which, (grid, (first, grow))) in self.grids.iter_mut().zip(bases).enumerate() {
            for (i, parts) in grid.iter_mut().enumerate() {
                let [from, wide] = strip(i);
                for (j, part) in parts.iter_mut().enumerate() {
                    let rows = [j * BAND, ((j + 1) * BAND).min(CELLS[1])];
                    let [near, far] = rows.map(|row| away(row, first, grow));
                    let [a, b] = [near, far].map(|r| [ring(from, r), ring(from + wide, r)]);
                    part.corners = [a[0], a[1], b[0], b[1]];
                    // Between its corners the outer edge is round.
                    part.reach = SLACK + far * (1. - cs(0.5 * wide as f32 / CELLS[0] as f32 * GRID_TURN));
                    [part.low, part.high] = [SEA_LEVEL - SWELL, SEA_LEVEL + SWELL];
                    if which == 1 {
                        part.reach += CARRY;
                        continue;
                    }
                    [part.low, part.high] = [1e9, -1e9];
                    let mut r = near;
                    for _ in rows[0]..=rows[1] {
                        for col in from..=from + wide {
                            let [x, z] = ring(col, r);
                            let high = shore.high(x, -z);
                            part.low = mn(part.low, high);
                            part.high = mx(part.high, high);
                        }
                        r *= grow;
                    }
                }
            }
        }
        self.view = [0.; FRAME_VIEW_LEN + 1];
        self.pick(shore, None, 1.);
    }

    /// Whether the window is in the picture of `view`, with or without a curtain before it.
    pub(super) fn faces(view: &[f32]) -> bool {
        sides(view).is_some()
    }

    /// Whether the outside is in the picture of `view` at all (bit 0), and whether other parts of it are than when this was last asked (bit 1).
    /// `lush` is the share of the grass to draw.
    pub(super) fn look(&mut self, shore: &Shore, view: &[f32], lush: f32) -> usize {
        let Some(sides) = sides(view) else { return 0 };
        if self.view[..FRAME_VIEW_LEN] == *view && self.view[FRAME_VIEW_LEN] == lush {
            return 1;
        }
        self.view[..FRAME_VIEW_LEN].copy_from_slice(view);
        self.view[FRAME_VIEW_LEN] = lush;
        self.pick(shore, Some(&sides), lush);
        3
    }

    /// List what is in view, or everything.
    fn pick(&mut self, shore: &Shore, sides: Option<&[Side; 4]>, lush: f32) {
        // The sea is never lower than this, and nothing shows through it.
        const DEEP: f32 = SEA_LEVEL - SWELL - SLACK;
        let (mut n, mut stone, mut tuft) = (0, 0, 0);
        for list in 0..LISTS + 2 {
            let (from, all) = (n, shore.counts[list] as usize);
            let (rows, most) = if list < LISTS { (&shore.stones[stone..stone + all], all) } else { (&shore.tufts[tuft..tuft + all], (all as f32 * lush + 0.5) as usize) };
            for (i, row) in rows[..most].iter().enumerate() {
                if list < LISTS && sides.is_some() && shore.hidden[stone + i] {
                    continue;
                }
                let p = [row[0], row[1], row[2]];
                // How far a rock's shape goes, and how far a blade can bend (blade in outside.vert).
                let r = if list < LISTS { row[3] * shore.rim } else { 0.35 + 2.2 * row[6] };
                if sides.is_none_or(|sides| p[1] + r > DEEP && sees(sides, p, r + SLACK)) {
                    self.shown[n] = *row;
                    n += 1;
                }
            }
            self.counts[list] = (n - from) as f32;
            if list < LISTS {
                stone += all;
            } else {
                tuft += all;
            }
        }
        for (which, grid) in self.grids.iter().enumerate() {
            for (i, parts) in grid.iter().enumerate() {
                let seen = |part: &Part| sides.is_none_or(|sides| (which == 1 || part.high > DEEP) && part.seen(sides));
                let [first, end] = match parts.iter().position(seen) {
                    Some(first) => [first * BAND, ((parts.iter().rposition(seen).unwrap_or(first) + 1) * BAND).min(CELLS[1])],
                    None => [0; 2],
                };
                let [from, wide] = strip(i);
                let at = LISTS + 2 + 2 * (which * GRID_STRIPS + i);
                self.counts[at] = (6 * (from * CELLS[1] + first * wide)) as f32;
                self.counts[at + 1] = (6 * (end - first) * wide) as f32;
            }
        }
    }
}
