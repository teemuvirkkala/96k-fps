// Host only. Origin at the start of the rail face, local +Z along it,
// -X towards the viewer. All distances in centimetres.
use super::{Pose, child, parameters::Overrides};

#[derive(Clone, Copy)]
pub struct Rail {
    pub length: u16,
    pub material: u8,
    pub margin: u16,
    pub pitch: u16,
    pub density: u8, // percentage of candidate slots
    pub exclude: &'static [(u16, u16)],
}

impl Rail {
    pub fn resolve(mut self, args: Overrides) -> Self {
        (self.length, self.material) = args.surface(self.length, self.material);
        assert!(self.pitch >= 6 && self.density <= 100);
        for &(lo, hi) in self.exclude {
            assert!(lo < hi && hi <= self.length);
        }
        self
    }

    pub fn slots(self) -> Vec<u16> {
        // Count full 6 cm footprints before allocating or filtering.
        let Some(span) = self
            .length
            .checked_sub(self.margin.saturating_mul(2).saturating_add(6))
        else {
            return vec![];
        };
        let count = 1 + span / self.pitch;
        assert!(count <= 32, "too many clamp slots");
        // Spread the selected slots evenly, anchored at slot zero.
        // Exclusions never shift the pattern elsewhere on the rail.
        (0..count)
            .filter(|i| i * u16::from(self.density) % 100 < u16::from(self.density))
            .map(|i| self.margin + i * self.pitch)
            .filter(|&z| !self.exclude.iter().any(|&(lo, hi)| z < hi && z + 6 > lo))
            .collect()
    }

    pub fn call(self, pose: Pose) -> String {
        let corner = |at| {
            pose.compose(child("", at), 0)
                .at
                .map(|v| i16::try_from(v).expect("clamp coordinate overflow"))
        };
        let boxes: Vec<_> = self
            .slots()
            .into_iter()
            .map(|z| {
                let z = i32::from(z);
                let a = corner([-4, -5, z]);
                let b = corner([2, 5, z + 6]);
                [
                    a[0].min(b[0]),
                    a[1],
                    a[2].min(b[2]),
                    a[0].max(b[0]),
                    b[1],
                    a[2].max(b[2]),
                ]
            })
            .collect();
        format!("recipe::Clamps(&{boxes:?}, {})", self.material)
    }
}

#[cfg(test)]
mod tests {
    use super::super::{compile, detail_calls, detail_fixture::PARTS, parameters::Value::*};
    use super::*;

    const ROW: Rail = Rail {
        length: 192,
        material: 2,
        margin: 0,
        pitch: 6,
        density: 100,
        exclude: &[],
    };

    #[test]
    fn bounded_footprints() {
        assert_eq!(ROW.slots().len(), 32);
        assert!(Rail { length: 5, ..ROW }.slots().is_empty());
        assert!(Rail { margin: 94, ..ROW }.slots().is_empty());
        assert!(Rail { density: 0, ..ROW }.slots().is_empty());
        assert_eq!(
            Rail {
                length: 36,
                density: 50,
                exclude: &[(17, 24)],
                ..ROW
            }
            .slots(),
            [0, 24]
        );
        assert!(std::panic::catch_unwind(|| Rail { length: 198, ..ROW }.slots()).is_err());
    }

    #[test]
    fn validate_before_expansion() {
        for rule in [
            Rail { pitch: 5, ..ROW },
            Rail {
                density: 101,
                ..ROW
            },
            Rail {
                exclude: &[(0, 193)],
                ..ROW
            },
            Rail { material: 6, ..ROW },
        ] {
            assert!(std::panic::catch_unwind(|| rule.resolve(Overrides::default())).is_err());
        }
        let root = child("clips", [0; 3]);
        assert!(
            std::panic::catch_unwind(|| compile(PARTS, &[root.with(&[("pipes", Count(1))])]))
                .is_err()
        );
        assert!(
            std::panic::catch_unwind(|| compile(PARTS, &[child("clips", [0, 0, 32767])])).is_err()
        );
        let calls = detail_calls();
        assert_eq!(calls, detail_calls());
        assert!(calls[0].contains("[578, 191, 361, 584, 201, 367]"));
        assert!(calls[1].contains("[-584, 191, -439, -578, 201, -433]"));
        assert!(calls[2].ends_with(", 5)"));
    }
}
