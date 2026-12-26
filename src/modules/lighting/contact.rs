//! The contact map: how near every spot of the baked room is to what stands on it.
use super::layout::{CONTACT_H, CONTACT_W};
use super::map::{BAKED_ROOM, CONTACT_AT};
use super::math::{mn, mx, sat, sqr};

pub(super) const CW: usize = CONTACT_W;
pub(super) const CH: usize = CONTACT_H;

// ---------------------------------------------------------------- contact map
//
// Contact darkening, baked top-down over the corridor in 5 cm texels (texel
// edges fall on the footprints' edges, which are on a 5 cm grid). room.frag
// darkens the bounce light within 20 cm of a contact:
//   r: signed distance to the nearest foot standing on the floor or to the
//      base of a wall, negative inside: for faces turned up at the floor
//   g: the same for feet standing on a box (a stacked crate, a rib): for faces
//      turned up above the floor. A box's own top is inside its foot: unshaded.
//   b: height of the surface there, in cm: for the other faces, which room.frag
//      samples 5 cm out along the normal, onto the surface they stand on.
// Signed distances (the union's is the minimum) interpolate through 0 exactly
// at an edge, so the linear filter adds no halo.
pub(super) struct Contact {
    pub(super) feet: [[f32; 6]; 32], // contact footprints (low xyz, high xyz)
    pub(super) texels: [[u8; 4]; CW * CH],
    pub(super) nfeet: usize,
}

impl Contact {
    pub(super) const NEW: Contact = Contact { feet: [[0.; 6]; 32], texels: [[0; 4]; CW * CH], nfeet: 0 };

    pub(super) fn foot(&mut self, x: f32, y: f32, z: f32, X: f32, Y: f32, Z: f32) {
        self.feet[self.nfeet] = [x, y, z, X, Y, Z];
        self.nfeet += 1;
    }

    /// Bake the rectangle around every footprint that is not in both `old`,
    /// the map's present footprints, and `feet`. Distances saturate 0.32 m
    /// away, so nothing outside it can change. Without `old` ones, bake the
    /// whole map. Returns whether any texel was baked.
    pub(super) fn bake(&mut self, old: &[[f32; 6]]) -> bool {
        let feet = &self.feet[..self.nfeet];
        // Low x and z, high x and z in render metres.
        let mut r = if old.is_empty() { [-999., -999., 999., 999.] } else { [999., 999., -999., -999.] };
        for f in old.iter().chain(feet) {
            if !old.contains(f) || !feet.contains(f) {
                r = [mn(r[0], f[0]), mn(r[1], f[2]), mx(r[2], f[3]), mx(r[3], f[5])];
            }
        }
        // Negative values convert to 0, so a rectangle beside the map is empty.
        let texel = |v: f32, n: usize| ((v * 20.) as usize).min(n);
        let (x0, x1) = (texel(r[0] - 0.32 - CONTACT_AT[0], CW), texel(r[2] + 0.37 - CONTACT_AT[0], CW));
        let (z0, z1) = (texel(r[1] - 0.32 - CONTACT_AT[1], CH), texel(r[3] + 0.37 - CONTACT_AT[1], CH));
        for i in z0 * CW..z1 * CW {
            if i % CW < x0 || i % CW >= x1 {
                continue;
            }
            let x = ((i % CW) as f32 + 0.5) * 0.05 + CONTACT_AT[0];
            let z = ((i / CW) as f32 + 0.5) * 0.05 + CONTACT_AT[1];
            let [x0, z0, x1, z1] = BAKED_ROOM;
            let mut d = [mn(mn(x - x0, x1 - x), mn(z - z0, z1 - z)), 9.];
            let mut top = 0.;
            for f in &self.feet[..self.nfeet] {
                let dx = mx(f[0] - x, x - f[3]);
                let dz = mx(f[2] - z, z - f[5]);
                let e = mx(dx, dz);
                let k = (f[1] > 0.) as usize;
                d[k] = mn(
                    d[k],
                    if e < 0. {
                        top = mx(top, f[4]);
                        e
                    } else {
                        sqr(mx(dx, 0.) * mx(dx, 0.) + mx(dz, 0.) * mx(dz, 0.))
                    },
                );
            }
            let encode = |v: f32| (sat((v + 0.32) / 0.64) * 255. + 0.5) as u8;
            // Keep the low byte of centimetres, including door heights above 255.
            self.texels[i] = [
                encode(d[0]),
                encode(d[1]),
                (top * 100. + 0.5) as u32 as u8,
                255,
            ];
        }
        x0 < x1 && z0 < z1
    }
}
