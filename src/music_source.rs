//! Host only: reads `assets/music` (#216) into the styles of src/applications/game/music.rs. A part of
//! src/maps.rs, whose JSON readers it uses.
use super::*;

/// Where a style can play, in the order of `STYLES`.
pub const AREAS: [&str; 2] = ["inside", "island"];
const LONGEST: usize = 8;
/// Samples per second, as `MUSIC_RATE` in src/layout.rs. A sixteenth at 60 bpm is
/// `MUSIC_STEP` of them.
const RATE: i32 = 16000;

/// A style of `assets/music`, compiled.
#[derive(Clone, Debug, PartialEq)]
pub struct Music {
    pub id: String,
    pub area: Option<usize>,
    /// Rust source of its `Style`.
    pub source: String,
}

/// A list of 1 to `LONGEST` integers in `range`, and its length.
fn list(o: &mut Obj, key: &'static str, range: (i32, i32), e: &mut Errors) -> Option<Vec<i32>> {
    let (file, path) = (o.file, o.field(key));
    let items = array(file, &path, o.need(key, e)?, e);
    if items.is_empty() || items.len() > LONGEST {
        e.at(file, &path, format!("expected 1 to {LONGEST} entries, found {}", items.len()));
        return None;
    }
    let found: Vec<_> = items.iter().enumerate().filter_map(|(i, v)| int_of(v, range, file, &format!("{path}[{i}]"), e)).collect();
    (found.len() == items.len()).then_some(found)
}

/// Rust source of a list, with zeros up to `LONGEST`.
fn padded(list: &[i32]) -> String {
    let mut all = list.to_vec();
    all.resize(LONGEST, 0);
    format!("{all:?}")
}

/// Hits spread over steps. `most` is how many times the hits must fit.
fn rhythm(o: &mut Obj, key: &'static str, most: i32, v: &Json, e: &mut Errors) -> Option<[i32; 3]> {
    let mut r = Obj::new(o.file, o.field(key), v, e)?;
    let (hits, steps, turn) = (r.int("hits", (0, 16), e), r.int("steps", (1, 16), e), r.int_or("turn", (0, 15), 0, e));
    let path = r.field("hits");
    r.finish(e);
    let (hits, steps) = (hits?, steps?);
    if hits * most > steps {
        let times = if most > 1 { format!(" at intensity {most}") } else { String::new() };
        e.at(o.file, &path, format!("{} hits{times} do not fit {steps} steps", hits * most));
        return None;
    }
    Some([hits, steps, turn?])
}

fn style(file: &str, v: &Json, id: &str, e: &mut Errors) -> Option<Music> {
    let mut o = header(file, v, Some(id), e)?;
    let area = if o.get("area").is_some() { one_of(&mut o, "area", "area", AREAS.into_iter(), e).map(Some) } else { Some(None) };
    let (bpm, root, seed) = (o.int("bpm", (60, 120), e), o.int("root", (40, 80), e), o.int("seed", (0, 65535), e));
    let scale = list(&mut o, "scale", (0, 11), e);
    if let Some(s) = &scale {
        if s.len() < 5 || s[0] != 0 || s.windows(2).any(|w| w[0] >= w[1]) {
            e.at(file, "scale", "expected 5 to 8 rising semitones from 0");
        }
    }
    let chords = list(&mut o, "chords", (0, scale.as_ref().map_or(11, |s| s.len() as i32 - 1)), e);
    let form = o.string("form", e);
    if let Some(f) = &form {
        if f.is_empty() || f.len() > LONGEST || !f.bytes().all(|c| c.is_ascii_alphabetic()) {
            e.at(file, "form", format!("expected 1 to {LONGEST} letters, such as AABA"));
        }
    }
    let bass = o.need("bass", e).and_then(|v| rhythm(&mut o, "bass", 1, v, e));
    let pulse = match o.get("pulse") {
        None => Some([0, 1, 0]),
        Some(v) => rhythm(&mut o, "pulse", 2, v, e),
    };
    let lead = o.need("lead", e).and_then(|v| {
        let mut l = Obj::new(file, "lead".into(), v, e)?;
        let found = (l.int("motif", (1, 8), e), l.int("density", (0, 100), e), l.int_or("octave", (1, 2), 1, e));
        l.finish(e);
        Some([found.0?, found.1?, found.2?])
    });
    o.finish(e);
    let (scale, chords, form) = (scale?, chords?, form?.bytes().map(i32::from).collect::<Vec<_>>());
    let source = format!(
        "Style {{ step: {}, root: {}, seed: {}, degrees: {}, scale: {}, bars: {}, chords: {}, sections: {}, form: {}, bass: {:?}, pulse: {:?}, lead: {:?} }}",
        RATE * 15 / bpm?, root?, seed?, scale.len(), padded(&scale), chords.len(), padded(&chords), form.len(), padded(&form), bass?, pulse?, lead?,
    );
    Some(Music { id: id.into(), area: area?, source })
}

/// Rust source of `STYLES`, from the folder next to `dir`, the maps'. A style
/// without an area stays out of the page.
pub fn styles(dir: &Path, label: &str) -> Result<String, Vec<Diagnostic>> {
    let mut e = Errors::default();
    let all = recipes(dir, label, "music", &mut e, style);
    if e.0.is_empty() {
        table(&all, &Path::new(label).with_file_name("music").to_string_lossy(), &mut e).ok_or(e.0)
    } else {
        Err(e.0)
    }
}

fn table(all: &[Music], label: &str, e: &mut Errors) -> Option<String> {
    let mut rows = vec![];
    for (i, area) in AREAS.iter().enumerate() {
        let here: Vec<_> = all.iter().filter(|m| m.area == Some(i)).collect();
        match here[..] {
            [one] => rows.push(one.source.as_str()),
            [] => e.at(label, "", format!("no style has the area `{area}`")),
            [_, second, ..] => e.at(&format!("{label}/{}.json", second.id), "area", format!("`{area}` already plays `{}`", here[0].id)),
        }
    }
    (rows.len() == AREAS.len()).then(|| format!("const STYLES: [Style; {}] = [{}];\n", rows.len(), rows.join(", ")))
}

#[cfg(test)]
#[path = "tests/music_source.rs"]
mod tests;
