use super::*;

// A frond of 4 m, as a huasai has.
fn frond(length: f32, radius: f32, load: f32) -> Limb {
    limb(length, radius, 0.15, 1., load, 0., 0.5)
}
fn end(l: &Limb) -> [f32; 2] {
    l.at[RODS]
}

#[test]
fn a_limb_bends_under_its_own_weight() {
    let stiff = 4. * sn(1.);
    let l = frond(4., 0.021, 0.62);
    assert!(end(&l)[1] < stiff - 0.3, "{:?}", end(&l));
    // More leaves and thinner wood hang lower, swing slower and give more.
    for (name, soft, firm) in [("load", frond(4., 0.021, 1.5), &l), ("radius", frond(4., 0.017, 0.62), &l), ("length", frond(5., 0.021, 0.62), &l)] {
        assert!(end(&soft)[1] / end(&soft)[0] < end(firm)[1] / end(firm)[0], "{name}: hangs lower");
        assert!(soft.pulse < firm.pulse, "{name}: {} and {} rad/s", soft.pulse, firm.pulse);
    }
    assert!(frond(4., 0.017, 0.62).sway[RODS] > l.sway[RODS]);
    // Rods keep their length however far they bend.
    for r in 0..RODS {
        let [x, y] = [0, 1].map(|k| l.at[r + 1][k] - l.at[r][k]);
        assert!(ab(sqr(x * x + y * y) - 0.5) < 1e-3);
    }
}

#[test]
fn springs_carry_what_hangs_on_them() {
    // A stiff level beam that hardly bends sags by q l⁴ / 8 E I in the books.
    let (length, radius) = (3f32, 0.08f32);
    let l = limb(length, radius, 1., 0., 5., 0., 0.2);
    let inertia = PI / 4. * radius.powi(4);
    let book = (WOOD * PI * radius * radius + 5.) * GRAVITY * length.powi(4) / 8. / STIFF / inertia;
    let sag = -end(&l)[1];
    assert!(ab(sag / book - 1.) < 0.1, "sags {sag} m, by the book {book} m");
    // And so does the wind's push.
    let push = 0.2 * length.powi(4) / 8. / STIFF / inertia;
    assert!(ab(l.sway[RODS] / push - 1.) < 0.1, "{} and {push}", l.sway[RODS]);
    // It swings 3.52 / l² sqrt(E I / m) in the books.
    let pulse = 3.516 / length / length * (STIFF * inertia / (WOOD * PI * radius * radius + 5.)).sqrt();
    assert!(ab(l.pulse / pulse - 1.) < 0.1, "{} and {pulse}", l.pulse);
}

#[test]
fn every_model_is_whole() {
    let s = Box::leak(State::fresh());
    s.island.generate(1);
    let m = &s.island.models;
    assert!(m.nc < MODEL_CORNERS && m.ni < MODEL_INDICES);
    assert!(m.corners[..m.nc].iter().flatten().all(|v| v.is_finite()));
    let mut from = 0;
    for (k, t) in m.table.iter().enumerate() {
        let (first, count) = (t[0] as usize, t[1] as usize);
        assert!(first == from && count > 0 && count % 3 == 0);
        from += count;
        let corners: Vec<_> = m.triangles[first..from].iter().map(|&i| m.corners[i as usize]).collect();
        let (mut top, mut low) = (-1e9f32, 1e9f32);
        for c in &corners {
            // All of it lies in the ball the page looks for in the view.
            let up = c[2] - t[2] / 2.;
            assert!(sqr(c[0] * c[0] + c[1] * c[1] + up * up) <= t[3] + 1e-3, "kind {k}");
            assert!(sqr(c[0] * c[0] + c[1] * c[1]) <= t[5] + 1e-3, "kind {k}");
            (top, low) = (mx(top, c[2]), mn(low, c[2]));
        }
        assert!(low <= 0.05, "kind {k} floats {low} m over the ground");
        if let Some(s) = SPECIES.get(k) {
            if k < FLOOR {
                // A palm's leaves stand over its stem.
                let leaves = if s.cards > 0 { 0. } else { s.length };
                assert!((0.8 * s.height..1.2 * s.height + leaves).contains(&top), "kind {k} is {top} m tall, not {}", s.height);
            }
            // A twig may flutter several times a second and a tall trunk takes seconds.
            assert!(t[4] > 0.5 && t[4] < 80., "kind {k}: its trunk swings at {} rad/s", t[4]);
            assert!(corners.iter().any(|c| c[8] > 0. && c[9] > 0.5), "kind {k}: no limb gives in the wind");
        }
    }
    assert_eq!(from, m.ni);
}

#[test]
fn the_layers_stand_at_their_heights() {
    let height = |k: usize| SPECIES[k].range.map(|r| r * SPECIES[k].height);
    let [low, high] = height(EMERGENT);
    assert!(low >= 40. && high <= 50., "emergent trees of {low} to {high} m");
    let [low, high] = height(CANOPY);
    assert!(low > 25. && high < 35., "a canopy of {low} to {high} m");
    for k in UNDERSTORY..UNDERSTORY + PALMS {
        assert!(height(k)[1] < 26.);
    }
    let [low, high] = height(UNDERSTORY);
    assert!(ab(low - 9.) < 0.01 && ab(high - 20.) < 0.01, "a solitary huasai of {low} to {high} m");
    assert!(PALMS >= 3 && SPECIES[FLOOR..].iter().all(|s| s.height < 1.));
}
