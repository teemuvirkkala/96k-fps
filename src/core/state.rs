//! The state of the core and what one start, tick and frame do with it. The game
//! holds a `Core`, calls these from its own and adds its rules around them.
use super::clock::{Clock, DT};
use super::collision::Collision;
use super::door::{raised, Door};
use super::geometry::Mesh;
use super::layout::*;
use super::level::{DOORS, FAR, LEVELS, LIFTED, LIFTS, SPAWN};
use super::light_pack;
use super::lighting::{host, steady, Lighting, BAKE_PARTS};
use super::lights::Light;
use super::materials::{Materials, DEFAULT_SIZE};
use super::math::{cs, mn, mx, rnd, sn, sqr, Vec3};
use super::movement::{to_render, Player, Support};

/// How fast a player walks, in m/s.
pub(super) const WALK: f32 = 4.5;

pub(super) struct FrameOutput {
    pub(super) values: [f32; FRAME_LEN],
    // JS has read this frame's changes and impacts: the next call starts new ones.
    pub(super) read: bool,
}

impl FrameOutput {
    /// Add to the changes or events (`slot`) that the next frame reports.
    pub(super) fn report(&mut self, slot: usize, bits: usize) {
        let v = &mut self.values[slot];
        *v = (*v as usize | bits) as f32;
    }
}

// Keep static storage zeroed so the linker can omit the large buffers.
// An initial value for even one field would put the whole struct in the file.
// The small fields come first and the vertices last: an address over 1 MiB takes a
// byte more in the code.
#[repr(C)]
pub(super) struct Core {
    pub(super) player: Player,
    pub(super) doors: [Door; DOORS],
    pub(super) near: usize, // the one of them that the page draws
    pub(super) gone: u64, // the targets that the level was last built without, a bit each
    pub(super) frame: FrameOutput,
    pub(super) clock: Clock,
    // What the player holds: movement bits and the stick, right and forward.
    pub(super) keys: u32,
    pub(super) stick: [f32; 2],
    // The feet and the door's lift one tick ago. Frames draw between them and
    // the present, and nothing else reads them.
    before: (Vec3, f32),
    pub(super) materials: Materials,
    pub(super) lighting: Lighting,
    pub(super) collision: Collision,
    pub(super) mesh: Mesh,
}

impl Core {
    pub(super) const NEW: Core = Core {
        player: Player { pos: [0.; 3], vz: 0., airborne: false, yaw: 0., pitch: 0. },
        doors: [Door::NEW; DOORS],
        near: 0,
        mesh: Mesh::NEW,
        collision: Collision::NEW,
        gone: 0,
        lighting: Lighting::NEW,
        materials: Materials::NEW,
        frame: FrameOutput { values: [0.; FRAME_LEN], read: false },
        clock: Clock::NEW,
        keys: 0,
        stick: [0.; 2],
        before: ([0.; 3], 0.),
    };

    /// Make the materials with maps of `size`² texels and set the clock to 0. Other sizes
    /// than 256, 512 and 1024 use the build's default, large-map diagnostics included.
    /// Returns false when memory cannot grow. `start` and `Lighting::bake` come next.
    pub(super) fn load(&mut self, size: i32) -> bool {
        let side = match size {
            256 | 512 | 1024 => size as usize,
            _ => DEFAULT_SIZE,
        };
        if !self.materials.allocate(side) {
            return false;
        }
        self.materials.generate();
        self.clock = Clock::NEW;
        self.keys = 0;
        self.stick = [0.; 2];
        // Forget the last game's footprints: a new one bakes the whole map.
        self.collision.nfeet = 0;
        true
    }

    /// Where the page reads what PTR_* in src/layout.rs names. Only forms the address.
    ///
    /// # Safety
    /// `s` must point to a `Core` in static storage.
    pub(super) unsafe fn ptr(s: *mut Core, i: usize) -> *mut u8 {
        // SAFETY: as above, and no reference to a field outlives its line.
        unsafe {
            match i {
                PTR_ALBEDO => (*s).materials.albedo.ptr(),
                PTR_NORMALS => (*s).materials.normals.ptr(),
                PTR_VERTICES => (&raw mut (*s).mesh.verts).cast(),
                PTR_FRAME => (&raw mut (*s).frame.values).cast(),
                PTR_PROBES => (&raw mut (*s).lighting.probe).cast(),
                PTR_DETAIL => (&raw mut (*s).materials.detail).cast(),
                PTR_BLOCKS => (*s).materials.blocks,
                PTR_LAMPS => (&raw mut (*s).lighting.level.buffer).cast(),
                PTR_STALE => (&raw mut (*s).lighting.stale).cast(),
                PTR_FILL => (&raw mut (*s).lighting.fill).cast(),
                #[cfg(feature = "diagnostics")]
                PTR_HEIGHT => (*s).materials.height.ptr(),
                // Unknown selectors historically alias contact, including height in production.
                _ => (&raw mut (*s).collision.contact).cast(),
            }
        }
    }

    /// Put the player, the doors, the lights and the frame back as a new game has
    /// them. What the player holds stays held, and the clock and the baked light are
    /// the caller's. The level is built next, with `rebuild`.
    pub(super) fn start(&mut self) {
        self.player = Player { pos: SPAWN, vz: 0., airborne: false, yaw: 0., pitch: 0. };
        self.doors = [Door::NEW; DOORS];
        self.near = 0;
        self.settle();
        self.lighting.level.unpack(LEVELS[0]);
        self.lighting.stale = !0;
        self.frame.values.fill(0.);
        self.frame.read = false;
    }

    /// Draw the player and the door where they are, not on the way there.
    pub(super) fn settle(&mut self) {
        self.before = (self.player.pos, self.doors[self.near].lift);
    }

    /// Bring the clock to `at`, a time of the page's clock in milliseconds. Returns
    /// whether JS has read the last frame, whose changes then end.
    pub(super) fn pass(&mut self, at: f64) -> bool {
        let read = core::mem::take(&mut self.frame.read);
        if read {
            self.frame.values[WORLD_CHANGES] = 0.;
            self.lighting.stale = 0;
        }
        self.clock.pass(at);
        read
    }

    /// Turn the view, between ticks.
    pub(super) fn turn(&mut self, dyaw: f32, dpitch: f32) {
        self.player.yaw += dyaw;
        self.player.pitch = mx(-1.5, mn(1.5, self.player.pitch - dpitch));
    }

    /// The first half of a tick: the doors that work move. Returns how far the player
    /// goes with what they hold, if `free`, at `speed` in m/s.
    #[inline(never)] // packs smaller, and the size report can tell it from the game's
    pub(super) fn step(&mut self, free: bool, speed: f32, works: impl Fn(usize) -> bool) -> [f32; 2] {
        let s = self;
        s.settle();
        let held = |bit: u32| ((s.keys >> bit) & 1) as f32;
        let (strafe, fwd) = if free { (held(0) - held(1) + s.stick[0], held(2) - held(3) + s.stick[1]) } else { (0., 0.) };
        let l = strafe * strafe + fwd * fwd;
        let (sy, cy) = (sn(s.player.yaw), cs(s.player.yaw));
        let k = speed * DT / if l > 1. { sqr(l) } else { 1. };
        // Reverse if someone enters the closing door's travel.
        let c = &mut s.collision;
        if LIFTED {
            for (i, door) in s.doors.iter_mut().enumerate() {
                let r = c.lift[i];
                if works(i) {
                    door.advance(&s.player, &r);
                }
                // The slab's solid rises with it before the move, so the body passes
                // once the underside clears its head.
                let lift = door.height();
                if c.moving[i] < c.nsolid {
                    c.solid[c.moving[i]] = [r[0], r[1], r[2] + lift, r[3], r[4], r[5] + lift];
                }
            }
        }
        [(cy * strafe + sy * fwd) * k, (cy * fwd - sy * strafe) * k]
    }

    /// The second half: the player moves by `d`, over the level and `ground`.
    pub(super) fn walk(&mut self, d: [f32; 2], ground: Option<Support>) {
        let c = &mut self.collision;
        let mut n = c.nsupport;
        if let Some(ground) = ground {
            c.support[n] = ground;
            n += 1;
        }
        self.player.walk(&c.solid[..c.nsolid], &c.support[..n], d, DT);
    }

    /// Write what to draw at `now`, in milliseconds of the clock: view-projection, eye
    /// and time, the door's height, the room and the lamps' live power. The eye is
    /// `height` over the feet and, as the door, lies between the last two ticks.
    /// `lamp` says whether a lamp is hidden, so that it gives no light, and whether it
    /// is broken. The baked light follows the lamps if `bounce`.
    pub(super) fn view(&mut self, now: f64, aspect: f32, height: f32, bounce: bool, lamp: impl Fn(usize, &Light) -> (bool, bool)) {
        let s = self;
        let part = s.clock.part();
        let between = |a: f32, b: f32| a + (b - a) * part;
        let ([ax, ay, az], [bx, by, bz]) = (s.before.0, s.player.pos);
        let [ex, ey, ez] = to_render([between(ax, bx), between(ay, by), between(az, bz) + height]);
        let view = camera(s.player.yaw, s.player.pitch, [ex, ey, ez], aspect);
        s.frame.values[..FRAME_VIEW_LEN].copy_from_slice(&view);
        let t = if cfg!(feature = "diagnostics") { 0. } else { (now / 1000.) as f32 };
        let lift = if LIFTED { raised(between(s.before.1, s.doors[s.near].lift)) } else { 0. };
        if s.frame.values[DOOR_HEIGHT] != lift {
            s.frame.values[DOOR_HEIGHT] = lift;
            s.frame.report(WORLD_CHANGES, LIFT_MOVED);
        }
        if LIFTED {
            if s.doors[s.near].shadow != lift {
                s.unshadow(s.mesh.targets[LIFTS[s.near]]);
            }
            // The page draws every lift at the height of the near one, so a map drawn
            // now may show another at that height until that one is near.
            for i in 0..DOORS {
                if s.lighting.stale & s.shining(s.mesh.targets[LIFTS[i]]) != 0 {
                    s.doors[i].shadow = lift;
                }
            }
        }
        // The room the eye is in and the box it fills, turned to render axes.
        let room = host(s.lighting.level.hosts(), [ex, ey, ez]);
        // Before a level is there, an empty one.
        let v = s.lighting.level.host[room].volume.map(|v| v as f32 / 100.);
        let fr = &mut s.frame.values;
        fr[FRAME_EYE_START..FRAME_EYE_START + 4].copy_from_slice(&[ex, ey, ez, t]);
        fr[ROOM_START..ROOM_START + 6].copy_from_slice(&[v[0], v[2], -v[4], v[3], v[5], -v[1]]);
        fr[ROOM] = room as f32;
        // Every lamp's live power.
        let mut on = [1.; BAKE_PARTS - 1];
        let mut changed = 0u64;
        let light_pack::Level { lights, buffer, .. } = &mut s.lighting.level;
        for (i, (l, row)) in lights.iter().zip(&mut buffer.lamps).enumerate() {
            let (hidden, broken) = lamp(i, l);
            // A failing tube goes dark in bursts, panel and light together.
            let live = if broken || l.flicker && rnd((t * 1.5) as i32, 1, 5) > 0.6 && rnd((t * 15.) as i32, 0, 5) > 0.5 { 0. } else { 1. };
            if i < BAKE_PARTS - 1 {
                on[i] = live;
            }
            let power = if hidden { 0. } else { steady(l) * live };
            // A dark tube may break: that changes no power.
            let broken = broken as u8 as f32;
            changed |= ((power != row.colour[3] || broken != row.clips[0][light_pack::BROKEN]) as u64) << i;
            row.colour[3] = power;
            row.clips[0][light_pack::BROKEN] = broken;
        }
        let relit = changed & buffer.lists[room][0] != 0;
        s.frame.report(WORLD_CHANGES, (changed != 0) as usize * LAMPS_CHANGED + relit as usize * ROOM_RELIT);
        // Bounce light follows the panels that light it: sum the bake's parts
        // again when one goes dark or comes back, and tell JS to upload them.
        if on != s.lighting.on && bounce {
            s.lighting.combine(on);
            s.frame.report(WORLD_CHANGES, PROBES_CHANGED);
        }
    }
}

/// View-projection rows for a pose, as four vec4 columns.
pub(super) fn camera(yaw: f32, pitch: f32, [ex, ey, ez]: Vec3, aspect: f32) -> [f32; FRAME_VIEW_LEN] {
    let (sy, cy, sp, cp) = (sn(yaw), cs(yaw), sn(pitch), cs(pitch));
    let (fx, fy, fz) = (sy * cp, sp, -cy * cp);
    let (rx, rz) = (cy, sy);
    let (ux, uy, uz) = (-sy * sp, cp, cy * sp);
    let (f, n, far) = (FOCAL, 0.05, FAR);
    let (fa, fb) = if aspect < 1. {
        (f, f * aspect)
    } else {
        (f / aspect, f)
    };
    let A = (far + n) / (n - far);
    let Bz = 2. * far * n / (n - far);
    let dot = fx * ex + fy * ey + fz * ez;
    [
        rx * fa, ux * fb, -fx * A, fx,
        0., uy * fb, -fy * A, fy,
        rz * fa, uz * fb, -fz * A, fz,
        -(rx * ex + rz * ez) * fa, -(ux * ex + uy * ey + uz * ez) * fb, dot * A + Bz, -dot,
    ]
}
