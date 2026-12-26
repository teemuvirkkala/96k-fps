//! Host only: the format of a recipe as data, for those who write one without the
//! checker's source. A kind says it next to its checker, from the same constants. The
//! fields are JSON Schema, and what a schema cannot say stands in `rules`.
//! `tools/recipe-format.mjs` turns it into words.
use super::fields::{Numbers, VERSION};

/// Text as JSON.
pub fn quote(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

fn members(all: impl Iterator<Item = (impl AsRef<str>, String)>, between: &str) -> String {
    all.map(|(name, value)| format!("{}:{value}", quote(name.as_ref()))).collect::<Vec<_>>().join(between)
}

fn array(items: impl IntoIterator<Item = String>) -> String {
    format!("[{}]", items.into_iter().collect::<Vec<_>>().join(","))
}

/// A JSON Schema: its keywords in order, each with its value as JSON.
#[derive(Clone)]
pub struct Schema(Vec<(&'static str, String)>);

impl Schema {
    fn of(kind: &str) -> Schema {
        Schema(vec![("type", quote(kind))])
    }

    /// With this keyword, in place of the one it may have.
    pub fn with(mut self, keyword: &'static str, json: impl ToString) -> Schema {
        self.0.retain(|(k, _)| *k != keyword);
        self.0.push((keyword, json.to_string()));
        self
    }

    /// What it means, with its unit.
    pub fn note(self, text: &str) -> Schema {
        self.with("description", quote(text))
    }

    /// Its value, as JSON, if a recipe leaves it out.
    pub fn or(self, default: impl ToString) -> Schema {
        self.with("default", default)
    }

    /// Only multiples of this.
    pub fn every(self, step: impl ToString) -> Schema {
        self.with("multipleOf", step)
    }

    /// Exactly one of these fields.
    pub fn one_of_fields(self, names: &[&str]) -> Schema {
        self.with("oneOf", array(names.iter().map(|n| required(&[n]))))
    }

    /// At least one of these fields.
    pub fn some_of_fields(self, names: &[&str]) -> Schema {
        self.with("anyOf", array(names.iter().map(|n| required(&[n]))))
    }

    /// Not all of these fields together.
    pub fn not_together(self, names: &[&str]) -> Schema {
        self.with("not", required(names))
    }

    /// None of these fields.
    pub fn without(self, names: &[&str]) -> Schema {
        self.with("not", format!("{{\"anyOf\":{}}}", array(names.iter().map(|n| required(&[n])))))
    }

    /// These fields too, which the schema has as optional ones.
    pub fn needs(self, names: &[&str]) -> Schema {
        self.with("required", array(names.iter().map(|n| quote(n))))
    }

    pub fn json(&self) -> String {
        format!("{{{}}}", members(self.0.iter().cloned(), ","))
    }
}

fn required(names: &[&str]) -> String {
    Schema(vec![]).needs(names).json()
}

pub fn whole((least, most): (i32, i32)) -> Schema {
    Schema::of("integer").with("minimum", least).with("maximum", most)
}

pub fn number(least: f64, most: f64) -> Schema {
    Schema::of("number").with("minimum", least).with("maximum", most)
}

/// true or false, and false if it is left out.
pub fn flag() -> Schema {
    Schema::of("boolean").or(false)
}

pub fn text() -> Schema {
    Schema::of("string")
}

/// As `fields::valid_id` takes it.
pub fn id() -> Schema {
    text().with("pattern", quote("^[a-z][a-z0-9_-]{0,31}$"))
}

pub fn names<'a>(all: impl IntoIterator<Item = &'a str>) -> Schema {
    text().with("enum", array(all.into_iter().map(quote)))
}

/// Only this value, given as JSON.
pub fn only(json: impl ToString) -> Schema {
    Schema(vec![("const", json.to_string())])
}

/// `least` to `most` of the same.
pub fn list(item: Schema, least: usize, most: usize) -> Schema {
    let all = Schema::of("array").with("items", item.json());
    let all = if least > 0 { all.with("minItems", least) } else { all };
    if most < usize::MAX { all.with("maxItems", most) } else { all }
}

/// One value for each of these.
pub fn tuple(items: &[Schema]) -> Schema {
    Schema::of("array").with("prefixItems", array(items.iter().map(Schema::json))).with("minItems", items.len()).with("maxItems", items.len())
}

/// A part of the same description.
pub fn part(name: &str) -> Schema {
    Schema(vec![("$ref", quote(&format!("#/$defs/{name}")))])
}

pub fn either(all: &[Schema]) -> Schema {
    Schema(vec![("oneOf", array(all.iter().map(Schema::json)))])
}

/// One field: its name, what it takes, and whether it has to be there.
pub type Property = (&'static str, Schema, bool);

pub fn need(name: &'static str, schema: Schema) -> Property {
    (name, schema, true)
}

pub fn may(name: &'static str, schema: Schema) -> Property {
    (name, schema, false)
}

/// The fields of a table that `Obj::ints` reads.
pub fn numbers<const N: usize>(table: &Numbers<N>) -> Vec<Property> {
    table.iter().map(|&(name, range, note)| need(name, whole(range).note(note))).collect()
}

/// An object with these fields and no other.
pub fn object(fields: Vec<Property>) -> Schema {
    let needed: Vec<_> = fields.iter().filter(|f| f.2).map(|f| quote(f.0)).collect();
    let all = Schema::of("object").with("properties", format!("{{{}}}", members(fields.iter().map(|f| (f.0, f.1.json())), ",")));
    let all = if needed.is_empty() { all } else { all.with("required", array(needed)) };
    all.with("additionalProperties", false)
}

/// An object with any IDs as its fields, each with one of these.
pub fn map_of(value: Schema) -> Schema {
    Schema::of("object").with("propertyNames", id().json()).with("additionalProperties", value.json())
}

/// As `object`, with the version of a file.
pub fn document(mut fields: Vec<Property>) -> Schema {
    fields.insert(0, need("version", only(VERSION)));
    object(fields)
}

/// One kind of file in a folder of `assets/`.
pub struct Shape {
    pub name: &'static str,
    /// Its place in the folder without `.json`. `*` is any ID.
    pub path: &'static str,
    /// The field that sets it apart from the next shape with this path.
    pub when: Option<&'static str>,
    /// The field with the entries that have names of their own.
    pub holds: Option<&'static str>,
    pub about: &'static str,
    pub schema: Schema,
    /// A small one, as JSON. The checker takes all examples of a kind together.
    pub example: &'static str,
}

/// An operation or another object within the files.
pub struct Part {
    /// What follows the last dot is the name in a recipe, where it has one.
    pub name: &'static str,
    pub about: &'static str,
    pub schema: Schema,
    pub example: Option<&'static str>,
}

pub struct Description {
    pub about: &'static str,
    /// What the checker refuses besides what a schema says.
    pub rules: Vec<String>,
    /// Those with a certain path first.
    pub shapes: Vec<Shape>,
    pub parts: Vec<Part>,
}

impl Description {
    /// A line for each shape and part, so that a change is easy to read.
    pub fn json(&self) -> String {
        let shapes = self.shapes.iter().map(|s| {
            let mut all = vec![("path", quote(s.path))];
            all.extend(s.when.map(|f| ("when", quote(f))));
            all.extend(s.holds.map(|f| ("holds", quote(f))));
            all.extend([("about", quote(s.about)), ("schema", s.schema.json()), ("example", s.example.into())]);
            (s.name, format!("{{{}}}", members(all.into_iter(), ",")))
        });
        let parts = self.parts.iter().map(|p| {
            let mut all = vec![("about", quote(p.about)), ("schema", p.schema.json())];
            all.extend(p.example.map(|e| ("example", e.into())));
            (p.name, format!("{{{}}}", members(all.into_iter(), ",")))
        });
        format!("{{\"about\":{},\n\"rules\":[\n{}],\n\"shapes\":{{\n{}}},\n\"parts\":{{\n{}}}}}\n", quote(self.about),
            self.rules.iter().map(|r| quote(r)).collect::<Vec<_>>().join(",\n"), members(shapes, ",\n"), members(parts, ",\n"))
    }
}
