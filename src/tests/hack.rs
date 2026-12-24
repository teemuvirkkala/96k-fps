use super::*;

/// The cheapest way from what is taken to the core, by the time and the risk of
/// each node.
fn route(h: &Hack) -> usize {
    let mut cost = [f32::MAX; N];
    cost[CORE] = h.rows[CORE][RATING];
    for _ in 0..N {
        for a in 0..N {
            for b in (0..N).filter(|&b| h.linked(a, b) && h.rows[b][TAKEN] < 1.) {
                cost[b] = cost[b].min(cost[a] + h.rows[b][RATING]);
            }
        }
    }
    (0..N).filter(|&i| h.chance(i).is_some() && h.rows[i][TAKEN] < 1.).min_by(|&a, &b| cost[a].total_cmp(&cost[b])).unwrap()
}

/// Whether someone who takes the cheapest way, `pause` seconds after each move,
/// solves the net of `tries`, and in how many seconds.
fn play(tries: i32, pause: f32) -> (bool, f32) {
    let mut h = Hack::NEW;
    h.tries = tries;
    h.act();
    let mut free = 0.;
    for tick in 0.. {
        free += DT;
        if h.busy.is_none() && free > pause {
            let next = route(&h);
            h.point(next);
            h.act();
            assert_eq!(h.busy, Some((next, false)));
        }
        if h.busy.is_some() {
            free = 0.;
        }
        let event = h.tick();
        if event & (HACK_SOLVED | HACK_FAILED) != 0 {
            assert!(!h.open && h.solved == (event == HACK_SOLVED));
            return (h.solved, tick as f32 * DT);
        }
    }
    unreachable!()
}

#[test]
fn every_net_leads_to_the_core() {
    let mut seen = std::collections::HashSet::new();
    for tries in 0..500 {
        let mut h = Hack::NEW;
        h.tries = tries;
        assert_eq!(h.act(), 0);
        assert!(h.open && h.cursor == PORT && h.rows[PORT][..3] == [0., 1., 0.] && h.rows[CORE][RATING] == 3.);
        // All nodes hang together, and no link leaves the net.
        let (mut found, mut queue) = ([false; N], vec![PORT]);
        while let Some(a) = queue.pop() {
            if !std::mem::replace(&mut found[a], true) {
                queue.extend((0..N).filter(|&b| h.linked(a, b)));
            }
        }
        assert_eq!(found, [true; N]);
        for (i, r) in h.rows[..N].iter().enumerate() {
            let bits = r[BITS] as usize;
            assert!(i % COLS < COLS - 1 || bits & HACK_RIGHT == 0);
            assert!(i < N - COLS || bits & HACK_DOWN == 0);
            assert!(i == PORT || (1. ..=4.).contains(&r[RATING]));
        }
        seen.insert(h.rows[..N].iter().flatten().map(|v| *v as u32).collect::<Vec<_>>());
    }
    assert!(seen.len() > 490);
}

#[test]
fn a_quick_player_mostly_wins_and_a_slow_one_can() {
    let wins = |pause: f32| {
        let games: Vec<_> = (0..500).map(|t| play(t, pause)).collect();
        let won = games.iter().filter(|g| g.0).count();
        let mean = games.iter().filter(|g| g.0).map(|g| g.1).sum::<f32>() / won as f32;
        println!("{pause} s a move: {won} of 500, {mean:.1} s");
        won
    };
    let (quick, slow) = (wins(0.4), wins(1.5));
    assert!((325..450).contains(&quick), "{quick}");
    assert!((150..quick).contains(&slow), "{slow}");
}

#[test]
fn a_try_ends_at_the_port_by_choice_or_by_the_trace() {
    let mut h = Hack::NEW;
    h.act();
    let net = h.rows;
    // What is not beside a taken node, or is busy, does nothing.
    h.point(CORE);
    assert_eq!((h.act(), h.busy), (0, None));
    h.draw();
    assert_eq!(h.rows[N], [1., CORE as f32, -1., 0.]);
    // Out by the port, and in again with another net.
    h.point(PORT);
    h.act();
    assert!(!h.open && h.ready());
    h.act();
    assert!(h.open && h.rows[..N] != net[..N]);
    // Traced, a player who does nothing is thrown out and waits a moment.
    h.traced = true;
    h.rows[CORE][TRACED] = 1.;
    let mut ticks = 0;
    while h.tick() != HACK_FAILED {
        ticks += 1;
    }
    assert!(ticks as f32 * DT > 4. * TRACE - 0.1, "{ticks}");
    assert!(!h.open && !h.ready() && !h.solved);
    h.act();
    assert!(!h.open);
    for _ in 0..THROWN_OUT {
        assert_eq!(h.tick(), 0);
    }
    assert!(h.ready());
}

#[test]
fn a_held_node_slows_the_trace() {
    let through = |held: bool| {
        let mut h = Hack::NEW;
        h.act();
        for r in &mut h.rows[..N] {
            *r = [1., 1., 0., (HACK_RIGHT + HACK_HELD * held as usize) as f32];
        }
        h.rows[CORE][TRACED] = 1.;
        h.traced = true;
        (0..).find(|_| h.tick() == HACK_FAILED).unwrap()
    };
    let (plain, held) = (through(false), through(true));
    assert!((held as f32 / plain as f32 - 1. / SLOWED).abs() < 0.05, "{plain} {held}");
}

#[test]
fn the_cursor_stays_on_the_net() {
    let mut h = Hack::NEW;
    h.act();
    for (bits, to) in [(1, PORT + 1), (4, 1), (4, 1), (8, PORT + 1), (8, 2 * COLS + 1), (8, 2 * COLS + 1), (2, 2 * COLS), (2, 2 * COLS), (1 | 4, PORT + 1), (3, PORT + 1)] {
        h.steer(bits);
        assert_eq!(h.cursor, to, "{bits}");
    }
}
