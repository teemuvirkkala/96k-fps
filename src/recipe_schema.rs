//! What a map, an enemy and a mesh may hold, for those who write them. A part of
//! src/maps.rs, whose limits and names it says. Only its tests call it: they compare
//! it with the checkers and keep the files in recipes/schemas/.
use super::super::recipes::schema::{Part, Shape, *};
use super::mesh_source::{BOX_SIDE, EXTRUSIONS, INSETS, ROWS};
use super::*;
use graph::{BODY, CATWALK_WIDTH, DECK, MAX_CONNECTORS, MAX_PORTS, MAX_TEMPLATES, STEP as STEP_LIMIT};

fn part_of(name: &'static str, about: &'static str, schema: Schema, example: &'static str) -> Part {
    Part { name, about, schema, example: (!example.is_empty()).then_some(example) }
}

/// `count` whole numbers of one range.
fn wholes(range: (i32, i32), count: usize) -> Schema {
    list(whole(range), count, count)
}

fn point() -> Schema {
    part("point")
}

fn layers<'a>(all: impl IntoIterator<Item = &'a (&'a str, i8)>) -> Schema {
    names(all.into_iter().map(|m| m.0))
}

/// Times in milliseconds, as `ticks` takes them.
fn ms() -> Schema {
    whole(MS).every(MS_STEP)
}

fn op(name: &str) -> Property {
    need("op", only(quote(name)))
}

fn kind(name: &str) -> Property {
    need("kind", only(quote(name)))
}

fn either_part(all: &[&str]) -> Schema {
    either(&all.iter().map(|p| part(p)).collect::<Vec<_>>())
}

// ----- Meshes -----

pub(super) fn meshes() -> Description {
    let material = || layers(&SHAPE_MATERIALS);
    let half = |note: &str| wholes((-REACH, REACH), 5).note(note);
    let side = || whole(BOX_SIDE);
    let faces = || names(mesh::DIRECTIONS.iter().map(|d| d.0));
    let row = |name: &str, mut fields: Vec<Property>| {
        fields.insert(0, op(name));
        object(fields)
    };
    Description {
        about: "Blocks whose faces are inset and extruded: a shape of an enemy, a fixture or a crate. Whole centimetres right, ahead and up of the mesh's origin, X, Y and Z.",
        rules: vec![
            "Rows run in order. `box` and `hull` start a block with nothing picked, and the other rows edit the latest block.".into(),
            "`inset`, `extrude` and `material` change the faces that the last `select` picked. These stay picked, and the next row works on what is left of them. Rims and side walls cannot be picked.".into(),
            format!("A block has 6 faces, and an inset or extrusion adds 4 for each picked face. A mesh has at most {}.", mesh::FACES),
            "An inset must leave something of the face, and an extrusion may not take a face through the one opposite.".into(),
        ],
        shapes: vec![Shape {
            name: "mesh",
            path: "*",
            when: None,
            holds: None,
            about: "One mesh",
            schema: document(vec![need("id", id().note("As the file's name")), need("rows", list(part("row"), 1, usize::MAX))]),
            example: r#"{"version":1,"id":"crate","rows":[{"op":"box","size":[60,60,40],"material":"cargo-container"},{"op":"select","faces":"sides"},{"op":"inset","by":6},{"op":"extrude","by":-3}]}"#,
        }],
        parts: vec![
            part_of("row", "One step", either_part(&ROWS.map(|r| ["row.", r].concat()).each_ref().map(String::as_str)), ""),
            part_of("row.box", "Starts an upright block", row("box", vec![
                need("size", tuple(&[side().every(2), side().every(2), side()]).note("Width, length and height")),
                need("material", material()),
                may("at", wholes((-REACH, REACH), 3).or("[0,0,0]").note(&format!("The middle of its base. The whole box stays within {REACH} cm of the origin on every axis"))),
            ]), r#"{"op":"box","size":[40,40,30],"material":"dark-metal"}"#),
            part_of("row.hull", "Starts a block between two level rectangles", row("hull", vec![
                need("bottom", half("[x0, x1, y0, y1, z], with x0 < x1 and y0 < y1")),
                need("top", half("As `bottom`, with a greater z")),
                need("material", material()),
            ]), r#"{"op":"hull","bottom":[-20,20,-20,20,0],"top":[-15,15,-15,15,30],"material":"dark-metal"}"#),
            part_of("row.select", "Picks faces of the latest block in place of those picked before", row("select", vec![
                need("faces", either(&[faces(), list(faces(), 1, usize::MAX)]).note("`front` is ahead, +Y, and `right` +X")),
            ]), r#"{"op":"select","faces":["top","front"]}"#),
            part_of("row.inset", "Shrinks each picked face and leaves a rim around it", row("inset", vec![
                need("by", whole(INSETS).note("Centimetres away from every edge")),
            ]), r#"{"op":"inset","by":5}"#),
            part_of("row.extrude", "Moves each picked face straight out and adds its side walls", row("extrude", vec![
                need("by", whole(EXTRUSIONS).with("not", r#"{"const":0}"#).note("Centimetres. A negative number moves it in")),
            ]), r#"{"op":"extrude","by":-4}"#),
            part_of("row.material", "Changes the picked faces", row("material", vec![need("material", material())]), r#"{"op":"material","material":"pipe"}"#),
        ],
    }
}

// ----- Enemies -----

pub(super) fn enemies() -> Description {
    let near = |note: &str| wholes((-REACH, REACH), 3).note(note);
    let half = |count: usize, note: &str| list(number(f64::from(-REACH), f64::from(REACH)).every(0.5), count, count).note(note);
    let size = |note: &str| wholes(ENEMY_SIZE, 3).note(note);
    let common = || vec![
        need("id", id().note("As the file's name")),
        need("size", size("Width, length and height of the box that shots, walls and crates meet")),
        need("hp", whole(DOOR_HP).note("Hit points")),
        need("armor", whole(ARMOR).note("The piercing a shot needs to do damage")),
        need("sensor", object(vec![
            need("at", point().note("The middle of its base, right, ahead and up of the body's")),
            need("size", size("Width, length and height")),
            need("armor", whole(ARMOR)),
        ]).note("A second box. A hit on it counts as a head hit. It must stand partly out of the body")),
        need("body", object(numbers(&DRIVE)).note("How it drives")),
    ];
    let shape = |name: &str, material: bool, mut own: Vec<Property>| {
        let mut all = vec![op(name), need("part", id().note("The `id` of one of `parts`. The shape is measured from its joint"))];
        if material {
            all.push(need("material", layers(&SHAPE_MATERIALS).note("`lens` glows as the pose says")));
        }
        all.append(&mut own);
        all.push(may("mirror", flag().note("Adds its mirror image on the left. The shape itself must lie on the right, X 0 or more")));
        all.push(may("repeat", whole(SHAPE_COPIES).note("Copies in all, evenly around the part's joint. One without it")));
        object(all)
    };
    let mut walker = common();
    let mut step = numbers(&STEP);
    step.push(need("ms", ms().note("How long it steps, in milliseconds")));
    let mut leg = vec![need("hip", point().note("Right, ahead and up of the middle of the body's base"))];
    leg.extend(numbers(&LEG));
    walker.extend([need("legs", list(object(leg), 2, MAX_LEGS)), need("step", object(step))]);
    let mut enemy = common();
    let mut warning = numbers(&WARNING);
    warning.push(need("every", ms().note("From one pulse to the next, in milliseconds")));
    enemy.extend([
        need("warning", object(warning)),
        need("attack", object(numbers(&ATTACK))),
        need("recover", ms().note("How long it stands still after a charge, in milliseconds")),
        need("forget", ms().note("How long it looks for a player it no longer sees, in milliseconds")),
        need("parts", list(part("part"), 1, MAX_PARTS).note("The rigid pieces that move")),
        need("shapes", list(part("shape"), 1, usize::MAX).note("What it looks like. Shots and sight never use them")),
        need("poses", object(STATES.map(|s| need(s, part("pose"))).into()).note("One for each state. Springs carry the parts from one to the next")),
    ]);
    Description {
        about: "Enemies. Lengths are centimetres right, ahead and up, X, Y and Z. Times are milliseconds.",
        rules: vec![
            format!("Each of `parts` needs at least one shape, and all shapes together have at most {LOOK_VERTICES} vertices: 36 for a hull and {} for a drum, times its copies and mirror image.", entity::DRUM_VERTICES),
            format!("A shape stays within {REACH} cm of its part's joint. Only a `hull` with vertical sides, within 63 cm of its joint, may have half centimetres."),
            format!("The `legs` have two groups or more. Each leg reaches the ground {} cm above it with `trigger` to spare, and is not too long to fold. All groups must be able to step within the trigger at the speed.", entity::FOOT),
        ],
        shapes: vec![
            Shape {
                name: "walker",
                path: "*",
                when: Some("legs"),
                holds: None,
                about: "An enemy with legs. It walks the `route` its map gives it and does nothing else. Its looks follow from its sizes",
                schema: document(walker),
                example: r#"{"version":1,"id":"walker","size":[60,80,125],"hp":60,"armor":1,"sensor":{"at":[0,40,90],"size":[26,12,14],"armor":0},"body":{"grip":1600,"turn":286,"bounce":25,"scrape":40,"push":32},"legs":[{"hip":[-25,0,70],"upper":45,"lower":50,"group":0},{"hip":[25,0,70],"upper":45,"lower":50,"group":1}],"step":{"speed":120,"trigger":30,"height":12,"ms":225}}"#,
            },
            Shape {
                name: "enemy",
                path: "*",
                when: None,
                holds: None,
                about: "An enemy that looks for the player, warns and charges",
                schema: document(enemy),
                example: r#"{"version":1,"id":"runner","size":[60,80,50],"hp":40,"armor":1,"sensor":{"at":[0,40,35],"size":[20,10,10],"armor":0},"body":{"grip":1600,"turn":286,"bounce":25,"scrape":40,"push":32},"warning":{"pulses":3,"every":500},"attack":{"damage":20,"speed":600,"reach":800},"recover":1500,"forget":3000,"parts":[{"id":"base","moves":"fixed"}],"shapes":[{"op":"hull","part":"base","material":"dark-metal","bottom":[-30,30,-40,40,0],"top":[-25,25,-35,35,50]}],"poses":{"repair":{"lamp":0,"arm":0,"blade":0,"glow":20,"red":0},"search":{"lamp":0,"arm":0,"blade":0,"glow":60,"red":0},"warning":{"lamp":0,"arm":0,"blade":0,"glow":100,"red":100},"charge":{"lamp":0,"arm":0,"blade":0,"glow":100,"red":100},"recover":{"lamp":0,"arm":0,"blade":0,"glow":40,"red":50},"dead":{"lamp":0,"arm":0,"blade":0,"glow":0,"red":0}}}"#,
            },
        ],
        parts: vec![
            part_of("part", "One rigid piece", object(vec![
                need("id", id().note("The name that shapes use")),
                need("moves", names(MOTIONS).note("What turns it about its joint. `spin` is the blade")),
                may("at", near("Its joint, from the origin of the part it is on. Only a `fixed` part may leave it out")),
                may("on", id().note("An earlier part that carries it. On the body without it")),
                may("detail", object(vec![
                    need("source", names(DETAIL_SOURCES).note("The scuffs and stains that the rooms' surfaces have")),
                    need("strength", whole(DETAIL_STRENGTH).note("Percent of them that it keeps. 0 is clean")),
                ]).note("Less of a detail map on this part. All of it without")),
            ]), r#"{"id":"turret","moves":"lamp","at":[0,20,50],"on":"base"}"#),
            part_of("pose", "What a state looks like", object(numbers(&POSE)), r#"{"lamp":20,"arm":-10,"blade":0,"glow":60,"red":0}"#),
            part_of("shape", "One piece of what it looks like", either_part(&["shape.hull", "shape.drum", "shape.mesh"]), ""),
            part_of("shape.hull", "A block between two level rectangles", shape("hull", true, vec![
                need("bottom", half(5, "[x0, x1, y0, y1, z], with x0 < x1 and y0 < y1")),
                need("top", half(5, "As `bottom`, with a greater z")),
            ]), r#"{"op":"hull","part":"base","material":"pipe","bottom":[10,20,-20,20,0],"top":[10,20,-15,15,20],"mirror":true}"#),
            part_of("shape.drum", "A cylinder across. Its ends are `dark-metal`", shape("drum", true, vec![
                need("across", half(2, "[x0, x1], with x0 < x1")),
                need("at", half(2, "[y, z] of its axis")),
                need("radius", whole(PIPE_RADIUS)),
            ]), r#"{"op":"drum","part":"base","material":"dark-metal","across":[24,28],"at":[0,10],"radius":10,"mirror":true}"#),
            part_of("shape.mesh", "One of `assets/meshes`, with its own materials", shape("mesh", false, vec![
                need("mesh", id().note("The ID of a mesh")),
                may("at", near("Where its origin goes, from the joint").or("[0,0,0]")),
            ]), r#"{"op":"mesh","part":"base","mesh":"crate","at":[0,0,50]}"#),
            part_of("point", "[X, Y, Z]", wholes(SIGNED, 3), ""),
        ],
    }
}

// ----- Maps -----

/// A placed fixture. A `fill` owns the frame and the place along the surface of its.
fn placed(light: bool, filled: bool) -> Schema {
    let mut all = vec![op(if light { "light" } else { "prefab" })];
    if !filled {
        all.push(may("name", id().note("Lets a theme that extends this one replace or remove it. Only an item directly in `items`")));
    }
    all.push(if light { need("fixture", id().note("A fixture with `light`")) } else { need("id", id().note("A fixture without `light`")) });
    if filled {
        all.push(may("at", point().or("[0,0,0]").note("X off the wall into the room, or from the centre line of the ceiling. Y is 0: the fill sets it. Z from the floor, or from the ceiling, where parts hang at negative Z")));
    } else {
        all.push(need("at", point().note("From the anchor")));
        all.push(may("anchor", wholes((-1, 1), 3).or("[0,0,-1]").note("The low side, the centre or the high side of the clear volume on each axis. [0,0,-1] is the floor's centre and [0,0,1] the ceiling's")));
    }
    all.push(may("turn", turn()));
    all.push(may("embed", flag().note("May overlap earlier details and run into a vault's arch")));
    if light {
        all.extend([
            may("flicker", flag().note("A failing tube, in a baked room only")),
            may("rgb", part("colour").note("In place of the fixture's colour")),
            may("tint", part("tint").note("In place of `rgb`")),
            may("intensity", whole(INTENSITY).note("Percent of the standard panel, in place of the fixture's")),
        ]);
        return object(all).not_together(&["rgb", "tint"]);
    }
    all.push(may("solid", flag_without_default("Whether it blocks the body. The fixture's own value without it")));
    object(all)
}

/// A flag that something else decides if it is left out.
fn flag_without_default(note: &str) -> Schema {
    either(&[only(true), only(false)]).note(note)
}

/// The size of a room.
fn volume(note: &str) -> Schema {
    let extent = || whole((2, MAX_COORD)).every(2);
    tuple(&[extent(), extent(), whole((BODY, MAX_COORD))]).note(note)
}

fn turn() -> Schema {
    whole(TURN).or(0).note("Quarter turns counterclockwise about +Z")
}

fn seed() -> Schema {
    whole(SEED).note("Of the scattered decoration")
}

fn theme_id(note: &str) -> Schema {
    id().note(note)
}

/// Whether whole numbers may be parameters, as in a fixture template.
#[derive(Clone, Copy, PartialEq)]
enum Whole {
    Fixed,
    Open,
}

impl Whole {
    /// A whole number, or a parameter in its place.
    fn whole(self, range: (i32, i32)) -> Schema {
        if self == Whole::Open { either(&[whole(range), part("parameter")]) } else { whole(range) }
    }

    /// The part of this name for these numbers.
    fn part(self, name: &str) -> Schema {
        if self == Whole::Open { part(&["template.", name].concat()) } else { part(name) }
    }
}

/// What a fixture and a template of fixtures hold.
fn fixture_fields(n: Whole) -> Vec<Property> {
    vec![
        need("id", id().note("As the file's name")),
        may("boxes", list(n.part("box"), 1, MAX_BOXES).note("The first one of a light is its diffuser")),
        may("pipes", list(n.part("pipe"), 1, MAX_PIPES)),
        may("mesh", id().note("One of `assets/meshes`, with its origin at the fixture's. The box around it stands for it in every rule and, with `solid`, blocks the body")),
        may("solid", flag().note("Whether it blocks the body")),
        may("light", n.part("emitter").note("Makes it a light, which needs `boxes`")),
    ]
}

fn fixture_template_shape() -> Schema {
    let mut all = fixture_fields(Whole::Open);
    all.insert(1, may("extends", id().note("Another fixture template. The nearest value of each field wins, as a unit")));
    all.insert(2, need("parameters", map_of(names(["integer"])).note("Those that its own fields use, with their type. {} for none. A variant gives these and the ones of each template it extends")));
    document(all).some_of_fields(&["boxes", "pipes", "mesh", "extends"])
}

/// What fixtures are made of.
fn fixture_parts(n: Whole) -> Vec<Part> {
    let open = n == Whole::Open;
    let named = |own: &'static str, open_name: &'static str| if open { open_name } else { own };
    let round: Vec<_> = MATERIALS.iter().filter(|m| m.1[0] == m.1[1]).map(|m| m.0).collect();
    let copies = || object(vec![need("count", n.whole(BOX_COPIES).note("In all")), need("offset", n.part("point").note("From each copy to the next"))]);
    let mut extent = vec![whole(LENGTH), only(quote("span")), object(vec![need("span", n.whole(SIGNED).note("Added to the space"))])];
    let mut bevel: Vec<_> = BEVELS.iter().map(only).collect();
    let mut rgb = part("colour");
    if open {
        extent.push(part("parameter"));
        bevel.push(part("parameter"));
        rgb = either(&[list(n.whole(BYTE), 3, 3), names(["key", "accent"])]).note("[red, green, blue], or a colour of the theme by its name");
    }
    vec![
        part_of(named("extent", "template.extent"), "Centimetres, or the space of the host, less or more a number",
            either(&extent).note("X: the clear width, on the ceiling only. Y: the stretch that a `fill` without `every` covers. Z: the clear height"), ""),
        part_of(named("box", "template.box"), named("A box of a fixture", "A box of a fixture template"), object(vec![
            need("at", n.part("point").note("The centre of its base")),
            need("size", list(n.part("extent"), 3, 3).note("X, Y and Z. X and Y are even")),
            need("material", names(MATERIALS.iter().map(|m| m.0)).note("`lamp` glows underneath, `strip` all round, `alarm` always red, and `none` is not drawn")),
            may("bevel", either(&bevel).or(0).note("Centimetres off its vertical edges")),
            may("solid", flag_without_default("Whether it blocks the body. The fixture's `solid` without it")),
            may("rest", flag().note("Leaves a contact shadow, in a baked room only")),
            may("tile", flag().note("Its texture tiles in world space instead of fitting each face")),
            may("hide", list(names(FACES), 0, usize::MAX).note("Faces nobody sees, left out")),
            may("repeat", copies()),
        ]), named(r#"{"at":[10,0,0],"size":[20,30,200],"material":"trim"}"#, r#"{"at":[10,0,"$z"],"size":[20,30,40],"material":"trim"}"#)),
        part_of(named("pipe", "template.pipe"), named("A round pipe along Y", "A round pipe of a fixture template, along Y"), object(vec![
            need("at", n.part("point").note("Its centre")),
            need("radius", n.whole(PIPE_RADIUS)),
            need("length", n.part("extent").note("Even")),
            need("material", names(round).note("The same all round")),
            may("caps", flag().note("Closes its ends")),
            may("repeat", copies()),
        ]), named(r#"{"at":[15,0,150],"radius":5,"length":200,"material":"pipe"}"#, r#"{"at":[15,0,"$z"],"radius":5,"length":200,"material":"pipe"}"#)),
        part_of(named("emitter", "template.emitter"), named("The light of a fixture", "The light of a fixture template"), object(vec![
            may("rgb", rgb),
            may("tint", part("tint").note("In place of `rgb`")),
            need("intensity", n.whole(INTENSITY).note("Percent of the standard panel")),
            need("radius", n.whole(LIGHT_RADIUS).note("How far it reaches")),
            may("at", n.part("point").or("[0,0,0]").note("In the fixture's frame")),
            may("shadows", flag().note("Whether it casts them")),
            may("breakable", flag().note("Whether a shot can break it")),
        ]).one_of_fields(&["rgb", "tint"]), r#"{"rgb":[180,210,255],"intensity":60,"radius":700}"#),
    ]
}

fn maps_shapes() -> Vec<Shape> {
    let all = |least, most, note: &str| list(id(), least, most).with("uniqueItems", true).note(note);
    let rooms = || need("rooms", list(part("room"), 0, MAX_ROOMS));
    let connections = || need("connections", list(part("connection"), 0, MAX_CONNECTORS));
    let objects = || may("objects", list(part("object"), 0, MAX_OBJECTS));
    let colour = |note: &str| wholes(BYTE, 3).note(note);
    vec![
        Shape {
            name: "catalog",
            path: "catalog",
            when: None,
            holds: None,
            about: "Every other file by its ID. A file that is not here is not read",
            schema: document(vec![
                need("default", id().note("One of `maps`")),
                need("maps", all(1, MAX_MAPS, "`<id>.json`. A map comes after the one it extends")),
                need("templates", all(0, MAX_TEMPLATES, "`rooms/<id>.json`")),
                may("assemblies", all(0, MAX_ASSEMBLIES, "`assemblies/<id>.json`")),
                may("fixtures", all(0, MAX_FIXTURES, "`fixtures/<id>.json`")),
                may("fixtureTemplates", all(0, MAX_FIXTURES, "`fixture-templates/<id>.json`")),
                may("themes", all(0, MAX_THEMES, "`themes/<id>.json`")),
            ]),
            example: r#"{"version":1,"default":"pair","maps":["pair","pair-cargo"],"templates":["cell"],"assemblies":["wing"],"fixtures":["strip","slats"],"fixtureTemplates":["vent"],"themes":["plain"]}"#,
        },
        Shape {
            name: "template",
            path: "rooms/*",
            when: None,
            holds: None,
            about: "A kind of room that maps place by its ID",
            schema: document(vec![
                need("id", id().note("As the file's name")),
                may("extends", id().note("Another template. The nearest value of each field wins, as a unit")),
                may("size", volume("X extent, Y extent and clear height, needed here or in one it extends")),
                may("ports", map_of(part("port")).note(&format!("Its doorways by name, at most {MAX_PORTS}. Those that no connection uses are sealed"))),
                may("platform", part("platform").note("An open deck without walls, ceiling and default lamp. Not with `shell`")),
                may("shell", part("shell").note("A vault in place of the box")),
                may("theme", theme_id("Of rooms without one of their own")),
                may("seed", seed()),
                may("probes", flag().or(true).note("Whether its rooms take bounce light of their own. One without must lie before the first with it")),
                may("baked", flag().note("Its room gets a contact map and directional probes. One room of a map: a vault without a turn, with `probes` false")),
            ]),
            example: r#"{"version":1,"id":"cell","size":[400,400,300],"ports":{"n":{"face":"+Y","width":200,"height":220},"s":{"face":"-Y","width":200,"height":220}}}"#,
        },
        Shape {
            name: "assembly",
            path: "assemblies/*",
            when: None,
            holds: None,
            about: "Rooms that maps place together. It cannot hold another assembly",
            schema: document(vec![need("id", id().note("As the file's name")), rooms(), connections(), objects()]),
            example: r#"{"version":1,"id":"wing","rooms":[{"id":"a","template":"cell","at":[0,0,0]},{"id":"b","template":"cell","at":[0,600,0]}],"connections":[["a.n","b.s",{"op":"corridor","width":200}]]}"#,
        },
        Shape {
            name: "fixture-variant",
            path: "fixtures/*",
            when: Some("template"),
            holds: None,
            about: "A fixture made from a fixture template. Themes place it as any other",
            schema: document(vec![
                need("id", id().note("As the file's name")),
                need("template", id().note("One of `fixture-templates`")),
                may("args", map_of(whole(SIGNED)).note("A whole number for each parameter of the template, and no other")),
                may("solid", flag_without_default("In place of the template's")),
                may("light", part("emitter").note("In place of the template's")),
            ]),
            example: r#"{"version":1,"id":"slats","template":"vent","args":{"z":145}}"#,
        },
        Shape {
            name: "fixture-template",
            path: "fixture-templates/*",
            when: None,
            holds: None,
            about: "What several fixtures share. Its whole numbers may be parameters, which each variant sets",
            schema: fixture_template_shape(),
            example: r#"{"version":1,"id":"vent","parameters":{"z":"integer"},"boxes":[{"at":[2,0,135],"size":[4,84,62],"material":"trim"},{"at":[6,0,"$z"],"size":[12,78,7],"material":"pipe","repeat":{"count":3,"offset":[0,0,17]}}]}"#,
        },
        Shape {
            name: "fixture",
            path: "fixtures/*",
            when: None,
            holds: None,
            about: "Boxes, round pipes and a sculpted mesh in a frame of their own, which themes place",
            schema: document(fixture_fields(Whole::Fixed)).some_of_fields(&["boxes", "pipes", "mesh"]),
            example: r#"{"version":1,"id":"strip","boxes":[{"at":[0,0,0],"size":[20,120,10],"material":"lamp"}],"light":{"rgb":[180,210,255],"intensity":60,"radius":700}}"#,
        },
        Shape {
            name: "theme",
            path: "themes/*",
            when: None,
            holds: None,
            about: "Lights and details for a room, corridor, stairs or ramp",
            schema: document(vec![
                need("id", id().note("As the file's name")),
                may("extends", theme_id("Another theme, whose items come first")),
                may("key", colour("A colour that lights use by this name, 0 to 255 each. The nearest along `extends` wins")),
                may("accent", colour("As `key`")),
                may("items", list(part("item"), 0, MAX_ITEMS).note("Needed, and not empty, without `extends`")),
            ]).some_of_fields(&["items", "extends"]),
            example: r#"{"version":1,"id":"plain","items":[{"op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,0,-10]}]}"#,
        },
        Shape {
            name: "extended-map",
            path: "*",
            when: Some("extends"),
            holds: None,
            about: "Another map with more objects and perhaps another start. It takes no other field",
            schema: document(vec![
                need("id", id().note("As the file's name")),
                need("extends", id().note("A map that the catalog lists before this one")),
                may("spawn", text().note("The room where the player starts, in place of the other map's")),
                may("spawnAt", point().note("The player's feet in the frame of `spawn`")),
                objects(),
            ]),
            example: r#"{"version":1,"id":"pair-cargo","extends":"pair","objects":[{"id":"crate","kind":"cargo","room":"a","at":[120,0,0],"size":[80,80,80]}]}"#,
        },
        Shape {
            name: "map",
            path: "*",
            when: None,
            holds: None,
            about: "A level: rooms and what connects them",
            schema: document(vec![
                need("id", id().note("As the file's name")),
                need("spawn", text().note("The room where the player starts")),
                need("exit", text().note("The room where the level ends")),
                rooms(),
                connections(),
                may("spawnAt", point().or("[0,0,0]").note("The player's feet in the frame of `spawn`")),
                may("assemblies", list(part("instance"), 0, usize::MAX)),
                objects(),
                may("routes", list(part("route"), 0, MAX_ROUTES)),
                may("theme", theme_id("Dresses the enclosed rooms, corridors, stairs and ramps that have none")),
                may("seed", seed().or(0)),
                may("loadout", list(id(), 0, usize::MAX).with("uniqueItems", true).note("Modes of `assets/weapons` in hand at the start. Those its catalog equips without it")),
                may("island", object(vec![need("seed", whole(ISLAND_SEED))]).note("Grows an island outside `exit`, behind an airlock")),
            ]),
            example: r#"{"version":1,"id":"pair","spawn":"a","exit":"b","rooms":[{"id":"a","template":"cell","at":[0,0,0],"theme":"plain"},{"id":"b","template":"cell","at":[0,600,0]}],"connections":[["a.n","b.s",{"op":"corridor","width":200}]]}"#,
        },
    ]
}

fn operators() -> Vec<Part> {
    let width = || need("width", whole(LENGTH).note("As both openings"));
    let railings = || may("railings", flag().note("Outside the clear width"));
    let theme = || may("theme", theme_id("Of its own, in place of the map's"));
    let deck = |default: i32| may("thickness", whole(DECK).or(default).note("Of the deck, which hangs below the floor"));
    vec![
        part_of("connection", "Joins two openings that face each other and line up. Both directions are walkable, except through a window", tuple(&[
            text().note("`room.port`, or `instance/room.port` in an assembly"), text().note("As the first"), part("operator"),
        ]), r#"["a.n","b.s",{"op":"corridor","width":200}]"#),
        part_of("operator", "What lies between two openings", either_part(&["operator.join", "operator.door", "operator.window", "operator.corridor", "operator.bridge", "operator.catwalk", "operator.stairs", "operator.ramp"]), ""),
        part_of("operator.join", "The rooms touch and share one doorway, of one height, `wall` and `lintel`", object(vec![op("join")]), r#"{"op":"join"}"#),
        part_of("operator.door", "A lift in a doorway that the rooms share. It is alone on its face, stands on the floor and takes no `door` object",
            object(vec![op("door"), need("kind", only(quote("lift")).note("A door that breaks is an object"))]), r#"{"op":"door","kind":"lift"}"#),
        part_of("operator.window", "A pane of bulletproof glass in an opening that the rooms share. Light passes. A room that only windows join is for looking into: it holds no pickups, weapons or enemies", object(vec![op("window")]), r#"{"op":"window"}"#),
        part_of("operator.corridor", "Closed and level. Its length is the gap", object(vec![op("corridor"), width(), theme()]), r#"{"op":"corridor","width":200}"#),
        part_of("operator.bridge", "An open deck. It takes no theme", object(vec![op("bridge"), width(), railings(), deck(WALL)]), r#"{"op":"bridge","width":200,"railings":true}"#),
        part_of("operator.catwalk", "A narrow bridge with railings", object(vec![op("catwalk"), need("width", whole((1, CATWALK_WIDTH)).note("As both openings")), deck(CATWALK_DECK)]), r#"{"op":"catwalk","width":200}"#),
        part_of("operator.stairs", "Climbs from the first opening to the second", object(vec![
            op("stairs"), width(),
            need("steps", whole(STEPS).note("Times `stepHeight` it is the rise, and times `stepDepth` the gap")),
            need("stepHeight", whole((LENGTH.0, STEP_LIMIT)).note("At most `stepDepth`")),
            need("stepDepth", whole(LENGTH)), railings(), theme(),
        ]), r#"{"op":"stairs","width":200,"steps":10,"stepHeight":20,"stepDepth":30}"#),
        part_of("operator.ramp", "A slope of less than one to one", object(vec![
            op("ramp"), width(), need("length", whole(LENGTH).note("The gap")),
            need("rise", whole(SIGNED).with("not", r#"{"const":0}"#).note("From the first opening to the second. Negative goes down")), railings(), theme(),
        ]), r#"{"op":"ramp","width":200,"length":400,"rise":100}"#),
    ]
}

fn map_objects() -> Vec<Part> {
    let object_of = |name: &str, mut own: Vec<Property>| {
        let mut all = vec![need("id", id().note("Unlike that of any other object of the map")), kind(name)];
        all.append(&mut own);
        all
    };
    let in_room = |note: &str| vec![need("room", text().note("`room`, or `instance/room` in an assembly")), need("at", point().note(note))];
    let base = "The centre of its base in the room's frame";
    let armor = |default: u8| whole(ARMOR).or(default).note("The piercing a hit needs to do damage");
    let mut enemy = object_of("enemy", vec![need("enemy", id().note("One of `assets/enemies`"))]);
    enemy.extend(in_room("The centre of its base in the room's frame. It faces south there"));
    enemy.push(may("route", list(text(), 0, usize::MAX).note("Rooms that one with legs walks through before it returns to its own, each connected to the one before")));
    let mut cargo = object_of("cargo", in_room(base));
    cargo.extend([
        may("size", point().note("X, Y and Z extents, more than 0")),
        may("mesh", id().note("One of `assets/meshes` in place of `size`, `bevel` and the material. The box around it blocks, and `at` is the centre of that box's base")),
        may("breakable", flag()),
        may("hp", whole(HP).or(entity::CARGO.hp).note("Hit points of breakable cargo")),
        may("armor", armor(entity::CARGO.armor)),
        may("bevel", whole_of(&CARGO_BEVELS).or(0).note("Centimetres off its vertical edges")),
    ]);
    let mut weapon = object_of("weapon", vec![need("weapon", id().note("A mode of `assets/weapons`"))]);
    weapon.extend(in_room(base));
    vec![
        part_of("object", "A thing in a room or a doorway", either_part(&["object.door", "object.boost", "object.health", "object.enemy", "object.cargo", "object.weapon"]), ""),
        part_of("object.door", "A door that breaks, in a connected opening", object(object_of("door", vec![
            need("port", text().note("`room.port`, or `instance/room.port` in an assembly")),
            may("hp", whole(DOOR_HP).or(entity::DOOR.hp).note("Hit points")),
            may("armor", armor(entity::DOOR.armor)),
            may("reinforced", flag().note(&format!("Armor {} in place of `armor`", entity::REINFORCED))),
        ])).not_together(&["armor", "reinforced"]), r#"{"id":"gate","kind":"door","port":"a.n","hp":100}"#),
        part_of("object.boost", "A speed boost to pick up", object(object_of("boost", in_room(base))), r#"{"id":"boost","kind":"boost","room":"a","at":[0,0,0]}"#),
        part_of("object.health", "Health to pick up", object(object_of("health", in_room(base))), r#"{"id":"health","kind":"health","room":"a","at":[0,0,0]}"#),
        part_of("object.enemy", "An enemy", object(enemy), r#"{"id":"guard","kind":"enemy","enemy":"crawler","room":"b","at":[0,50,0]}"#),
        part_of("object.cargo", "A crate. What stands on a breakable one must be breakable too and fit on its top. `hp` and `armor` need `breakable`", object(cargo).one_of_fields(&["size", "mesh"]).not_together(&["mesh", "bevel"]),
            r#"{"id":"crate","kind":"cargo","room":"a","at":[120,0,0],"size":[80,80,80],"breakable":true}"#),
        part_of("object.weapon", "A weapon to pick up", object(weapon), r#"{"id":"launcher","kind":"weapon","weapon":"launcher","room":"a","at":[0,0,0]}"#),
    ]
}

fn theme_items() -> Vec<Part> {
    let nested = || need("item", part("nested"));
    let name = || may("name", id().note("As that of a `light`"));
    vec![
        part_of("item", "One detail of a theme, or copies of one", either_part(&["item.light", "item.prefab", "item.repeat", "item.scatter", "item.fill", "item.none"]), ""),
        part_of("nested", "What a `repeat` or `scatter` copies. It takes no `name`",
            either_part(&["item.light", "item.prefab", "item.repeat", "item.scatter"]).without(&["name"]), ""),
        part_of("item.light", "A light at a point of the host. A room with one loses its default lamp", placed(true, false), r#"{"op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,0,-10]}"#),
        part_of("item.prefab", "Any other fixture at a point of the host", placed(false, false), r#"{"op":"prefab","id":"rib","anchor":[-1,0,-1],"at":[0,0,0]}"#),
        part_of("item.repeat", "Copies in a row", object(vec![op("repeat"), name(), need("count", whole(COUNT)), need("offset", point().note("From each copy to the next")), nested()]),
            r#"{"op":"repeat","count":2,"offset":[0,150,0],"item":{"op":"prefab","id":"rib","anchor":[-1,0,-1],"at":[0,-75,0]}}"#),
        part_of("item.scatter", "Copies at places that the room's seed draws, again where one does not fit", object(vec![
            op("scatter"), name(), need("count", whole(COUNT)),
            need("spread", list(whole((0, MAX_COORD)).every(SPREAD_STEP), 3, 3).note("The most that a copy moves either way on X, Y and Z")), nested(),
        ]), r#"{"op":"scatter","count":2,"spread":[0,80,0],"item":{"op":"prefab","id":"rib","anchor":[-1,0,-1],"at":[0,0,0]}}"#),
        part_of("item.fill", "Copies along walls or the ceiling, as many as the size of the host takes. With neither `every` nor `between`, one over each stretch free of doorways", object(vec![
            op("fill"), name(),
            need("along", names(Along::NAMES.iter().map(|a| a.0)).note("`sides` run along Y, `ends` along X, and `walls` are both. A corridor has no ends")),
            may("every", whole(LENGTH).note("From one copy to the next")),
            may("between", id().note("A fixture that an earlier fill placed on the surface: one copy in each gap between those")),
            may("skip", only(quote("blocked")).note("Drops a copy that does not fit, which is an error without it")),
            need("item", either_part(&["filled.light", "filled.prefab"])),
        ]).not_together(&["every", "between"]), r#"{"op":"fill","along":"sides","every":150,"skip":"blocked","item":{"op":"prefab","id":"rib"}}"#),
        part_of("item.none", "Removes the item of that name from the theme it extends", object(vec![op("none"), need("name", id())]), r#"{"op":"none","name":"lamp"}"#),
        part_of("filled.light", "A light that a `fill` copies", placed(true, true), r#"{"op":"light","fixture":"strip","at":[10,0,200]}"#),
        part_of("filled.prefab", "Any other fixture that a `fill` copies", placed(false, true), r#"{"op":"prefab","id":"rib"}"#),
    ]
}

/// One of a few whole numbers.
fn whole_of(all: &[i32]) -> Schema {
    either(&all.iter().map(only).collect::<Vec<_>>())
}

pub(super) fn maps() -> Description {
    let mut parts = vec![
        part_of("point", "[X, Y, Z] in centimetres", wholes(SIGNED, 3), ""),
        part_of("port", "A doorway or a window", object(vec![
            need("face", names(["+X", "+Y", "-X", "-Y"]).note("+Y is north. Port faces turn with the room")),
            need("width", whole(LENGTH)),
            need("height", whole((LENGTH.0, MAX_COORD)).note("At least 180, but any for a window with its `sill` over 30")),
            may("offset", whole(SIGNED).or(0).note("Of its centre along the face, to its counterclockwise side")),
            may("sill", whole(HEIGHT).or(0).note("Above the room's floor")),
            may("wall", layers(&graph::WALLS).or(quote(graph::WALLS[0].0)).note("Around the connected doorway: panels, dark steel or concrete")),
            may("lintel", layers(&graph::WALLS).note("Above the opening. As `wall` without it")),
        ]), r#"{"face":"+Y","width":200,"height":220}"#),
        part_of("platform", "An open deck. Its ports take no `sill`, `wall` or `lintel`", object(vec![
            may("thickness", whole(DECK).or(WALL).note("It hangs below the floor")),
            may("railings", flag().note("Outside the clear area, broken only by connected openings")),
        ]), r#"{"thickness":20,"railings":true}"#),
        part_of("shell", "A vault along the room's Y. Only its two ends can have connected ports", object(vec![
            need("profile", only(quote("vault"))),
            need("spring", whole(LENGTH).note("Height where the arch starts, over the sloped walls and below the clear height")),
            need("flare", whole(HEIGHT).note("How far the lower walls slope out on each side")),
            may("strip", flag().note("Light strips above the slopes and along the crown")),
            may("ribs", object(vec![
                need("first", whole(SIGNED).note("Centre of the first along Y")),
                need("count", whole(COUNT)),
                may("every", whole(LENGTH).or(1).note("From one to the next: needed for more than one, and no less than `width`")),
                need("width", whole(LENGTH).every(2).note("Along Y")),
                need("depth", whole(LENGTH).note("At most `flare`")),
            ]).note("Steel bands")),
        ]), r#"{"profile":"vault","spring":230,"flare":40,"ribs":{"first":-100,"count":2,"every":200,"width":20,"depth":20}}"#),
        part_of("room", "A template at a place", object(vec![
            need("id", id()),
            need("template", id()),
            need("at", point().note("Its floor's centre")),
            may("turn", turn()),
            may("size", volume("In place of the template's")),
            may("seed", seed()),
            may("theme", theme_id("In place of the template's")),
            may("secret", flag().note("An optional detour: every other room and route works without it")),
        ]), r#"{"id":"a","template":"cell","at":[0,0,0]}"#),
        part_of("instance", "An assembly at a place. Its rooms become `instance/room`", object(vec![
            need("id", id()),
            need("assembly", id()),
            need("at", point()),
            may("turn", turn()),
            may("repeat", object(vec![
                need("count", whole(ASSEMBLY_COPIES).note("Copies `id-0`, `id-1` and on. With them a map still has at most the rooms it may")),
                need("offset", point().note("From each copy to the next. It turns with the instance")),
                may("link", tuple(&[text().note("`room.port` of a copy"), text().note("`room.port` of the next one"), part("operator")])),
            ])),
        ]), r#"{"id":"seg","assembly":"wing","at":[0,0,0],"repeat":{"count":2,"offset":[0,1200,0],"link":["b.n","a.s",{"op":"corridor","width":200}]}}"#),
        part_of("route", "Ways between two rooms that must each work with the others closed", object(vec![
            need("id", id()),
            need("branches", list(list(text(), 0, usize::MAX), 0, usize::MAX).note("The rooms each passes in order. They share only the first and the last")),
        ]), r#"{"id":"loop","branches":[["a","b"],["a","c","d","b"]]}"#),
    ];
    parts.extend(operators());
    parts.extend(map_objects());
    parts.extend(theme_items());
    parts.extend(fixture_parts(Whole::Fixed));
    parts.push(part_of("template.point", "[X, Y, Z] in centimetres", list(Whole::Open.whole(SIGNED), 3, 3), ""));
    parts.extend(fixture_parts(Whole::Open));
    parts.extend([
        part_of("parameter", "A `$` and the name of a parameter of the template. It stands for the whole number that each variant gives in `args`. No other calculation is possible",
            text().with("pattern", quote("^\\$[a-z][a-z0-9_-]{0,31}$")), ""),
        part_of("colour", "[red, green, blue], or a colour of the theme by its name", either(&[wholes(BYTE, 3), names(["key", "accent"])]), "[180,210,255]"),
        part_of("tint", "Linear [red, green, blue]", list(number(0., 1.).every(f64::from(TINT_STEP) / 1e5), 3, 3), "[0.5,0.25,1]"),
    ]);
    Description {
        about: "Rooms, what connects them, objects and decoration. Whole centimetres: X east, Y north and Z up. A room's `size` is its X extent, Y extent and clear height, and `turn` counts quarter turns counterclockwise.",
        rules: vec![
            "The catalog lists every other file. References name IDs in it, and a file's name is its `id`.".into(),
            format!("Openings that connect face each other, line up and are as wide as the connection. Rooms and connections that do not meet keep {WALL} cm between them."),
            format!("Every room is at least {BODY} cm high. The player, {BODY} cm tall with steps of {STEP_LIMIT} cm, must be able to walk to every room and back. A door or crate on the way needs a weapon in hand that pierces it."),
            format!("Objects stay inside their room. A boost or health needs {} × {} × {} cm clear of other objects and of the {KEEP} cm in front of each doorway. An enemy needs its size.", PICKUP_SPACE[0], PICKUP_SPACE[1], PICKUP_SPACE[2]),
            format!("Details of a theme stay inside the host, out of the {KEEP} cm in front of each doorway, and overlap no object or earlier detail. A solid box is within {BAND} cm of a wall or {HEADROOM} cm above the floor."),
            format!("The meshes in a room or connection, cargo included, have at most {MESH_VERTICES} vertices."),
            format!("`repeat` and `scatter` nest up to {MAX_DEPTH} deep, `fill` and `none` stand directly in `items`, and a theme expands to at most {MAX_DETAILS} details in a host."),
            "The game's own map needs more, such as one lift and one door: assets/maps/README.md lists it.".into(),
        ],
        shapes: maps_shapes(),
        parts,
    }
}

#[cfg(test)]
#[path = "tests/recipe_schema.rs"]
mod tests;
