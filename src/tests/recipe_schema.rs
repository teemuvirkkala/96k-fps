use super::super::super::recipes::{self, fields::KNOWN};
use super::*;
use std::collections::BTreeSet;

/// The formats that host Rust checks, by the folder of `assets/`.
fn all() -> [(&'static str, String); 4] {
    [("plants", recipes::describe("plants").unwrap()), ("meshes", meshes().json()), ("enemies", enemies().json()), ("maps", maps().json())]
}

/// Discovery reads them without Cargo. `npm run schemas` writes them.
#[test]
fn the_files_in_recipes_schemas_say_what_the_checkers_take() {
    for (kind, text) in all() {
        parse(&text).unwrap_or_else(|e| panic!("{kind}: {e}"));
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("recipes/schemas/{kind}.json"));
        if std::env::var_os("UPDATE_SCHEMAS").is_some() {
            std::fs::write(&path, &text).unwrap();
        }
        assert!(std::fs::read_to_string(&path).is_ok_and(|now| now == text), "recipes/schemas/{kind}.json is out of date: run `npm run schemas`");
    }
}

// ----- JSON -----

/// A field or a place in a list, on the way to a value.
#[derive(Clone, Debug)]
enum Step {
    Key(String),
    At(usize),
}

fn text(v: &Json) -> String {
    match v {
        Json::Null => "null".into(),
        Json::Bool(b) => b.to_string(),
        Json::Int(n) => n.to_string(),
        Json::Decimal(s) => s.clone(),
        Json::Str(s) => quote(s),
        Json::Array(all) => format!("[{}]", all.iter().map(text).collect::<Vec<_>>().join(",")),
        Json::Object(all) => format!("{{{}}}", all.iter().map(|(k, v)| format!("{}:{}", quote(k), text(v))).collect::<Vec<_>>().join(",")),
    }
}

fn json(text: &str) -> Json {
    parse(text).unwrap_or_else(|e| panic!("{e}: {text}"))
}

fn get<'a>(v: &'a Json, key: &str) -> Option<&'a Json> {
    let Json::Object(fields) = v else { return None };
    fields.iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

fn string<'a>(v: &'a Json, key: &str) -> Option<&'a str> {
    match get(v, key) {
        Some(Json::Str(s)) => Some(s),
        _ => None,
    }
}

fn items<'a>(v: &'a Json, key: &str) -> &'a [Json] {
    match get(v, key) {
        Some(Json::Array(all)) => all,
        _ => &[],
    }
}

fn strings(v: &[Json]) -> Vec<&str> {
    v.iter().map(|v| if let Json::Str(s) = v { s.as_str() } else { panic!("{v:?}") }).collect()
}

fn amount(schema: &Json, key: &str) -> Option<f64> {
    get(schema, key).and_then(Json::number)
}

/// The value at a path, and `null` for one that is not there yet.
fn at<'a>(v: &'a mut Json, path: &[Step]) -> &'a mut Json {
    path.iter().fold(v, |v, step| match (v, step) {
        (Json::Array(all), Step::At(i)) => {
            if *i == all.len() {
                all.push(Json::Null);
            }
            &mut all[*i]
        }
        (Json::Object(all), Step::Key(k)) => {
            let i = all.iter().position(|(key, _)| key == k).unwrap_or_else(|| {
                all.push((k.clone(), Json::Null));
                all.len() - 1
            });
            &mut all[i].1
        }
        (v, step) => panic!("no {step:?} in {v:?}"),
    })
}

/// As a mistake names it: `rooms[0].at[1]`.
fn written(path: &[Step]) -> String {
    path.iter().fold(String::new(), |out, step| match step {
        Step::Key(k) if out.is_empty() => k.clone(),
        Step::Key(k) => format!("{out}.{k}"),
        Step::At(i) => format!("{out}[{i}]"),
    })
}

fn steps(path: &str) -> Vec<Step> {
    path.split(['.', '[', ']']).filter(|s| !s.is_empty()).map(|s| s.parse().map_or_else(|_| Step::Key(s.into()), Step::At)).collect()
}

fn whole_json(n: f64) -> Json {
    if n.fract() == 0. { Json::Int(n as i64) } else { Json::Decimal(n.to_string()) }
}

// ----- Schemas -----

struct Format(Json);

impl Format {
    /// The schema behind a reference.
    fn resolved<'a>(&'a self, schema: &'a Json) -> &'a Json {
        match string(schema, "$ref") {
            Some(name) => get(self.part(name.strip_prefix("#/$defs/").unwrap()), "schema").unwrap(),
            None => schema,
        }
    }

    fn part(&self, name: &str) -> &Json {
        get(get(&self.0, "parts").unwrap(), name).unwrap_or_else(|| panic!("no part `{name}`"))
    }

    /// What is wrong with a value, if anything.
    fn wrong(&self, schema: &Json, v: &Json) -> Option<String> {
        if get(schema, "$ref").is_some() && let Some(why) = self.wrong(self.resolved(schema), v) {
            return Some(why);
        }
        let bad = || Some(format!("{} is not {}", text(v), text(schema)));
        let n = v.number();
        for (key, limit) in if let Json::Object(all) = schema { all } else { panic!("{schema:?}") } {
            let fine = match (key.as_str(), limit) {
                ("type", Json::Str(t)) => match t.as_str() {
                    "object" => matches!(v, Json::Object(_)),
                    "array" => matches!(v, Json::Array(_)),
                    "string" => matches!(v, Json::Str(_)),
                    "boolean" => matches!(v, Json::Bool(_)),
                    "integer" => matches!(v, Json::Int(_)),
                    "number" => n.is_some(),
                    _ => panic!("{t}"),
                },
                ("minimum", _) => n.is_none_or(|n| n >= limit.number().unwrap()),
                ("maximum", _) => n.is_none_or(|n| n <= limit.number().unwrap()),
                ("multipleOf", _) => n.is_none_or(|n| { let q = n / limit.number().unwrap(); (q - q.round()).abs() < 1e-6 }),
                ("const", _) => v == limit,
                ("enum", Json::Array(all)) => all.contains(v),
                ("pattern", Json::Str(p)) => matches!(v, Json::Str(s) if if p.starts_with(r"^\$") { s.strip_prefix('$').is_some_and(valid_id) } else { valid_id(s) }),
                ("oneOf", Json::Array(all)) => all.iter().filter(|s| self.wrong(s, v).is_none()).count() == 1,
                ("anyOf", Json::Array(all)) => all.iter().any(|s| self.wrong(s, v).is_none()),
                ("not", _) => self.wrong(limit, v).is_some(),
                ("required", Json::Array(all)) => strings(all).iter().all(|k| get(v, k).is_some()),
                ("minItems", Json::Int(n)) => matches!(v, Json::Array(all) if all.len() >= *n as usize),
                ("maxItems", Json::Int(n)) => matches!(v, Json::Array(all) if all.len() <= *n as usize),
                ("items", _) => {
                    if let Json::Array(all) = v && let Some(why) = all.iter().find_map(|v| self.wrong(limit, v)) { return Some(why) }
                    true
                }
                ("prefixItems", Json::Array(each)) => {
                    if let Json::Array(all) = v && let Some(why) = all.iter().zip(each).find_map(|(v, s)| self.wrong(s, v)) { return Some(why) }
                    true
                }
                ("properties", Json::Object(each)) => {
                    if let Some(why) = each.iter().find_map(|(k, s)| get(v, k).and_then(|v| self.wrong(s, v))) { return Some(why) }
                    true
                }
                ("additionalProperties", Json::Bool(false)) => matches!(v, Json::Object(all) if all.iter().all(|(k, _)| get(get(schema, "properties").unwrap(), k).is_some())),
                ("additionalProperties", _) => {
                    if let Json::Object(all) = v && let Some(why) = all.iter().find_map(|(_, v)| self.wrong(limit, v)) { return Some(why) }
                    true
                }
                ("$ref" | "description" | "default" | "propertyNames" | "uniqueItems", _) => true,
                _ => panic!("{key}: {limit:?}"),
            };
            if !fine { return bad() }
        }
        None
    }

    /// The variant that a value is of, for one with variants.
    fn variant<'a>(&'a self, schema: &'a Json, v: &Json) -> &'a Json {
        let schema = self.resolved(schema);
        match items(schema, "oneOf").iter().find(|s| get(s, "required").is_none() && self.wrong(s, v).is_none()) {
            Some(s) => self.variant(s, v),
            None => schema,
        }
    }

    /// Some value that fits.
    fn sample(&self, schema: &Json) -> Json {
        let s = self.resolved(schema);
        if let Some(v) = get(s, "default").or(get(s, "const")).or(items(s, "enum").first()) {
            return v.clone();
        }
        if let Some(example) = string(schema, "$ref").and_then(|name| get(self.part(&name[8..]), "example")) {
            return example.clone();
        }
        if let Some(first) = items(s, "oneOf").first().filter(|_| get(s, "type").is_none()) {
            return self.sample(first);
        }
        let fields = || strings(items(s, "required")).iter().map(|k| (k.to_string(), self.sample(get(get(s, "properties").unwrap(), k).unwrap()))).collect();
        match string(s, "type").unwrap() {
            "object" => Json::Object(fields()),
            "array" if get(s, "prefixItems").is_some() => Json::Array(items(s, "prefixItems").iter().map(|s| self.sample(s)).collect()),
            "array" => Json::Array(vec![self.sample(get(s, "items").unwrap()); amount(s, "minItems").unwrap_or(1.) as usize]),
            "string" => Json::Str("some".into()),
            _ => {
                let step = amount(s, "multipleOf").unwrap_or(1.);
                whole_json((amount(s, "minimum").unwrap() / step).ceil() * step)
            }
        }
    }

    /// Changes to the value at `path`, each with what must become of it. `first`: the
    /// fields on the way there that the example leaves out.
    fn probes(&self, schema: &Json, v: &Json, path: &[Step], first: &[(Vec<Step>, Json)], out: &mut Vec<Probe>) {
        let schema = self.resolved(schema);
        let s = self.variant(schema, v);
        if let (Some(least), Some(most)) = (amount(s, "minimum"), amount(s, "maximum")) {
            let step = amount(s, "multipleOf").unwrap_or(1.);
            for (n, limit) in [(least - step, least), (most + step, most)] {
                out.push(Probe { limit: Some(limit.to_string()), first: first.to_vec(), path: path.to_vec(), to: Some(whole_json(n)), fits: false });
            }
        }
        let mut add = |to: Json, fits: bool| out.push(Probe { limit: None, first: first.to_vec(), path: path.to_vec(), to: Some(to), fits });
        let beside = |step| [path, &[step]].concat();
        if let (Some(least), Some(most)) = (amount(s, "minimum"), amount(s, "maximum")) {
            let step = amount(s, "multipleOf").unwrap_or(1.);
            for n in [(least / step).ceil() * step, (most / step).floor() * step] {
                // 0 where it is the least of what moves something
                add(whole_json(n), self.wrong(s, &whole_json(n)).is_none());
            }
            if get(s, "multipleOf").is_some() {
                add(whole_json(((least / step).ceil() + 0.5) * step), false);
            }
            if get(s, "not").is_some() {
                add(Json::Int(0), false);
            }
            if string(s, "type") == Some("integer") {
                add(Json::Decimal("1.5".into()), false);
            }
        }
        for name in items(s, "enum") {
            add(name.clone(), true);
        }
        // None of any kind.
        add(Json::Null, false);
        if ["enum", "const", "pattern"].iter().any(|k| get(s, k).is_some()) {
            add(Json::Str("Not one".into()), false);
        }
        if let Json::Array(all) = v {
            let of = |n: usize| Json::Array((0..n).map(|i| all.get(i).or(all.last()).cloned().unwrap_or(Json::Null)).collect());
            if let Some(n) = amount(s, "minItems").filter(|n| *n > 0.) {
                add(of(n as usize - 1), false);
            }
            if let Some(n) = amount(s, "maxItems").filter(|_| !all.is_empty()) {
                add(of(n as usize + 1), false);
            }
            let each = items(s, "prefixItems");
            for (i, v) in all.iter().enumerate() {
                self.probes(each.get(i).or(get(s, "items")).unwrap(), v, &beside(Step::At(i)), first, out);
            }
        }
        let (Json::Object(fields), Some(Json::Object(properties))) = (v, get(s, "properties")) else {
            if let Json::Object(fields) = v {
                fields.iter().for_each(|(k, v)| self.probes(get(s, "additionalProperties").unwrap(), v, &beside(Step::Key(k.clone())), first, out));
            }
            return;
        };
        let mut push = |k: &str, to: Option<Json>, fits| out.push(Probe { limit: None, first: first.to_vec(), path: beside(Step::Key(k.into())), to, fits });
        push("nonsense", Some(Json::Int(1)), false);
        for (k, _) in fields {
            let rest = fields.iter().filter(|f| f.0 != *k).cloned().collect();
            push(k, None, self.wrong(schema, &Json::Object(rest)).is_none());
        }
        for (k, of) in properties {
            let path = beside(Step::Key(k.clone()));
            if let Some(v) = get(v, k) {
                self.probes(of, v, &path, first, out);
                continue;
            }
            let v = self.sample(of);
            let with = Json::Object([&fields[..], &[(k.clone(), v.clone())]].concat());
            let fits = self.wrong(schema, &with).is_none();
            out.push(Probe { limit: None, first: first.to_vec(), path: path.clone(), to: Some(v.clone()), fits });
            if fits {
                self.probes(of, &v, &path, &[first, &[(path.clone(), v.clone())]].concat(), out);
            }
        }
    }
}

/// One change to a file: a new value, or none, and whether the schema allows it.
struct Probe {
    /// What the message about a number past its limit must have: the limit.
    limit: Option<String>,
    first: Vec<(Vec<Step>, Json)>,
    path: Vec<Step>,
    to: Option<Json>,
    fits: bool,
}

// ----- The examples as a folder of recipes -----

type Tree = BTreeMap<String, Json>;

/// The examples of the files of every kind, and two fixtures and a template that those
/// of the parts name.
fn examples() -> Tree {
    let mut out = Tree::new();
    for (kind, text) in all() {
        let Json::Object(shapes) = get(&json(&text), "shapes").unwrap().clone() else { panic!() };
        for (_, s) in shapes {
            let example = get(&s, "example").unwrap();
            let path = string(&s, "path").unwrap().replace('*', string(example, "id").unwrap_or(""));
            out.insert(format!("{kind}/{path}"), example.clone());
        }
    }
    let format = Format(json(&maps().json()));
    let part = |name: &str| text(get(format.part(name), "example").unwrap());
    out.insert("maps/fixtures/rib".into(), json(&format!(r#"{{"version":1,"id":"rib","boxes":[{}]}}"#, part("box"))));
    out.insert("maps/rooms/cross".into(), json(r#"{"version":1,"id":"cross","extends":"cell","ports":{"n":{"face":"+Y","width":200,"height":220},"s":{"face":"-Y","width":200,"height":220},"e":{"face":"+X","width":200,"height":220},"w":{"face":"-X","width":200,"height":220}}}"#));
    // The game compiles an assembly where a map places it.
    out.insert("maps/wings".into(), json(r#"{"version":1,"id":"wings","spawn":"seg/a","exit":"seg/b","rooms":[],"connections":[],"assemblies":[{"id":"seg","assembly":"wing","at":[0,0,0]}]}"#));
    *at(out.get_mut("maps/catalog").unwrap(), &steps("maps")) = json(r#"["pair","pair-cargo","wings"]"#);
    *at(out.get_mut("maps/catalog").unwrap(), &steps("fixtures")) = json(r#"["strip","rib","slats"]"#);
    *at(out.get_mut("maps/catalog").unwrap(), &steps("templates")) = json(r#"["cell","cross"]"#);
    // The enemy that the example of `object.enemy` places is one of the shipped ones.
    let crawler = Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/enemies/crawler.json");
    out.insert("enemies/crawler".into(), json(&std::fs::read_to_string(crawler).unwrap()));
    out
}

/// The examples with that of a part in a place where it fits: the file and the path.
fn placed_in(kind: &str, part: &str, example: &Json) -> (Tree, String, String) {
    let mut tree = examples();
    let (family, name) = part.split_once('.').unwrap_or((part, ""));
    let (file, path) = match (kind, family) {
        ("plants", _) => ("plants/plants", "plants[0]"),
        ("meshes", _) => ("meshes/crate", if matches!(name, "box" | "hull") { "rows[0]" } else { "rows[2]" }),
        ("enemies", "part") => ("enemies/runner", "parts[1]"),
        ("enemies", "pose") => ("enemies/runner", "poses.search"),
        ("enemies", _) => ("enemies/runner", "shapes[1]"),
        (_, "port") => ("maps/rooms/cell", "ports.n"),
        (_, "platform" | "shell") => ("maps/rooms/cell", family),
        (_, "room") => ("maps/pair", "rooms[0]"),
        (_, "connection") => ("maps/pair", "connections[0]"),
        (_, "operator") => ("maps/pair", "connections[0][2]"),
        (_, "instance") => ("maps/pair", "assemblies[0]"),
        (_, "route") => ("maps/pair", "routes[0]"),
        (_, "object") => ("maps/pair", "objects[0]"),
        (_, "item") if name == "none" => ("maps/themes/bare", "items[0]"),
        (_, "item") => ("maps/themes/plain", "items[0]"),
        (_, "filled") => ("maps/themes/plain", "items[0].item"),
        (_, "template") => ("maps/fixture-templates/vent", match name { "box" => "boxes[0]", "pipe" => "pipes[0]", _ => "light" }),
        (_, "box") => ("maps/fixtures/rib", "boxes[0]"),
        (_, "pipe") => ("maps/fixtures/rib", "pipes[0]"),
        (_, "emitter") => ("maps/fixtures/strip", "light"),
        (_, "colour") => ("maps/fixtures/strip", "light.rgb"),
        (_, "tint") => ("maps/fixtures/strip", "light.tint"),
        _ => panic!("no place for `{part}`"),
    };
    let base = text(&items(&tree["enemies/runner"], "shapes")[0]);
    let mut put = |file: &str, path: &str, value: &str| *at(tree.get_mut(file).unwrap(), &steps(path)) = json(value);
    put("maps/catalog", "maps", r#"["pair"]"#);
    match (kind, part) {
        ("enemies", "part") => {
            put("enemies/runner", "parts", &format!(r#"[{{"id":"base","moves":"fixed"}},{}]"#, text(example)));
            put("enemies/runner", "shapes", &format!("[{base},{base}]"));
            put("enemies/runner", "shapes[1].part", r#""turret""#);
        }
        ("enemies", _) if family == "shape" => put("enemies/runner", "shapes", &format!("[{base},null]")),
        ("maps", "shell") => put("maps/pair", "rooms", r#"[{"id":"a","template":"cell","at":[0,0,0]},{"id":"b","template":"cell","at":[0,600,0]}]"#),
        ("maps", "instance") => put("maps/pair", "", &format!(r#"{{"version":1,"id":"pair","spawn":"seg-0/a","exit":"seg-1/b","rooms":[],"connections":[],"assemblies":[null]}}"#)),
        ("maps", "route") => put("maps/pair", "", r#"{"version":1,"id":"pair","spawn":"a","exit":"b","rooms":[{"id":"a","template":"cross","at":[0,0,0]},{"id":"b","template":"cross","at":[0,600,0]},{"id":"c","template":"cross","at":[600,0,0]},{"id":"d","template":"cross","at":[600,600,0]}],"connections":[["a.n","b.s",{"op":"corridor","width":200}],["a.e","c.w",{"op":"corridor","width":200}],["c.n","d.s",{"op":"corridor","width":200}],["d.w","b.e",{"op":"corridor","width":200}]],"routes":[null]}"#),
        ("maps", _) if family == "object" => put("maps/pair", "objects", "[null]"),
        ("maps", _) if family == "operator" => {
            put("maps/pair", "rooms[1].at", match name {
                "join" | "door" | "window" => "[0,400,0]",
                "stairs" => "[0,700,200]",
                "ramp" => "[0,800,100]",
                _ => "[0,600,0]",
            });
            // Nobody gets behind glass.
            if name == "window" {
                put("maps/pair", "exit", r#""a""#);
            }
        }
        ("maps", "item.none") => {
            put("maps/themes/plain", "items[0].name", r#""lamp""#);
            put("maps/themes/plain", "items[1]", r#"{"op":"prefab","id":"rib","anchor":[-1,0,-1],"at":[0,0,0]}"#);
            put("maps/catalog", "themes", r#"["plain","bare"]"#);
            tree.insert("maps/themes/bare".into(), json(r#"{"version":1,"id":"bare","extends":"plain","items":[null]}"#));
        }
        ("maps", _) if family == "filled" => put("maps/themes/plain", "items", r#"[{"op":"fill","along":"sides","every":150,"skip":"blocked","item":null}]"#),
        ("maps", "box" | "pipe") => {
            put("maps/themes/plain", "items", r#"[{"op":"prefab","id":"rib","anchor":[-1,0,-1],"at":[0,0,0]}]"#);
            if part == "pipe" {
                put("maps/fixtures/rib", "", r#"{"version":1,"id":"rib","pipes":[null]}"#);
            }
        }
        ("maps", "template.pipe") => put("maps/fixture-templates/vent", "", r#"{"version":1,"id":"vent","parameters":{"z":"integer"},"pipes":[null]}"#),
        ("maps", "tint") => put("maps/fixtures/strip", "light", r#"{"intensity":60,"radius":700}"#),
        _ => {}
    }
    *at(tree.get_mut(file).unwrap(), &steps(path)) = example.clone();
    (tree, file.into(), path.into())
}

/// Every mistake in a folder, of the files and then, if these are fine, of the maps.
/// Or what they compile to.
fn compile(tree: &Tree, only_read: bool) -> Result<String, Vec<Diagnostic>> {
    let plants = recipes::check("plants", &[("plants".into(), text(&tree["plants/plants"]))]).map(|files| format!("{files:?}"));
    static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let top = std::env::temp_dir().join(format!("schema-{}-{}", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    for (file, v) in tree {
        let path = top.join(format!("{file}.json"));
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text(v)).unwrap();
    }
    let loaded = load(&top.join("maps"), "maps");
    std::fs::remove_dir_all(&top).unwrap();
    let (mut c, plants) = match (loaded, plants) {
        (Ok(c), Ok(p)) => (c, p),
        (c, p) => return Err([c.err(), p.err()].into_iter().flatten().flatten().collect()),
    };
    c.weapons = weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")));
    let mut out = format!("{plants}{:?}{:?}", c.enemies, c.meshes);
    if !only_read {
        for m in &c.maps {
            write!(out, "{:?}", c.compile(m)?).unwrap();
        }
    }
    Ok(out)
}

/// Whether a mistake is about the field at `path` of a file.
fn about(d: &Diagnostic, file: &str, path: &str, tree: &Tree) -> bool {
    let name = file.rsplit('/').next().unwrap();
    let Some((_, found)) = d.path.split_once(&format!("{name}.json")) else {
        // The graph names what it checks by the template or the map.
        let last = |p: &str| p.rsplit('.').next().unwrap().split('[').next().unwrap().to_string();
        return last(&d.path) == last(path) || d.path.ends_with(path) || path.starts_with("connections") && d.path.contains("connections[0]");
    };
    let found = found.trim_start_matches(": ");
    // A plant is named by its ID.
    let plant = path.strip_prefix("plants[").and_then(|p| p.split_once(']')).map(|(i, rest)| {
        let id = string(&items(&tree[file], "plants")[i.parse::<usize>().unwrap()], "id").unwrap_or("").to_string();
        format!("{id}{rest}")
    });
    [Some(path.to_string()), plant].into_iter().flatten().any(|p| p.starts_with(found) || found.starts_with(&p))
}

/// Fields that the checker asks for only to say why it refuses them, by the part or
/// the `op` that they do not go with.
const REFUSED: [(&str, &str); 11] = [("fixture", "template"), ("join", "theme"), ("door", "theme"), ("window", "theme"), ("bridge", "theme"), ("catwalk", "theme"), ("enemy", "legs"), ("map", "extends"),
    ("item.fill", "anchor"), ("filled.light", "anchor"), ("filled.prefab", "anchor")];

/// Try every change that a schema tells apart on an example, and hold the checker to
/// what the schema says.
fn hold(kind: &str, what: &str, format: &Format, schema: &Json, (tree, file, path): (Tree, String, String)) -> Vec<String> {
    let mut wrong = vec![];
    let value = at(&mut tree.clone()[file.as_str()].clone(), &steps(&path)).clone();
    wrong.extend(format.wrong(schema, &value).map(|why| format!("the example of {what} does not fit: {why}")));
    KNOWN.take();
    if let Err(e) = compile(&tree, false) {
        return vec![format!("the example of {what} does not compile: {e:?}")];
    }
    let known: BTreeMap<_, _> = KNOWN.take().into_iter().filter(|(f, ..)| f.ends_with(&format!("{file}.json"))).map(|(_, path, known)| (path, known)).collect();
    let mut probes = vec![];
    format.probes(schema, &value, &steps(&path), &[], &mut probes);
    // What the checker reads and the schema does not have.
    let mut objects = vec![(steps(&path), value.clone())];
    while let Some((path, v)) = objects.pop() {
        match &v {
            Json::Array(all) => objects.extend(all.iter().enumerate().map(|(i, v)| ([&path[..], &[Step::At(i)]].concat(), v.clone()))),
            Json::Object(all) => {
                objects.extend(all.iter().map(|(k, v)| ([&path[..], &[Step::Key(k.clone())]].concat(), v.clone())));
                let said: BTreeSet<_> = probes.iter().filter(|p| p.path.len() == path.len() + 1 && written(&p.path[..path.len()]) == written(&path)).map(|p| written(&p.path[path.len()..])).collect();
                for k in known.get(&written(&path)).into_iter().flatten().filter(|k| !said.contains(**k)) {
                    if !REFUSED.iter().any(|(whole, field)| field == k && (what == *whole || string(&v, "op") == Some(whole))) {
                        wrong.push(format!("{what}: the checker reads `{}`, which the schema does not have", written(&[&path[..], &[Step::Key(k.to_string())]].concat())));
                    }
                }
            }
            _ => {}
        }
    }
    for p in probes {
        let mut changed = tree.clone();
        let doc = changed.get_mut(&file).unwrap();
        for (path, v) in &p.first {
            *at(doc, path) = v.clone();
        }
        match &p.to {
            Some(v) => *at(doc, &p.path) = v.clone(),
            None => {
                let (Some(Step::Key(k)), Json::Object(all)) = (p.path.last(), at(doc, &p.path[..p.path.len() - 1])) else { panic!() };
                all.retain(|(key, _)| key != k);
            }
        }
        let at_path = written(&p.path);
        // The ID of the file is its name, which the examples and not the probes give.
        if at_path == "id" && p.fits {
            continue;
        }
        let shown = format!("{kind} {what}: {at_path} = {}", p.to.as_ref().map_or("nothing".into(), text));
        let found = compile(&changed, p.fits);
        let mentions: Vec<_> = found.as_ref().err().into_iter().flatten().filter(|d| about(d, &file, &at_path, &changed) && p.limit.as_ref().is_none_or(|n| d.message.replace('−', "-").contains(n) || d.message.contains("positive"))).collect();
        // What misses a field or some of a list may be wrong elsewhere, and so may a
        // map that turns into one that extends another.
        let loose = p.first.is_empty() && (at_path == "extends" || matches!(p.to, None | Some(Json::Array(_))));
        if !p.fits && if loose { found.is_ok() } else { mentions.is_empty() } {
            wrong.push(format!("{shown} is not refused: {:?}", found.err()));
        } else if p.fits && mentions.iter().any(|d| ["unknown field", "is outside", "expected ", "is not a multiple"].iter().any(|m| d.message.contains(m)) || p.path.len() == steps(&d.path).len() && d.message.starts_with("unknown")) {
            wrong.push(format!("{shown} is refused: {mentions:?}"));
        }
    }
    wrong
}

fn hold_all(kind: &str, shapes: bool, parts: impl Fn(&str) -> bool) {
    let format = Format(json(&all().into_iter().find(|k| k.0 == kind).unwrap().1));
    let mut wrong = vec![];
    let named = |key: &str| if let Some(Json::Object(all)) = get(&format.0, key) { all.clone() } else { vec![] };
    for (name, s) in named("shapes").iter().filter(|_| shapes) {
        let example = get(s, "example").unwrap();
        let file = format!("{kind}/{}", string(s, "path").unwrap().replace('*', string(example, "id").unwrap_or("")));
        wrong.extend(hold(kind, name, &format, get(s, "schema").unwrap(), (examples(), file, String::new())));
    }
    for (name, p) in named("parts").iter().filter(|(name, _)| parts(name)) {
        if let Some(example) = get(p, "example") {
            wrong.extend(hold(kind, name, &format, get(p, "schema").unwrap(), placed_in(kind, name, example)));
        }
    }
    assert!(wrong.is_empty(), "{} differ:\n{}", wrong.len(), wrong.join("\n"));
}

#[test]
fn plants_and_meshes_are_checked_as_described() {
    hold_all("plants", true, |_| true);
    hold_all("meshes", true, |_| true);
}

#[test]
fn enemies_are_checked_as_described() {
    hold_all("enemies", true, |_| true);
}

#[test]
fn map_files_are_checked_as_described() {
    hold_all("maps", true, |_| false);
}

#[test]
fn what_themes_hold_is_checked_as_described() {
    hold_all("maps", false, |name| name.starts_with("item") || name.starts_with("filled"));
}

#[test]
fn what_else_maps_hold_is_checked_as_described() {
    hold_all("maps", false, |name| !name.starts_with("item") && !name.starts_with("filled"));
}
