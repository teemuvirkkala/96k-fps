//! The jigsaw puzzle on the table. Its picture is the view from the window by day, with a boat that is not there
//! (boat.rs) until the puzzle is whole. The lower left corner is laid already. The other pieces lie about, and the hand moves
//! them one at a time. page.js takes the picture, and interior.vert puts each piece where this has it.
use super::charts::vertex;
use super::geometry::Triangles;
use super::layout::*;
use super::math::*;
use super::scene::{along, unit, BLOCKS, TOP};

const ACROSS: usize = PUZZLE_ACROSS;
const UP: usize = PUZZLE_UP;
const SIZE: [f32; 2] = [PIECE_WIDE, PIECE_TALL];
/// How many pieces of each row are laid at first, from the lowest up, and how many lie about.
const LAID: [usize; UP] = [2, 1, 0, 0];
const LOOSE: usize = PIECES - LAID[0] - LAID[1] - LAID[2] - LAID[3];
/// How far a piece in its place is turned: the picture's upper edge is to the left of the window.
const UPRIGHT: f32 = 0.5 * PI;

/// How near to its place a piece falls into it when it is let go. A finger on a phone is no more exact.
const NEAR: f32 = 0.03;
/// How far beside a piece the hand still finds it.
const BESIDE: f32 = 0.02;
/// How high the hand lifts one.
const LIFT: f32 = 0.03;
/// The share of the way that is left after a tick: to the hand, up and down, and until a piece is upright.
const FOLLOW: f32 = 0.78;
const RISE: f32 = 0.88;
const RIGHT: f32 = 0.92;
/// How far from the table's edges the middle of a piece stays, and from the star's corner of the table.
const MARGIN: f32 = 0.055;
const CLEAR: [f32; 2] = [STAR_X + STAR_LONG + 0.07, STAR_Y - STAR_LONG - 0.07];
const NOBODY: usize = PIECES;

/// A piece as it is drawn: where its middle is in the room, how high it is over the table, and how far it is turned.
type Pose = [f32; 4];

pub(super) struct Puzzle {
    /// Where each piece goes to and is after each tick, without what `state` adds.
    to: [Pose; PIECES],
    now: [Pose; PIECES],
    before: [Pose; PIECES],
    laid: [bool; PIECES],
    /// The loose ones on the table, each above those before it, and how many there are.
    pile: [usize; PIECES],
    loose: usize,
    /// The one in the hand, or that was there last, and whether it still is.
    last: usize,
    held: bool,
    /// From where the hand points at the table to the middle of the piece.
    grip: [f32; 2],
    /// The player's eye.
    eye: Vec3,
    /// Whether some piece moved since the last frame.
    pub(super) moved: bool,
}

/// Where the middle of piece `i` is in the picture, to the right of its lower left corner and above it. They count from there to the right, and then up.
fn middle(i: usize) -> [f32; 2] {
    [((i % ACROSS) as f32 + 0.5) * PIECE_WIDE, ((i / ACROSS) as f32 + 0.5) * PIECE_TALL]
}
/// Where it belongs on the table.
fn home(i: usize) -> [f32; 2] {
    let [right, up] = middle(i);
    [PUZZLE_X - up, PUZZLE_Y + right]
}

/// The nearest place to `p` on the table where a piece can lie: not over its edge, and not at the star.
fn within([x, y]: [f32; 2]) -> [f32; 2] {
    let [wide, long, _] = BLOCKS[0].hi.map(|x| x - MARGIN);
    let [x, y] = [mx(-wide, mn(wide, x)), mx(-long, mn(long, y))];
    let [right, down] = [CLEAR[0] - x, y - CLEAR[1]];
    if right <= 0. || down <= 0. {
        [x, y]
    } else if right < down {
        [CLEAR[0], y]
    } else {
        [x, CLEAR[1]]
    }
}

impl Puzzle {
    pub(super) const NEW: Puzzle = Puzzle {
        to: [[0.; 4]; PIECES],
        now: [[0.; 4]; PIECES],
        before: [[0.; 4]; PIECES],
        laid: [false; PIECES],
        pile: [0; PIECES],
        loose: 0,
        last: NOBODY,
        held: false,
        grip: [0.; 2],
        eye: [0.; 3],
        moved: false,
    };

    /// Lay the corner, and spread the other pieces over the rest of the table.
    pub(super) fn scatter(&mut self) {
        *self = Self::NEW;
        // The places of a grid that neither the star nor the puzzle needs, in some order.
        let (mut spots, mut n) = ([[0.; 2]; LOOSE], 0);
        for k in 0..45 {
            let [x, y] = [0.35 - 0.175 * (k % 5) as f32, 0.77 - 0.19 * (k / 5) as f32];
            let free = if y < 0. { x < PUZZLE_X - 0.45 } else { x > CLEAR[0] || y < CLEAR[1] };
            if free && n < LOOSE {
                spots[n] = [x, y];
                n += 1;
            }
        }
        for k in (1..LOOSE).rev() {
            spots.swap(k, hash(k as u32 + 61) as usize % (k + 1));
        }
        for i in 0..PIECES {
            let [x, y] = home(i);
            self.laid[i] = i % ACROSS < LAID[i / ACROSS];
            self.to[i] = [x, y, 0., UPRIGHT];
            if !self.laid[i] {
                let [x, y] = spots[self.loose];
                let off = |k: i32| rnd(i as i32, k, 5) - 0.5;
                let [x, y] = within([x + 0.07 * off(0), y + 0.07 * off(1)]);
                self.to[i] = [x, y, 0., 2. * PI * off(2)];
                self.pile[self.loose] = i;
                self.loose += 1;
            }
        }
        self.stack();
        (self.now, self.before) = (self.to, self.to);
        self.moved = true;
    }

    /// Let each loose piece rest on what lies below it.
    fn stack(&mut self) {
        for k in 0..self.loose {
            let i = self.pile[k];
            let [x, y, ..] = self.to[i];
            // Whether the two may touch, their tabs included.
            let over = |other: usize| {
                let [a, b, ..] = self.to[other];
                mx(ab(a - x), ab(b - y)) < 1.45 * PIECE_TALL
            };
            let mut high = if (0..PIECES).any(|other| self.laid[other] && over(other)) { PIECE_THICK } else { 0. };
            for &other in &self.pile[..k] {
                if over(other) {
                    high = mx(high, self.to[other][2] + PIECE_THICK);
                }
            }
            self.to[i][2] = high;
        }
    }

    /// The loose piece at `p` on the table, the topmost first, or else one right beside it.
    pub(super) fn find(&self, [x, y]: [f32; 2]) -> Option<usize> {
        [0., BESIDE].iter().find_map(|beside| {
            self.pile[..self.loose].iter().rev().copied().find(|&i| {
                let [a, b, _, turn] = self.to[i];
                let (c, s, dx, dy) = (cs(turn), sn(turn), x - a, y - b);
                ab(c * dx + s * dy) < 0.5 * PIECE_WIDE + beside && ab(c * dy - s * dx) < 0.5 * PIECE_TALL + beside
            })
        })
    }

    /// The hand that points at `p` on the table takes piece `i`, which turns upright in it.
    pub(super) fn take(&mut self, i: usize, p: [f32; 2]) {
        let at = self.pile[..self.loose].iter().position(|&other| other == i).unwrap_or(0);
        self.pile.copy_within(at + 1..self.loose, at);
        self.loose -= 1;
        self.stack();
        (self.last, self.held) = (i, true);
        self.grip = [0, 1].map(|k| self.to[i][k] - p[k]);
        // The short way round.
        self.now[i][3] -= 2. * PI * flo((self.now[i][3] - UPRIGHT) / (2. * PI) + 0.5);
        self.before[i][3] = self.now[i][3];
        self.to[i][2..].copy_from_slice(&[LIFT, UPRIGHT]);
    }

    /// It points at `p` now.
    pub(super) fn lead(&mut self, p: [f32; 2]) {
        let at = within([0, 1].map(|k| p[k] + self.grip[k]));
        self.to[self.last][..2].copy_from_slice(&at);
    }

    /// It lets go. Close to its place the piece falls into it, and stays. Anywhere else it lies on top of what is there.
    pub(super) fn put(&mut self) {
        let i = self.last;
        self.held = false;
        let ([x, y], [a, b, ..]) = (home(i), self.to[i]);
        if (a - x) * (a - x) + (b - y) * (b - y) < NEAR * NEAR {
            self.laid[i] = true;
            self.to[i] = [x, y, 0., UPRIGHT];
        } else {
            self.pile[self.loose] = i;
            self.loose += 1;
        }
        self.stack();
    }

    /// Whether every piece is in its place.
    pub(super) fn whole(&self) -> bool {
        self.loose == 0 && !self.held
    }

    /// Where the middle of the piece in the hand is.
    pub(super) fn place(&self) -> Vec3 {
        let [x, y, ..] = self.to[self.last];
        [x, y, TOP]
    }

    pub(super) fn tick(&mut self, eye: Vec3) {
        // Leaning over a piece that is still in the air moves it, as `state` puts it on the way to the eye.
        self.moved |= self.held && self.eye != eye;
        self.eye = eye;
        self.before = self.now;
        for (now, to) in self.now.iter_mut().zip(self.to) {
            for (k, left) in [FOLLOW, FOLLOW, RISE, RIGHT].into_iter().enumerate() {
                if now[k] != to[k] {
                    now[k] = if ab(now[k] - to[k]) < 1e-4 { to[k] } else { to[k] + (now[k] - to[k]) * left };
                    self.moved = true;
                }
            }
        }
    }

    /// `part` of the way through a tick: a pose for each piece, and then how high the one in the hand is and which one that is.
    /// It hangs between its place on the table and the eye, so it shows right over where it will fall.
    pub(super) fn state(&self, part: f32, out: &mut [Pose; PIECES + 1]) {
        for (i, pose) in out[..PIECES].iter_mut().enumerate() {
            *pose = core::array::from_fn(|k| lerp(self.before[i][k], self.now[i][k], part));
        }
        out[PIECES] = [0., -1., 0., 0.];
        if self.last < NOBODY {
            let [x, y, high, _] = &mut out[self.last];
            // What it rises over where it would lie.
            let over = mx(*high - if self.held { 0. } else { self.to[self.last][2] }, 0.);
            let share = over / mx(self.eye[2] - TOP, 0.1);
            (*x, *y) = (lerp(*x, self.eye[0], share), lerp(*y, self.eye[1], share));
            if over > 0.5 * PIECE_THICK {
                out[PIECES] = [*high, self.last as f32, 0., 0.];
            }
        }
    }
}

const _: () = assert!(ACROSS * UP == PIECES);

// ---------------------------------------------------------------- the pieces' shape

/// Half of a tab, along the edge from its middle and out of it, in shares of the edge.
const TAB: [[f32; 2]; 6] = [[-0.27, 0.012], [-0.1, -0.004], [-0.055, 0.045], [-0.1, 0.12], [-0.075, 0.185], [0., 0.212]];
const KNOTS: usize = 2 * TAB.len() - 1 + 2;
/// Points along an edge: two from each knot to the next.
const EDGE: usize = 2 * (KNOTS - 1);
const MOST: usize = 4 * EDGE;
/// How far the rounded rim goes in.
const RIM: f32 = 0.0016;

/// Point `k` of the cut between two pieces: how far along it and how far to its left, in shares of its length. Each cut is another one.
fn cut(which: i32, k: usize) -> [f32; 2] {
    let own = |k: i32| 2. * rnd(which, k, 19) - 1.;
    let (side, wide, middle) = (if own(0) > 0. { 1. } else { -1. }, 1. + 0.12 * own(1), 0.5 + 0.05 * own(2));
    let knot = |i: i32| -> [f32; 2] {
        let last = KNOTS as i32 - 1;
        if i <= 0 || i >= last {
            // Past its ends it goes straight on.
            return [if i <= 0 { 0.14 * i as f32 } else { 1. + 0.14 * (i - last) as f32 }, 0.];
        }
        let (j, mirror) = if i <= TAB.len() as i32 { (i - 1, 1.) } else { (last - 1 - i, -1.) };
        let [a, b] = TAB[j as usize];
        // No tab is quite even.
        let lean = 0.07 * own(3) * mx(b, 0.);
        [middle + mirror * a * wide + lean + 0.01 * own(4 + i), side * b * wide + 0.006 * own(20 + i)]
    };
    let i = (k / 2) as i32;
    let [a, b, c, d] = [-1, 0, 1, 2].map(|o| knot(i + o));
    if k % 2 == 0 { b } else { core::array::from_fn(|x| (9. * (b[x] + c[x]) - a[x] - d[x]) / 16.) }
}

/// The outline of piece `i` around its middle, to the left all the way, and how many points it has.
fn outline(i: usize) -> ([[f32; 2]; MOST], usize) {
    let (mut all, mut n) = ([[0.; 2]; MOST], 0);
    // Below, to the right, above and to the left: the cut's number, or none at the puzzle's edge.
    let level = |r: usize| (r > 0 && r < UP).then_some((100 + r * ACROSS + i % ACROSS) as i32);
    let upright = |c: usize| (c > 0 && c < ACROSS).then_some((200 + c * UP + i / ACROSS) as i32);
    let cuts = [level(i / ACROSS), upright(i % ACROSS + 1), level(i / ACROSS + 1), upright(i % ACROSS)];
    for (side, which) in cuts.into_iter().enumerate() {
        for k in 0..if which.is_some() { EDGE } else { 1 } {
            // Above and to the left it runs the other way.
            let [along, out] = match which {
                Some(which) => cut(which, if side < 2 { k } else { EDGE - k }),
                None => [if side < 2 { 0. } else { 1. }, 0.],
            };
            let [x, y] = if side % 2 == 0 { [along * SIZE[0], out * SIZE[0]] } else { [-out * SIZE[1], along * SIZE[1]] };
            // From its lower left corner, and then from its middle.
            let [x, y] = [x + if side == 1 { SIZE[0] } else { 0. }, y + if side == 2 { SIZE[1] } else { 0. }];
            all[n] = [x - 0.5 * SIZE[0], y - 0.5 * SIZE[1]];
            n += 1;
        }
    }
    (all, n)
}

fn turns(a: [f32; 2], b: [f32; 2], c: [f32; 2]) -> f32 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

/// All pieces where they are in the picture, over the table's height. interior.vert puts them where they lie. Nobody sees one from below.
pub(super) fn draw(out: &mut impl Triangles) {
    for i in 0..PIECES {
        let ([a, b], (rim, n)) = (middle(i), outline(i));
        // Which way the outline looks at each point, and where the flat top begins.
        let out_of = |k: usize| {
            let (p, q) = (rim[k % n], rim[(k + 1) % n]);
            unit([q[1] - p[1], p[0] - q[0], 0.])
        };
        let both = |k: usize| along(out_of(k + n - 1), out_of(k), 1.);
        let side = |k: usize| {
            let [x, y, _] = unit(both(k));
            [x, y]
        };
        let mut flat = rim;
        for (k, p) in flat[..n].iter_mut().enumerate() {
            // As far from the edge before it as from the one behind.
            let [x, y, _] = both(k);
            let far = 2. * RIM / mx(x * x + y * y, 1.);
            *p = [p[0] - far * x, p[1] - far * y];
        }
        let corner = |[x, y]: [f32; 2], z: f32, n: Vec3, inner: f32| vertex([a + x, b + y, TOP + z], n, [i as f32, inner], MAT_PIECE);
        let edge = PIECE_THICK - 0.0005;
        for k in 0..n {
            let l = (k + 1) % n;
            let ([x, y], [s, t]) = (side(k), side(l));
            let (m, o) = (unit([x, y, 1.]), unit([s, t, 1.]));
            out.quad(&[corner(flat[k], PIECE_THICK, [0., 0., 1.], 1.), corner(rim[k], edge, m, 0.), corner(rim[l], edge, o, 0.), corner(flat[l], PIECE_THICK, [0., 0., 1.], 1.)]);
            out.quad(&[corner(rim[k], 0., [x, y, 0.], 0.), corner(rim[l], 0., [s, t, 0.], 0.), corner(rim[l], edge, [s, t, 0.], 0.), corner(rim[k], edge, [x, y, 0.], 0.)]);
        }
        // The top: cut off one ear after the other, always the one that is the least thin.
        let (mut left, mut m): ([usize; MOST], usize) = (core::array::from_fn(|k| k), n);
        while m > 2 {
            let mut best = (-1e9, 0);
            for k in 0..m {
                let [p, q, r] = [k + m - 1, k, k + 1].map(|k| flat[left[k % m]]);
                let wide = turns(p, q, r);
                let long = [(p, q), (q, r), (r, p)].iter().fold(0., |far, (a, b)| mx(far, (a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1])));
                let empty = || !left[..m].iter().any(|&o| {
                    let o = flat[o];
                    o != p && o != q && o != r && turns(p, q, o) >= 0. && turns(q, r, o) >= 0. && turns(r, p, o) >= 0.
                });
                if wide / long > best.0 && wide > 0. && empty() {
                    best = (wide / long, k);
                }
            }
            let k = best.1;
            for k in [k + m - 1, k, k + 1] {
                out.vertex(corner(flat[left[k % m]], PIECE_THICK, [0., 0., 1.], 1.));
            }
            left.copy_within(k + 1..m, k);
            m -= 1;
        }
    }
}
