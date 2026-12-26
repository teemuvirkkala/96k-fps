//! The camera of every page.
use super::layout::{FOCAL, FRAME_VIEW_LEN};
use super::math::{cs, sn, Vec3};

/// View-projection for a pose, as four vec4 columns: x to the right and y up, seen up to
/// `far` metres away.
pub(super) fn camera(yaw: f32, pitch: f32, [ex, ey, ez]: Vec3, aspect: f32, far: f32) -> [f32; FRAME_VIEW_LEN] {
    let (sy, cy, sp, cp) = (sn(yaw), cs(yaw), sn(pitch), cs(pitch));
    let (fx, fy, fz) = (sy * cp, sp, -cy * cp);
    let (rx, rz) = (cy, sy);
    let (ux, uy, uz) = (-sy * sp, cp, cy * sp);
    let (f, n) = (FOCAL, 0.05);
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
