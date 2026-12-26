//! The plants of the island: `assets/plants/plants.json`. src/applications/game/plant.rs grows them.
use super::fields::{array, flag, header, list, number, one_of, whole, Errors, Field, Obj};
use super::json::Json;
use super::schema::{document, id, list as list_of, names, need, object, part, Description, Part, Shape};
use super::{Documents, Files};
use std::fmt::Write;

/// From the top down, each with how many plants it holds. src/applications/game/island.rs places one
/// kind of each tree, picks between the palms and sows two kinds on the floor.
const LAYERS: [(&str, usize, usize); 4] = [("emergent", 1, 1), ("canopy", 1, 1), ("understory", 1, usize::MAX), ("floor", 2, 2)];
const FLOOR: usize = 3;

/// Columns of 256 pixels in the island's atlas of trees: every device with WebGL2
/// takes a texture 2048 wide. The rock has one of them.
const MOST_PICTURES: usize = 8;

/// The numbers of a plant, named and ordered as in `Species` of src/applications/game/plant.rs.
/// preview_plant() of src/applications/game/preview.rs takes them in this order.
const FIELDS: [Field; 18] = [
    flag("blade", "One broad leaf in place of a frond"),
    number("height", 0.2, 60., "In metres: of a tree, or of a palm's stems up to the leaves"),
    number("trunk", 0.005, 3., "Radius at the foot in metres"),
    number("shaft", 0., 4., "Length in metres of the green sleeve under a palm's leaves").or(&[0.]),
    whole("limbs", 1., 24., "Fronds or branches of a stem"),
    number("from", 0., 1., "Where they start, as a share of `height`"),
    number("length", 0.1, 25., "Of a limb, in metres"),
    number("thick", 0.001, 1., "Radius of a limb at its foot in metres"),
    number("low", -1.5, 1.5, "How steep the oldest limb grows over the horizon, in radians"),
    number("high", -1.5, 1.5, "How steep the youngest limb grows, in radians"),
    number("load", 0., 100., "Leaves of a limb in kg per metre: gravity bends it"),
    number("leaf", 0.02, 8., "Length of a leaflet, or side of a card of twigs, in metres"),
    number("hang", 0., 1.5, "How far leaflets droop, in radians").or(&[0.]),
    whole("cards", 0., 16., "Cards of twigs per branch. Without any, the limb is a frond").or(&[0.]),
    whole("vines", 0., 8., "Vines on the branches").or(&[0.]),
    number("crown", 0., 1., "How much of a change of height the crown and the stem's thickness follow. 0: only the stem gets shorter").or(&[1.]),
    list("range", 2, 0., 2., "The smallest and the largest that grow, as shares of `height`"),
    list("roots", 3, 0., 24., "Height and reach in metres and number: stilts of a palm, buttresses of a tree").or(&[0.; 3]),
];

struct Plant {
    id: String,
    layer: usize,
    /// As in `FIELDS`.
    values: Vec<Vec<f64>>,
}

/// Read one plant. `found` gets its ID and layer as soon as they are known, for the
/// checks that compare plants.
fn plant(file: &str, i: usize, v: &Json, found: &mut (Option<String>, Option<usize>), e: &mut Errors) -> Option<Plant> {
    let mut o = Obj::new(file, format!("plants[{i}]"), v, e)?;
    found.0 = o.id("id", e);
    if let Some(id) = &found.0 {
        o.path = id.clone();
    }
    found.1 = one_of(&mut o, "layer", "layer", LAYERS.iter().map(|l| l.0), e);
    let values: Vec<_> = FIELDS.iter().map(|f| o.read(f, e)).collect();
    let value = |name| values[FIELDS.iter().position(|f| f.name == name).unwrap()].as_ref().map(|v| v[0]);
    if let (Some(low), Some(high)) = (value("low"), value("high")) && low > high {
        e.at(file, &o.field("low"), format!("{low} is over `high`, {high}"));
    }
    o.finish(e);
    Some(Plant { id: found.0.clone()?, layer: found.1?, values: values.into_iter().collect::<Option<_>>()? })
}

pub(crate) fn check(documents: &Documents, e: &mut Errors) -> Option<Files> {
    let (file, v) = &documents.0[0];
    let mut o = header(file, v, None, e)?;
    let rows = o.need("plants", e).map(|v| array(file, "plants", v, e));
    o.finish(e);
    let rows = rows?;
    if rows.is_empty() {
        e.at(file, "plants", "expected at least one plant");
        return None;
    }
    let (mut plants, mut ids, mut layers) = (vec![], vec![], vec![]);
    for (i, v) in rows.iter().enumerate() {
        let mut found = (None, None);
        plants.extend(plant(file, i, v, &mut found, e));
        let (id, layer) = found;
        // The game takes the kinds of a layer by their place in the list.
        if let (Some(id), Some(layer), Some(&above)) = (&id, layer, layers.iter().flatten().max()) && layer < above {
            e.at(file, &format!("{id}.layer"), format!("`{}` after a plant of `{}`: list them from the top down", LAYERS[layer].0, LAYERS[above].0));
        }
        if let Some(id) = id {
            if ids.contains(&id) {
                e.at(file, &format!("plants[{i}].id"), format!("duplicate ID `{id}`"));
            }
            ids.push(id);
        }
        layers.push(layer);
    }
    // A layer that is not known could be any, so there is nothing to count.
    let layers = layers.into_iter().collect::<Option<Vec<_>>>()?;
    for (layer, (name, least, most)) in LAYERS.into_iter().enumerate() {
        let n = layers.iter().filter(|&&l| l == layer).count();
        if !(least..=most).contains(&n) {
            e.at(file, "plants", format!("{n} of the layer `{name}`, must have {least}{}", if least == most { "" } else { " or more" }));
        }
    }
    // Every plant above the floor and the rock have a picture for afar.
    let pictures = layers.iter().filter(|&&l| l != FLOOR).count() + 1;
    if pictures > MOST_PICTURES {
        e.at(file, "plants", format!("{} above the floor, must have at most {}: each needs a column in the atlas of pictures", pictures - 1, MOST_PICTURES - 1));
    }
    if !e.0.is_empty() {
        return None;
    }
    Some(vec![("plants.rs", table(&plants).into()), ("plants.json", resolved(&plants, pictures).into()), ("plants.bin", words(&plants))])
}

/// The rows of `SPECIES` in src/applications/game/plant.rs, and where each layer starts in it.
fn table(plants: &[Plant]) -> String {
    let rows: Vec<_> = plants.iter().map(|p| {
        let fields: Vec<_> = FIELDS.iter().zip(&p.values).map(|(f, v)| format!("{}: {}", f.name, f.rust(v))).collect();
        format!("Species {{ {} }}", fields.join(", "))
    }).collect();
    let mut out = format!("pub const SPECIES: [Species; {}] = [{}];\n", plants.len(), rows.join(", "));
    for (i, (name, ..)) in LAYERS.iter().enumerate() {
        let first = plants.iter().position(|p| p.layer == i).unwrap();
        writeln!(out, "pub const {}: usize = {first};", name.to_uppercase()).unwrap();
    }
    writeln!(out, "pub const PALMS: usize = {};", plants.iter().filter(|p| LAYERS[p.layer].0 == "understory").count()).unwrap();
    out
}

/// For the build and the tools: how many pictures the atlas holds, and every plant
/// with its defaults filled in.
fn resolved(plants: &[Plant], pictures: usize) -> String {
    let rows: Vec<_> = plants.iter().map(|p| {
        let fields: String = FIELDS.iter().zip(&p.values).map(|(f, v)| format!(r#","{}":{}"#, f.name, f.json(v))).collect();
        format!(r#"{{"id":"{}","layer":"{}"{fields}}}"#, p.id, LAYERS[p.layer].0)
    }).collect();
    format!("{{\"pictures\":{pictures},\"plants\":[{}]}}\n", rows.join(","))
}

/// What preview_plant() takes: the numbers of one plant after the other.
fn words(plants: &[Plant]) -> Vec<u8> {
    plants.iter().flat_map(|p| p.values.iter().flatten()).flat_map(|&n| (n as f32).to_le_bytes()).collect()
}

pub(crate) fn describe() -> Description {
    let mut fields = vec![need("id", id().note("Its name, unlike any other")),
        need("layer", names(LAYERS.map(|l| l.0)).note("Where it grows"))];
    fields.extend(FIELDS.each_ref().map(Field::schema));
    let counts: Vec<_> = LAYERS.iter().map(|(name, least, most)| format!("{least}{} of `{name}`", if least == most { "" } else { " or more" })).collect();
    Description {
        about: "The plants of the island. The wood of a limb decides how it hangs and swings. Lengths are metres and angles radians.",
        rules: vec![
            format!("List the plants from the top layer down. Each layer has a number of them: {}.", counts.join(", ")),
            format!("At most {} plants grow above the floor: each needs a column in the atlas of pictures.", MOST_PICTURES - 1),
            "`low` is at most `high`.".into(),
        ],
        shapes: vec![Shape {
            name: "plants",
            path: "plants",
            when: None,
            holds: Some("plants"),
            about: "All plants. The palms are those in the understory.",
            schema: document(vec![need("plants", list_of(part("plant"), LAYERS.iter().map(|l| l.1).sum(), usize::MAX))]),
            example: EXAMPLE,
        }],
        parts: vec![Part { name: "plant", about: "One plant", schema: object(fields), example: None }],
    }
}

/// A plant of each layer, with only the fields it needs.
const EXAMPLE: &str = r#"{"version":1,"plants":[
{"id":"giant","layer":"emergent","height":40,"trunk":0.7,"limbs":12,"from":0.7,"length":9,"thick":0.12,"low":0.2,"high":1.1,"load":3,"leaf":1.4,"cards":5,"range":[0.9,1.1]},
{"id":"tree","layer":"canopy","height":24,"trunk":0.3,"limbs":10,"from":0.6,"length":5,"thick":0.07,"low":0.2,"high":1.1,"load":2,"leaf":1.1,"cards":4,"range":[0.9,1.1]},
{"id":"palm","layer":"understory","height":12,"trunk":0.07,"limbs":10,"from":0.95,"length":2.5,"thick":0.02,"low":-0.3,"high":1.2,"load":0.4,"leaf":0.6,"range":[0.6,1]},
{"id":"fern","layer":"floor","height":0.4,"trunk":0.02,"limbs":9,"from":0.8,"length":0.9,"thick":0.006,"low":0.3,"high":1.2,"load":0.05,"leaf":0.2,"range":[0.7,1.2]},
{"id":"herb","layer":"floor","blade":true,"height":0.3,"trunk":0.01,"limbs":6,"from":0.2,"length":0.7,"thick":0.008,"low":0.5,"high":1.3,"load":0.1,"leaf":0.2,"range":[0.7,1.2]}]}"#;

#[cfg(test)]
#[path = "tests/plants.rs"]
mod tests;
