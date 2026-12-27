use super::*;
use std::collections::HashSet;

fn grown() -> Box<State> {
    let mut s = State::fresh();
    s.island.generate(ISLAND_SEED);
    s.outside.reset();
    s
}

/// The view of eyes 1.65 m over the ground at gameplay `x`, `y`, through a scope that
/// zooms.
fn sight(land: &Island, [x, y]: [f32; 2], yaw: f32, pitch: f32, aspect: f32, zoom: f32) -> Sight {
    let eye = [EXIT[0] + x, land.sample(x, y).0 + 1.65, -EXIT[1] - y];
    let mut frame = [0.; FRAME_LEN];
    frame[..FRAME_VIEW_LEN].copy_from_slice(&camera(yaw, pitch, eye, aspect, FAR));
    frame[FRAME_EYE_START..FRAME_EYE_START + 3].copy_from_slice(&eye);
    Sight::new(&frame, zoom)
}

/// Where a point lies in the picture, if a hit jolts it by JOLT to a side.
fn inside(s: &Sight, p: Vec3) -> bool {
    let d = [0, 1, 2].map(|k| p[k] - s.eye[k]);
    let [x, y, w] = s.m.map(|m| m[0] * d[0] + m[1] * d[1] + m[2] * d[2]);
    w > 0. && ab(x) < w * (1. + JOLT) && ab(y) < w * (1. + JOLT)
}

/// The numbers of each draw.
fn draws(s: &State) -> Vec<Vec<f32>> {
    s.outside.draws[..s.outside.ndraws].iter().map(|d| d.concat()).collect()
}

/// Rows of the draws of a program, one by one.
fn rows(s: &State, part: usize) -> Vec<[f32; 4]> {
    let v = &s.outside;
    let of = |d: &Vec<f32>| {
        let [mesh, first, n, step] = [1, 4, 5, 6].map(|i| d[i] as usize);
        let from: &[[f32; 4]] = if mesh == MESH_PICTURE { &s.island.plants } else { &v.rows };
        (0..n).map(|i| from[first + i * step]).collect::<Vec<_>>()
    };
    draws(s).iter().filter(|d| d[0] as usize == part).flat_map(of).collect()
}

/// The page has done a slice of `piece`, and the next one is due.
fn load(s: &mut State, piece: usize) {
    s.outside.loaded(piece);
    for _ in 0..REST {
        s.outside.tick();
    }
}

fn look(s: &mut State, sight: &Sight) {
    s.outside.look(&s.island, sight, PLACE_OPEN, true);
}

/// At the exit, in the jungle, on the beach and on the mountain.
const PLACES: [[f32; 2]; 5] = [[0., 2.], [120., 190.], [2., 320.], [-610., 244.5], [300., -400.]];

fn views(mut each: impl FnMut([f32; 2], f32, f32, f32, f32)) {
    for at in PLACES {
        for turn in 0..8 {
            for (pitch, aspect, zoom) in [(0., 2.2, 1.), (-0.5, 0.5, 1.), (0.6, 1.6, 1.), (0.02, 2.2, 4.)] {
                each(at, turn as f32 * std::f32::consts::TAU / 8. + 0.1, pitch, aspect, zoom);
            }
        }
    }
}

#[test]
fn nothing_shows_from_inside_but_once_to_warm_the_programs() {
    let mut s = grown();
    let from = sight(&s.island, [0., -2.], 0., 0., 2., 1.);
    let list = |s: &mut State, place: usize, door: bool| {
        s.outside.look(&s.island, &from, place, door);
        (s.outside.head[0][VIEW_LOAD] as usize, rows(s, NEAR).len() + rows(s, GROUND).len(), s.outside.ndraws)
    };
    assert_eq!(list(&mut s, PLACE_LEVEL, false), (0, 0, 0));
    assert_eq!(list(&mut s, PLACE_SEALED, false), (LOAD_CHECK, 0, 0));
    s.outside.slice = 10;
    load(&mut s, LOAD_CHECK);
    // The ground is not complete before the island has grown.
    assert_eq!(list(&mut s, PLACE_SEALED, false), (0, 0, 0));
    assert_eq!(list(&mut s, PLACE_GROWN, false), (LOAD_GROUND, 0, 0));
    load(&mut s, LOAD_SHADOW);
    let (piece, plants, _) = list(&mut s, PLACE_GROWN, false);
    assert!(piece == LOAD_SHOW && plants > 20, "{plants} behind the door");
    let programs: Vec<_> = (GROUND..=AFAR).filter(|&p| draws(&s).iter().any(|d| d[0] as usize == p)).collect();
    assert_eq!(programs, [GROUND, NEAR, SEA, SKY, AFAR]);
    s.outside.loaded(LOAD_SHOW);
    // The first look asks for no more than shadows, and once those are up to date for nothing.
    for _ in 0..40 {
        assert_eq!(list(&mut s, PLACE_GROWN, false).1, 0);
    }
    assert_eq!(list(&mut s, PLACE_GROWN, false), (0, 0, 0));
    assert_eq!(list(&mut s, PLACE_OPEN, false), (0, 0, 0));
    assert!(list(&mut s, PLACE_OPEN, true).1 > 20);
    // A restart brings the level back, and the page keeps what it has.
    assert_eq!(list(&mut s, PLACE_LEVEL, true), (0, 0, 0));
    assert!(s.outside.shown());
}

#[test]
fn the_page_loads_one_slice_after_another() {
    let mut s = grown();
    let from = sight(&s.island, [0., -2.], 0., 0., 2., 1.);
    let mut done = vec![];
    while !s.outside.shown() {
        s.outside.look(&s.island, &from, PLACE_GROWN, false);
        let next = [s.outside.head[0][VIEW_LOAD] as usize, s.outside.head[0][VIEW_LOAD + 1] as usize];
        let shadows = rows(&s, SHADOWS).len();
        assert!(shadows == 0 || next[0] == LOAD_SHADOW, "{next:?} draws {shadows} shadows");
        assert_eq!(rows(&s, PORTRAIT).len(), (next[0] == LOAD_PICTURE) as usize);
        // While a program still compiles the page says nothing, and gets the same again.
        s.outside.look(&s.island, &from, PLACE_GROWN, false);
        if next[0] != LOAD_SHADOW {
            assert_eq!(next, [s.outside.head[0][VIEW_LOAD] as usize, s.outside.head[0][VIEW_LOAD + 1] as usize]);
        }
        done.push(next);
        s.outside.loaded(next[0]);
        // Until the next one is due there is nothing to load or draw.
        if !s.outside.shown() {
            for _ in 0..REST {
                s.outside.look(&s.island, &from, PLACE_GROWN, false);
                assert_eq!((s.outside.head[0][VIEW_LOAD], s.outside.ndraws), (0., 0));
                s.outside.tick();
            }
        }
        assert!(done.len() < 200);
    }
    let slices = |piece: usize| done.iter().filter(|d| d[0] == piece).map(|d| d[1]).collect::<Vec<_>>();
    assert!(done.is_sorted());
    for (piece, n) in [(LOAD_CHECK, 11), (LOAD_GROUND, GROUND_BANDS), (LOAD_COVER, 1), (LOAD_PAINT, PAINT_LAYERS), (LOAD_MIPS, 2),
        (LOAD_PICTURE, 4 * (FLOOR + 1)), (LOAD_OUTLINES, 1), (LOAD_SHOW, 1)] {
        assert_eq!(slices(piece), (0..n).collect::<Vec<_>>(), "piece {piece}");
    }
    assert!(slices(LOAD_SHADOW).len() > 1, "the first shadows come a part per frame");
    // What is late, early or no piece at all changes nothing.
    s.outside.reset();
    s.outside.loaded(LOAD_COVER);
    for piece in [0, LOAD_CHECK, LOAD_COVER, LOAD_SHOW + 1, usize::MAX] {
        s.outside.loaded(piece);
        assert_eq!((s.outside.done, s.outside.slice), (LOAD_COVER, 0));
    }
}

#[test]
fn all_that_shows_is_on_the_list() {
    let mut s = grown();
    s.outside.loaded(LOAD_SHOW);
    let (mut models, mut pictures, mut turned) = (0, 0, 0);
    views(|at, yaw, pitch, aspect, zoom| {
        let from = sight(&s.island, at, yaw, pitch, aspect, zoom);
        let what = format!("at {at:?}, {yaw}, {pitch}, aspect {aspect}, zoom {zoom}");
        look(&mut s, &from);
        assert!(s.outside.nrows < ROWS && s.outside.nfound < ROWS && s.outside.ndraws < DRAWS, "{what}: full");
        let bits = |p: &[f32; 4]| p.map(f32::to_bits);
        let near: HashSet<_> = rows(&s, NEAR).iter().map(bits).collect();
        let far: HashSet<_> = rows(&s, AFAR).iter().map(bits).collect();
        let tall = s.island.blocks[BLOCKS] as usize;
        for (i, p) in s.island.plants[..s.island.nplants].iter().enumerate() {
            let (d, size) = (from.far(p[0], p[2]), size_of(p[3]));
            // Its stem from the foot to the top.
            if !(0..=8).any(|k| inside(&from, [p[0], p[1] + size * k as f32 / 8., p[2]])) {
                continue;
            }
            // island.vert changes to the picture before these distances.
            if d < mx(22., size * 1.6) {
                models += 1;
                assert!(near.contains(&bits(p)), "{what}: no model of {p:?}");
            }
            // A picture may be missing only once island.vert has shrunk it to nothing.
            let gone = if i >= tall { THIN_LOW } else { [1e9, THIN_HALF, THIN_MOST, THIN_HALF][i % 4] };
            if d < gone {
                pictures += 1;
                assert!(far.contains(&bits(p)), "{what}: no picture of {p:?} at {d}");
            }
        }
        let mut floor = vec![];
        s.island.sow(at[0], at[1], |p| floor.push(p));
        // Those at the edge are smaller, down to nothing.
        let sown: Vec<_> = rows(&s, NEAR).into_iter().filter(|p| (FLOOR..KINDS - 1).contains(&((p[3] / PLANT_KIND) as usize))).collect();
        for p in floor.iter().filter(|p| inside(&from, [p[0], p[1], p[2]])) {
            let (d, now) = (from.far(p[0], p[2]), sown.iter().find(|q| q[..3] == p[..3]));
            let share = now.map_or(0., |q| size_of(q[3]) / size_of(p[3]));
            assert!(if d < SOWN * 0.75 { share > 0.999 } else { share < 1.001 && (d < SOWN * 0.97 || share < 0.05) }, "{what}: {share} of {p:?} at {d}");
            assert!(d >= SOWN * 0.97 || share > 0., "{what}: no {p:?} on the floor");
        }
        // Of a tree far off, the way one looks does not decide whether it is drawn.
        let back = sight(&s.island, at, yaw + 0.4, pitch, aspect, zoom);
        look(&mut s, &back);
        let again: HashSet<_> = rows(&s, AFAR).iter().map(bits).collect();
        for p in s.island.plants[..tall].iter().filter(|p| from.far(p[0], p[2]) > 400.) {
            if [&from, &back].iter().all(|v| inside(v, [p[0], p[1], p[2]])) {
                turned += 1;
                assert_eq!(far.contains(&bits(p)), again.contains(&bits(p)), "{what}: {p:?} came or went");
            }
        }
    });
    assert!(models > 1000 && pictures > 10000 && turned > 1000, "{models} models, {pictures} pictures and {turned} after a turn");
}

#[test]
fn pictures_know_their_numbers() {
    let mut s = grown();
    s.outside.loaded(LOAD_SHOW);
    let mut steps = HashSet::new();
    views(|at, yaw, pitch, aspect, zoom| {
        let from = sight(&s.island, at, yaw, pitch, aspect, zoom);
        look(&mut s, &from);
        for d in draws(&s).iter().filter(|d| d[0] as usize == AFAR) {
            let [first, step] = [d[4], d[6]].map(|v| v as usize);
            // island.vert counts on from these to know which trees shrink.
            assert_eq!([d[8], d[9]], [(first % 4) as f32, step as f32]);
            assert_eq!(d[10] > 0., first >= s.island.blocks[BLOCKS] as usize);
            assert_eq!(first % step, 0);
            steps.insert(step);
        }
    });
    assert_eq!(steps, HashSet::from([1, 2, 4]));
    // What shrinks to nothing has no part that keeps its size.
    assert!(plant::SPECIES[FLOOR..].iter().all(|s| s.crown == 1.));
}

#[test]
fn patches_cover_the_ground_once() {
    let mut s = grown();
    s.outside.loaded(LOAD_SHOW);
    let (mut most, mut points) = (0, 0);
    views(|at, yaw, pitch, aspect, zoom| {
        let from = sight(&s.island, at, yaw, pitch, aspect, zoom);
        look(&mut s, &from);
        let patches: Vec<_> = rows(&s, GROUND).into_iter().map(|p| [p[0], p[1], p[2] * PATCH_CELLS as f32]).collect();
        most = most.max(patches.len());
        for k in 0..ISLAND_SIDE * ISLAND_SIDE / 37 {
            let (i, j) = (k * 37 % ISLAND_SIDE, k * 37 / ISLAND_SIDE);
            let p = [EXIT[0] + (i as f32 + 0.5 - ISLAND_SIDE as f32 / 2.) * ISLAND_STEP, s.island.ground[j * ISLAND_SIDE + i][0], -EXIT[1] - (j as f32 + 0.5 - ISLAND_ROW as f32) * ISLAND_STEP];
            if p[1] < ISLAND_SEA || !inside(&from, p) {
                continue;
            }
            points += 1;
            let on = patches.iter().filter(|q| (0..2).all(|a| (q[a]..q[a] + q[2]).contains(&([i, j][a] as f32)))).count();
            assert_eq!(on, 1, "cell {i}, {j} at {at:?}, {yaw}, {pitch}");
        }
    });
    assert!(most > 20 && points > 10000, "{most} patches, {points} points");
}

#[test]
fn the_nearest_goes_first() {
    let mut s = grown();
    s.outside.loaded(LOAD_SHOW);
    let from = sight(&s.island, [120., 190.], 0.4, 0., 2., 1.);
    look(&mut s, &from);
    let parts: Vec<_> = draws(&s).iter().map(|d| d[0] as usize).filter(|&p| p != SHADOWS).collect();
    // By what hides the most: plants close by, ground, plants far off, sky, and last the sea.
    let mut order = parts.clone();
    order.dedup();
    assert_eq!(order, [NEAR, GROUND, AFAR, SKY, SEA]);
    // Rows of blocks from the own one on, to both sides in turn.
    let row = |z: f32| ((-z - EXIT[1]) / ISLAND_STEP + ISLAND_ROW as f32 + 0.5) as usize / ISLAND_BLOCK;
    let rows: Vec<_> = draws(&s).iter().filter(|d| d[0] as usize == AFAR).map(|d| row(s.island.plants[d[4] as usize][2]).abs_diff(row(from.eye[2]))).collect();
    assert!(rows[0] == 0 && rows.len() > 4 && rows.is_sorted(), "{rows:?}");
    // Among the models of one kind, those close by first.
    let all = draws(&s);
    let d = all.iter().filter(|d| d[0] as usize == NEAR).max_by_key(|d| d[5] as usize).unwrap();
    let far: Vec<_> = s.outside.rows[d[4] as usize..][..d[5] as usize].iter().map(|p| from.far(p[0], p[2])).collect();
    assert!(far.len() > 20 && far[0] < 80., "{far:?}");
}

#[test]
fn a_shadow_map_comes_in_slices_and_then_replaces_the_last() {
    let mut s = grown();
    s.outside.loaded(LOAD_SHOW);
    let mut maps: Vec<Vec<[f32; 4]>> = vec![];
    // Two maps side by side, so one is there while the next one is drawn. Each place is
    // more than a stride from the one before.
    for (i, at) in [[120., 190.], [128., 190.], [120., 190.]].into_iter().enumerate() {
        let from = sight(&s.island, at, 0., 0., 2., 1.);
        let old = s.outside.head[SUN];
        let (mut map, mut frames) = (vec![], 0);
        while s.outside.head[SUN][..3] != from.eye {
            assert!(s.outside.head[SUN] == old, "half a map shows");
            look(&mut s, &from);
            assert_eq!(draws(&s).iter().filter(|d| d[0] as usize == SHADOWS && d[7] == 1.).count(), (frames == 0) as usize, "the map is cleared once");
            assert_eq!(s.outside.head[NEXT][3], ((i + 1) % 2) as f32);
            map.extend(rows(&s, SHADOWS));
            frames += 1;
        }
        assert!((3..60).contains(&frames) && map.len() > 100, "{frames} frames, {} plants", map.len());
        // Standing still, or a short walk, asks for no other.
        for x in [0., 3.] {
            let near = sight(&s.island, [at[0] + x, at[1]], 1., 0., 2., 1.);
            look(&mut s, &near);
            assert_eq!(rows(&s, SHADOWS).len(), 0);
        }
        // All that stands on the map casts its shadow on it.
        for p in &s.island.plants[..s.island.nplants] {
            if from.far(p[0], p[2]) < 25. && ab(p[1] - from.eye[1]) < 10. {
                assert!(map.contains(p), "no shadow of {p:?}");
            }
        }
        maps.push(map);
    }
    assert!(maps[0] == maps[2] && maps[0] != maps[1]);
}
