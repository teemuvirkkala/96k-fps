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
/// times are milliseconds of the game's clock (src/clock.rs), as f64: f32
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
#[unsafe(no_mangle)]
pub extern "C" fn weapon_event(kind: usize, at: f64) -> usize {
    let now = advance_to(at);
    // SAFETY: the single-threaded wasm instance serializes JS event calls.
    let (answer, shot) = unsafe { (&mut *(&raw mut WEAPON)).event(kind, now) };
    if let Some(shot) = shot {
        launch(&shot, now);
    }
    answer
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_select(slot: usize, at: f64) -> bool {
    let now = advance_to(at);
    // SAFETY: the single-threaded wasm instance serializes JS event calls.
    unsafe { (&mut *(&raw mut WEAPON)).select(slot, now) }
}

/// Scope progress (field 0) or zoom (field 1) now, for drawing.
#[unsafe(no_mangle)]
pub extern "C" fn weapon_scope(field: u32) -> f32 {
    let (w, now) = unsafe { (&*(&raw const WEAPON), (*(&raw const STATE)).clock.ms()) };
    if field == 0 { w.scope(now) } else { w.zoom(now) }
}

/// Bits 0..7 displayed count, 8..15 displayed capacity.
#[unsafe(no_mangle)]
pub extern "C" fn weapon_hud() -> u32 {
    unsafe { (*(&raw const WEAPON)).hud() }
}

/// Whether the active mode allows accessory `bit` (see src/weapon-data.js).
#[unsafe(no_mangle)]
pub extern "C" fn weapon_accessory(bit: u32) -> bool {
    unsafe { (*(&raw const WEAPON)).accessories() >> bit & 1 != 0 }
}

/// Field 0 capacity, 1 charged cost, 2 reload, 3 charge, 4 cycle, 5 equip,
/// 6 uncharged energy, 7 uncharged speed in metres per second, 8 damage,
/// 9 piercing, 10 charged damage, 11 charged piercing, 12 head damage and
/// 13 accessory bits.
#[unsafe(no_mangle)]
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
    /// Inside the slab's travel, across the whole width, up to its lintel.
    pub(super) fn under_door(&self, d: &Solid) -> bool {
        self.within([-1e3, d[1] - PLAYER_RADIUS, d[2]], [1e3, d[4] + PLAYER_RADIUS, d[5]])
    }

    /// Within 2.4 m of either face and 40 cm of either side.
    pub(super) fn in_reach(&self, d: &Solid) -> bool {
        self.within([d[0] - 0.4, d[1] - 2.4, d[2]], [d[3] + 0.4, d[4] + 2.4, d[5]]) && !self.under_door(d)
    }

    /// The feet within 80 cm of a boost's base and the body overlapping it
    /// in height (#156): a body on another floor never collects it.
    pub(super) fn touches_boost(&self, [x, y, z]: Vec3) -> bool {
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
mod tests {
    use super::*;

    #[test]
    fn the_boost_is_collected_only_from_its_own_floor() {
        // The original level (CONNECTED=0) has no terminal and no boost.
        if !TERMINAL {
            return;
        }
        let boost = ENTITIES.iter().find(|s| s.kind == Kind::Boost).map(|s| Entity::new(s).at).unwrap();
        assert!(boost[2] >= 4., "the boost stands in the upper store");
        let touches = |dx: f32, dz: f32| Player { pos: [boost[0] + dx, boost[1], boost[2] + dz], vz: 0., airborne: false, yaw: 0., pitch: 0. }.touches_boost(boost);
        assert!(touches(0., 0.) && touches(0.7, 0.));
        assert!(!touches(0.9, 0.));
        // Directly below on the lower floor, or above with feet past its top.
        assert!(!touches(0., -boost[2]) && !touches(0., -2.));
        assert!(!touches(0., 1.));
    }

    #[test]
    fn piercing_against_armor_and_head_hits() {
        let normal = RULES[0].hit;
        let charged = RULES[0].charged;
        let sniper = RULES[1].hit;
        let heavy = RULES[2].hit;
        // Doors: armor 2 normal, 3 reinforced.
        for armor in [2, 3] {
            assert_eq!(normal.against(armor, false), 0);
            assert_eq!(sniper.against(armor, true), 0);
            assert_eq!(heavy.against(armor, false), 200);
        }
        assert_eq!(charged.against(2, false), 100);
        assert_eq!(charged.against(3, false), 0, "piercing 2 cannot hurt armor 3");
        // Equal piercing deals full damage; the head value applies only on a head hit.
        assert_eq!(sniper.against(1, false), 10);
        assert_eq!(sniper.against(1, true), 50);
        assert_eq!(sniper.against(0, true), 50);
        assert_eq!(normal.against(0, true), 3, "a mode without a head value keeps its damage");
    }

    /// Body hits that use up `hp` behind `armor`, if they ever do.
    fn hits_to_break(hit: Hit, mut hp: u32, armor: u32) -> Option<u32> {
        for n in 1..=20 {
            hp = hp.saturating_sub(hit.against(armor, false));
            if hp == 0 {
                return Some(n);
            }
        }
        None
    }

    // The two tables of #232.
    #[test]
    fn every_damageable_entity_has_its_hit_points_and_armor() {
        for (i, s) in ENTITIES.iter().enumerate() {
            let expected = match s.kind {
                Kind::Cargo | Kind::Lamp => (100, 2),
                Kind::Lift => (300, 2),
                // The page's bay door starts damaged; BREACH=1 reinforces a
                // fresh one, and the original level's sealed door is plain.
                Kind::Slab if s.armor == 3 || !TERMINAL => (300, s.armor),
                Kind::Slab => (200, 2),
                Kind::Boost => (0, entity::IMMUNE),
            };
            assert_eq!((s.hp, s.armor), expected, "entity {i}: {s:?}");
            // The table's order: a crate directly follows what carries it.
            assert!(s.on < i as i8 && (s.on < 0 || ENTITIES[i - 1].on >= s.on || i as i8 == s.on + 1), "entity {i}: {s:?}");
        }
        let count = |k: Kind| ENTITIES.iter().filter(|s| s.kind == k).count();
        assert_eq!((count(Kind::Lamp), count(Kind::Lift), count(Kind::Slab)), (BREAKABLE, 1, 1));
        assert_eq!((ENTITIES[LIGHT].kind, ENTITIES[LIFT].kind, ENTITIES[FIXED_DOOR].kind), (Kind::Lamp, Kind::Lift, Kind::Slab));
        for shot in RULES.iter().flat_map(|r| [r.hit, r.charged]) {
            assert_eq!(hits_to_break(shot, 1, entity::IMMUNE as u32), None);
        }
    }

    #[test]
    fn hits_to_break_a_crate() {
        let shots = [RULES[0].hit, RULES[1].hit, RULES[0].charged, RULES[2].hit];
        let hits = |hp, armor| shots.map(|s| hits_to_break(s, hp, armor));
        assert_eq!(hits(60, 1), [None, Some(6), Some(1), Some(1)], "crate-a");
        assert_eq!(hits(100, 2), [None, None, Some(1), Some(1)], "a default crate");
        assert_eq!(hits(60, 0)[0], Some(20), "crate-a without armor");
    }

    #[test]
    fn destroying_an_entity_takes_what_stands_on_it() {
        // 0 carries 1, which carries 2; 0 also carries 3. 4 stands alone.
        let table = [-1, 0, 1, 0, -1].map(|on| Entity { hp: 9, on, ..Entity::NONE });
        for (id, last) in [(0, 3), (1, 2), (2, 2), (3, 3), (4, 4)] {
            let mut e = table;
            assert_eq!(entity::destroy(&mut e, id), last);
            for (i, e) in e.iter().enumerate() {
                assert_eq!(e.hp == 0, (id..=last).contains(&i), "{id}: {i}");
            }
        }
    }

    #[test]
    fn fresh_doors_take_three_charged_or_two_heavy_hits() {
        let hits = |hit: Hit, armor: u32| hits_to_break(hit, 300, armor);
        assert_eq!(hits(RULES[0].charged, 2), Some(3));
        assert_eq!(hits(RULES[0].charged, 3), None);
        assert_eq!(hits(RULES[2].hit, 2), Some(2));
        assert_eq!(hits(RULES[2].hit, 3), Some(2));
        assert_eq!(hits(RULES[0].hit, 2), None);
        assert_eq!(hits(RULES[1].hit, 2), None);
    }

    // Longrail is slot 1: scope accessory, 10x, 700 ms equip.
    fn longrail() -> Weapon {
        let mut w = Weapon::new();
        assert!(w.select(1, 0.));
        w
    }

    #[test]
    fn scope_waits_for_equip_and_rises_in_a_seventh_of_a_second() {
        let mut w = longrail();
        assert_eq!((RULES[1].zoom, RULES[1].equip), (10., 700.));
        w.event(3, 100.);
        assert_eq!(w.scope(700.), 0., "interrupted equip keeps the scope down");
        assert!((w.scope(750.) - 0.35).abs() < 1e-6);
        assert_eq!(w.scope(843.), 1.);
        assert_eq!(w.zoom(900.), 10.);
        assert!((w.zoom(750.) - (1. + 9. * 0.35 * 0.35)).abs() < 1e-5, "zoom eases in by progress squared");
        w.event(2, 1000.);
        assert!((w.scope(1050.) - 0.65).abs() < 1e-6);
        assert_eq!(w.zoom(2000.), 1., "release restores 1x");
    }

    #[test]
    fn scope_depends_on_actions_not_on_when_it_is_read() {
        // Rapid toggles of the Scope switch, read at two different schedules.
        let script = [(800., 128), (850., 128), (870., 128), (930., 256), (960., 512)];
        let run = |reads: &[f64]| {
            let mut w = longrail();
            let mut out = [0.; 8];
            let (mut i, mut k) = (0, 0);
            for t in (700..1200).step_by(10) {
                let t = t as f64;
                while i < script.len() && script[i].0 <= t { w.event(script[i].1, script[i].0); i += 1; }
                if reads.contains(&t) { let _ = w.scope(t); }
                if t % 100. == 0. { out[k] = w.zoom(t); k += 1; }
            }
            out
        };
        let sparse = run(&[]);
        let dense = run(&(700..1200).step_by(10).map(|t| t as f64).collect::<Vec<_>>());
        assert_eq!(sparse, dense, "exact: reads never move the scope");
        let mut w = longrail();
        for (t, k) in script { w.event(k, t); }
        assert!(w.scope(960.) > 0. && w.scope(960.) < 1., "inspect lowered it mid-rise");
    }

    #[test]
    fn scope_needs_the_accessory_and_switching_or_reset_lowers_it() {
        let mut w = Weapon::new();
        w.event(128, 0.);
        w.event(3, 0.);
        assert_eq!(w.scope(1000.), 0., "Splitrail has no scope");
        w.event(6, 1000.);
        let mut w = longrail();
        w.event(128, 700.);
        assert_eq!(w.scope(900.), 1.);
        assert!(w.select(2, 900.));
        assert!(w.scope(950.) < 1. && w.scope(1100.) == 0., "a switch drops the latch");
        let mut w = longrail();
        w.event(3, 700.);
        w.event(8, 800.);
        assert_eq!(w.scope(1000.), 0., "focus loss releases a held scope");
        let (answer, shot) = w.event(3, 1000.);
        assert!(answer == ANSWER_IGNORED && shot.is_none(), "the scope never fires");
        assert_eq!(w.update(1000.) & 1 << 21, 0);
    }

    #[test]
    fn muzzle_follows_layout_but_not_frame_state() {
        let wide = muzzle(0, 16. / 9., false, 0.);
        assert_eq!(wide, muzzle(0, 16. / 9., false, 0.));
        assert!(wide.0 > 0. && wide.1 > 0., "right of and below the crosshair");
        assert_ne!(muzzle(0, 16. / 9., true, 0.), wide);
        assert_eq!(muzzle(2, 1., false, 1.), (0., 0.));
    }
}
