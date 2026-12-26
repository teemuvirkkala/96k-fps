use super::super::{check, describe, Files};

const SHIPPED: &str = include_str!("../../../assets/plants/plants.json");

/// The shipped plants with some texts replaced once, and the lines of every mistake.
fn edited(edits: &[(&str, &str)]) -> Result<Files, Vec<String>> {
    let mut text = SHIPPED.to_string();
    for (from, to) in edits {
        assert!(text.contains(from), "`{from}` is not in plants.json");
        text = text.replacen(from, to, 1);
    }
    check("plants", &[("plants".into(), text)]).map_err(|e| e.iter().map(|d| d.to_string()).collect())
}

#[track_caller]
fn refuses(edits: &[(&str, &str)], expected: &[&str]) {
    let expected: Vec<_> = expected.iter().map(|line| format!("assets/plants/plants.json: {line}")).collect();
    assert_eq!(edited(edits).expect_err("no mistake found"), expected);
}

fn text(files: &Files, name: &str) -> String {
    String::from_utf8(files.iter().find(|f| f.0 == name).unwrap().1.clone()).unwrap()
}

/// A line of the file, from the ID of its plant to the end of the entry.
fn entry(id: &str) -> &'static str {
    let from = SHIPPED.find(&format!("{{\"id\":\"{id}\"")).unwrap();
    &SHIPPED[from..from + SHIPPED[from..].find('}').unwrap() + 1]
}

#[test]
fn the_shipped_plants_compile_with_their_defaults() {
    let files = edited(&[]).unwrap();
    let table = text(&files, "plants.rs");
    assert!(table.starts_with("pub const SPECIES: [Species; 5] = [Species { blade: 0., height: 45., trunk: 0.75, shaft: 0., limbs: 15, "), "{table}");
    assert!(table.contains("vines: 0, crown: 0.4, range: [0.45,1.], roots: [0.6,0.32,14.] }"), "{table}");
    assert!(table.ends_with("EMERGENT: usize = 0;\npub const CANOPY: usize = 1;\npub const UNDERSTORY: usize = 2;\npub const FLOOR: usize = 3;\npub const PALMS: usize = 1;\n"), "{table}");
    assert!(text(&files, "plants.json").starts_with(r#"{"pictures":4,"plants":[{"id":"emergent","layer":"emergent","blade":false,"height":45,"#));
    assert_eq!(files.iter().find(|f| f.0 == "plants.bin").unwrap().1.len(), 5 * 21 * 4);
}

#[test]
fn a_new_palm_gets_a_picture_up_to_what_the_atlas_holds() {
    let grown = |n| {
        let palms: String = (0..n).map(|i| entry("huasai").replace("huasai", &format!("palm-{i}")) + ",").collect();
        edited(&[(entry("huasai"), &(palms + entry("huasai")))])
    };
    assert!(text(&grown(4).unwrap(), "plants.json").starts_with(r#"{"pictures":8,"#));
    assert_eq!(grown(5).unwrap_err(), ["assets/plants/plants.json: plants: 8 above the floor, must have at most 7: each needs a column in the atlas of pictures"]);
}

#[test]
fn a_layer_holds_the_kinds_that_the_island_grows() {
    let two = entry("canopy").to_string() + "," + &entry("canopy").replacen("canopy", "cecropia", 1);
    refuses(&[(entry("canopy"), &two)], &["plants: 2 of the layer `canopy`, must have 1"]);
    refuses(&[(&(",\n ".to_string() + entry("herb")), "")], &["plants: 1 of the layer `floor`, must have 2"]);
    refuses(&[(&(entry("huasai").to_string() + ","), "")], &["plants: 0 of the layer `understory`, must have 1 or more"]);
}

#[test]
fn a_wrong_recipe_is_refused_with_the_place_of_the_mistake() {
    refuses(&[("\"version\":1", "\"version\":2")], &["version: unsupported version 2; this build reads version 1"]);
    refuses(&[("\"id\":\"canopy\"", "\"id\":\"emergent\"")], &["plants[1].id: duplicate ID `emergent`"]);
    refuses(&[("\"id\":\"fern\"", "\"id\":\"Fern\"")], &["plants[3].id: `Fern` is not an ID: 1–32 lowercase letters, digits, `_` or `-`, starting with a letter"]);
    refuses(&[("\"height\":45", "\"height\":45,\"colour\":1")], &["emergent.colour: unknown field"]);
    refuses(&[("\"height\":45,", "")], &["emergent.height: missing field"]);
    refuses(&[("\"limbs\":15", "\"limbs\":2.5")], &["emergent.limbs: expected a whole number, found 2.5"]);
    refuses(&[("\"height\":45", "\"height\":900")], &["emergent.height: 900 is outside 0.2..=60"]);
    refuses(&[("\"height\":45", "\"height\":\"tall\"")], &["emergent.height: expected a number, found a string"]);
    refuses(&[("\"crown\":0.4", "\"crown\":2")], &["huasai.crown: 2 is outside 0..=1"]);
    refuses(&[("[0.9,1.1]", "[1]")], &["emergent.range: expected 2 numbers, found 1"]);
    refuses(&[("[0.9,1.1]", "[0.9,3]")], &["emergent.range[1]: 3 is outside 0..=2"]);
    refuses(&[("\"low\":0.25", "\"low\":1.25")], &["emergent.low: 1.25 is over `high`, 1.15"]);
    refuses(&[("\"blade\":true", "\"blade\":1")], &["herb.blade: expected true or false, found an integer"]);
    refuses(&[("\"layer\":\"emergent\"", "\"layer\":\"sky\"")], &["emergent.layer: unknown layer `sky`: emergent, canopy, understory, floor"]);
    refuses(&[(entry("emergent"), entry("canopy")), (&(",\n ".to_string() + entry("canopy") + ",\n"), &(",\n ".to_string() + entry("emergent") + ",\n"))],
        &["emergent.layer: `emergent` after a plant of `canopy`: list them from the top down"]);
}

#[test]
fn every_mistake_is_reported_at_once() {
    refuses(&[("\"height\":0.5", "\"height\":90,\"colour\":1"), ("[0.88,1.13]", "[-1,9]")],
        &["canopy.range[0]: -1 is outside 0..=2", "canopy.range[1]: 9 is outside 0..=2", "fern.height: 90 is outside 0.2..=60", "fern.colour: unknown field"]);
}

#[test]
fn the_documents_have_to_be_those_of_the_kind() {
    let lines = |kind: &str, documents: &[(String, String)]| -> Vec<String> { check(kind, documents).unwrap_err().iter().map(|d| d.to_string()).collect() };
    assert_eq!(lines("plants", &[]), ["assets/plants/plants.json: missing file"]);
    assert_eq!(lines("plants", &[("plants".into(), "{".into()), ("trees".into(), "{}".into())]),
        ["assets/plants/plants.json: line 1 column 2: expected a quoted field name", "assets/plants/trees.json: unknown file: plants takes plants"]);
    assert_eq!(lines("rocks", &[]), ["kind: unknown kind of recipe `rocks`: plants"]);
}

#[test]
fn a_kind_describes_its_format() {
    let text = describe("plants").unwrap();
    for part in [r#""height":{"type":"number","minimum":0.2,"maximum":60,"description":"In metres"#, r#""blade":{"type":"boolean","default":false,"#,
        r#""cards":{"type":"integer","minimum":0,"maximum":16,"default":0,"#, r#""roots":{"type":"array","items":{"type":"number","minimum":0,"maximum":24},"minItems":3,"maxItems":3,"default":[0,0,0],"#,
        r#"1 of `canopy`, 1 or more of `understory`, 2 of `floor`."#] {
        assert!(text.contains(part), "{part} is not in {text}");
    }
}
