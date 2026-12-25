use super::*;

/// The example of issue #216. It names no area, so it is a draft.
const EXAMPLE: &str = r#"{"version":1,"id":"terminal","bpm":80,"root":55,"scale":[0,1,3,5,7,8,10],
 "chords":[0,0,5,1],"form":"AABA","seed":4711,
 "bass":{"hits":5,"steps":16,"turn":0},
 "lead":{"motif":4,"density":40}}"#;

fn read_style(text: &str) -> Result<Music, Vec<String>> {
    let mut e = Errors::default();
    let found = style("assets/music/terminal.json", &parse(text).unwrap(), "terminal", &mut e);
    if e.0.is_empty() { Ok(found.unwrap()) } else { Err(e.0.iter().map(|d| d.to_string()).collect()) }
}

#[test]
fn a_style_becomes_numbers() {
    let made = read_style(EXAMPLE).unwrap();
    assert_eq!(made.area, None);
    assert_eq!(made.source, "Style { step: 3000, root: 55, seed: 4711, degrees: 7, scale: [0, 1, 3, 5, 7, 8, 10, 0], bars: 4, \
        chords: [0, 0, 5, 1, 0, 0, 0, 0], sections: 4, form: [65, 65, 66, 65, 0, 0, 0, 0], bass: [5, 16, 0], pulse: [0, 1, 0], lead: [4, 40, 1] }");
    // The slowest tempo fills the page's buffer.
    assert_eq!((RATE as usize, RATE as usize * 15 / 60), (crate::MUSIC_RATE, crate::MUSIC_STEP));
}

#[test]
fn a_mistake_names_its_file_and_field() {
    for (from, to, wrong) in [
        ("\"version\":1", "\"version\":2", "version: unsupported version 2; this build reads version 1"),
        ("\"id\":\"terminal\"", "\"id\":\"other\"", "id: `other` does not match the file name `terminal`"),
        ("\"bpm\":80", "\"bpm\":300", "bpm: 300 is outside 60..=120"),
        ("\"bpm\":80", "\"tempo\":80,\"bpm\":80", "tempo: unknown field"),
        ("\"root\":55", "\"root\":\"A\"", "root: expected an integer, found a string"),
        ("\"seed\":4711", "\"seed\":70000", "seed: 70000 is outside 0..=65535"),
        ("[0,1,3,5,7,8,10]", "[0,1,3,5,5,8,10]", "scale: expected 5 to 8 rising semitones from 0"),
        ("[0,1,3,5,7,8,10]", "[0,1,3,5,7,8,12]", "scale[6]: 12 is outside 0..=11"),
        ("[0,0,5,1]", "[0,0,7,1]", "chords[2]: 7 is outside 0..=6"),
        ("[0,0,5,1]", "[]", "chords: expected 1 to 8 entries, found 0"),
        ("AABA", "AAB2", "form: expected 1 to 8 letters, such as AABA"),
        ("\"hits\":5", "\"hits\":17", "bass.hits: 17 is outside 0..=16"),
        ("\"hits\":5,\"steps\":16", "\"hits\":5,\"steps\":4", "bass.hits: 5 hits do not fit 4 steps"),
        ("\"lead\"", "\"pulse\":{\"hits\":5,\"steps\":8},\"lead\"", "pulse.hits: 10 hits at intensity 2 do not fit 8 steps"),
        ("\"density\":40", "\"density\":101", "lead.density: 101 is outside 0..=100"),
        (",\"density\":40", "", "lead.density: missing field"),
        ("\"seed\":4711", "\"seed\":4711,\"area\":\"sea\"", "area: unknown area `sea`: inside, island"),
    ] {
        assert!(EXAMPLE.contains(from), "{from}");
        let found = read_style(&EXAMPLE.replacen(from, to, 1)).unwrap_err();
        assert_eq!(found, [format!("assets/music/terminal.json: {wrong}")], "{to}");
    }
}

#[test]
fn each_area_has_one_style_and_drafts_stay_out() {
    let of = |id: &str, area| Music { id: id.into(), area, source: format!("{id}!") };
    let made = |all: &[Music]| {
        let mut e = Errors::default();
        table(all, "assets/music", &mut e).ok_or_else(|| e.0.iter().map(|d| d.to_string()).collect::<Vec<_>>())
    };
    let all = [of("a", Some(1)), of("b", None), of("c", Some(0))];
    assert_eq!(made(&all).unwrap(), "const STYLES: [Style; 2] = [c!, a!];\n");
    assert_eq!(made(&all[..2]).unwrap_err(), ["assets/music: no style has the area `inside`"]);
    assert_eq!(made(&[of("a", Some(1)), of("c", Some(0)), of("d", Some(0))]).unwrap_err(), ["assets/music/d.json: area: `inside` already plays `c`"]);
}
