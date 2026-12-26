//! Reads the fields of a recipe and notes every mistake with its file and field.
use super::json::Json;
use super::schema::{self, Property};
use std::fmt;

/// The only version of a recipe file that this build reads.
pub const VERSION: i64 = 1;

/// A source field path and what is wrong with it.
#[derive(Clone, Debug, PartialEq)]
pub struct Diagnostic {
    pub path: String,
    pub message: String,
}

impl fmt::Display for Diagnostic {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{}: {}", self.path, self.message)
    }
}

#[derive(Default)]
pub struct Errors(pub Vec<Diagnostic>);

impl Errors {
    pub fn at(&mut self, file: &str, field: &str, message: impl Into<String>) {
        let path = if field.is_empty() { file.to_string() } else { format!("{file}: {field}") };
        self.0.push(Diagnostic { path, message: message.into() });
    }
}

fn join(path: &str, key: &str) -> String {
    if path.is_empty() { key.into() } else { format!("{path}.{key}") }
}

/// IDs name files and are joined with `.` and `/` in references, so they
/// use neither.
pub fn valid_id(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=32).contains(&b.len())
        && b[0].is_ascii_lowercase()
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_' || *c == b'-')
}

/// Whole numbers that an object must have: the name of each, its range, and what it
/// means with its unit. `Obj::ints` checks by it and `schema::numbers` says it.
pub type Numbers<const N: usize> = [(&'static str, (i32, i32), &'static str); N];

#[cfg(test)]
thread_local! {
    /// The file, the path and the known fields of every object read to its end, for
    /// the tests that compare them with a schema.
    pub static KNOWN: std::cell::RefCell<Vec<(String, String, Vec<&'static str>)>> = const { std::cell::RefCell::new(vec![]) };
}

/// One JSON object being read. Every field must be asked for by name;
/// `finish` reports the rest as unknown.
pub struct Obj<'a> {
    pub file: &'a str,
    pub path: String,
    pub fields: &'a [(String, Json)],
    pub known: Vec<&'static str>,
}

impl<'a> Obj<'a> {
    pub fn new(file: &'a str, path: String, v: &'a Json, e: &mut Errors) -> Option<Self> {
        match v {
            Json::Object(fields) => Some(Obj { file, path, fields, known: vec![] }),
            _ => {
                e.at(file, &path, format!("expected an object, found {}", v.kind()));
                None
            }
        }
    }

    pub fn field(&self, key: &str) -> String {
        join(&self.path, key)
    }

    pub fn get(&mut self, key: &'static str) -> Option<&'a Json> {
        self.known.push(key);
        self.fields.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    pub fn need(&mut self, key: &'static str, e: &mut Errors) -> Option<&'a Json> {
        let v = self.get(key);
        if v.is_none() {
            e.at(self.file, &self.field(key), "missing field");
        }
        v
    }

    pub fn finish(self, e: &mut Errors) {
        self.finish_as("unknown field", e);
    }

    /// As `finish`, with a message of its own for a field that it does not know.
    pub fn finish_as(self, message: &str, e: &mut Errors) {
        #[cfg(test)]
        KNOWN.with_borrow_mut(|all| all.push((self.file.into(), self.path.clone(), self.known.clone())));
        for (k, _) in self.fields {
            if !self.known.contains(&k.as_str()) {
                e.at(self.file, &join(&self.path, k), message);
            }
        }
    }

    /// The whole numbers of a table, in its order.
    pub fn ints<const N: usize>(&mut self, table: &Numbers<N>, e: &mut Errors) -> Option<[i32; N]> {
        let found = table.map(|(name, range, _)| self.int(name, range, e));
        found.iter().all(Option::is_some).then(|| found.map(Option::unwrap))
    }

    pub fn int(&mut self, key: &'static str, range: (i32, i32), e: &mut Errors) -> Option<i32> {
        let v = self.need(key, e)?;
        int_of(v, range, self.file, &self.field(key), e)
    }

    /// Absent gives the default; present but invalid gives None.
    pub fn int_or(&mut self, key: &'static str, range: (i32, i32), default: i32, e: &mut Errors) -> Option<i32> {
        match self.get(key) {
            None => Some(default),
            Some(v) => int_of(v, range, self.file, &self.field(key), e),
        }
    }

    pub fn flag(&mut self, key: &'static str, e: &mut Errors) -> Option<bool> {
        match self.get(key) {
            None => Some(false),
            Some(Json::Bool(b)) => Some(*b),
            Some(v) => {
                e.at(self.file, &self.field(key), format!("expected true or false, found {}", v.kind()));
                None
            }
        }
    }

    pub fn string(&mut self, key: &'static str, e: &mut Errors) -> Option<String> {
        let v = self.need(key, e)?;
        str_of(v, self.file, &self.field(key), e)
    }

    pub fn id(&mut self, key: &'static str, e: &mut Errors) -> Option<String> {
        let s = self.string(key, e)?;
        if !valid_id(&s) {
            e.at(self.file, &self.field(key), format!("`{s}` is not an ID: 1–32 lowercase letters, digits, `_` or `-`, starting with a letter"));
            return None;
        }
        Some(s)
    }

    /// An optional ID: absent gives Some(None), invalid gives None.
    pub fn id_opt(&mut self, key: &'static str, e: &mut Errors) -> Option<Option<String>> {
        if self.fields.iter().any(|(k, _)| k == key) { self.id(key, e).map(Some) } else { Some(None) }
    }

    /// As `id_opt`, for any string.
    pub fn string_opt(&mut self, key: &'static str, e: &mut Errors) -> Option<Option<String>> {
        if self.fields.iter().any(|(k, _)| k == key) { self.string(key, e).map(Some) } else { Some(None) }
    }

    /// The numbers of a field that a table describes.
    pub fn read(&mut self, f: &Field, e: &mut Errors) -> Option<Vec<f64>> {
        let path = self.field(f.name);
        let v = match (self.get(f.name), f.default) {
            (Some(v), _) => v,
            (None, Some(default)) => return Some(default.to_vec()),
            (None, None) => {
                e.at(self.file, &path, "missing field");
                return None;
            }
        };
        match (f.takes, v) {
            (Takes::Flag, _) => self.flag(f.name, e).map(|on| vec![f64::from(u8::from(on))]),
            (Takes::List(count), Json::Array(items)) if items.len() == count => {
                let found: Vec<_> = items.iter().enumerate().map(|(i, v)| f.one(v, self.file, &format!("{path}[{i}]"), e)).collect();
                found.into_iter().collect()
            }
            (Takes::List(count), _) => {
                let found = if let Json::Array(items) = v { items.len().to_string() } else { v.kind().into() };
                e.at(self.file, &path, format!("expected {count} numbers, found {found}"));
                None
            }
            _ => f.one(v, self.file, &path, e).map(|n| vec![n]),
        }
    }

    pub fn ids(&mut self, key: &'static str, required: bool, e: &mut Errors) -> Option<Vec<String>> {
        const EMPTY: &Json = &Json::Array(vec![]);
        let v = if required { self.need(key, e)? } else { self.get(key).unwrap_or(EMPTY) };
        let path = self.field(key);
        let Json::Array(items) = v else {
            e.at(self.file, &path, format!("expected an array of IDs, found {}", v.kind()));
            return None;
        };
        let mut out: Vec<String> = vec![];
        let mut ok = true;
        for (i, item) in items.iter().enumerate() {
            let at = format!("{path}[{i}]");
            match str_of(item, self.file, &at, e) {
                Some(s) if !valid_id(&s) => {
                    e.at(self.file, &at, format!("`{s}` is not an ID"));
                    ok = false;
                }
                Some(s) if out.contains(&s) => {
                    e.at(self.file, &at, format!("duplicate ID `{s}`"));
                    ok = false;
                }
                Some(s) => out.push(s),
                None => ok = false,
            }
        }
        ok.then_some(out)
    }
}

pub fn int_of(v: &Json, (lo, hi): (i32, i32), file: &str, path: &str, e: &mut Errors) -> Option<i32> {
    match v {
        Json::Int(n) if (lo as i64..=hi as i64).contains(n) => Some(*n as i32),
        Json::Int(n) => {
            e.at(file, path, format!("{n} is outside {lo}..={hi}"));
            None
        }
        _ => {
            e.at(file, path, format!("expected an integer, found {}", v.kind()));
            None
        }
    }
}

pub fn str_of(v: &Json, file: &str, path: &str, e: &mut Errors) -> Option<String> {
    match v {
        Json::Str(s) => Some(s.clone()),
        _ => {
            e.at(file, path, format!("expected a string, found {}", v.kind()));
            None
        }
    }
}

pub fn array<'a>(file: &str, path: &str, v: &'a Json, e: &mut Errors) -> &'a [Json] {
    match v {
        Json::Array(items) => items,
        _ => {
            e.at(file, path, format!("expected an array, found {}", v.kind()));
            &[]
        }
    }
}

/// What a `Field` takes.
#[derive(Clone, Copy, PartialEq)]
enum Takes {
    /// true or false, as 1 or 0
    Flag,
    Number,
    Whole,
    /// So many numbers.
    List(usize),
}

/// A field that a table describes: `Obj::read` checks by it and `schema` says it.
pub struct Field {
    pub name: &'static str,
    takes: Takes,
    least: f64,
    most: f64,
    /// Its numbers if a recipe leaves it out. Without a default it has to be there.
    default: Option<&'static [f64]>,
    /// What it means, with its unit.
    note: &'static str,
}

const fn field(name: &'static str, takes: Takes, least: f64, most: f64, note: &'static str) -> Field {
    Field { name, takes, least, most, default: None, note }
}

/// true or false, and false if it is left out.
pub const fn flag(name: &'static str, note: &'static str) -> Field {
    field(name, Takes::Flag, 0., 1., note).or(&[0.])
}

pub const fn number(name: &'static str, least: f64, most: f64, note: &'static str) -> Field {
    field(name, Takes::Number, least, most, note)
}

pub const fn whole(name: &'static str, least: f64, most: f64, note: &'static str) -> Field {
    field(name, Takes::Whole, least, most, note)
}

/// `count` numbers, each from `least` to `most`.
pub const fn list(name: &'static str, count: usize, least: f64, most: f64, note: &'static str) -> Field {
    field(name, Takes::List(count), least, most, note)
}

impl Field {
    /// The same field, with these numbers if it is left out.
    pub const fn or(mut self, default: &'static [f64]) -> Field {
        self.default = Some(default);
        self
    }

    fn one(&self, v: &Json, file: &str, path: &str, e: &mut Errors) -> Option<f64> {
        let text = match v {
            Json::Int(n) => n.to_string(),
            Json::Decimal(s) => s.clone(),
            _ => {
                e.at(file, path, format!("expected a number, found {}", v.kind()));
                return None;
            }
        };
        let n = v.number()?;
        if !(self.least..=self.most).contains(&n) {
            e.at(file, path, format!("{text} is outside {}..={}", self.least, self.most));
            return None;
        }
        if self.takes == Takes::Whole && n.fract() != 0. {
            e.at(file, path, format!("expected a whole number, found {text}"));
            return None;
        }
        Some(n)
    }

    /// Checked numbers as a value in Rust: f32, or usize if they are whole.
    pub fn rust(&self, v: &[f64]) -> String {
        let float = |n: &f64| if n.fract() == 0. { format!("{n}.") } else { n.to_string() };
        match self.takes {
            Takes::Whole => v[0].to_string(),
            Takes::List(_) => format!("[{}]", v.iter().map(float).collect::<Vec<_>>().join(",")),
            _ => float(&v[0]),
        }
    }

    /// The same in JSON.
    pub fn json(&self, v: &[f64]) -> String {
        match self.takes {
            Takes::Flag => (v[0] != 0.).to_string(),
            Takes::List(_) => format!("[{}]", v.iter().map(f64::to_string).collect::<Vec<_>>().join(",")),
            _ => v[0].to_string(),
        }
    }

    /// What a recipe may write here.
    pub fn schema(&self) -> Property {
        let one = match self.takes {
            Takes::Flag => schema::flag(),
            Takes::Whole => schema::whole((self.least as i32, self.most as i32)),
            _ => schema::number(self.least, self.most),
        };
        let all = if let Takes::List(n) = self.takes { schema::list(one, n, n) } else { one };
        let all = if let (Some(v), true) = (self.default, self.takes != Takes::Flag) { all.or(self.json(v)) } else { all };
        (self.name, all.note(self.note), self.default.is_none())
    }
}

/// The place of `name` in a list of names.
pub fn one_of<'a>(o: &mut Obj, key: &'static str, what: &str, names: impl Iterator<Item = &'a str>, e: &mut Errors) -> Option<usize> {
    let (name, names) = (o.string(key, e)?, names.collect::<Vec<_>>());
    let found = names.iter().position(|n| *n == name);
    if found.is_none() {
        e.at(o.file, &o.field(key), format!("unknown {what} `{name}`: {}", names.join(", ")));
    }
    found
}

/// Read the common header. A document of another version is not read further.
pub fn header<'a>(file: &'a str, v: &'a Json, id: Option<&str>, e: &mut Errors) -> Option<Obj<'a>> {
    let mut o = Obj::new(file, String::new(), v, e)?;
    match o.need("version", e)? {
        Json::Int(VERSION) => {}
        Json::Int(n) => {
            e.at(file, "version", format!("unsupported version {n}; this build reads version {VERSION}"));
            return None;
        }
        other => {
            e.at(file, "version", format!("expected an integer, found {}", other.kind()));
            return None;
        }
    }
    if let Some(stem) = id {
        let found = o.id("id", e)?;
        if found != stem {
            e.at(file, "id", format!("`{found}` does not match the file name `{stem}`"));
        }
    }
    Some(o)
}
