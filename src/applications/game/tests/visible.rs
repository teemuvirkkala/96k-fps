use super::*;

/// A phone held sideways, the widest view there is.
const ASPECT: f32 = 20. / 9.;
/// The far side of glass, for a ray that goes on behind it.
const PANE: f32 = 1e-3;
const BAY: usize = 1;
const FORK: usize = 5;
/// The service bay, the passages, the first bay and the lab behind the window.
const NEAR_BAY: [usize; 5] = [1, 2, 3, 4, 15];

/// A level without the targets in `gone`, at `place`, with its near lift raised by `height`.
fn level(gone: u64, place: usize, height: f32) -> Box<State> {
    let mut s = State::fresh();
    s.raze(gone);
    s.place = place;
    s.rebuild();
    s.core.frame.values[DOOR_HEIGHT] = height;
    s
}

/// Find what the eye at `eye`, in gameplay metres, sees through a scope.
fn look(s: &mut State, eye: Vec3, yaw: f32, pitch: f32, zoom: f32) {
    let at = to_render(eye);
    let f = &mut s.core.frame.values;
    f[..FRAME_VIEW_LEN].copy_from_slice(&camera(yaw, pitch, at, ASPECT, FAR));
    f[FRAME_EYE_START..FRAME_EYE_START + 3].copy_from_slice(&at);
    s.visible.look(&s.core, 1.06 / zoom);
}

fn vertices(s: &State) -> usize {
    s.core.mesh.verts[..s.core.mesh.nv].chunks(GROUP_VERTICES).zip(&s.visible.seen).filter(|(_, seen)| **seen).map(|(g, _)| g.len()).sum()
}

fn volume(h: usize) -> [f32; 6] {
    shipped().hosts()[h].volume.map(|cm| cm as f32 / 100.)
}

fn middle(h: usize) -> Vec3 {
    let v = volume(h);
    [(v[0] + v[3]) / 2., (v[1] + v[4]) / 2., v[2] + EYE_HEIGHT]
}

/// The first vertex of what the player sees at the point (x, y) of the screen, from -1 to 1:
/// a triangle of the level, on through glass, which the page draws apart.
fn shown(s: &State, eye: Vec3, yaw: f32, pitch: f32, zoom: f32, [x, y]: [f32; 2]) -> Option<usize> {
    let [right, up] = [x * ASPECT / FOCAL / zoom, y / FOCAL / zoom];
    // Turn the camera to look straight at that point.
    let (sy, cy, sp, cp) = (sn(yaw), cs(yaw), sn(pitch), cs(pitch));
    let d = [sy * cp + right * cy - up * sy * sp, sp + up * cp, -cy * cp + right * sy + up * cy * sp];
    let ray = camera(d[0].atan2(-d[2]), d[1].atan2(d[0].hypot(d[2])), to_render(eye), ASPECT, FAR);
    let mut from = 0.;
    loop {
        let (depth, hit) = intersect(&s.core, &ray, from, 60.);
        if hit == s.core.mesh.nv {
            return None;
        }
        if layer(&s.core.mesh.verts[hit]) != GLASS {
            return Some(hit);
        }
        from = depth + PANE;
    }
}

#[test]
fn everything_in_sight_is_drawn() {
    let (eyes, rays) = (5, 40);
    let doors = 1 << LIFT | 1 << FIXED_DOOR;
    let mut met = 0;
    for (gone, place, lift, near) in [
        (0, PLACE_LEVEL, 0., 0),
        (0, PLACE_LEVEL, 0.1, 0),
        (0, PLACE_LEVEL, 1., 0),
        (doors, PLACE_LEVEL, 0., 0),
        (doors, PLACE_LEVEL, 0.6, airlock::INNER),
        (0, PLACE_SEALED, 0., airlock::OUTER),
        (0, PLACE_OPEN, 0.3, airlock::OUTER),
        (0, PLACE_OPEN, 1., airlock::OUTER),
    ] {
        let mut s = level(gone, place, door::raised(lift));
        s.core.near = near;
        s.core.doors[near].lift = lift;
        for h in 0..shipped().hosts().len() {
            let v = volume(h);
            // Every way is also a place to stand in, and its volume may be flat.
            if place != PLACE_LEVEL && v[1] < LOCK as f32 / 100. {
                continue;
            }
            for i in 0..eyes {
                let r = |k: i32| rnd(i, k, 414 + h as u32);
                let mut eye = [0, 1, 2].map(|k| lerp(v[k], v[k + 3], r(k as i32)));
                if place == PLACE_OPEN && i % 2 == 1 {
                    // Outside, looking back.
                    eye = [r(0) * 40. - 20., EXIT[1] + 4. + r(1) * 20., EXIT[2] + r(2) * 4.];
                }
                let (yaw, pitch, zoom) = (r(3) * 2. * PI, (r(4) - 0.5) * 2., if i % 3 == 0 { 4. } else { 1. });
                look(&mut s, eye, yaw, pitch, zoom);
                for j in 0..rays {
                    let at = [0, 1].map(|k| rnd(j, k, 7) * 2. - 1.);
                    let Some(hit) = shown(&s, eye, yaw, pitch, zoom, at) else { continue };
                    met += 1;
                    assert!(s.visible.seen[hit / GROUP_VERTICES], "from {eye:?} in host {h}, {yaw} {pitch} x{zoom}, {at:?}: {:?} facing {:?}, gone {gone:#x} place {place} lift {lift}", s.core.mesh.verts[hit], faced(&s.core.mesh.verts[hit]));
                }
            }
        }
    }
    println!("{met} triangles in sight");
    assert!(met > 20_000);
}

#[test]
fn a_shut_door_hides_what_lies_behind_it() {
    let mut s = level(0, PLACE_LEVEL, 0.);
    // Whether anything is drawn that faces only hosts outside `rooms`.
    let beyond = |s: &State, rooms: &[usize]| {
        s.core.mesh.verts[..s.core.mesh.nv].chunks(GROUP_VERTICES).zip(&s.visible.seen).any(|(g, seen)| *seen && !g.iter().any(|v| faced(v).iter().any(|h| rooms.contains(h))))
    };
    let all_round = |s: &mut State, test: &dyn Fn(&State) -> bool| (0..16).any(|i| {
        look(s, middle(BAY), i as f32 * PI / 8., 0., 1.);
        test(s)
    });
    assert!(!all_round(&mut s, &|s| beyond(s, &NEAR_BAY)), "more than the bay and what it opens onto");
    // Through the passages, as soon as the door is gone.
    s.raze(1 << FIXED_DOOR);
    s.rebuild();
    assert!(all_round(&mut s, &|s| beyond(s, &NEAR_BAY)));
    let fork = |s: &State| s.core.mesh.verts[..s.core.mesh.nv].chunks(GROUP_VERTICES).zip(&s.visible.seen).any(|(g, seen)| *seen && g.iter().all(|v| faced(v).contains(&FORK)));
    assert!(all_round(&mut s, &fork));
}

#[test]
fn no_room_draws_most_of_the_level() {
    for (name, gone, most) in [("shut", 0, 0.4), ("broken", 1 << LIFT | 1 << FIXED_DOOR, 0.55)] {
        let mut s = level(gone, PLACE_LEVEL, 0.);
        let nv = s.core.mesh.nv;
        let (mut all, mut worst, mut n) = (0, 0, 0);
        for h in (0..shipped().hosts().len()).filter(|&h| volume(h)[0] < volume(h)[3] && volume(h)[1] < volume(h)[4]) {
            let drawn: Vec<_> = (0..32).map(|i| {
                look(&mut s, middle(h), i as f32 * PI / 16., 0., 1.);
                vertices(&s)
            }).collect();
            let max = *drawn.iter().max().unwrap();
            println!("doors {name}, host {h}: {} vertices on average, {max} at most", drawn.iter().sum::<usize>() / 32);
            (all, worst, n) = (all + drawn.iter().sum::<usize>(), worst.max(max), n + 32);
        }
        println!("doors {name}: {:.1}% of {nv} on average, {:.1}% at most", 100. * all as f32 / (n * nv) as f32, 100. * worst as f32 / nv as f32);
        assert!((worst as f32) < most * nv as f32, "{worst} of {nv} with doors {name}");
    }
}

#[test]
fn a_broken_door_leaves_what_a_level_without_it_has() {
    let mut played = level(0, PLACE_LEVEL, 0.);
    look(&mut played, middle(BAY), 0., 0., 1.);
    for gone in [1 << FIXED_DOOR, (1 << LIGHT) - 1 | 1 << FIXED_DOOR, (1 << LIGHT) - 1 | 1 << FIXED_DOOR | 1 << LIFT] {
        played.raze(gone);
        played.rebuild();
        let mut fresh = level(gone, PLACE_LEVEL, 0.);
        for h in 0..shipped().hosts().len() {
            for i in 0..8 {
                for s in [&mut played, &mut fresh] {
                    look(s, middle(h), i as f32 * PI / 4., 0., 1.);
                }
                // What lies past the mesh is never drawn.
                let groups = fresh.core.mesh.nv.div_ceil(GROUP_VERTICES);
                assert!(played.core.mesh.nv == fresh.core.mesh.nv && played.visible.seen[..groups] == fresh.visible.seen[..groups], "host {h}, direction {i}, without {gone:#x}");
            }
        }
    }
}
