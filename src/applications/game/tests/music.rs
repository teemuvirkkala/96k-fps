use super::*;

/// The example of issue #216, with a pulse: five bass hits in each of 16 bars.
const EXAMPLE: Style = Style {
    step: 3000, root: 55, seed: 4711, degrees: 7, scale: [0, 1, 3, 5, 7, 8, 10, 0], bars: 4, chords: [0, 0, 5, 1, 0, 0, 0, 0],
    sections: 4, form: *b"AABA\0\0\0\0", bass: [5, 16, 0], pulse: [5, 16, 2], lead: [4, 40, 1],
};

fn listed(y: &Style, bar: u32, level: u8) -> Vec<[i32; 5]> {
    let mut out = vec![];
    notes(y, bar, level, |n| out.push([n.voice as i32, n.at as i32, n.end as i32, n.degree, n.octave]));
    out
}

fn of(y: &Style, bar: u32, level: u8, voice: usize) -> Vec<[i32; 5]> {
    listed(y, bar, level).into_iter().filter(|n| n[0] == voice as i32).collect()
}

#[test]
fn a_seed_always_writes_the_same_notes_and_another_does_not() {
    let all = |y: &Style| (0..16).map(|bar| listed(y, bar, 2)).collect::<Vec<_>>();
    assert_eq!(all(&EXAMPLE), all(&EXAMPLE));
    assert_ne!(all(&EXAMPLE), all(&Style { seed: 4712, ..EXAMPLE }));
}

#[test]
fn hits_are_spread_evenly_and_turned() {
    let at = |y: &Style, bar, level, voice| {
        let mut at: Vec<_> = of(y, bar, level, voice).iter().map(|n| n[1]).collect();
        at.reverse();
        at
    };
    for bar in 0..16 {
        assert_eq!(at(&EXAMPLE, bar, 0, BASS), [0, 4, 7, 10, 13], "bar {bar}");
        assert_eq!([0, 1, 2].map(|level| of(&EXAMPLE, bar, level, PULSE).len()), [0, 5, 10]);
    }
    assert_eq!(at(&Style { bass: [3, 8, 0], ..EXAMPLE }, 0, 0, BASS), [0, 3, 6, 8, 11, 14]);
    assert_eq!(at(&Style { bass: [3, 8, 2], ..EXAMPLE }, 0, 0, BASS), [1, 4, 6, 9, 12, 14]);
    // Twelve steps run on over the bar's end.
    let turning = Style { bass: [1, 12, 0], ..EXAMPLE };
    assert_eq!([0, 1, 2, 3].map(|bar| at(&turning, bar, 0, BASS)), [vec![0, 12], vec![8], vec![4], vec![0, 12]]);
}

#[test]
fn notes_fill_the_bar_in_order_and_strong_beats_play_the_chord() {
    let mut leads = 0;
    for seed in 0..200 {
        for base in [EXAMPLE, Style { degrees: 5, scale: [0, 2, 4, 7, 9, 0, 0, 0], chords: [0, 3, 1, 4, 0, 0, 0, 0], lead: [8, 100, 2], ..EXAMPLE }] {
            let y = Style { seed, ..base };
            for bar in 0..32 {
                let chord = y.chords[bar as usize % 4] as i32;
                for voice in BASS..=LEAD {
                    let mut end = 16;
                    for [_, at, to, degree, _] in of(&y, bar, 2, voice) {
                        assert!(at < to && to == end, "one voice is one line");
                        end = at;
                        let over = (degree - chord).rem_euclid(y.degrees as i32);
                        assert!((at % 4 != 0 && voice == LEAD) || [0, 2, 4].contains(&over), "{voice} at {at}: {over}");
                        leads += (voice == LEAD) as usize;
                    }
                }
            }
        }
    }
    assert!(leads > 0);
}

#[test]
fn every_pitch_is_in_the_scale() {
    for y in &STYLES {
        for bar in 0..64 {
            for [_, _, _, degree, octave] in listed(y, bar, 2) {
                let hz = pitch(y, degree, octave) as f64 / 4294967296. * MUSIC_RATE as f64;
                let semitones = 12. * (hz / y.root as f64).log2();
                assert!((semitones - semitones.round()).abs() < 0.01, "{semitones}");
                let over = (semitones.round() as i32).rem_euclid(12) as u8;
                assert!(y.scale[..y.degrees as usize].contains(&over), "{over}");
                // Its loudest harmonics stay below half the sample rate.
                assert!(hz < 2000., "{hz}");
            }
        }
    }
}

#[test]
fn a_section_varies_its_motif_and_a_small_letter_has_no_lead() {
    let y = Style { form: *b"aABA\0\0\0\0", chords: [0; 8], lead: [4, 100, 1], ..EXAMPLE };
    assert!((0..4).all(|bar| of(&y, bar, 2, LEAD).is_empty() && !of(&y, bar, 2, BASS).is_empty()));
    // A comes back 20 times, played in up to four ways.
    let mut ways: Vec<_> = (0..20).map(|n| of(&y, 12 + 16 * n, 0, LEAD)).collect();
    ways.sort();
    ways.dedup();
    assert!((2..=4).contains(&ways.len()), "{}", ways.len());
}

/// `bars` bars as the page plays them, one over the end of the other.
fn joined(y: &Style, from: u32, levels: &[u8]) -> Vec<f32> {
    let len = y.step as usize;
    let mut out = vec![0.; (levels.len() * 16 + 1) * len];
    let mut part = vec![0.; len];
    for (k, &level) in levels.iter().enumerate() {
        for step in 0..MUSIC_STEPS {
            render(y, from + k as u32, level, step, &mut part);
            for (sum, v) in out[(k * 16 + step) * len..].iter_mut().zip(&part) {
                *sum += v;
            }
        }
    }
    out
}

#[test]
fn bars_join_without_a_click_and_stay_within_range() {
    for y in &STYLES {
        assert!(y.step as usize <= MUSIC_STEP);
        for from in [0, 5, 100_000, u32::MAX / 16 - 1] {
            let len = 16 * y.step as usize;
            let sound = joined(y, from, &[0, 2, 1, 0]);
            assert!(sound.iter().all(|v| v.abs() < 0.5));
            assert!(sound.iter().any(|v| v.abs() > 0.1));
            assert_eq!((sound[0], sound[sound.len() - 1].abs() < 1e-3), (0., true));
            // The steepest step at a join is no steeper than elsewhere.
            let steep = |a: usize, b: usize| (a..b).map(|i| (sound[i] - sound[i - 1]).abs()).fold(0., f32::max);
            for bar in 1..4 {
                let at = bar * len;
                assert!(steep(at - 8, at + 8) <= 1.05 * steep(at - len / 2, at - 8).max(steep(at + 8, at + len / 2)));
            }
        }
    }
}

#[test]
fn the_drone_runs_on_through_a_join() {
    // Without notes and on one chord, joined bars are one long tone.
    let y = Style { chords: [0; 8], bass: [0, 1, 0], pulse: [0, 1, 0], lead: [1, 0, 1], ..EXAMPLE };
    let (len, sound) = (16 * 3000, joined(&y, 7, &[0, 0, 0]));
    let mut middle = vec![0.; 3000];
    for i in 0..3000 {
        let now = (7 * len + len + i) as u32;
        middle[i] = 0.05 * wave(pitch(&y, 0, 0), now, 0.) + 0.021 * wave(pitch(&y, 0, 0) + 22369, now, 0.)
            + [0, 2, 4].map(|k| 0.016 * wave(pitch(&y, k, 1), now, 0.)).iter().sum::<f32>();
    }
    assert!(middle.iter().zip(&sound[len..]).all(|(a, b)| (a - b).abs() < 1e-5));
}

#[test]
fn tension_rises_at_once_and_falls_level_by_level() {
    let suit = health::Health::NEW;
    let mut t = Tension::NEW;
    let after = |t: &mut Tension, ticks: u32| {
        (0..ticks).for_each(|_| t.tick());
        t.level(&suit)
    };
    assert_eq!(after(&mut t, 1), 0);
    for (slot, bits) in [(ENEMY_EVENTS, CRAWLER_WARNS), (ENEMY_EVENTS, CRAWLER_CHARGES), (SUIT_EVENTS, SHIELD_BROKEN), (SUIT_EVENTS, HEALTH_LOST)] {
        t.report(slot, bits);
        assert_eq!([after(&mut t, 0), after(&mut t, CALM - 1), after(&mut t, 1), after(&mut t, CALM - 1), after(&mut t, 1)], [2, 2, 1, 1, 0]);
    }
    for (slot, bits) in [(ENEMY_EVENTS, 0), (SUIT_EVENTS, SHIELD_READY), (SUIT_EVENTS, HEALTH_RESTORED), (HACK_EVENTS, HACK_TRACED), (WORLD_CHANGES, LIFT_MOVED)] {
        t.report(slot, bits);
        assert_eq!(after(&mut t, 0), 0);
    }
    t.report(ENEMY_EVENTS, CRAWLER_WARNS);
    t.report(ENEMY_EVENTS, CRAWLER_DIES);
    assert_eq!(after(&mut t, 0), 1);
}

#[test]
fn a_weak_suit_keeps_the_music_tense_and_a_dead_player_hears_it_calm() {
    let mut suit = health::Health::NEW;
    let mut t = Tension::NEW;
    let hit = suit.hit(35);
    assert_eq!(t.level(&suit), 1);
    t.report(SUIT_EVENTS, hit);
    assert_eq!(t.level(&suit), 2);
    suit.hit(70);
    // The shield comes back, the health does not.
    while suit.shield() < 1. {
        suit.tick();
    }
    assert_eq!((suit.left(), Tension::NEW.level(&suit)), (30, 1));
    suit.hit(1);
    suit.hit(100);
    assert!(suit.dead());
    assert_eq!(t.level(&suit), 0);
}
