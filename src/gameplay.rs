use crate::*;
/// One row per mode, indexed like `weapons` in src/weapons.js. Times are
/// milliseconds. A weapon with no charge time ignores the secondary trigger,
/// which src/weapons.js may bind to a scope instead. `shot` is the energy of
/// an uncharged shot and `heavy` gives it the heavy impact capability.
pub struct Rule {
    pub cost: u32,
    pub shot: u32,
    pub heavy: bool,
    pub speed: f32,
    pub caliber: f32,
    pub charge: f32,
    pub cycle: f32,
    pub equip: f32,
}

include!(concat!(env!("OUT_DIR"), "/rules.rs"));
const SLOTS: usize = RULES.len();
// weapon_update packs the slot into 3 bits and the ammo into 7.
const _: () = {
    // Base gun plus up to three carried attachments.
    assert!(SLOTS > 0 && SLOTS <= 4 && CAPACITY <= 127);
    let mut i = 0;
    while i < SLOTS {
        assert!(RULES[i].cost <= CAPACITY && RULES[i].shot > 0 && RULES[i].shot <= CAPACITY);
        i += 1;
    }
};

/// Weapon timing is independent of rendering and receives every input edge
/// with its browser timestamp, so a complete tap between frames is retained.
pub struct Weapon {
    slot: usize,
    charging: bool,
    charge_start: f32,
    pending: bool,
    pending_power: f32,
    ammo: u32,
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
            ammo: CAPACITY,
            ready: 0.,
            next: 0.,
        }
    }

    fn energy(elapsed: f32, total: f32) -> f32 {
        (elapsed / total).clamp(0., 1.)
    }

    pub fn projectile_rule(&self) -> &'static Rule {
        &RULES[self.slot]
    }

    pub fn event(&mut self, kind: u32, at: f32) {
        let rule = &RULES[self.slot];
        let ammo = &mut self.ammo;
        if kind == 16 {
            self.pending = false;
            self.charging = false;
            if *ammo > 0 && *ammo < CAPACITY {
                *ammo = 0;
                self.ready = at + RELOAD;
            }
        } else if kind & 8 != 0 {
            self.pending = false;
            self.charging = false;
        } else if kind & 1 != 0 {
            if self.pending || self.charging || at < self.next {
                return;
            }
            if kind & 2 != 0 {
                if rule.charge > 0. && *ammo >= rule.cost {
                    self.charging = true;
                    self.charge_start = at;
                }
            } else if *ammo >= rule.shot {
                self.pending = true;
                self.pending_power = 0.;
            }
        } else if kind & 2 != 0 {
            if self.charging {
                if kind & 4 == 0 && at - self.charge_start >= rule.charge {
                    self.pending_power = 1.;
                    self.pending = true;
                }
                self.charging = false;
            }
        }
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

    // Bits 29..31 slot, 22..28 ammo, 21 shot, 11..20 power, 10 heavy impact,
    // 0..9 charge or remaining cooldown.
    pub fn update(&mut self, now: f32) -> u32 {
        if self.ammo == 0 && now >= self.ready {
            self.ammo = CAPACITY;
        }
        let rule = &RULES[self.slot];
        let ammo = &mut self.ammo;
        let shot = self.pending;
        let power = if shot { self.pending_power } else { 0. };
        if shot {
            self.pending = false;
            *ammo -= if power == 1. { rule.cost } else { rule.shot };
            if *ammo == 0 { self.ready = now + RELOAD; }
            self.next = now + rule.cycle;
        }
        let charge = if *ammo == 0 {
            Self::energy(self.ready - now, RELOAD)
        } else if self.charging {
            Self::energy(now - self.charge_start, rule.charge)
        } else {
            0.
        };
        (self.slot as u32) << 29 | *ammo << 22 | (shot as u32) << 21
            | ((power.clamp(0., 1.) * 1000.) as u32) << 11
            | ((shot && power < 1. && rule.heavy) as u32) << 10
            | (charge * 1000.) as u32
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_event(kind: u32, at: f32) -> bool {
    // SAFETY: the single-threaded wasm instance serializes JS event calls.
    unsafe {
        let weapon = &mut *(&raw mut WEAPON);
        let before = weapon.charging;
        weapon.event(kind, at);
        !before && weapon.charging
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_update(now: f32) -> u32 {
    // SAFETY: the single-threaded wasm instance serializes JS frame calls.
    unsafe { (&mut *(&raw mut WEAPON)).update(now) }
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_select(slot: usize, at: f32) -> bool {
    // SAFETY: the single-threaded wasm instance serializes JS event calls.
    unsafe { (&mut *(&raw mut WEAPON)).select(slot, at) }
}

/// Field 0 magazine, 1 charged cost, 2 reload, 3 charge, 4 cycle, 5 equip,
/// 6 uncharged energy and 7 uncharged speed in metres per second.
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
