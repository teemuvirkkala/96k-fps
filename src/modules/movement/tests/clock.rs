use super::*;

fn ticks(c: &mut Clock) -> i64 {
    let mut n = 0;
    while c.due() {
        n += 1;
    }
    n
}

#[test]
fn ticks_depend_on_the_time_not_on_the_calls() {
    for start in [0., 18_000_000.] {
        for step in [1., 7., 16.7, 33.3, 50., 250.] {
            let mut c = Clock::NEW;
            let (mut n, mut at) = (0, 0.);
            while at < 3000. {
                c.pass(start + at);
                n += ticks(&mut c);
                assert!((0. ..1.).contains(&c.part()));
                at += step;
            }
            c.pass(start + 3000.);
            n += ticks(&mut c);
            assert_eq!((n, c.tick, c.ms(), c.part()), (360, 360, 3000., 0.), "{start} {step}");
        }
    }
}

#[test]
fn pauses_and_hitches_drop_time() {
    let mut c = Clock::NEW;
    c.pass(500.);
    assert_eq!(c.ms(), 0., "the first call starts the clock");
    c.pass(600.);
    c.pass(590.);
    assert_eq!(c.ms(), 100., "an older timestamp changes nothing");
    c.paused = true;
    c.pass(9000.);
    c.paused = false;
    c.pass(9010.);
    assert_eq!(c.ms(), 110.);
    c.pass(10010.);
    assert_eq!(c.ms(), 360.);
    c.pass(10020.);
    assert_eq!(c.ms(), 370., "the rest is not caught up later");
}
