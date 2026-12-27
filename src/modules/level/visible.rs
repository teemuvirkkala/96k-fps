//! What the player can see of the level (#414): the groups of triangles (`Mesh::bounds`) in
//! the view that face a room the eye looks into. A page without this draws all of them.
//!
//! The eye sees its own room through the whole screen. Each way out of a room is a window
//! into the next one: its box on the screen, cut to the window that the room itself is seen
//! through. A shut door has none. The hosts of src/modules/lighting/lights.rs are the rooms,
//! then the ways between them, and WAYS says which two rooms each way joins.
use super::layout::*;
use super::lighting::faced;
use super::lights::{distance2, MAX_HOSTS};
use super::map::{LIFTS, NO_DOOR, ROOMS, WAYS};
use super::math::{mn, mx};
use super::ray::GROUPS;
use super::state::Core;

/// Part of the screen: how far it goes left, down, right and up from the middle, in half
/// screens without zoom.
type Window = [f32; 4];
/// The part that shows nothing.
const NONE: Window = [-1e9; 4];

/// The eye is in every host this near, in centimetres, so in both rooms of a doorway. A wall
/// keeps the player's middle further than this from the room behind it.
const NEAR: i64 = 30;

pub(super) struct Visible {
    /// The hosts that each group's triangles face, a bit each.
    hosts: [u64; GROUPS],
    /// Whether the last frame shows something of each group.
    pub(super) seen: [bool; GROUPS],
}

/// The part of `window` that may show something of the box `b`, low then high corner in render
/// metres, in the view-projection `f`. All of it if the box reaches behind the eye.
#[inline(never)]
fn through(f: &[f32; FRAME_LEN], b: &[f32; 6], window: &Window) -> Window {
    let (mut out, mut sides, mut behind) = (NONE, !0, false);
    for i in 0..8 {
        let at = |r: usize| {
            let mut sum = f[3 * FRAME_ROW_STRIDE + r];
            for k in 0..3 {
                sum += f[k * FRAME_ROW_STRIDE + r] * b[k + (i >> k & 1) * 3];
            }
            sum
        };
        let (w, mut beyond) = (at(3), 0);
        for k in 0..4 {
            let off = if k < 2 { -at(k) } else { at(k - 2) };
            beyond |= ((off > window[k] * w) as u32) << k;
            out[k] = mx(out[k], off / w);
        }
        // The sides of the window that every corner lies beyond, so that all of the box does.
        sides &= beyond | ((w < 0.) as u32) << 4;
        behind |= w < 0.01;
    }
    if sides != 0 {
        return NONE;
    }
    for k in 0..4 {
        out[k] = if behind { window[k] } else { mn(out[k], window[k]) };
    }
    out
}

fn open(w: &Window) -> bool {
    w[0] + w[2] > 0. && w[1] + w[3] > 0.
}

impl Visible {
    pub(super) const NEW: Visible = Visible { hosts: [0; GROUPS], seen: [false; GROUPS] };

    /// Note which hosts the groups face. Call it whenever the triangles have changed.
    pub(super) fn sort(&mut self, s: &Core) {
        for (hosts, group) in self.hosts.iter_mut().zip(s.mesh.verts[..s.mesh.nv].chunks(GROUP_VERTICES)) {
            *hosts = 0;
            for v in group {
                let [a, b] = faced(v);
                *hosts |= 1 << a | 1 << b;
            }
        }
    }

    /// Find what the frame that `s` holds shows. The page draws no more of its view than
    /// `edge` half screens to each side of the middle.
    pub(super) fn look(&mut self, s: &Core, edge: f32) {
        let f = &s.frame.values;
        let screen = [edge; 4];
        let hosts = &s.lighting.level.host;
        let mut windows = [NONE; MAX_HOSTS];
        let eye = [f[FRAME_EYE_START], -f[FRAME_EYE_START + 2], f[FRAME_EYE_START + 1]].map(|m| (m * 100.) as i32);
        // Outside, no wall is known to hide anything.
        let mut more = false;
        for (window, host) in windows.iter_mut().zip(hosts) {
            if distance2(eye, &host.volume) < NEAR * NEAR {
                *window = screen;
                more = true;
            }
        }
        if !more {
            windows = [screen; MAX_HOSTS];
        }
        // Look on until no window grows. Each grows only to the edges of doorways, so this ends.
        while more {
            more = false;
            for (i, (rooms, door)) in WAYS.iter().enumerate() {
                // The page draws every lift at the same height.
                let door = *door as usize;
                if door != NO_DOOR && s.gone >> door & 1 == 0 && !(f[DOOR_HEIGHT] > 0. && LIFTS.contains(&door)) {
                    continue;
                }
                for room in rooms.map(usize::from) {
                    // Where the way touches the room.
                    let (a, b) = (&hosts[room].volume, &hosts[ROOMS + i].volume);
                    let low = |k: usize| a[k].max(b[k]) as f32 / 100.;
                    let high = |k: usize| a[k + 3].min(b[k + 3]) as f32 / 100.;
                    let b = [low(0), low(2), -high(1), high(0), high(2), -low(1)];
                    for (from, to) in [(room, ROOMS + i), (ROOMS + i, room)] {
                        let w = through(f, &b, &windows[from]);
                        if open(&w) {
                            for k in 0..4 {
                                if w[k] > windows[to][k] {
                                    windows[to][k] = w[k];
                                    more = true;
                                }
                            }
                        }
                    }
                }
            }
        }
        self.seen = [false; GROUPS];
        for (h, window) in windows.iter().enumerate() {
            for (i, faces) in self.hosts.iter().enumerate() {
                if open(window) && faces >> h & 1 != 0 && open(&through(f, &s.mesh.bounds[i], window)) {
                    self.seen[i] = true;
                }
            }
        }
    }
}
