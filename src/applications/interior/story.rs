//! How the things in the room affect each other. Each thing knows only itself. Here is all that one does to another: from what is
//! true of them now, `Facts`, to what shall be, `Wishes`. The README says how to add a rule.

/// What is true of the things, as they say it themselves.
pub(super) struct Facts {
    /// Which of the four switches in the niche are up.
    pub(super) secrets: [bool; 4],
    /// Whether the star was turned to its combination, now or earlier.
    pub(super) unlocked: bool,
    /// Whether every piece of the puzzle is in its place.
    pub(super) whole: bool,
}

/// What shall be. Whatever a wish is for gets there at its own pace.
pub(super) struct Wishes {
    pub(super) rain: bool,
    /// The panel gives way to the niche.
    pub(super) niche: bool,
    pub(super) boat: bool,
}

impl Wishes {
    pub(super) const NONE: Wishes = Wishes { rain: false, niche: false, boat: false };

    /// Found anew in every tick, each in one place, and from no more facts than it depends on.
    pub(super) fn of(facts: &Facts) -> Wishes {
        Wishes { rain: facts.secrets[0], niche: facts.unlocked, boat: facts.whole }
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
