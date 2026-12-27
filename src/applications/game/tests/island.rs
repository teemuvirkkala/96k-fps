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
    let cover = i.cover.iter().flatten().map(|&v| v as u32).chain(i.blocks.iter().map(|&v| v as u32));
    ground.chain(cover).chain(i.plants[..i.nplants].iter().flatten().map(|v| v.to_bits())).collect()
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

#[test]
fn no_tick_takes_much_more_of_the_growing_than_another() {
    let mut s = State::fresh();
    s.island.plan(7);
    let (mut ticks, mut last) = (0, 0);
    loop {
        // What the steps say of their work must be right too, at least of the heights.
        let from = s.island.grown;
        let done = s.island.grow();
        let (land, work) = (|j: usize| s.island.ground[j * N..][..N].iter().filter(|g| g[0] > ABYSS).count() as i32, s.island.ahead - last + PACE);
        if from >= KINDS && s.island.grown <= KINDS + N {
            assert_eq!((from..s.island.grown).map(|step| land(step - KINDS)).sum::<i32>(), work);
        }
        if done {
            break;
        }
        assert!(work <= PACE + N as i32, "{work} points in tick {ticks}");
        last = s.island.ahead;
        ticks += 1;
    }
    // Not a burst and then nothing to do, either.
    assert!(ticks > 400, "{ticks}");
}

// The cells one can reach on foot from the exit, on a grid of 5 m. Every step
// goes through the rule the player walks by, both ways.
fn reached(i: &Island) -> Vec<[f32; 3]> {
    const SIDE: i32 = 512;
    let at = |c: [i32; 2]| [(c[0] - SIDE / 2) as f32 * 5., (c[1] - ISLAND_ROW as i32) as f32 * 5.];
    let start = [SIDE / 2, ISLAND_ROW as i32 + 1];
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
            if !seen[k] && !wall && !(1..=10).any(clear) {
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
                        assert!((-0.1..0.).contains(&z) && ab(gx) + ab(gy) < 0.1, "seed {seed}: {z} at the door");
                    }
                    // Sea on every side, where the grid ends and the ground stops.
                    for k in 0..N {
                        for v in [k, (N - 1) * N + k, k * N, k * N + N - 1] {
                            assert!(i.ground[v][0] < ISLAND_SEA - CLEAR, "seed {seed}: land at the edge, vertex {v}");
                        }
                    }
                    assert!(i.nplants > 20000 && i.nplants < PLANTS, "seed {seed}: {} plants", i.nplants);
                    // The mountain is the highest ground, 900 m over the sea.
                    let top = i.ground.iter().map(|g| g[0]).fold(-1e9, mx);
                    assert!(ab(top - ISLAND_SEA - 900.) < 1., "seed {seed}: a mountain of {} m", top - ISLAND_SEA);
                    // The canopy closes over most of the sky in the jungle below it.
                    let mut open = [0, 0];
                    for (g, c) in i.ground.iter().zip(&i.cover) {
                        if (ISLAND_SEA + 12. ..ISLAND_SEA + 400.).contains(&g[0]) && g[1] * g[1] + g[2] * g[2] < 1. {
                            open[0] += 1;
                            open[1] += c[0] as usize;
                        }
                    }
                    let share = open[1] as f32 / open[0] as f32 / 255.;
                    assert!(share < 0.35, "seed {seed}: the trees leave {share} of the sky open");
                    // Each block's plants stand in it, the tall ones first.
                    assert!(i.blocks.windows(2).all(|b| b[0] <= b[1]) && i.blocks[2 * BLOCKS] as usize == i.nplants);
                    let tall = &i.plants[..i.blocks[BLOCKS] as usize];
                    assert!(tall.iter().all(|p| p[3] < PLANT_KIND * UNDERSTORY as f32 && p[3] % PLANT_KIND > 25.));
                    let emergent = tall.iter().filter(|p| p[3] < PLANT_KIND).count();
                    assert!(emergent * 100 > tall.len() && emergent * 12 < tall.len(), "seed {seed}: {emergent} of {} emergent", tall.len());
                    // The forest hides the door: along every line from it stand trees, the
                    // first of them close by, and no strip of ground is free of them.
                    let trees = || i.plants[..i.nplants].iter().filter(|p| p[3] < PLANT_KIND * FLOOR as f32).map(|p| [p[0] - EXIT[0], -p[2] - EXIT[1]]);
                    assert!(trees().filter(|[x, y]| x * x + y * y < 400. && *y > 0.).count() >= 14, "seed {seed}: no thicket at the door");
                    for turn in -6..=6 {
                        let (dx, dy) = (sn(turn as f32 * 0.2), cs(turn as f32 * 0.2));
                        let beside = |from: f32, to: f32| trees().filter(|[x, y]| (from..to).contains(&(x * dx + y * dy)) && ab(x * dy - y * dx) < 5.).count();
                        let (first, all) = (beside(5., 30.), beside(5., 100.));
                        assert!(first >= 1 && all >= 8, "seed {seed}: {first} and {all} trees along line {turn} from the door");
                    }
                    // The hill buries the facility.
                    for v in &s.core.mesh.verts[..s.core.mesh.nv] {
                        let (x, y) = (v[0] - EXIT[0], -v[2] - EXIT[1]);
                        assert!(y > -0.5 || v[1] < i.sample(x, y).0 - 0.3, "seed {seed}: the level shows at {x}, {y}, {}", v[1]);
                    }
                    let land = reached(i);
                    let count = |f: fn(&&[f32; 3]) -> bool| land.iter().filter(f).count();
                    let (beach, high, south) = (count(|p| p[2] < ISLAND_SEA + 1.), count(|p| p[2] > 25.), count(|p| p[1] < -150.));
                    println!("seed {seed}: {} m² on foot, beach {beach}, high ground {high}, behind the hill {south}, {} plants", land.len() * 25, i.nplants);
                    assert!(land.len() > 10000 && beach > 200 && high > 1000 && south > 1000, "seed {seed}");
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
    // Every trunk and rock blocks from all sides, but for the few sides where the
    // ground rises over it.
    let mut sunk = 0;
    for p in &i.plants[..i.nplants] {
        let (x, y, kind) = (p[0] - EXIT[0], -p[2] - EXIT[1], p[3]);
        let r = girth(kind) * 0.98;
        for [dx, dy] in [[1., 0.], [-1., 0.], [0., 1.], [0., -1.]] {
            let low = i.sample(x + dx * r, y + dy * r).0 > p[1] + 1.5;
            sunk += low as usize;
            assert!(low || i.blocked(x + dx * r, y + dy * r), "{p:?}");
        }
    }
    assert!(sunk * 100 < i.nplants * 4, "{sunk} sides of {} plants", i.nplants);
    // Towards a tree from a step off.
    let tree = i.plants[..i.nplants].iter().find(|p| p[3] > 25. && p[3] < PLANT_KIND * UNDERSTORY as f32).unwrap();
    let from = [tree[0] - 2.5, -tree[2], tree[1]];
    let mut d = [2., 0.];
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

#[test]
fn ferns_and_herbs_grow_where_the_seed_says() {
    let mut s = grown(7);
    // Under the canopy, at the door and by the sea.
    let places = [[120., 115.], [0., 3.], [2., 332.]];
    let floor = |i: &Island, [x, y]: [f32; 2]| {
        let mut rows = vec![];
        i.sow(x, y, |p| rows.push(p));
        rows
    };
    let first = places.map(|at| floor(&s.island, at));
    assert!(first[0].len() > 200, "{} under the canopy", first[0].len());
    for ([x, y], rows) in places.into_iter().zip(&first) {
        for p in rows {
            let (px, py, kind) = (p[0] - EXIT[0], -p[2] - EXIT[1], (p[3] / PLANT_KIND) as usize);
            assert!(ab(px - x) < 25. && ab(py - y) < 25. && (FLOOR..FLOOR + 2).contains(&kind), "{p:?}");
            assert!(ab(px) >= 4.99 || ab(py) >= 2.99, "in the way out of the door: {p:?}");
            let (z, gx, gy) = s.island.sample(px, py);
            assert!(z > ISLAND_SEA + 3.9 && gx * gx + gy * gy < 0.82 && ab(z - 0.06 - p[1]) < 0.02, "{p:?}");
        }
    }
    for kind in [FLOOR, FLOOR + 1] {
        assert!(first[0].iter().any(|p| (p[3] / PLANT_KIND) as usize == kind));
    }
    // The same after a walk away and back, whichever way, and what two places share is the same too.
    for (at, rows) in places.into_iter().zip(&first).rev() {
        assert!(floor(&s.island, at) == *rows);
    }
    let beside = floor(&s.island, [130., 115.]);
    let shared = first[0].iter().filter(|p| p[0] - EXIT[0] > 115.).collect::<Vec<_>>();
    assert!(shared.len() > 50 && shared.iter().all(|p| beside.contains(p)));
    // Another seed on the same ground.
    s.island.seed = 8;
    assert!(floor(&s.island, places[0]) != first[0]);
}
