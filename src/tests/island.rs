use super::*;
use std::collections::VecDeque;

const SEEDS: u32 = 8;

fn grown(seed: u32) -> Box<State> {
    let mut s = State::fresh();
    s.island.generate(seed);
    s
}

// Everything the page draws.
fn bits(i: &Island) -> Vec<u32> {
    let ground = i.ground.iter().flatten().map(|v| v.to_bits());
    let cells = i.cells[..i.ncells].iter().flatten().map(|&v| v as u32);
    ground.chain(cells).chain(i.plants[..i.nplants].iter().flatten().map(|v| v.to_bits())).collect()
}

#[test]
fn a_seed_gives_one_island() {
    let mut s = grown(7);
    let first = bits(&s.island);
    s.island.generate(8);
    assert!(bits(&s.island) != first, "another seed gives another island");
    // Nothing of the island before is left in the next.
    s.island.generate(7);
    assert!(bits(&s.island) == first);
}

// The cells one can reach on foot from the exit, on a grid of 2 m. Every step
// goes through the rule the player walks by, both ways.
fn reached(i: &Island) -> Vec<[f32; 3]> {
    const SIDE: i32 = 512;
    let at = |c: [i32; 2]| [(c[0] - SIDE / 2) as f32 * 2., (c[1] - SIDE * 5 / 8) as f32 * 2.];
    let start = [SIDE / 2, SIDE * 5 / 8 + 4];
    let mut seen = vec![false; (SIDE * SIDE) as usize];
    let (mut queue, mut found) = (VecDeque::from([start]), vec![]);
    seen[(start[1] * SIDE + start[0]) as usize] = true;
    while let Some(c) = queue.pop_front() {
        let [x, y] = at(c);
        found.push([x, y, i.sample(x, y).0]);
        for [dx, dy] in [[1, 0], [-1, 0], [0, 1], [0, -1]] {
            let to = [c[0] + dx, c[1] + dy];
            if to.iter().any(|&v| v < 0 || v >= SIDE) {
                continue;
            }
            let k = (to[1] * SIDE + to[0]) as usize;
            let clear = |n: i32| i.blocked(x + dx as f32 * 0.5 * n as f32, y + dy as f32 * 0.5 * n as f32);
            // Not back in over the facility's wall, which stands in the seam.
            let wall = ab(at(to)[0]) < 9. && (y > 0.) != (at(to)[1] > 0.);
            if !seen[k] && !wall && !(1..=4).any(clear) {
                seen[k] = true;
                queue.push_back(to);
            }
        }
    }
    found
}

#[test]
fn every_seed_gives_an_island_to_walk() {
    // Each on its own thread: walking one takes most of a second.
    std::thread::scope(|scope| {
        for part in 0..4 {
            scope.spawn(move || {
                for seed in (0..SEEDS).filter(|s| s % 4 == part).map(|s| s * 7 + 42) {
                    let mut s = grown(seed);
                    s.rebuild();
                    let i = &s.island;
                    // The door opens onto level ground, a little under its sill.
                    for x in [-3., 0., 3.] {
                        let (z, gx, gy) = i.sample(x, 3.);
                        assert!((-0.1..0.).contains(&z) && gx == 0. && gy == 0., "seed {seed}: {z} at the door");
                    }
                    // Sea on every side, where the grid ends and the ground stops.
                    for k in 0..N {
                        for v in [k, (N - 1) * N + k, k * N, k * N + N - 1] {
                            assert!(i.ground[v][0] < ISLAND_SEA - CLEAR, "seed {seed}: land at the edge, vertex {v}");
                        }
                    }
                    assert!(i.ncells < N * N && i.nplants > 5000 && i.nplants < PLANTS, "seed {seed}: {} cells, {} plants", i.ncells, i.nplants);
                    // The hill buries the facility.
                    for v in &s.mesh.verts[..s.mesh.nv] {
                        let (x, y) = (v[0] - EXIT[0], -v[2] - EXIT[1]);
                        assert!(y > -0.5 || v[1] < i.sample(x, y).0 - 0.3, "seed {seed}: the level shows at {x}, {y}, {}", v[1]);
                    }
                    let land = reached(i);
                    let count = |f: fn(&&[f32; 3]) -> bool| land.iter().filter(f).count();
                    let (beach, high, south) = (count(|p| p[2] < ISLAND_SEA + 1.), count(|p| p[2] > 25.), count(|p| p[1] < -150.));
                    println!("seed {seed}: {} m² on foot, beach {beach}, high ground {high}, behind the hill {south}, {} plants", land.len() * 4, i.nplants);
                    assert!(land.len() > 20000 && beach > 200 && high > 100 && south > 1000, "seed {seed}");
                }
            });
        }
    });
}

#[test]
fn feet_stop_at_deep_water_and_trunks() {
    let s = grown(ISLAND_SEED);
    let i = &s.island;
    // Straight out to sea: the last step it allows leaves the head dry.
    let mut p = [EXIT[0] + 1.3, EXIT[1] + 5., 0.];
    for n in 0..40000 {
        // Now left, now right, round the trunks.
        let mut d = [if n / 400 % 2 == 0 { 0.02 } else { -0.02 }, 0.02];
        p[2] = i.tread(p, &mut d);
        p = [p[0] + d[0], p[1] + d[1], p[2]];
    }
    assert!(p[2] < ISLAND_SEA && p[2] > ISLAND_SEA - WADE - 0.05, "{p:?}");
    // Every trunk and rock blocks from all sides, and what is sunk in does not.
    let mut sunk = 0;
    for p in &i.plants[..i.nplants] {
        let (x, y, kind) = (p[0] - EXIT[0], -p[2] - EXIT[1], (p[3] / SPECIES) as usize);
        let r = GIRTH[kind] * (p[3] % SPECIES);
        for [dx, dy] in [[1., 0.], [-1., 0.], [0., 1.], [0., -1.]] {
            let low = i.sample(x + dx * r, y + dy * r).0 > p[1] + 1.5;
            sunk += low as usize;
            assert!(low || i.blocked(x + dx * r, y + dy * r), "{p:?}");
        }
    }
    assert!(sunk > i.nplants);
    // Towards a tree from a metre off.
    let tree = i.plants[..i.nplants].iter().find(|p| p[3] > 15. && p[3] < SPECIES).unwrap();
    let from = [tree[0] - 1.5, -tree[2], tree[1]];
    let mut d = [1.2, 0.];
    i.tread(from, &mut d);
    assert_eq!(d, [0., 0.]);
}

#[test]
fn feet_inside_the_facility_ignore_the_hill_above() {
    let s = grown(ISLAND_SEED);
    for y in [-60., -30., -5.] {
        let mut d = [0.02, 0.03];
        let z = s.island.tread([EXIT[0], EXIT[1] + y, 0.], &mut d);
        assert!(z > 9. && d == [0.02, 0.03]);
    }
}

#[test]
fn bolts_stop_at_the_ground() {
    let s = grown(ISLAND_SEED);
    let eye = [EXIT[0], EXIT[1] + 5., EYE_HEIGHT];
    // Down at 45 degrees, and level towards the sky.
    let t = s.island.meet(eye, [0., 0.7071, -0.7071], 0., 60.);
    assert!((2. ..3.).contains(&t), "{t}");
    assert_eq!(s.island.meet(eye, [0., 1., 0.05], 0., 60.), 60.);
}
