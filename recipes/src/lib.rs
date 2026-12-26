//! Host only: checks the recipes of `assets/` and compiles them (ADR-0108).
//! build.rs includes it through rooms.rs, and Node loads it as a Wasm module
//! (tools/recipes.mjs), so a recipe gets the same answer wherever it is tried. It
//! reads no files: the caller passes the documents. None of it is in the page.
//!
//! It is not a dependency in the root Cargo.toml: Cargo then names the game's symbols
//! anew, which reorders the page's Wasm. As a module of two crates it finds its own
//! parts with `super`, not `crate`.
pub mod fields;
pub mod json;
mod plants;
pub mod schema;
#[cfg(target_arch = "wasm32")]
mod wasm;

use fields::{Diagnostic, Errors};
use json::Json;
use schema::Description;

/// What a kind of recipe compiles to: files by name.
pub type Files = Vec<(&'static str, Vec<u8>)>;

/// The recipes in one folder of `assets/`, which is also the kind's name.
struct Kind {
    name: &'static str,
    /// Its files, without `.json`.
    documents: &'static [&'static str],
    check: fn(&Documents, &mut Errors) -> Option<Files>,
    describe: fn() -> Description,
}

const KINDS: [Kind; 1] = [Kind { name: "plants", documents: &["plants"], check: plants::check, describe: plants::describe }];

fn kind(name: &str) -> Result<&'static Kind, Vec<Diagnostic>> {
    KINDS.iter().find(|k| k.name == name).ok_or_else(|| {
        let known = KINDS.map(|k| k.name).join(", ");
        vec![Diagnostic { path: "kind".into(), message: format!("unknown kind of recipe `{name}`: {known}") }]
    })
}

/// Parsed documents, each with its path from the root of the repository.
struct Documents(Vec<(String, Json)>);

/// The path of a document, which mistakes are called by.
fn file(kind: &Kind, id: &str) -> String {
    format!("assets/{}/{id}.json", kind.name)
}

/// Check the recipes of a kind and compile them. `documents`: the text of each file
/// by its name without `.json`. Either gives the output or every mistake found.
pub fn check(name: &str, documents: &[(String, String)]) -> Result<Files, Vec<Diagnostic>> {
    let kind = kind(name)?;
    let (mut e, mut parsed) = (Errors::default(), vec![]);
    for (id, text) in documents {
        let file = file(kind, id);
        if !kind.documents.contains(&id.as_str()) {
            e.at(&file, "", format!("unknown file: {} takes {}", kind.name, kind.documents.join(", ")));
            continue;
        }
        match json::parse(text) {
            Ok(v) => parsed.push((file, v)),
            Err(message) => e.at(&file, "", message),
        }
    }
    for file in kind.documents.iter().filter(|id| !documents.iter().any(|(d, _)| d == *id)).map(|id| file(kind, id)) {
        e.at(&file, "", "missing file");
    }
    if e.0.is_empty() && let Some(files) = (kind.check)(&Documents(parsed), &mut e) && e.0.is_empty() {
        return Ok(files);
    }
    Err(e.0)
}

/// The format of a kind of recipe, as JSON. Its limits come from the table that
/// `check` reads by. recipes/schemas/ keeps it for a reader without this module.
pub fn describe(name: &str) -> Result<String, Vec<Diagnostic>> {
    Ok((kind(name)?.describe)().json())
}
