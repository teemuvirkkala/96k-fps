//! What the page draws of the island, and what it loads next (#339). Every frame
//! writes a list of draws: each names a program, a mesh and the rows of its
//! instances. The page carries the list out from first to last and does not know what
//! is on it. So distance, view, order and detail are decided here alone, and a test
//! needs no browser.
//!
//! Points are in render metres, as the rows of the plants are.
use crate::*;
use island::{size_of, Island, ACROSS, BLOCKS, CLEAR, ROCK, SOWN};
use plant::{FLOOR, KINDS};

const DRAWS: usize = (VIEW_FIRST_ROW - VIEW_DRAWS) / VIEW_DRAW;
const ROWS: usize = 2048;
/// The programs of a draw: the PARTs of island.vert.
const GROUND: usize = 0;
const NEAR: usize = 1;
const SEA: usize = 2;
const SKY: usize = 3;
const AFAR: usize = 4;
const SHADOWS: usize = 5;
const PORTRAIT: usize = 6;
/// Indices of a patch of ground with its skirt. The first ones and the last are of what
/// would show in the exit, seen from the patches on its two sides (island.js).
const PATCH_INDICES: usize = (PATCH_CELLS + 2) * (PATCH_CELLS + 2) * 6;
/// Those of one side: the cell the exit opens in, and the skirt beside it and beside the
/// cell behind it, which hang from the hill into the airlock.
const EXIT_INDICES: usize = 3 * 6;
/// Ticks from one slice to the next, so that a slow one is not followed by another in the next
/// frame. With `PACE` in island.rs all of it takes about 10 s.
const REST: u8 = 8;
/// Slices of each LOAD_* in turn: one program, band, layer or picture.
const SLICES: [u8; LOAD_SHOW] = [11, GROUND_BANDS as u8, 1, PAINT_LAYERS as u8, 2, 4 * (FLOOR as u8 + 1), 1, 1, 1];
/// Metres that the sun's shadow map reaches from its middle, and how far the player
/// goes before the next one is due.
const SHADE: f32 = 48.;
const STRIDE: f32 = 7.;
/// The shadow map in use and the one being made: middle and layer.
const SUN: usize = VIEW_SUN / 4;
const NEXT: usize = VIEW_NEXT / 4;
/// The length of the way to the sun on the level: of (SUN_X, SUN_Z).
const LEVEL: f32 = 0.67268;

#[repr(C)] // what the page reads comes first (PTR_ISLAND_VIEW)
pub(super) struct View {
    /// The slots VIEW_* in src/layout.rs, by fours.
    head: [[f32; 4]; VIEW_DRAWS / 4],
    /// Program, mesh, first index, indices or corners; first row, instances, rows from
    /// one instance to the next, whether to clear first; and S of island.vert.
    pub(super) draws: [[[f32; 4]; VIEW_DRAW / 4]; DRAWS],
    /// The instances of the draws, but for the pictures, whose rows are all plants.
    pub(super) rows: [[f32; 4]; ROWS],
    ndraws: usize,
    nrows: usize,
    /// The first row of the patches of ground.
    patches: usize,
    /// The plants for the next `emit`, from the nearest block on.
    found: [[f32; 4]; ROWS],
    nfound: usize,
    /// The last LOAD_* that is done, and slices of the one after it.
    done: usize,
    slice: usize,
    /// Ticks until the next slice is due.
    rest: u8,
    /// The block the next shadow map has come to, or 0 while none is being made.
    block: usize,
}

/// The view of a frame, or that of the sun.
pub(super) struct Sight {
    pub(super) eye: Vec3,
    /// How far right, up and ahead of the eye a metre of x, y and z goes, as shares of
    /// the view: columns 0, 1 and 3 of the camera's matrix, with the scope's zoom.
    pub(super) m: [[f32; 3]; 3],
    /// What a view without perspective has ahead everywhere.
    pub(super) ahead: f32,
}

impl Sight {
    pub(super) fn new(f: &[f32], zoom: f32) -> Sight {
        let e = FRAME_EYE_START;
        let row = |k: usize, zoom: f32| [f[k] * zoom, f[k + 4] * zoom, f[k + 8] * zoom];
        Sight { eye: [f[e], f[e + 1], f[e + 2]], m: [row(0, zoom), row(1, zoom), row(3, 1.)], ahead: 0. }
    }

    /// Whether a ball reaches into the view, or would if a hit jolted it: only the
    /// page knows of those.
    pub(super) fn sees(&self, x: f32, y: f32, z: f32, r: f32) -> bool {
        let (x, y, z) = (x - self.eye[0], y - self.eye[1], z - self.eye[2]);
        // How far along a row of the matrix it lies, and its radius there.
        let at = |k: usize| {
            let m = &self.m[k];
            (m[0] * x + m[1] * y + m[2] * z, r * sqr(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]))
        };
        let (w, near) = at(2);
        let edge = w + near + self.ahead;
        let inside = |k: usize| {
            let (off, wide) = at(k);
            ab(off) < edge * (1. + JOLT) + wide
        };
        edge > 0. && inside(0) && inside(1)
    }

    /// How far a point is on the level.
    fn far(&self, x: f32, z: f32) -> f32 {
        flat(x - self.eye[0], z - self.eye[2])
    }
}

fn flat(x: f32, z: f32) -> f32 {
    sqr(x * x + z * z)
}

/// The middle of a block of plants, on the level.
fn middle(b: usize) -> [f32; 2] {
    let at = |k: usize, zero: usize| ((k as f32 + 0.5) * ISLAND_BLOCK as f32 - zero as f32) * ISLAND_STEP;
    [EXIT[0] + at(b % ACROSS, ISLAND_SIDE / 2), -EXIT[1] - at(b / ACROSS, ISLAND_ROW)]
}

impl View {
    pub(super) const NEW: View = View {
        head: [[0.; 4]; VIEW_DRAWS / 4], draws: [[[0.; 4]; VIEW_DRAW / 4]; DRAWS], rows: [[0.; 4]; ROWS], ndraws: 0, nrows: 0, patches: 0,
        found: [[0.; 4]; ROWS], nfound: 0, done: 0, slice: 0, rest: 0, block: 0,
    };

    /// A new game's page has loaded nothing.
    pub(super) fn reset(&mut self) {
        self.head = [[0.; 4]; VIEW_DRAWS / 4];
        (self.done, self.slice, self.block) = (0, 0, 0);
    }

    /// Whether the page can draw the island.
    pub(super) fn shown(&self) -> bool {
        self.done == LOAD_SHOW
    }

    /// One tick.
    pub(super) fn tick(&mut self) {
        self.rest = self.rest.saturating_sub(1);
    }

    /// The page has done a slice of `piece`, and with it all of the pieces before.
    pub(super) fn loaded(&mut self, piece: usize) {
        if piece <= self.done || piece > LOAD_SHOW {
            return;
        }
        self.slice += 1;
        self.rest = REST;
        // The first shadow map takes as many slices as it has blocks. It is in layer 1.
        let ends = self.slice >= SLICES[piece - 1] as usize && (piece != LOAD_SHADOW || self.head[SUN][3] > 0.);
        if ends || piece > self.done + 1 {
            (self.done, self.slice) = (piece, 0);
        }
    }

    /// List what the page draws in this frame at `place`, and the piece it loads.
    #[inline(never)]
    pub(super) fn look(&mut self, land: &Island, sight: &Sight, place: usize, door: bool) {
        let s = self;
        (s.ndraws, s.nrows) = (0, 0);
        let next = s.done + 1;
        // Nothing loads before the level is gone, and before the island has grown the page
        // only makes sure of the programs.
        let piece = if s.rest > 0 || place == PLACE_LEVEL || place == PLACE_SEALED && next > LOAD_CHECK || s.shown() { 0 } else { next };
        s.head[VIEW_COUNTS / 4] = [land.nplants, land.models.nc, land.models.ni, 0].map(|n| n as f32);
        if piece == LOAD_PICTURE {
            s.portrait(land);
        }
        if place != PLACE_LEVEL && (piece == LOAD_SHADOW || s.shown()) {
            s.shade(land, sight.eye);
        }
        if place != PLACE_LEVEL && next >= LOAD_SHOW {
            // The gun is in the shade its bearer stands in, the facility's wall in that at the door.
            let gun = land.daylight(sight.eye[0] - EXIT[0], mx(-sight.eye[2] - EXIT[1], 0.));
            let wall = land.daylight(0., 5.);
            s.head[VIEW_LIGHT / 4] = [gun[0], gun[1], wall[0], wall[1]];
        }
        // Nothing of it shows from inside before the exit starts to open. But draw it
        // behind the closed door once: a driver may finish a program at its first use.
        if piece == LOAD_SHOW || s.shown() && place == PLACE_OPEN && (door || -sight.eye[2] > EXIT[1]) {
            s.scene(land, sight);
        }
        // VIEW_DRAWN, VIEW_ROWS and VIEW_LOAD.
        s.head[0] = [s.ndraws, s.nrows, piece, s.slice].map(|n| n as f32);
    }

    fn push(&mut self, what: [usize; 4], rows: [usize; 4], own: [f32; 4]) {
        if self.ndraws < DRAWS {
            self.draws[self.ndraws] = [what.map(|v| v as f32), rows.map(|v| v as f32), own];
            self.ndraws += 1;
        }
    }

    fn row(&mut self, row: [f32; 4]) {
        if self.nrows < ROWS {
            self.rows[self.nrows] = row;
            self.nrows += 1;
        }
    }

    /// The model whose picture the page takes now: each tree and the rock from four
    /// heights, without its vines. What lies between them grows only close by.
    fn portrait(&mut self, land: &Island) {
        let kind = self.slice / 4;
        let t = land.models.table[if kind < FLOOR { kind } else { ROCK }];
        self.push([PORTRAIT, MESH_MODELS, t[0] as usize, t[7] as usize], [0, 1, 1, 0], [t[2], t[3], t[5], t[6]]);
        self.row([0., 0., 0., t[2]]);
    }

    /// Keep the plants of block `b` that `sight` shows, if they are near enough to be
    /// models or if it is the sun's.
    fn gather(&mut self, land: &Island, b: usize, sight: &Sight, sun: bool) {
        // The tall plants, then the low ones.
        for n in 0..2 {
            let list = b + n * BLOCKS;
            for p in &land.plants[land.blocks[list] as usize..land.blocks[list + 1] as usize] {
                let size = size_of(p[3]);
                let r = if sun { size / 2. } else { size * 0.7 + 3. };
                if (sun || sight.far(p[0], p[2]) < mx(22., size * 1.6)) && sight.sees(p[0], p[1] + size / 2., p[2], r) {
                    self.keep(*p);
                }
            }
        }
    }

    fn keep(&mut self, p: [f32; 4]) {
        if self.nfound < ROWS {
            self.found[self.nfound] = p;
            self.nfound += 1;
        }
    }

    /// Draw the models of all plants kept, a kind at a time. What grows on the floor
    /// hides the feet of the trees, so it goes first.
    fn emit(&mut self, land: &Island, part: usize) {
        for kind in (0..KINDS).rev() {
            let first = self.nrows;
            for i in 0..self.nfound {
                let p = self.found[i];
                if (p[3] / PLANT_KIND) as usize == kind {
                    self.row(p);
                }
            }
            if self.nrows > first {
                let t = land.models.table[kind];
                self.push([part, MESH_MODELS, t[0] as usize, t[1] as usize], [first, self.nrows - first, 1, 0], [t[2], t[3], t[4], t[6]]);
            }
        }
        self.nfound = 0;
    }

    /// The sun's shadows of what stands around the player. Nothing there moves but in
    /// the wind, so one map holds until they have walked on. The next one is drawn
    /// beside it, two blocks per frame, and only then takes its place.
    fn shade(&mut self, land: &Island, eye: Vec3) {
        let s = self;
        if s.block == 0 {
            let d = [0, 1, 2].map(|k| eye[k] - s.head[SUN][k]);
            if d[0] * d[0] + d[1] * d[1] + d[2] * d[2] < STRIDE * STRIDE {
                return;
            }
            s.head[NEXT] = [eye[0], eye[1], eye[2], 1. - s.head[SUN][3]];
            // Nothing but clear it.
            s.push([SHADOWS, MESH_MODELS, 0, 0], [0, 0, 1, 1], [0.; 4]);
        }
        // The map as a view without perspective (sun.glsl), across the sun's way and up
        // along it. Nothing jolts it, so the margin of `sees` is taken off.
        const K: f32 = (1. + JOLT) / SHADE / LEVEL;
        let sun = Sight {
            eye: [0, 1, 2].map(|i| s.head[NEXT][i]),
            m: [[SUN_Z * K, 0., -SUN_X * K], [-SUN_X * SUN_Y * K, LEVEL * LEVEL * K, -SUN_Z * SUN_Y * K], [0.; 3]],
            ahead: 1.,
        };
        let (mut b, mut n) = (s.block, 0);
        while b < BLOCKS {
            let [x, z] = middle(b);
            if land.grows(b) && sun.far(x - SUN_X * 25., z - SUN_Z * 25.) < 145. {
                if n == 2 {
                    break;
                }
                n += 1;
                s.gather(land, b, &sun, true);
            }
            b += 1;
        }
        s.emit(land, SHADOWS);
        s.block = b % BLOCKS;
        if b == BLOCKS {
            // The page draws the shadows before the rest of the frame.
            s.head[SUN] = s.head[NEXT];
        }
    }

    /// The island as `sight` shows it.
    fn scene(&mut self, land: &Island, sight: &Sight) {
        let s = self;
        let [ex, _, ez] = sight.eye;
        // The first and last block of each row that shows, which are all in between.
        let mut ends = [[BLOCKS, 0]; ACROSS];
        // Those close by, from the nearest on, to hide what lies behind.
        let (mut order, mut n) = ([0; 64], 0);
        for b in (0..BLOCKS).filter(|&b| land.grows(b)) {
            let [x, z] = middle(b);
            let y = land.ground[(b / ACROSS * ISLAND_BLOCK + ISLAND_BLOCK / 2) * ISLAND_SIDE + b % ACROSS * ISLAND_BLOCK + ISLAND_BLOCK / 2][0];
            if !sight.sees(x, y + 12., z, 85.) {
                continue;
            }
            let row = &mut ends[b / ACROSS];
            *row = [row[0].min(b), b];
            let far = sight.far(x, z);
            if far < 190. && n < order.len() {
                let (key, mut i) = (far as usize * BLOCKS + b, n);
                while i > 0 && order[i - 1] > key {
                    order[i] = order[i - 1];
                    i -= 1;
                }
                order[i] = key;
                n += 1;
            }
        }
        for key in &order[..n] {
            s.gather(land, key % BLOCKS, sight, false);
        }
        land.sow(ex - EXIT[0], -ez - EXIT[1], |mut p| {
            // They grow out of the ground as the eye comes closer.
            let far = sight.far(p[0], p[2]) / SOWN;
            if far < 1. && sight.sees(p[0], p[1], p[2], 1.) {
                p[3] -= size_of(p[3]) * smooth(sat(far * 4. - 3.));
                s.keep(p);
            }
        });
        s.emit(land, NEAR);

        // The two patches at the exit leave out what would show in it: the end of the
        // patch to the west, and the start of that to the east.
        let first = s.nrows;
        s.patches = first;
        s.row([0.; 4]);
        s.row([0.; 4]);
        s.cut(land, sight, 0, 0, ISLAND_SIDE);
        for k in 0..2 {
            if s.rows[first + k][2] > 0. {
                s.push([GROUND, MESH_PATCH, EXIT_INDICES * k, PATCH_INDICES - EXIT_INDICES], [first + k, 1, 1, 0], [0.; 4]);
            }
        }
        s.push([GROUND, MESH_PATCH, 0, PATCH_INDICES], [first + 2, s.nrows - first - 2, 1, 0], [0.; 4]);

        // Rows of blocks from the nearest on. What grows under the trees does not show
        // from afar, and far off every second tree or every fourth is enough. By then
        // island.vert has shrunk the others to nothing (THIN_*).
        let own = ((-ez - EXIT[1]) / ISLAND_STEP + ISLAND_ROW as f32 + 0.5) as usize / ISLAND_BLOCK;
        for i in 1..ACROSS * 2 {
            let row = if i % 2 == 1 { own + i / 2 } else { own.wrapping_sub(i / 2) };
            let Some(&[from, to]) = ends.get(row) else { continue };
            let step = if i < 11 { 1 } else if i < 21 { 2 } else { 4 };
            for n in 0..if i < 8 { 2 } else { 1 } {
                if from <= to {
                    // Whole steps, so that the same trees are left out wherever the row starts.
                    let at = |b: usize| (land.blocks[b + n * BLOCKS] as usize + step - 1) / step;
                    let (a, b) = (at(from), at(to + 1));
                    if b > a {
                        s.push([AFAR, MESH_PICTURE, 0, 12], [a * step, b - a, step, 0], [(a * step % 4) as f32, step as f32, n as f32, 0.]);
                    }
                }
            }
        }
        // The sky, then the sea, which covers the ground by its depth. Each is one triangle.
        s.push([SKY, MESH_NONE, 0, 3], [0, 1, 1, 0], [0.; 4]);
        s.push([SEA, MESH_NONE, 0, 3], [0, 1, 1, 0], [0.; 4]);
    }

    /// Cut the ground from cell `x`, `y` on into patches of PATCH_CELLS² cells, whose
    /// cells are larger further off.
    fn cut(&mut self, land: &Island, sight: &Sight, x: usize, y: usize, size: usize) {
        let half = size as f32 * ISLAND_STEP / 2.;
        let px = EXIT[0] + (x as f32 - ISLAND_SIDE as f32 / 2.) * ISLAND_STEP + half;
        let pz = -EXIT[1] - (y as f32 - ISLAND_ROW as f32) * ISLAND_STEP - half;
        let [ex, _, ez] = sight.eye;
        if size > PATCH_CELLS && flat(mx(ab(px - ex) - half, 0.), mx(ab(pz - ez) - half, 0.)) < half * 2.4 {
            // The nearest first, to hide what lies behind.
            for i in 0..4 {
                let k = i ^ (ex > px) as usize ^ ((ez < pz) as usize) << 1;
                self.cut(land, sight, x + k % 2 * size / 2, y + k / 2 * size / 2, size / 2);
            }
            return;
        }
        // The heights along its diagonals say how high it reaches.
        let (mut low, mut high) = (1e9, -1e9);
        for k in 0..18 {
            let (up, across) = (k / 2, if k % 2 == 0 { k / 2 } else { 8 - k / 2 });
            let [i, j] = [x + across * size / 8, y + up * size / 8].map(|v| v.min(ISLAND_SIDE - 1));
            let h = land.ground[j * ISLAND_SIDE + i][0];
            (low, high) = (mn(low, h), mx(high, h));
        }
        if high < ISLAND_SEA - CLEAR || !sight.sees(px, (low + high) / 2., pz, half * 1.6 + (high - low) / 2.) {
            return;
        }
        let patch = [x as f32, y as f32, (size / PATCH_CELLS) as f32, 0.];
        // The exit's own two have the rows before all others.
        let east = (x + PATCH_CELLS).wrapping_sub(ISLAND_SIDE / 2) / PATCH_CELLS;
        if size == PATCH_CELLS && y == (ISLAND_ROW - 1) / PATCH_CELLS * PATCH_CELLS && east < 2 {
            self.rows[self.patches + east] = patch;
        } else {
            self.row(patch);
        }
    }
}

#[cfg(test)]
#[path = "tests/island_view.rs"]
mod tests;
