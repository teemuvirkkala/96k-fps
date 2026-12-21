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
/// milliseconds. A weapon with no charge time ignores the secondary trigger,
/// which src/weapons.js may bind to a scope instead. `shot` is the energy of
/// an uncharged shot and `cost` the energy of a full High Power release.
/// `accessories` has one bit per name in src/weapon-data.js.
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
}

include!(concat!(env!("OUT_DIR"), "/rules.rs"));
const SLOTS: usize = RULES.len();
// weapon_update packs the slot into 3 bits and the energy into 7.
const _: () = {
    // Base gun plus up to three carried attachments.
    assert!(SLOTS > 0 && SLOTS <= 4 && CAPACITY <= 127);
    let mut i = 0;
    while i < SLOTS {
        assert!(RULES[i].cost <= CAPACITY && RULES[i].shot > 0 && RULES[i].shot <= CAPACITY);
        i += 1;
    }
};

/// weapon_event results. Input presents them; it never predicts them.
pub const IGNORED: u32 = 0;
pub const ACCEPTED: u32 = 1;
pub const CHARGING: u32 = 2;
pub const CANCELLED: u32 = 3;
pub const INSUFFICIENT: u32 = 4;

/// A committed shot: everything its bolt needs, fixed at fire time.
#[derive(Clone, Copy)]
pub struct Shot {
    pub slot: usize,
    pub power: f32,
    pub hit: Hit,
    pub speed: f32,
    pub caliber: f32,
}

/// Weapon timing is independent of rendering and receives every input edge
/// with its browser timestamp, so a complete tap between frames is retained.
pub struct Weapon {
    slot: usize,
    charging: bool,
    charge_start: f32,
    pending: bool,
    pending_power: f32,
    energy: u32,
    ready: f32,
    next: f32,
}

impl Weapon {
    pub const fn new() -> Self {
        Self {
            slot: 0,
            charging: false,
            charge_start: 0.,
            pending: false,
            pending_power: 0.,
            energy: CAPACITY,
            ready: 0.,
            next: 0.,
        }
    }

    fn fraction(elapsed: f32, total: f32) -> f32 {
        (elapsed / total).clamp(0., 1.)
    }

    pub fn event(&mut self, kind: u32, at: f32) -> u32 {
        let rule = &RULES[self.slot];
        let energy = &mut self.energy;
        if kind == 16 {
            self.pending = false;
            self.charging = false;
            if *energy > 0 && *energy < CAPACITY {
                *energy = 0;
                self.ready = at + RELOAD;
            }
        } else if kind & 8 != 0 {
            self.pending = false;
            self.charging = false;
        } else if kind & 1 != 0 {
            if self.pending || self.charging || at < self.next {
                return IGNORED;
            }
            let secondary = kind & 2 != 0;
            if secondary && rule.charge == 0. {
                return IGNORED;
            }
            // Leftover energy stays for a cheaper mode or shot.
            if *energy < if secondary { rule.cost } else { rule.shot } {
                return INSUFFICIENT;
            }
            if secondary {
                self.charging = true;
                self.charge_start = at;
                return CHARGING;
            }
            self.pending = true;
            self.pending_power = 0.;
            return ACCEPTED;
        } else if kind & 2 != 0 && self.charging {
            self.charging = false;
            if kind & 4 == 0 && at - self.charge_start >= rule.charge {
                self.pending_power = 1.;
                self.pending = true;
                return ACCEPTED;
            }
            return CANCELLED;
        }
        IGNORED
    }

    /// Change attachment mode. Shots wait until the new weapon is in place.
    pub fn select(&mut self, slot: usize, at: f32) -> bool {
        if slot >= SLOTS || slot == self.slot {
            return false;
        }
        self.pending = false;
        self.charging = false;
        self.slot = slot;
        self.next = at + RULES[slot].equip;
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

    // Bits 29..31 slot, 22..28 energy, 21 shot, 11..20 power, 10 reloading,
    // 0..9 charge or remaining cooldown. A committed shot is returned once.
    pub fn update(&mut self, now: f32) -> (u32, Option<Shot>) {
        if self.energy == 0 && now >= self.ready {
            self.energy = CAPACITY;
        }
        let rule = &RULES[self.slot];
        let mut shot = None;
        if self.pending {
            self.pending = false;
            let power = self.pending_power;
            let cost = if power == 1. { rule.cost } else { rule.shot };
            // Acceptance checked the cost; never spend what is not there.
            if self.energy >= cost {
                self.energy -= cost;
                if self.energy == 0 { self.ready = now + RELOAD; }
                self.next = now + rule.cycle;
                shot = Some(Shot {
                    slot: self.slot,
                    power,
                    hit: if power == 1. { rule.charged } else { rule.hit },
                    // Charge travels at half its mode's compiled speed.
                    speed: if power == 1. { rule.speed * 0.5 } else { rule.speed },
                    caliber: rule.caliber,
                });
            }
        }
        let reloading = self.energy == 0;
        let charge = if reloading {
            Self::fraction(self.ready - now, RELOAD)
        } else if self.charging {
            Self::fraction(now - self.charge_start, rule.charge)
        } else {
            0.
        };
        let power = shot.map_or(0., |s| s.power);
        ((self.slot as u32) << 29 | self.energy << 22 | (shot.is_some() as u32) << 21
            | ((power * 1000.) as u32) << 11
            | (reloading as u32) << 10
            | (charge * 1000.) as u32, shot)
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
    const A: f32 = -0.983;
    let b = sqrtf(1. - A * A);
    let [x, y, z] = MUZZLES[slot];
    let d = A * x + b * z;
    let k = 435. / (4.7 - d);
    let aspect = if aspect > 0. { aspect } else { 1. };
    let mut dy = if aspect < 1. { 300. / aspect - 300. } else { 0. };
    if narrow {
        dy -= (41. / aspect).min(72.);
    }
    let across = if narrow { 0.84 } else { 1.72 };
    ((across - b * x + A * z) * k, dy - (y - 2.18 - scope * 3. - 0.29 * d) * k)
}

/// Returns IGNORED, ACCEPTED, CHARGING, CANCELLED or INSUFFICIENT.
#[unsafe(no_mangle)]
pub extern "C" fn weapon_event(kind: u32, at: f32) -> u32 {
    // SAFETY: the single-threaded wasm instance serializes JS event calls.
    unsafe { (&mut *(&raw mut WEAPON)).event(kind, at) }
}

/// Commit at most one shot and launch its bolt from the current camera.
#[unsafe(no_mangle)]
pub extern "C" fn weapon_update(now: f32) -> u32 {
    // SAFETY: the single-threaded wasm instance serializes JS frame calls.
    let (bits, shot) = unsafe { (&mut *(&raw mut WEAPON)).update(now) };
    if let Some(shot) = shot {
        launch(&shot);
    }
    bits
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_select(slot: usize, at: f32) -> bool {
    // SAFETY: the single-threaded wasm instance serializes JS event calls.
    unsafe { (&mut *(&raw mut WEAPON)).select(slot, at) }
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

impl Player {
    pub(super) fn under_door(&self) -> bool {
        self.pos[1] > DOOR_BACK - PLAYER_RADIUS && self.pos[1] < DOOR_FRONT + PLAYER_RADIUS
    }

    pub(super) fn in_reach(&self) -> bool {
        ab(self.pos[0]) < 1.9 && ab(self.pos[1] + 12.2) < 2.5 && !self.under_door()
    }

    // Resolve one axis at a time against the room and expanded rectangles.
    pub(super) fn move_axis(
        &mut self,
        solids: &[[f32; 4]],
        axis: usize,
        d: f32,
        low: f32,
        high: f32,
    ) {
        const R: f32 = PLAYER_RADIUS;
        self.pos[axis] = mx(low + R, mn(high - R, self.pos[axis] + d));
        for s in solids {
            let [x, z] = self.pos;
            if x > s[0] - R && x < s[2] + R && z > s[1] - R && z < s[3] + R {
                self.pos[axis] = if d > 0. { s[axis] - R } else { s[axis + 2] + R };
            }
        }
    }
}

impl Door {
    pub(super) fn interact(&mut self, player: &Player) {
        if player.in_reach() {
            self.opening = !self.opening;
        }
    }

    pub(super) fn advance(&mut self, player: &Player, dt: f32) {
        if player.under_door() {
            self.opening = true;
        }
        self.lift = sat(self.lift + if self.opening { dt * 1.5 } else { -dt * 1.5 });
    }
}

impl FrameOutput {
    pub(super) fn row(&mut self, r: usize, x: f32, y: f32, z: f32, w: f32) {
        self.values[FRAME_VIEW_START + r] = x;
        self.values[FRAME_VIEW_START + FRAME_ROW_STRIDE + r] = y;
        self.values[FRAME_VIEW_START + 2 * FRAME_ROW_STRIDE + r] = z;
        self.values[FRAME_VIEW_START + 3 * FRAME_ROW_STRIDE + r] = w;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
            assert_eq!(heavy.against(armor, false), 150);
        }
        assert_eq!(charged.against(2, false), 100);
        assert_eq!(charged.against(3, false), 0, "piercing 2 cannot hurt armor 3");
        // Equal piercing deals full damage; the head value applies only on a head hit.
        assert_eq!(sniper.against(1, false), 10);
        assert_eq!(sniper.against(1, true), 50);
        assert_eq!(sniper.against(0, true), 50);
        assert_eq!(normal.against(0, true), 3, "a mode without a head value keeps its damage");
    }

    #[test]
    fn fresh_doors_take_three_charged_or_two_heavy_hits() {
        let hits = |hit: Hit, armor: u32| {
            let mut hp = 300u32;
            for n in 1..=20 {
                hp = hp.saturating_sub(hit.against(armor, false));
                if hp == 0 {
                    return Some(n);
                }
            }
            None
        };
        assert_eq!(hits(RULES[0].charged, 2), Some(3));
        assert_eq!(hits(RULES[0].charged, 3), None);
        assert_eq!(hits(RULES[2].hit, 2), Some(2));
        assert_eq!(hits(RULES[2].hit, 3), Some(2));
        assert_eq!(hits(RULES[0].hit, 2), None);
        assert_eq!(hits(RULES[1].hit, 2), None);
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
