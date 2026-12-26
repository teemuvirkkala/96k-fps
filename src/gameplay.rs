use crate::*;
/// What a bolt does on impact. `head` replaces `damage` on a head hit.
#[derive(Clone, Copy)]
pub struct Hit {
    pub damage: u32,
    pub piercing: u32,
    pub head: u32,
}

impl Hit {
    pub const NONE: Hit = Hit { damage: 0, piercing: 0, head: 0 };

    /// Hit points a target with armor rating `armor` loses. Piercing below
    /// the armor deals nothing; equal or higher piercing deals full damage.
    pub fn against(&self, armor: u32, head: bool) -> u32 {
        if self.piercing < armor { 0 } else if head { self.head } else { self.damage }
    }
}

/// One row per mode, indexed like `weapons` in src/weapons.js. Times are
/// milliseconds. On a weapon with no charge time the secondary trigger holds
/// the scope (see docs/adr/0040-rust-scope.md). `shot` is the energy of
/// an uncharged shot and `cost` the energy of a full High Power release.
/// `accessories` has one bit per name in src/weapon-data.js. `zoom` is the
/// magnification of a fully raised scope.
pub struct Rule {
    pub cost: u32,
    pub shot: u32,
    pub hit: Hit,
    pub charged: Hit,
    pub speed: f32,
    pub caliber: f32,
    pub charge: f32,
    pub cycle: f32,
    pub equip: f32,
    pub accessories: u32,
    pub zoom: f32,
}

include!(concat!(env!("OUT_DIR"), "/rules.rs"));
const SLOTS: usize = RULES.len();
// The slot and energy must fit their bits in Weapon::update.
const _: () = {
    // Base gun plus up to three carried attachments.
    assert!(SLOTS > 0 && SLOTS <= 4 && CAPACITY < 1 << (STATE_SLOT - STATE_ENERGY));
    let mut i = 0;
    while i < SLOTS {
        assert!(RULES[i].cost <= CAPACITY && RULES[i].shot > 0 && RULES[i].shot <= CAPACITY);
        i += 1;
    }
};

/// An accepted shot: everything its bolt needs besides the camera, fixed at
/// the timestamp of the press or release that fired it.
#[derive(Clone, Copy)]
pub struct Shot {
    pub slot: usize,
    pub power: f32,
    pub hit: Hit,
    pub speed: f32,
    pub caliber: f32,
    pub scope: f32,
}

/// Scope travel per millisecond: rest to fully raised in 1/7 s.
const SCOPE_RATE: f32 = 0.007;

/// Weapon timing is independent of rendering and ticks: it takes every input
/// edge at its exact time, so a complete tap between frames is retained. All
/// times are milliseconds of the game's clock (src/core/clock.rs), as f64: f32
/// would lose whole milliseconds in a long session.
pub struct Weapon {
    slot: usize,
    charging: bool,
    charge_start: f64,
    fired: Option<f32>, // power of the last shot no frame has reported
    energy: u32,
    ready: f64,
    next: f64,
    // The scope: held on the secondary trigger, latched by the Scope switch,
    // lowered by inspect. `base` is its progress at `since`, the last scope
    // action; `equipped` is when the current mode may raise it.
    held: bool,
    latched: bool,
    inspect: bool,
    base: f32,
    since: f64,
    equipped: f64,
}

impl Weapon {
    pub const fn new() -> Self {
        Self {
            slot: 0,
            charging: false,
            charge_start: 0.,
            fired: None,
            energy: CAPACITY,
            ready: 0.,
            next: 0.,
            held: false,
            latched: false,
            inspect: false,
            base: 0.,
            since: 0.,
            equipped: 0.,
        }
    }

    fn raised(&self) -> bool {
        (self.held || self.latched) && !self.inspect && RULES[self.slot].accessories & 2 != 0
    }

    /// Scope progress at `at`, from 0 at rest to 1 fully raised. It depends
    /// only on the last scope action, so frame timing never changes it.
    pub fn scope(&self, at: f64) -> f32 {
        let at = at.max(self.since);
        let up = self.raised();
        // A raised scope keeps lowering until the mode's equip time ends.
        let rise = if up { self.equipped.max(self.since).min(at) } else { at };
        let p = (self.base - (rise - self.since) as f32 * SCOPE_RATE).max(0.);
        if up { (p + (at - rise) as f32 * SCOPE_RATE).min(1.) } else { p }
    }

    /// Magnification at `at`. Look deltas are divided by it.
    pub fn zoom(&self, at: f64) -> f32 {
        let p = self.scope(at);
        1. + (RULES[self.slot].zoom - 1.) * p * p
    }

    fn rebase(&mut self, at: f64) {
        self.base = self.scope(at);
        self.since = at.max(self.since);
    }

    fn fraction(elapsed: f64, total: f32) -> f32 {
        (elapsed as f32 / total).clamp(0., 1.)
    }

    /// Complete a reload that is due. A press does it too, so a frame never has
    /// to come between the deadline and the shot.
    fn refill(&mut self, now: f64) {
        if self.energy == 0 && now >= self.ready {
            self.energy = CAPACITY;
        }
    }

    /// Spend the energy and start the cooldowns at `at`. The caller launches
    /// the bolt, so nothing that happens later can cancel it.
    fn fire(&mut self, charged: bool, at: f64) -> (usize, Option<Shot>) {
        let rule = &RULES[self.slot];
        // Checked on the press; nothing else can spend during a charge.
        self.energy -= if charged { rule.cost } else { rule.shot };
        if self.energy == 0 { self.ready = at + RELOAD as f64; }
        self.next = at + rule.cycle as f64;
        let power = charged as u32 as f32;
        self.fired = Some(power);
        (ANSWER_ACCEPTED, Some(Shot {
            slot: self.slot,
            power,
            hit: if charged { rule.charged } else { rule.hit },
            // Charge travels at half its mode's compiled speed.
            speed: if charged { rule.speed * 0.5 } else { rule.speed },
            caliber: rule.caliber,
            scope: self.scope(at),
        }))
    }

    /// The answer (ANSWER_*) to an input edge (EVENT_*), and the shot it fired.
    /// Input presents the answer; it never predicts it.
    pub fn event(&mut self, kind: usize, at: f64) -> (usize, Option<Shot>) {
        let rule = &RULES[self.slot];
        if kind >= EVENT_SCOPE {
            self.rebase(at);
            if kind == EVENT_SCOPE { self.latched = !self.latched } else { self.inspect = kind == EVENT_INSPECT }
            return (ANSWER_IGNORED, None);
        }
        if kind == EVENT_RELOAD {
            self.charging = false;
            if self.energy > 0 && self.energy < CAPACITY {
                self.energy = 0;
                self.ready = at + RELOAD as f64;
            }
        } else if kind & EVENT_RESET != 0 {
            self.charging = false;
            self.rebase(at);
            self.held = false;
        } else if kind & EVENT_SECONDARY != 0 && rule.charge == 0. {
            // Without a charge the secondary trigger holds the scope.
            self.rebase(at);
            self.held = kind & EVENT_PRESS != 0;
        } else if kind & EVENT_PRESS != 0 {
            if self.charging || at < self.next {
                return (ANSWER_IGNORED, None);
            }
            self.refill(at);
            let secondary = kind & EVENT_SECONDARY != 0;
            // Leftover energy stays for a cheaper mode or shot.
            if self.energy < if secondary { rule.cost } else { rule.shot } {
                return (ANSWER_INSUFFICIENT, None);
            }
            if secondary {
                self.charging = true;
                self.charge_start = at;
                return (ANSWER_CHARGING, None);
            }
            return self.fire(false, at);
        } else if kind & EVENT_SECONDARY != 0 && self.charging {
            self.charging = false;
            if kind & EVENT_CANCEL == 0 && at - self.charge_start >= rule.charge as f64 {
                return self.fire(true, at);
            }
            return (ANSWER_CANCELLED, None);
        }
        (ANSWER_IGNORED, None)
    }

    /// Change attachment mode. The next shot waits until the new weapon is in
    /// place; bolts already fired fly on.
    pub fn select(&mut self, slot: usize, at: f64) -> bool {
        if slot >= SLOTS || slot == self.slot {
            return false;
        }
        self.charging = false;
        self.rebase(at);
        self.held = false;
        self.latched = false;
        self.slot = slot;
        self.next = at + RULES[slot].equip as f64;
        self.equipped = self.next;
        true
    }

    pub fn accessories(&self) -> u32 {
        RULES[self.slot].accessories
    }

    /// Displayed count and capacity: shots of the active mode's uncharged
    /// cost, so the base shows energy directly.
    pub fn hud(&self) -> u32 {
        let shot = RULES[self.slot].shot;
        self.energy / shot | (CAPACITY / shot) << 8
    }

    // Packed as STATE_* in src/layout.rs. Shots since the last call are reported
    // once, as one shot with the last one's power.
    pub fn update(&mut self, now: f64) -> u32 {
        self.refill(now);
        let rule = &RULES[self.slot];
        let fired = self.fired.take();
        let reloading = self.energy == 0;
        let charge = if reloading {
            Self::fraction(self.ready - now, RELOAD)
        } else if self.charging {
            Self::fraction(now - self.charge_start, rule.charge)
        } else {
            0.
        };
        const ONE: f32 = STATE_FRACTION_ONE as f32;
        (self.slot as u32) << STATE_SLOT | self.energy << STATE_ENERGY
            | (fired.is_some() as u32) << STATE_SHOT
            | ((fired.unwrap_or(0.) * ONE) as u32) << STATE_POWER
            | (reloading as u32) << STATE_RELOADING
            | (charge * ONE) as u32
    }
}

/// Where the bolt of mode `slot` starts on screen: the compiled muzzle anchor
/// placed as src/overlay.js draws the gun at rest, in overlay units (600 on
/// the short edge, +y down) from the centre. Recoil and the switch animation
/// are drawing only and never move a shot. A raised scope fires from the centre.
pub fn muzzle(slot: usize, aspect: f32, narrow: bool, scope: f32) -> (f32, f32) {
    if scope >= 1. {
        return (0., 0.);
    }
    let b = sqrtf(1. - GUN_TURN * GUN_TURN);
    let [x, y, z] = MUZZLES[slot];
    let d = GUN_TURN * x + b * z;
    let k = GUN_FOCAL / (GUN_DEPTH - d);
    let mut dy = if aspect < 1. { 300. / aspect - 300. } else { 0. };
    if narrow {
        dy -= (GUN_LIFT / aspect).min(GUN_LIFT_MAX);
    }
    let across = if narrow { GUN_RIGHT_NARROW } else { GUN_RIGHT };
    ((across - b * x + GUN_TURN * z) * k, dy - (y - GUN_DOWN - scope * GUN_SCOPE_DROP - GUN_TILT * d) * k)
}

/// Takes an EVENT_* kind and returns an ANSWER_* (src/layout.rs). An accepted
/// shot has launched its bolt from the aim of this moment when this returns.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn weapon_event(kind: usize, at: f64) -> usize {
    let now = advance_to(at);
    if down() {
        return ANSWER_IGNORED;
    }
    // SAFETY: as below.
    let s = unsafe { &mut *(&raw mut STATE) };
    if s.hack.open && kind & EVENT_PRESS != 0 {
        // The trigger works on the lock.
        let event = s.hack.act();
        s.report(HACK_EVENTS, event);
        return ANSWER_IGNORED;
    }
    // SAFETY: the single-threaded wasm instance serializes JS event calls.
    let (answer, shot) = unsafe { (&mut *(&raw mut WEAPON)).event(kind, now) };
    if let Some(shot) = shot {
        launch(&shot, now);
    }
    answer
}

#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn weapon_select(slot: usize, at: f64) -> bool {
    let now = advance_to(at);
    // SAFETY: the single-threaded wasm instance serializes JS event calls.
    !down() && unsafe { (&mut *(&raw mut WEAPON)).select(slot, now) }
}

/// Scope progress (field 0) or zoom (field 1) now, for drawing.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn weapon_scope(field: u32) -> f32 {
    let (w, now) = unsafe { (&*(&raw const WEAPON), (*(&raw const STATE)).clock.ms()) };
    if field == 0 { w.scope(now) } else { w.zoom(now) }
}

/// Bits 0..7 displayed count, 8..15 displayed capacity.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn weapon_hud() -> u32 {
    unsafe { (*(&raw const WEAPON)).hud() }
}

/// Whether the active mode allows accessory `bit` (see src/weapon-data.js).
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn weapon_accessory(bit: u32) -> bool {
    unsafe { (*(&raw const WEAPON)).accessories() >> bit & 1 != 0 }
}

/// Field 0 capacity, 1 charged cost, 2 reload, 3 charge, 4 cycle, 5 equip,
/// 6 uncharged energy, 7 uncharged speed in metres per second, 8 damage,
/// 9 piercing, 10 charged damage, 11 charged piercing, 12 head damage and
/// 13 accessory bits.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn weapon_rule(slot: usize, field: u32) -> u32 {
    if slot >= SLOTS {
        return 0;
    }
    let r = &RULES[slot];
    match field {
        0 => CAPACITY,
        1 => r.cost,
        2 => RELOAD as u32,
        3 => r.charge as u32,
        4 => r.cycle as u32,
        5 => r.equip as u32,
        6 => r.shot,
        7 => r.speed as u32,
        8 => r.hit.damage,
        9 => r.hit.piercing,
        10 => r.charged.damage,
        11 => r.charged.piercing,
        12 => r.hit.head,
        13 => r.accessories,
        _ => 0,
    }
}

// Volumes around the lift door's solid at rest (gameplay coordinates).
impl Player {
    /// Inside the slab's travel and up to 1 m beside it, up to its lintel.
    pub(super) fn under_door(&self, d: &Solid) -> bool {
        self.within([d[0] - 1., d[1] - PLAYER_RADIUS, d[2]], [d[3] + 1., d[4] + PLAYER_RADIUS, d[5]])
    }

    /// Within 2.4 m of either face and 40 cm of either side.
    pub(super) fn in_reach(&self, d: &Solid) -> bool {
        self.within([d[0] - 0.4, d[1] - 2.4, d[2]], [d[3] + 0.4, d[4] + 2.4, d[5]]) && !self.under_door(d)
    }

    /// The feet within 80 cm of a pickup's base and the body overlapping it
    /// in height (#156): a body on another floor never collects it.
    pub(super) fn touches_pickup(&self, [x, y, z]: Vec3) -> bool {
        self.within([x - 0.8, y - 0.8, z + 0.3], [x + 0.8, y + 0.8, z + 1.])
    }
}

/// The slab's height in metres at `lift` of its travel.
pub(super) fn raised(lift: f32) -> f32 {
    smooth(lift) * LIFT_HEIGHT
}

impl Door {
    /// How far the slab is raised, in metres.
    pub(super) fn height(&self) -> f32 {
        raised(self.lift)
    }

    pub(super) fn interact(&mut self, player: &Player, door: &Solid) {
        if player.in_reach(door) {
            self.opening = !self.opening;
        }
    }

    /// One tick.
    pub(super) fn advance(&mut self, player: &Player, door: &Solid) {
        if player.under_door(door) {
            self.opening = true;
        }
        self.lift = sat(self.lift + if self.opening { DT * 1.5 } else { -DT * 1.5 });
    }
}

#[cfg(test)]
#[path = "tests/gameplay.rs"]
mod tests;
