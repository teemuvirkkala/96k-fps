// Player body and movement limits in metres, shared by the runtime solver in
// src/modules/movement/movement.rs and, through include!, by host-side map checks (#155).
pub const PLAYER_RADIUS: f32 = 0.35;
/// Standing body height: the player fits where 1.8 m are clear above the feet.
pub const BODY_HEIGHT: f32 = 1.8;
/// Camera height above the feet, unchanged from the earlier fixed eye.
pub const EYE_HEIGHT: f32 = 1.65;
/// Highest rise climbed without a jump, such as a stair step. Below the
/// 33 cm plinths in the cargo bay, which stay obstacles.
pub const STEP_HEIGHT: f32 = 0.3;
/// Steepest walkable support as rise over run (45 degrees).
#[allow(dead_code)] // Checked by tests and host map validation.
pub const SLOPE_LIMIT: f32 = 1.;
pub const GRAVITY: f32 = 9.81;
/// Longest horizontal substep. Below twice the radius, so no solid is skipped.
pub const MAX_SUBSTEP: f32 = 0.5;
