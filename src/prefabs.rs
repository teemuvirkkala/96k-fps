// Host only. Coordinates and repeat steps are centimetres in the parent's axes.
use std::collections::HashMap;

pub enum Part {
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
    pub name: &'static str,
    pub pose: Pose,
    pub count: u8,
    pub step: [i32; 3],
}

pub const fn child(name: &'static str, at: [i32; 3]) -> Child {
    Child {
        name,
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
    boxes: u32,
    depth: usize,
}

struct Graph {
    parts: HashMap<&'static str, &'static Part>,
    sizes: HashMap<&'static str, Size>,
}

impl Graph {
    fn measure(&mut self, children: &[Child], path: &mut Vec<&'static str>) -> Size {
        let mut total = Size::default();
        for c in children {
            let name = c.name;
            assert!(
                c.pose.turn < 4 && c.count <= 32,
                "invalid placement of {name}"
            );
            assert!(!path.contains(&name), "prefab cycle at {name}");
            assert!(path.len() < 16, "prefab too deep");
            let size = if let Some(&size) = self.sizes.get(name) {
                size
            } else {
                path.push(name);
                let mut size = match *self
                    .parts
                    .get(name)
                    .unwrap_or_else(|| panic!("missing prefab {name}"))
                {
                    Part::Panel(fins) => {
                        assert!(*fins <= 32);
                        Size {
                            boxes: 5 + u32::from(*fins),
                            depth: 0,
                        }
                    }
                    Part::Group(group) => self.measure(group, path),
                };
                path.pop();
                size.depth += 1;
                self.sizes.insert(name, size);
                size
            };
            assert!(path.len() + size.depth <= 16, "prefab too deep");
            total.depth = total.depth.max(size.depth);
            total.boxes = size
                .boxes
                .checked_mul(c.count.into())
                .and_then(|n| total.boxes.checked_add(n))
                .expect("prefab count overflow");
        }
        total
    }

    fn emit(&self, children: &[Child], parent: Pose, out: &mut Vec<String>) {
        for &c in children {
            // Empty subgraphs can have exponentially many paths.
            if self.sizes[c.name].boxes == 0 {
                continue;
            }
            for copy in 0..c.count {
                let pose = parent.compose(c, copy);
                match self.parts[c.name] {
                    Part::Group(group) => self.emit(group, pose, out),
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
        graph.measure(&[child(name, [0; 3])], &mut path);
    }
    let size = graph.measure(roots, &mut path);
    // Absolute mesh ceiling. place! checks the tighter combined world budget.
    assert!(size.boxes <= 32768 / 36, "prefab exceeds mesh capacity");
    let mut out = Vec::new();
    graph.emit(roots, Pose::default(), &mut out);
    out
}

#[path = "decor.rs"]
mod decor;
pub fn decorations() -> Vec<String> {
    compile(decor::PARTS, decor::ROOTS)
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
