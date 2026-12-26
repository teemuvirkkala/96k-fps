//! What the minimal page draws: one box with chamfered edges, in render metres, and the
//! camera in front of it.
use super::math::Vec3;

/// Its low and its high corner.
pub(super) const BOX: (Vec3, Vec3) = ([-0.6, 0., -0.6], [0.6, 1.2, 0.6]);
/// Its chamfer, in steps of 2 cm.
pub(super) const CHAMFER: i32 = 6;
/// A box has 6 faces, and 8 more quads with a chamfer: 4 at its edges and 2 on each cap.
pub(super) const VERTICES: usize = 14 * 6;

/// The camera, up and to the left of the box.
pub(super) const EYE: Vec3 = [-1.5, 1.9, 2.2];
pub(super) const YAW: f32 = 0.6;
pub(super) const PITCH: f32 = -0.45;
/// How far it sees, in metres.
pub(super) const FAR: f32 = 50.;
