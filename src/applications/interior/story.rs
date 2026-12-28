//! How the things in the room affect each other. Each thing knows only itself. Here is all that one does to another: from what is
//! true of them now, `Facts`, to what shall be, `Wishes`. The README says how to add a rule.

use super::switch::Flips;

/// What is true of the things, as they say it themselves.
pub(super) struct Facts {
    /// The light switch, and the four in the niche: which are up, and how often each was flipped.
    pub(super) switch: Flips,
    pub(super) secrets: [Flips; 4],
    /// Whether the star was turned to its combination, now or earlier.
    pub(super) unlocked: bool,
    /// Whether every piece of the puzzle is in its place.
    pub(super) whole: bool,
}

/// What shall be. Whatever a wish is for gets there at its own pace.
pub(super) struct Wishes {
    pub(super) night: bool,
    pub(super) lamp: bool,
    pub(super) rain: bool,
    /// The panel gives way to the niche.
    pub(super) niche: bool,
    pub(super) boat: bool,
    /// How many times lightning shall have struck. It takes its time.
    pub(super) strikes: u32,
    /// The mirror ball in the niche.
    pub(super) disco: bool,
}

impl Wishes {
    pub(super) const NONE: Wishes = Wishes { night: false, lamp: false, rain: false, niche: false, boat: false, strikes: 0, disco: false };

    /// Found anew in every tick, each in one place, and from no more facts than it depends on.
    pub(super) fn of(facts: &Facts) -> Wishes {
        Wishes {
            night: facts.switch.up(),
            lamp: facts.switch.up(),
            rain: facts.secrets[0].up(),
            niche: facts.unlocked,
            boat: facts.whole,
            // Each flip brings one, up or down. The third of the four does nothing yet.
            strikes: facts.secrets[1].0,
            disco: facts.secrets[3].up(),
        }
    }
}

/// Something that comes only while nobody sees its place, however long ago it was wished for. It goes in the same way.
pub(super) struct Surprise(bool);

impl Surprise {
    pub(super) const NEW: Surprise = Surprise(false);

    /// Whether it is there in a frame, in which its place is `seen` or not.
    pub(super) fn there(&mut self, wished: bool, seen: bool) -> bool {
        if !seen {
            self.0 = wished;
        }
        self.0
    }
}
