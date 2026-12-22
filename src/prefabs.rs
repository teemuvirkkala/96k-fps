// Host only. Coordinates and repeat steps are centimetres in the parent's axes.
use std::collections::HashMap;

#[path = "parameters.rs"]
mod parameters;
use parameters::{Bundle, Fields, Overrides};

#[path = "details.rs"]
mod details;
#[allow(dead_code)]
mod layout {
    include!("layout.rs");
}

pub enum Part {
    Clamps(details::Rail),
    Pipes(Bundle),
    Panel(u8),
    Group(&'static [Child]),
}
pub type Library = &'static [(&'static str, Part)];

#[derive(Clone, Copy, Default)]
pub struct Pose {
    pub at: [i32; 3],
    pub turn: u8,
    pub mirror: bool,
}

#[derive(Clone, Copy)]
pub struct Child {
    pub fields: Fields,
    pub name: &'static str,
    pub pose: Pose,
    pub count: u8,
    pub step: [i32; 3],
}

impl Child {
    pub const fn with(mut self, fields: Fields) -> Self {
        self.fields = fields;
        self
    }
}

pub const fn child(name: &'static str, at: [i32; 3]) -> Child {
    Child {
        name,
        fields: &[],
        pose: Pose {
            at,
            turn: 0,
            mirror: false,
        },
        count: 1,
        step: [0; 3],
    }
}

impl Pose {
    fn compose(self, c: Child, copy: u8) -> Self {
        let local = c.pose;
        let [mut x, y, z] = std::array::from_fn(|i| {
            i64::from(local.at[i]) + i64::from(copy) * i64::from(c.step[i])
        });
        if self.mirror {
            x = -x;
        }
        let offset = match self.turn {
            0 => [x, y, z],
            1 => [z, y, -x],
            2 => [-x, y, -z],
            _ => [-z, y, x],
        };
        // A parent reflection reverses the direction of the child's rotation.
        let turn = if self.mirror {
            4 - local.turn
        } else {
            local.turn
        };
        Self {
            at: std::array::from_fn(|i| {
                (i64::from(self.at[i]) + offset[i])
                    .try_into()
                    .expect("prefab coordinate overflow")
            }),
            turn: (self.turn + turn) % 4,
            mirror: self.mirror ^ local.mirror,
        }
    }
}

#[derive(Clone, Copy, Default)]
struct Size {
    accepts_surface: bool,
    accepts_pipes: bool,
    vertices: u32,
    depth: usize,
}

struct Graph {
    parts: HashMap<&'static str, &'static Part>,
    sizes: HashMap<(&'static str, Overrides), Size>,
}

impl Graph {
    fn measure(
        &mut self,
        children: &[Child],
        path: &mut Vec<&'static str>,
        inherited: Overrides,
    ) -> Size {
        let mut total = Size::default();
        for c in children {
            let name = c.name;
            let args = inherited.scoped(c.fields);
            assert!(
                c.pose.turn < 4 && c.count <= 32,
                "invalid placement of {name}"
            );
            assert!(!path.contains(&name), "prefab cycle at {name}");
            assert!(path.len() < 16, "prefab too deep");
            let size = if let Some(&size) = self.sizes.get(&(name, args)) {
                size
            } else {
                path.push(name);
                let mut size = match *self
                    .parts
                    .get(name)
                    .unwrap_or_else(|| panic!("missing prefab {name}"))
                {
                    Part::Clamps(rule) => Size {
                        vertices: rule.resolve(args).slots().len() as u32 * 36,
                        accepts_surface: true,
                        ..Size::default()
                    },
                    Part::Panel(fins) => {
                        assert!(*fins <= 32);
                        Size {
                            vertices: (5 + u32::from(*fins)) * 36,
                            ..Size::default()
                        }
                    }
                    Part::Group(group) => self.measure(group, path, args),
                    Part::Pipes(defaults) => Size {
                        vertices: defaults.resolve(args).vertices(),
                        accepts_surface: true,
                        accepts_pipes: true,
                        depth: 0,
                    },
                };
                path.pop();
                size.depth += 1;
                self.sizes.insert((name, args), size);
                size
            };
            assert!(path.len() + size.depth <= 16, "prefab too deep");
            assert!(
                c.fields.iter().all(|&(key, _)| if key == "pipes" {
                    size.accepts_pipes
                } else {
                    size.accepts_surface
                }),
                "no parameters on {name}"
            );
            total.accepts_pipes |= size.accepts_pipes;
            total.accepts_surface |= size.accepts_surface;
            total.depth = total.depth.max(size.depth);
            total.vertices = size
                .vertices
                .checked_mul(c.count.into())
                .and_then(|n| total.vertices.checked_add(n))
                .expect("prefab count overflow");
        }
        total
    }

    fn emit(&self, children: &[Child], parent: Pose, inherited: Overrides, out: &mut Vec<String>) {
        for &c in children {
            // Empty subgraphs can have exponentially many paths.
            let args = inherited.scoped(c.fields);
            if self.sizes[&(c.name, args)].vertices == 0 {
                continue;
            }
            for copy in 0..c.count {
                let pose = parent.compose(c, copy);
                match self.parts[c.name] {
                    Part::Group(group) => self.emit(group, pose, args, out),
                    Part::Clamps(rule) => out.push(rule.resolve(args).call(pose)),
                    Part::Pipes(defaults) => out.push(defaults.resolve(args).call(pose)),
                    Part::Panel(fins) => {
                        let at = pose.at.map(|v| v as f32 / 100.);
                        out.push(format!(
                            "recipe::Placement::<{}>::new(0, {at:?}, {}, {fins})",
                            pose.turn, pose.mirror
                        ));
                    }
                }
            }
        }
    }
}

pub fn compile(parts: Library, roots: &[Child]) -> Vec<String> {
    let mut graph = Graph {
        parts: HashMap::new(),
        sizes: HashMap::new(),
    };
    for (name, part) in parts {
        assert!(
            graph.parts.insert(name, part).is_none(),
            "duplicate prefab {name}"
        );
    }
    let mut path = Vec::new();
    for &(name, _) in parts {
        graph.measure(&[child(name, [0; 3])], &mut path, Overrides::default());
    }
    let size = graph.measure(roots, &mut path, Overrides::default());
    // Absolute mesh ceiling. place! checks the tighter combined world budget.
    assert!(size.vertices as usize <= layout::MAX_VERTICES, "prefab exceeds mesh capacity");
    let mut out = Vec::new();
    graph.emit(roots, Pose::default(), Overrides::default(), &mut out);
    out
}

#[path = "decor.rs"]
mod decor;
pub fn decorations() -> Vec<String> {
    compile(decor::PARTS, decor::ROOTS)
}

#[path = "detail_fixture.rs"]
mod detail_fixture;
pub(crate) fn detail_calls() -> Vec<String> {
    compile(detail_fixture::PARTS, detail_fixture::ROOTS)
}

#[path = "pipe_fixture.rs"]
mod pipe_fixture;
pub(crate) fn pipe_calls() -> Vec<String> {
    compile(pipe_fixture::PARTS, pipe_fixture::ROOTS)
}

#[cfg(not(test))]
#[path = "bay_fixture.rs"]
mod bay_fixture;
#[cfg(not(test))]
pub(crate) fn fixture() -> String {
    let calls = compile(bay_fixture::PARTS, bay_fixture::ROOTS);
    format!("place!(s, {})", calls.join(", "))
}

#[cfg(test)]
mod tests {
    use super::{Part::*, *};
    const P: Child = child("p", [0; 3]);
    const A: Child = child("a", [0; 3]);
    const B: Child = child("b", [0; 3]);

    use super::{
        parameters::Value::*,
        pipe_fixture::{PARTS, ROOTS},
    };

    macro_rules! link {
        ($name:literal, $next:literal, $count:literal) => {
            (
                $name,
                Group(&[Child {
                    count: $count,
                    ..child($next, [0; 3])
                }]),
            )
        };
    }

    #[test]
    fn variants_are_local_and_stable() {
        let calls = pipe_calls();
        assert_eq!(calls.len(), 3);
        assert!(calls[0].contains("[[550, 200, 10], [550, 230, 10]], [-900, -780], 10, 3"));
        assert!(calls[1].contains("[550, 260, 10]], [-600, -200], 10, 2"));
        assert!(calls[2].contains("[[550, 200, 10], [550, 230, 10]], [200, 420], 10, 4"));
        let extra = child("stack", [0; 3]).with(&[("pipes", Count(8))]);
        let inserted = compile(PARTS, &[ROOTS[0], extra, ROOTS[1], ROOTS[2]]);
        assert_eq!(inserted[0], calls[0]);
        assert_eq!(inserted[2..], calls[1..]);

        const PAIR: Library = &[
            (
                "p",
                Pipes(Bundle {
                    length_cm: 50,
                    pipes: 1,
                    material: 1,
                }),
            ),
            ("a", Group(&[P.with(&[("material", Material(2))]), P])),
        ];
        let pair = compile(
            PAIR,
            &[A.with(&[("material", Material(4)), ("length", Cm(90))])],
        );
        assert!(pair[0].contains("[0, 90], 10, 2"));
        assert!(pair[1].contains("[0, 90], 10, 4"));
    }

    #[test]
    fn parameter_boundaries() {
        let min = ROOTS[0].with(&[
            ("length", Cm(1)),
            ("pipes", Count(1)),
            ("material", Material(0)),
        ]);
        let max = ROOTS[0].with(&[
            ("length", Cm(2400)),
            ("pipes", Count(32)),
            ("material", Material(9)),
        ]);
        let calls = compile(PARTS, &[min, max]);
        assert!(calls[0].contains("[-900, -899], 10, 0"));
        assert!(calls[1].contains("[550, 1130, 10]], [-900, 1500], 10, 9"));
    }

    #[test]
    fn turns_preserve_length_and_reverse_endpoints() {
        for (turn, record) in [
            (
                0,
                "false>(recipe::Extrusion::new([[100, 0, 10]], [300, 420]",
            ),
            (
                1,
                "true>(recipe::Extrusion::new([[-300, 0, 10]], [100, 220]",
            ),
            (
                2,
                "false>(recipe::Extrusion::new([[100, 0, 10]], [180, 300]",
            ),
            (
                3,
                "true>(recipe::Extrusion::new([[-300, 0, 10]], [-20, 100]",
            ),
        ] {
            let mut rack = child("rack", [100, 0, 300]).with(&[("pipes", Count(1))]);
            rack.pose.turn = turn;
            assert!(compile(PARTS, &[rack])[0].contains(record));
        }
    }

    #[test]
    #[should_panic(expected = "prefab count overflow")]
    fn substituted_repeat_product_is_checked() {
        const PARTS: Library = &[
            (
                "p",
                Pipes(Bundle {
                    length_cm: 10,
                    pipes: 1,
                    material: 2,
                }),
            ),
            link!("a", "p", 32),
            link!("b", "a", 32),
            link!("c", "b", 32),
            link!("d", "c", 32),
        ];
        // Five factors of 32 fit for one pipe (60 vertices), but not for 32.
        let root = Child {
            count: 32,
            ..child("d", [0; 3])
        };
        compile(PARTS, &[root.with(&[("pipes", Count(32))])]);
    }

    #[test]
    fn invalid_fields_fail_even_for_zero_copies() {
        let cases: &[Fields] = &[
            &[("height", Cm(50))],
            &[("length", Count(2))],
            &[("pipes", Material(1))],
            &[("material", Cm(2))],
            &[("length", Cm(0))],
            &[("length", Cm(2401))],
            &[("pipes", Count(0))],
            &[("pipes", Count(33))],
            &[("material", Material(6))],
            &[("material", Material(10))],
            &[("length", Cm(1)), ("length", Cm(2))],
        ];
        for &fields in cases {
            let root = Child {
                count: 0,
                fields,
                ..ROOTS[0]
            };
            assert!(std::panic::catch_unwind(|| compile(PARTS, &[root])).is_err());
        }
        assert!(
            std::panic::catch_unwind(|| compile(
                &[("p", Panel(0))],
                &[P.with(&[("pipes", Count(1))])]
            ))
            .is_err()
        );
    }

    #[test]
    #[should_panic(expected = "mesh capacity")]
    fn substituted_count_rechecks_cached_group() {
        let rack = Child {
            count: 18,
            ..ROOTS[0]
        };
        compile(PARTS, &[rack, rack.with(&[("pipes", Count(32))])]);
    }

    #[test]
    #[should_panic(expected = "pipe coordinate overflow")]
    fn substituted_endpoint_must_fit_record() {
        compile(
            PARTS,
            &[child("rack", [0, 0, 32000]).with(&[("length", Cm(800))])],
        );
    }

    #[test]
    fn rejects_bad_graphs_even_when_unused() {
        let cases: &[Library] = &[
            &[("a", Group(&[Child { count: 0, ..B }]))],
            &[("a", Group(&[A]))],
            &[("a", Group(&[B])), ("b", Group(&[A]))],
            &[("p", Panel(0)), ("p", Panel(1))],
            &[("p", Panel(33))],
        ];
        for &parts in cases {
            assert!(std::panic::catch_unwind(|| compile(parts, &[])).is_err());
        }
    }

    #[test]
    fn shared_children_and_repeat_limits() {
        const PARTS: Library = &[("p", Panel(0)), ("a", Group(&[P])), ("b", Group(&[P]))];
        let run = |count| compile(PARTS, &[Child { count, ..A }, B]);
        assert_eq!(run(0).len(), 1);
        assert_eq!(run(32).len(), 33);
        assert!(std::panic::catch_unwind(|| run(33)).is_err());
    }

    #[test]
    #[should_panic(expected = "prefab too deep")]
    fn depth_includes_cached_children() {
        const PARTS: Library = &[
            ("p", Panel(0)),
            link!("a", "p", 1),
            link!("b", "a", 1),
            link!("c", "b", 1),
            link!("d", "c", 1),
            link!("e", "d", 1),
            link!("f", "e", 1),
            link!("g", "f", 1),
            link!("h", "g", 1),
            link!("i", "h", 1),
            link!("j", "i", 1),
            link!("k", "j", 1),
            link!("l", "k", 1),
            link!("m", "l", 1),
            link!("n", "m", 1),
            link!("o", "n", 1),
            link!("q", "o", 1),
        ];
        compile(PARTS, &[]);
    }

    #[test]
    #[should_panic(expected = "prefab count overflow")]
    fn checked_before_expansion() {
        const PARTS: Library = &[
            ("p", Panel(0)),
            link!("a", "p", 32),
            link!("b", "a", 32),
            link!("c", "b", 32),
            link!("d", "c", 32),
            link!("e", "d", 32),
            link!("f", "e", 32),
        ];
        compile(PARTS, &[]);
    }

    #[test]
    #[should_panic(expected = "mesh capacity")]
    fn oversized_batch() {
        compile(&[("p", Panel(32))], &[Child { count: 32, ..P }]);
    }
}
