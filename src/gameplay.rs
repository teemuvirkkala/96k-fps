use crate::*;
/// Weapon timing is independent of rendering and receives every input edge
/// with its browser timestamp, so a complete tap between frames is retained.
pub struct Weapon {
    charging: bool,
    charge_start: f32,
    pending: bool,
    pending_power: f32,
    ammo: u32,
    ready: f32,
}

impl Weapon {
    pub const fn new() -> Self {
        Self {
            charging: false,
            charge_start: 0.,
            pending: false,
            pending_power: 0.,
            ammo: 30,
            ready: 0.,
        }
    }

    fn energy(elapsed: f32) -> f32 {
        (elapsed / 3000.).clamp(0., 1.)
    }

    pub fn event(&mut self, kind: u32, at: f32) {
        if kind == 16 {
            self.pending = false;
            self.charging = false;
            if self.ammo > 0 && self.ammo < 30 {
                self.ammo = 0;
                self.ready = at + 3000.;
            }
        } else if kind & 8 != 0 {
            self.pending = false;
            self.charging = false;
        } else if kind & 1 != 0 {
            if kind & 2 != 0 {
                if self.ammo < 10 || self.pending || self.charging {
                    return;
                }
                self.charging = true;
                self.charge_start = at;
            } else if self.ammo > 0 && !self.charging && !self.pending {
                self.pending = true;
                self.pending_power = 0.;
            }
        } else if kind & 2 != 0 {
            if self.charging {
                if kind & 4 == 0 && at - self.charge_start >= 3000. {
                    self.pending_power = 1.;
                    self.pending = true;
                }
                self.charging = false;
            }
        }
    }

    // Bits 22..26 ammo, 21 shot, 11..20 power, 0..10 charge or remaining cooldown.
    pub fn update(&mut self, now: f32) -> u32 {
        if self.ammo == 0 && now >= self.ready {
            self.ammo = 30;
        }
        let shot = self.pending;
        let power = if shot { self.pending_power } else { 0. };
        if shot {
            self.pending = false;
            self.ammo -= if power == 1. { 10 } else { 1 };
            if self.ammo == 0 { self.ready = now + 3000.; }
        }
        let charge = if self.ammo == 0 {
            Self::energy(self.ready - now)
        } else if self.charging {
            Self::energy(now - self.charge_start)
        } else {
            0.
        };
        self.ammo << 22 | (shot as u32) << 21
            | ((power.clamp(0., 1.) * 1000.) as u32) << 11
            | (charge * 1000.) as u32
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_event(kind: u32, at: f32) {
    // SAFETY: the single-threaded wasm instance serializes JS event calls.
    unsafe { (&mut *(&raw mut WEAPON)).event(kind, at) }
}

#[unsafe(no_mangle)]
pub extern "C" fn weapon_update(now: f32) -> u32 {
    // SAFETY: the single-threaded wasm instance serializes JS frame calls.
    unsafe { (&mut *(&raw mut WEAPON)).update(now) }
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

    pub(super) fn destroy_cargo(&mut self, mask: u32) {
        self.destroyed |= mask;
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
