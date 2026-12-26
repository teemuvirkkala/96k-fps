use super::*;

#[test]
fn sine_and_cosine_are_within_their_error_over_several_turns() {
    for i in -4000..=4000 {
        let x = i as f32 * 0.005;
        let (sin, cos) = f64::from(x).sin_cos();
        assert!((f64::from(sn(x)) - sin).abs() < 0.0012, "sn({x}) is {}, not {sin}", sn(x));
        assert!((f64::from(cs(x)) - cos).abs() < 0.0012, "cs({x}) is {}, not {cos}", cs(x));
    }
}
