//! The way from one place to the next (ADR-0102): a room between two lift doors
//! that are never open together. Once the player is in and the inner door has
//! shut, all that lies behind it leaves the game, and the next place is made a
//! little per tick while they work on the outer door's lock (src/applications/game/hack.rs). The
//! page uploads it a little per frame, in the order src/applications/game/island_view.rs names, and says
//! when each piece is done.
//!
//! The next place is the island. Nothing here waits for it but the outer door,
//! so play never stops.
use crate::*;

/// The lift doors in `LIFTS`: the airlock's come last. A level without an island
/// has only the baked room's.
pub(super) const INNER: usize = DOORS / 2;
pub(super) const OUTER: usize = DOORS - 1;
/// The middle of the airlock in centimetres.
const MIDDLE: i16 = ((LOCK as i32 + (EXIT[1] * 100.) as i32) / 2) as i16;

/// Whether what stands no further south than gameplay `y`, in centimetres, is
/// still in the game at `place`.
pub(super) fn loaded(place: usize, y: i32) -> bool {
    // The inner door's own wall reaches this far south of it.
    place == PLACE_LEVEL || y >= LOCK as i32 - 40
}

/// The materials of a lift part at `y`: a locked door does not move, and its
/// lights are red. The shaders move every slab of material 6 and turn every
/// light of material 9 green, so only one door in view may have them.
pub(super) fn lock_look(place: usize, y: i16, mat: [i8; 3]) -> [i8; 3] {
    let locked = ISLAND && if place == PLACE_OPEN { y < MIDDLE } else { y > MIDDLE || place != PLACE_LEVEL };
    mat.map(|m| match m {
        6 if locked => 2,
        9 if locked => 11,
        _ => m,
    })
}

impl State {
    /// The outer door is locked, whatever else it waits for.
    pub(super) fn at_lock(&self) -> bool {
        ISLAND && self.core.near == OUTER && self.place != PLACE_OPEN && self.core.player.in_reach(&self.core.collision.lift[OUTER])
    }

    /// One tick of the airlock, after the doors.
    pub(super) fn cycle(&mut self) {
        let s = self;
        let event = s.hack.tick();
        s.report(HACK_EVENTS, event);
        s.outside.tick();
        match s.place {
            PLACE_LEVEL => {
                let door = &s.core.collision.lift[INNER];
                if s.core.player.pos[1] < door[4] || s.core.player.under_door(door) {
                    return;
                }
                s.core.doors[INNER].opening = false;
                if s.core.doors[INNER].lift > 0. {
                    return;
                }
                s.place = PLACE_SEALED;
            }
            PLACE_SEALED => {
                if s.island.grow() {
                    s.place = PLACE_GROWN;
                }
                return;
            }
            PLACE_GROWN if s.hack.solved && s.outside.shown() => {
                s.place = PLACE_OPEN;
                s.core.doors[OUTER].opening = true;
            }
            _ => return,
        }
        let changes = s.rebuild();
        // What is left casts other shadows, and only the lamps by its doors still shine.
        for door in [INNER, OUTER] {
            s.core.unshadow(s.core.mesh.targets[LIFTS[door]]);
        }
        s.core.frame.report(WORLD_CHANGES, changes | LIFT_MOVED);
    }
}

/// The page has done what the last frame named of `piece` (LOAD_*), and before that
/// all the pieces before it. After LOAD_SHOW it can draw the island.
#[unsafe(no_mangle)]
pub extern "C" fn island_loaded(piece: usize, at: f64) {
    advance_to(at);
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw mut STATE)).outside.loaded(piece) }
}

/// The player picks node `i` of the lock and acts on it, at `at`.
#[unsafe(no_mangle)]
pub extern "C" fn hack_node(i: usize, at: f64) {
    advance_to(at);
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let s = unsafe { &mut *(&raw mut STATE) };
    if s.hack.open {
        s.hack.point(i);
        let event = s.hack.act();
        s.report(HACK_EVENTS, event);
    }
}

#[cfg(test)]
#[path = "tests/airlock.rs"]
mod tests;
