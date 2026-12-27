use super::*;

fn wait(h: &mut Health, ticks: u32) -> usize {
    (0..ticks).map(|_| h.tick().0).sum()
}

#[test]
fn a_ready_shield_absorbs_one_hit_of_any_size() {
    for damage in [1, 25, 1000] {
        let mut h = Health::NEW;
        assert_eq!((h.hit(damage), h.left(), h.shield()), (SHIELD_BROKEN, 100, 0.));
        assert_eq!((h.hit(25), h.left()), (HEALTH_LOST, 75));
    }
}

#[test]
fn the_shield_is_ready_on_the_tick_that_ends_the_wait() {
    let after = |ticks| {
        let mut h = Health::NEW;
        h.hit(1);
        let events = wait(&mut h, ticks);
        (events, h.hit(25), h.left())
    };
    assert_eq!(after(WAIT - 1), (0, HEALTH_LOST, 75), "one tick early");
    assert_eq!(after(WAIT), (SHIELD_READY, SHIELD_BROKEN, 100));
    assert_eq!(after(3 * WAIT), (SHIELD_READY, SHIELD_BROKEN, 100), "ready is told once");
}

#[test]
fn a_pickup_restores_fifty_and_leaves_the_shield_alone() {
    let mut h = Health::NEW;
    assert!(!h.restore(), "nothing to restore");
    h.hit(1);
    assert!(!h.restore(), "nor with only the shield gone");
    h.hit(75);
    wait(&mut h, 100);
    let shield = h.shield();
    assert!(h.restore());
    assert_eq!((h.left(), h.shield()), (75, shield));
    assert!(h.restore());
    assert_eq!(h.left(), 100, "never above full");
    assert!(!h.restore());
}

#[test]
fn at_zero_nothing_helps_until_the_restart() {
    let mut h = Health::NEW;
    h.hit(1);
    assert_eq!((h.hit(1000), h.left()), (HEALTH_LOST, 0));
    assert_eq!((h.hit(1), h.restore()), (0, false));
    assert_eq!(h.sinking(0.), 0.);
    for _ in 1..DYING {
        assert_eq!(h.tick(), (0, false));
    }
    assert!(h.sinking(0.) > 0.99 && h.sinking(1.) == 1.);
    assert_eq!(h.tick(), (0, true));
}
