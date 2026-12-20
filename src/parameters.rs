// Named inputs exist only on the host. An absent value inherits the enclosing
// instance's override, falling back to the leaf definition's default.
#[derive(Clone, Copy)]
pub enum Value {
    Cm(u16),
    Count(u8),
    Material(u8),
}

pub type Fields = &'static [(&'static str, Value)];

#[derive(Clone, Copy, Default, PartialEq, Eq, Hash)]
pub struct Overrides {
    length: Option<u16>,
    pipes: Option<u8>,
    material: Option<u8>,
}

const LENGTH_CM: std::ops::RangeInclusive<u16> = 1..=2400;
const PIPE_COUNT: std::ops::RangeInclusive<u8> = 1..=32;
const SEGMENTS: u32 = 10;

fn valid_material(m: u8) -> bool {
    m < 10 && m != 6
}

impl Overrides {
    pub fn surface(self, length: u16, material: u8) -> (u16, u8) {
        let length = self.length.unwrap_or(length);
        let material = self.material.unwrap_or(material);
        assert!(LENGTH_CM.contains(&length) && valid_material(material));
        (length, material)
    }

    pub fn scoped(mut self, fields: Fields) -> Self {
        use Value::*;
        for (i, &(key, value)) in fields.iter().enumerate() {
            assert!(
                !fields[..i].iter().any(|f| f.0 == key),
                "duplicate parameter {key}"
            );
            match (key, value) {
                ("length", Cm(n)) if LENGTH_CM.contains(&n) => self.length = Some(n),
                ("pipes", Count(n)) if PIPE_COUNT.contains(&n) => self.pipes = Some(n),
                ("material", Material(m)) if valid_material(m) => self.material = Some(m),
                _ => panic!("unknown parameter, wrong unit or out of range: {key}"),
            }
        }
        self
    }
}

#[derive(Clone, Copy)]
pub struct Bundle {
    pub length_cm: u16,
    pub pipes: u8,
    pub material: u8,
}

impl Bundle {
    pub fn resolve(self, args: Overrides) -> Self {
        let (length_cm, material) = args.surface(self.length_cm, self.material);
        let pipes = args.pipes.unwrap_or(self.pipes);
        assert!(PIPE_COUNT.contains(&pipes));
        Self {
            length_cm,
            material,
            pipes,
        }
    }

    pub fn vertices(self) -> u32 {
        u32::from(self.pipes) * SEGMENTS * 6
    }

    pub fn call(self, pose: super::Pose) -> String {
        // A vertical stack of round pipes is symmetric under local X reflection.
        // Generate in Z, rotating X-facing strips by one turn after extrusion.
        let [x, y, z] = pose.at.map(i64::from);
        let across = pose.turn % 2 == 1;
        let (x, z) = if across { (-z, x) } else { (x, z) };
        let cm = |v: i64| i16::try_from(v).expect("pipe coordinate overflow");
        let end = z + if pose.turn < 2 { 1 } else { -1 } * i64::from(self.length_cm);
        let span = [cm(z.min(end)), cm(z.max(end))];
        let rows: Vec<_> = (0..self.pipes)
            .map(|i| [cm(x), cm(y + 30 * i64::from(i)), 10])
            .collect();
        format!(
            "recipe::Pipes::<{}, {across}>(recipe::Extrusion::new({rows:?}, {span:?}, {SEGMENTS}, {}))",
            self.pipes, self.material
        )
    }
}
