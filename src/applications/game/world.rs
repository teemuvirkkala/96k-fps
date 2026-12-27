//! The level as the game has it: its entities, enemies and places, and what they
//! change when src/modules/level/level.rs builds it.
use crate::*;

use airlock::{loaded, lock_look};
use entity::Kind::*;
use entity::{Enemy, Gait, Model, Recipe, Spawn, Walker};
#[allow(unused_imports)] // Not every level has enemies, and with legs.
use entity::{Joint, Leg};

include!(concat!(env!("OUT_DIR"), "/rooms.rs"));

use structure::Part;

// Entities: the cargo, the lamps from LIGHT on, the lift, the map's door, and
// then its boosts.
pub(super) const LIFT: usize = LIGHT + BREAKABLE;
pub(super) const FIXED_DOOR: usize = LIFT + 1;
const _: () = assert!(LIFTS[0] == LIFT && TARGETS == ENTITIES.len() && TARGETS <= entity::MAX);

impl State {
    /// Build the level again as its entities stand. Returns the WORLD_CHANGES bits.
    pub(super) fn rebuild(&mut self) -> usize {
        let (place, entities) = (self.place, &self.entities[..TARGETS]);
        let gone = entities.iter().enumerate().map(|(i, e)| ((e.hp == 0) as u64) << i).sum();
        let changes = self.core.rebuild(gone, place == PLACE_LEVEL, |p| {
            let here = loaded(place, (p.at[1] as i32).min(p.point(p.size.map(i32::from))[1]));
            here.then(|| Part { mat: lock_look(place, p.at[1], p.mat), ..*p })
        }, |core| {
            // The map's pickups (#156), drawn where step() collects them: a green
            // box for a boost and a blue cross for health, three bars about one centre.
            for e in entities {
                let here = e.state == 0 && loaded(place, (e.at[1] * 100.) as i32);
                let mut bar = |a: f32, b: f32, c: f32, m: i32| {
                    let [x, y, z] = [e.at[0], e.at[2] + 0.65, -e.at[1]];
                    core.cuboid(x - a, y - b, z - c, x + a, y + b, z + c, m, -1, m, FIT);
                };
                match e.kind {
                    _ if !here => {}
                    Kind::Boost => bar(0.35, 0.35, 0.35, 12),
                    Kind::Health => {
                        for i in 0..3 {
                            let [a, b, c] = [0, 1, 2].map(|k| if k == i { 0.35 } else { 0.11 });
                            bar(a, b, c, 13);
                        }
                    }
                    _ => {}
                }
            }
        });
        self.visible.sort(&self.core);
        changes
    }
}

#[cfg(test)]
#[path = "tests/world_structures.rs"]
mod structures;

#[cfg(test)]
#[path = "tests/world_terminal.rs"]
mod terminal;

#[cfg(test)]
#[path = "tests/world_contact.rs"]
mod contact;
