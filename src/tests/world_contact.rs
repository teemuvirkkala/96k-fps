// The contact map is baked again only around the footprints that change (ADR-0068).
use super::*;

// Rebuild with a cleared alpha, which every baked texel sets, and return
// how many were baked. The flag must agree.
fn baked(s: &mut State) -> usize {
    s.core.collision.contact.iter_mut().for_each(|t| t[3] = 0);
    let changes = s.rebuild();
    let n = s.core.collision.contact.iter_mut().filter(|t| t[3] != 0).count();
    s.core.collision.contact.iter_mut().for_each(|t| t[3] = 255);
    assert_eq!(changes, if n > 0 { WORLD_REBUILT | CONTACT_CHANGED } else { WORLD_REBUILT });
    n
}

// The map must equal a bake of all its texels.
fn check(s: &mut State, what: &str) {
    let partial = s.core.collision.contact.to_vec();
    assert!(s.core.collision.bake_contact(&[]));
    assert!(partial == s.core.collision.contact, "{what}: differs from a full bake");
}

// The entity and all that stands on it.
fn mask(id: usize) -> u64 {
    let last = entity::destroy(&mut State::fresh().entities[..TARGETS], id);
    (id..=last).map(|i| 1 << i).sum()
}

#[test]
fn a_partial_bake_equals_a_full_one() {
    let mut s = State::fresh();
    assert_eq!(baked(&mut s), CW * CH, "a new game bakes the whole map");
    check(&mut s, "new game");
    assert_eq!(baked(&mut s), 0, "nothing changed");
    let mut crates = 0;
    for id in 0..TARGETS {
        // Alone: destroy it, then put it back.
        for destroyed in [mask(id), 0] {
            s.raze(destroyed);
            let n = baked(&mut s);
            check(&mut s, &format!("target {id}, destroyed {destroyed:#x}"));
            // Only the hall's crates stand in the map. The widest are
            // 1.2 m, stacked at an offset, plus 0.32 m a side.
            if id >= LIGHT {
                assert_eq!(n, 0, "target {id} has no footprint in the map");
            } else if n > 0 {
                crates += 1;
                assert!(n <= 44 * 44, "target {id} bakes {n} texels");
            }
        }
    }
    assert!(crates >= 2 * 4, "{crates} bakes for hall crates");
    for id in 0..TARGETS {
        entity::destroy(&mut s.entities[..TARGETS], id);
        baked(&mut s);
        check(&mut s, &format!("targets up to {id}"));
    }
    s.entities.iter_mut().filter(|e| e.kind == Boost).for_each(|e| e.state = 1);
    assert_eq!(baked(&mut s), 0, "a boost has no footprint");
    check(&mut s, "boost");
}

#[test]
fn footprints_compare_as_a_set() {
    let mut s = State::fresh();
    s.rebuild();
    let mut old = s.core.collision.feet[..s.core.collision.nfeet].to_vec();
    old.reverse();
    assert!(!s.core.collision.bake_contact(&old), "order does not matter");
    // One beside the map changes nothing in it.
    for f in [[9., 0., 0., 10., 1., 1.], [-10., 0., 0., -9., 1., 1.], [0., 0., -30., 1., 1., -29.], [0., 0., 29., 1., 1., 30.]] {
        old.push(f);
        assert!(!s.core.collision.bake_contact(&old), "{f:?}");
        old.pop();
    }
}
