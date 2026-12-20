#[path = "src/prefabs.rs"]
pub(crate) mod prefabs;
// Host-only authoring. Centimetres from the section's centre line and low Z end.
use std::fmt::Write;

#[derive(Clone)]
pub struct Section {
    bay: bool,
    origin: [i32; 2],
    half_width: i32,
    length: i32,
    height: i32,
    // Half-width, height and depth of the clear opening at each end.
    opening: [i32; 3],
    cargo: Vec<Cargo>,
    panels: Vec<Panel>,
}

#[derive(Clone)]
struct Cargo {
    id: usize,
    low: [i32; 3],
    size: [i32; 3],
    material: i32,
    support: Option<usize>,
}

#[derive(Clone)]
struct Panel {
    side: i32,
    z: i32,
    fins: u8,
}

// Fixed counts preserve the collision and OTHER_VERTICES budgets.
// World Z in cm. Each rib is mirrored by the bay's side loop.
struct Placements {
    bay_ribs: [i32; 2],
    support_start: i32,
    support_step: i32,
}

const PLACEMENTS: Placements = Placements {
    bay_ribs: [-1900, -1500],
    support_start: -1000,
    support_step: 400,
};

const SUPPORT_COUNT: usize = 6;

impl Placements {
    fn compile(&self, sections: &[Section]) -> (String, String) {
        let [a, b] = self.bay_ribs;
        assert!((-2100..=-1275).contains(&a) && (a + 35..=-1275).contains(&b));
        for s in sections.iter().filter(|s| s.bay) {
            for c in &s.cargo {
                let x = s.origin[0] + c.low[0];
                let z = s.origin[1] + c.low[2];
                for rib in [a, b] {
                    assert!(
                        (x >= -375 && x + c.size[0] <= 375)
                            || z + c.size[2] <= rib
                            || z >= rib + 35,
                        "cargo intersects bay rib"
                    );
                }
            }
        }
        let start = self.support_start;
        let step = self.support_step;
        assert!((-1195..0).contains(&start) && (16..=2400).contains(&step));
        for i in 0..SUPPORT_COUNT {
            let z = start + i as i32 * step;
            // Bracket extends 5 cm each way, odd collars reach 11 cm forward.
            let end = z + if i % 2 == 1 { 11 } else { 5 };
            assert!(end <= 1200);
            for rib in [-800, 0, 800] {
                assert!(
                    end <= rib - 30 || z - 5 >= rib + 30,
                    "support intersects rib"
                );
            }
        }
        let metres = |cm: i32| format!("{:.2}", cm as f64 / 100.);
        let ribs = format!(
            "for z in [{}, {}] {{
                $s.cuboid($x, 0., z, $right, 4.6, z + 0.35, 2, -1, -1, SOLID);
            }}",
            metres(a),
            metres(b)
        );
        let supports = format!(
            "for i in 0..{SUPPORT_COUNT} {{ let z = i as f32 * {} + {}; $s.pipe_support(z, i & 1 == 1); }}",
            metres(step),
            metres(start)
        );
        (ribs, supports)
    }
}

pub fn level() -> Vec<Section> {
    let cube = |id, low, edge, support| Cargo {
        id,
        low,
        size: [edge; 3],
        material: 5,
        support,
    };
    vec![
        Section {
            bay: true,
            origin: [0, -2100],
            half_width: 400,
            length: 900,
            height: 460,
            opening: [150, 370, 60],
            cargo: vec![
                cube(0, [-330, 0, 100], 130, None),
                cube(1, [-320, 130, 110], 110, Some(0)),
                cube(2, [160, 0, 400], 140, None),
            ],
            panels: vec![],
        },
        Section {
            bay: false,
            origin: [0, -1200],
            half_width: 500,
            length: 2400,
            height: 630,
            opening: [150, 370, 60],
            cargo: vec![
                cube(3, [200, 0, 500], 120, None),
                cube(4, [-400, 0, 1800], 120, None),
                cube(5, [-385, 120, 1815], 90, Some(4)),
                cube(6, [330, 0, 2060], 100, None),
            ],
            panels: vec![
                Panel {
                    side: 1,
                    z: 1600,
                    fins: 5,
                },
                Panel {
                    side: -1,
                    z: 800,
                    fins: 3,
                },
            ],
        },
    ]
}

pub fn compile(sections: &[Section]) -> String {
    let mut groups = [String::new(), String::new()];
    let mut panels = Vec::new();
    let mut masks = [0u32; 7];
    for s in sections {
        let [ox, oz] = s.origin;
        let [width, height, depth] = s.opening;
        let (wall, start, end, ceiling) = if s.bay {
            (400, -2100, -1200, 460)
        } else {
            (500, -1200, 1200, 630)
        };
        assert!((150..=wall).contains(&s.half_width) && (120..=end - start).contains(&s.length));
        assert!((150..=s.half_width).contains(&width) && (370..=s.height).contains(&height));
        assert!((60..=s.length / 2).contains(&depth) && s.height <= ceiling);
        assert!(ox >= -wall + s.half_width && ox <= wall - s.half_width);
        assert!(oz >= start && oz <= end - s.length);
        assert!(panels.len() + s.panels.len() <= 32, "too many panels");
        for p in &s.panels {
            assert!(!s.bay && ox == 0 && matches!(p.side, -1 | 1) && p.fins <= 32);
            assert!((48..=s.length - 48).contains(&p.z) && (oz + p.z) % 100 == 0);
            panels.push(format!(
                "panel({}, {}, {})",
                p.side,
                (oz + p.z) / 100,
                p.fins
            ));
        }
        for (index, c) in s.cargo.iter().enumerate() {
            let id = c.id;
            assert!(
                id < masks.len() && masks[id] == 0,
                "duplicate or invalid cargo ID"
            );
            masks[id] = 1 << id;
            assert!((0..10).contains(&c.material) && c.material != 6);
            assert!(c.size.iter().all(|n| (1..=2400).contains(n)));
            let [x, y, z] = c.low;
            assert!(
                (-s.half_width..s.half_width).contains(&x)
                    && (0..s.height).contains(&y)
                    && (0..s.length).contains(&z)
            );
            let [dx, dy, dz] = c.size;
            assert!(x + dx <= s.half_width && y + dy <= s.height && z + dz <= s.length);
            assert!(
                x + dx <= -width
                    || x >= width
                    || y >= height
                    || (z >= depth && z + dz <= s.length - depth),
                "blocked opening"
            );
            // A translated subsection must also clear the fixed lift and its jambs.
            assert!(
                oz + z + dz <= -1255 || oz + z >= -1185 || ox + x >= 190 || ox + x + dx <= -190,
                "lift clearance"
            );
            let mut flags = "FIT | BV".to_string();
            if !s.bay {
                flags.push_str(" | REST");
            }
            if let Some(parent) = c.support {
                let base = s.cargo[..index]
                    .last()
                    .filter(|b| b.id == parent)
                    .expect("missing support");
                // trace() copies one contiguous dissolve range through the highest ID.
                assert!(parent < id, "stack IDs must increase");
                let [a, b, d] = base.low;
                assert!(
                    b + base.size[1] == y
                        && a <= x
                        && x + dx <= a + base.size[0]
                        && d <= z
                        && z + dz <= d + base.size[2]
                );
                for mask in &mut masks {
                    if *mask & (1 << parent) != 0 {
                        *mask |= 1 << id;
                    }
                }
            } else {
                assert_eq!(y, 0);
                flags.push_str(" | SOLID");
            }
            let bounds = [ox + x, y, oz + z, ox + x + dx, y + dy, oz + z + dz]
                .map(|v| format!("{:.2}", v as f64 / 100.))
                .join(", ");
            writeln!(
                groups[s.bay as usize],
                "$s.target({id}, {}, -1, {bounds}, {flags});",
                c.material
            )
            .unwrap();
        }
    }
    assert!(masks.iter().all(|m| *m != 0), "missing cargo ID");
    let mut out = format!("pub(super) const DESTROY: [u32;7] = {masks:?};\n");
    panels.extend(prefabs::decorations());
    if !panels.is_empty() {
        panels = vec![format!("recipe::place!($s, {});", panels.join(", "))];
    }
    let (ribs, supports) = PLACEMENTS.compile(sections);
    writeln!(
        out,
        "macro_rules! bay_ribs {{ ($s:ident, $x:ident, $right:ident) => {{{{ {ribs} }}}} }}"
    )
    .unwrap();
    let [hall, bay] = groups;
    for (name, body) in [
        ("pipe_supports", supports),
        ("wall_panels", panels.join("")),
        ("bay_cargo", bay),
        ("hall_cargo", hall),
    ] {
        writeln!(
            out,
            "macro_rules! {name} {{ ($s:ident) => {{{{ {body} }}}} }}"
        )
        .unwrap();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn move_assemblies() {
        let variant = Placements {
            bay_ribs: [-1850, -1500],
            support_start: -975,
            ..PLACEMENTS
        };
        let (ribs, supports) = variant.compile(&level());
        assert!(ribs.contains("[-18.50, -15.00]"));
        assert!(supports.contains("4.00 + -9.75"));
    }

    #[test]
    fn reject_invalid_placements() {
        for p in [
            Placements {
                bay_ribs: [-1900, -1870],
                ..PLACEMENTS
            },
            Placements {
                bay_ribs: [-1900, -1274],
                ..PLACEMENTS
            },
            Placements {
                support_start: -1240,
                ..PLACEMENTS
            },
            Placements {
                support_start: -810,
                ..PLACEMENTS
            },
            // The fourth bracket clears the central rib but its collar overlaps by 1 cm.
            Placements {
                support_start: -940,
                support_step: 300,
                ..PLACEMENTS
            },
            Placements {
                support_step: 15,
                ..PLACEMENTS
            },
            Placements {
                support_step: i32::MAX,
                ..PLACEMENTS
            },
        ] {
            assert!(std::panic::catch_unwind(|| p.compile(&level())).is_err());
        }
    }

    #[test]
    #[should_panic(expected = "cargo intersects bay rib")]
    fn reject_rib_through_stack() {
        let mut layout = level();
        layout[0].cargo[0].low[0] = -400;
        layout[0].cargo[1].low[0] = -390;
        compile(&layout);
    }

    #[test]
    fn translated_section() {
        let mut layout = level();
        // Split off the last six metres, then slide that section south by 50 cm.
        let hall = &mut layout[1];
        let mut end = hall.clone();
        hall.length = 1800;
        end.cargo = hall.cargo.split_off(1);
        end.panels.clear();
        end.origin = [0, 650];
        end.length = 550;
        for c in &mut end.cargo {
            c.low[2] -= 1800;
        }
        layout.push(end);
        let source = compile(&layout);
        assert!(source.contains("target(4, 5, -1, -4.00, 0.00, 6.50"));
        assert!(source.contains("target(5, 5, -1, -3.85, 1.20, 6.65"));
        assert!(source.contains("[3, 2, 4, 8, 48, 32, 64]"));
    }

    fn reject(edit: impl FnOnce(&mut Section)) {
        let mut layout = level();
        edit(&mut layout[1]);
        assert!(std::panic::catch_unwind(|| compile(&layout)).is_err());
    }

    #[test]
    fn reject_bad_references_and_counts() {
        reject(|s| s.cargo[0].id = 0);
        reject(|s| {
            s.cargo.pop();
        });
        reject(|s| s.cargo[2].support = Some(99));
        reject(|s| s.cargo[2].low[1] += 1);
        reject(|s| s.cargo.swap(2, 3));
        reject(|s| s.cargo[0].material = 6);
        reject(|s| s.panels[0].side = 0);
        reject(|s| s.panels[0].fins = 33);
    }

    #[test]
    fn reject_invalid_extents_and_blocked_doors() {
        reject(|s| s.length = 0);
        reject(|s| s.cargo[0].size[2] = -1);
        reject(|s| s.cargo[0].low[0] = 499);
        reject(|s| s.opening[0] = 149);
        reject(|s| s.cargo[0].low = [0, 0, 10]);
        reject(|s| s.origin[1] -= 1);
    }
}
