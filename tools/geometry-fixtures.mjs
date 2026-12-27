// What each build of tools/geometry-size.mjs changes in a copy of the sources (#394): a list
// of [file, old text, new text], each found once.
import {readFileSync} from 'node:fs';
import {applyEdits} from './module-fixtures.mjs';

const WEAPON = 'src/applications/game/wrc1.rs', OUTPUT = 'src/applications/game/weapon_mesh.rs', ENEMY = 'src/applications/game/enemy.rs';
const COMPILER = 'tools/compile-weapons.mjs', ROOMS = 'rooms.rs';
const bench = (file) => readFileSync(new URL('../bench/geometry/' + file, import.meta.url), 'utf8');

// ------------------------------------------------------------ weapon rows as data

// WRC1 with every row written out, in place of MIRROR and REPEAT, and no code for those.
const writtenOut = [
  [COMPILER, 'source = catalog(), compact = true', 'source = catalog(), compact = false'],
  [WEAPON, 'const MIRROR: u8 = 7;\nconst REPEAT: u8 = 8;\n', ''],
  [WEAPON, 'const MAX_REPEAT: u8 = 32;\n', ''],
  [WEAPON, '    // -1 in the second copy of a MIRROR body: negate authored z.\n    sign: f32,\n    offset: [f32; 3],\n', ''],
  [WEAPON, '        sign: 1.,\n        offset: [0.; 3],\n', ''],
  [WEAPON, `fn transform_point(mut p: [f32; 3], ctx: Ctx) -> [f32; 3] {
    for i in 0..3 {
        p[i] += ctx.offset[i];
    }
    p
}
`, ''],
  [WEAPON, 'axis: u8, walls: u8, ctx: Ctx) {', 'axis: u8, walls: u8) {'],
  [WEAPON, `        transform_point(
            if axis == 2 {
                [x, y, h]
            } else if axis == 1 {
                [x, h, y]
            } else {
                [h, x, y]
            },
            ctx,
        )
`, `        if axis == 2 {
            [x, y, h]
        } else if axis == 1 {
            [x, h, y]
        } else {
            [h, x, y]
        }
`],
  [WEAPON, 'keys: [[f32; 3]; 4], ctx: Ctx) {', 'keys: [[f32; 3]; 4]) {'],
  [WEAPON, 'transform_point([p[0], p[1] + points[i][1], p[2] + points[i][0]], ctx)', '[p[0], p[1] + points[i][1], p[2] + points[i][0]]'],
  [WEAPON, '                    n = r.raw() as usize;\n                    z = r.q() * ctx.sign;', '                    n = r.raw() as usize;\n                    z = r.q();'],
  [WEAPON, '                    let y = r.q();\n                    z = r.q() * ctx.sign;', '                    let y = r.q();\n                    z = r.q();'],
  [WEAPON, '                    c[2] *= ctx.sign;\n', ''],
  [WEAPON, '                    p[2] *= ctx.sign;\n', ''],
  [WEAPON, 'd, e, axis, walls, ctx);', 'd, e, axis, walls);'],
  [WEAPON, 'ctx.group as f32 * 10., rad, keys, ctx);', 'ctx.group as f32 * 10., rad, keys);'],
  [WEAPON, `            MIRROR | REPEAT | PART => {
                // MIRROR walks its body again with authored z negated.
                let arg = if op == MIRROR { 2 } else { r.raw() };
                let mut child = ctx;
                let mut step = [0.; 3];
                let mut copies = 1;
                match op {
                    MIRROR => copies = 2,
                    REPEAT => {
                        check((1..=MAX_REPEAT).contains(&arg))?;
                        copies = arg;
                        for x in &mut step {
                            *x = r.q();
                        }
                        step[2] *= ctx.sign;
                    }
                    _ => check((arg as usize) < SLOTS)?,
                }
`, `            PART => {
                let arg = r.raw();
                check((arg as usize) < SLOTS)?;
`],
  [WEAPON, 'if drawing(pass) && op == PART && BASE == 0 {', 'if drawing(pass) && BASE == 0 {'],
  [WEAPON, `                for i in 0..copies {
                    for j in 0..3 {
                        child.offset[j] = ctx.offset[j] + step[j] * i as f32;
                    }
                    if op == MIRROR && i == 1 {
                        child.sign = -ctx.sign;
                    }
                    walk(bytes, r.at, next, depth + 1, child, pass)?;
                }
                if drawing(pass) && op == PART {`, `                walk(bytes, r.at, next, depth + 1, ctx, pass)?;
                if drawing(pass) {`],
];

// Step 3 of ADR-0098: rows without blocks around them, each with its own mirror image and copies.
// enemies: whether the same loop draws the enemies' rows, which the host then writes for it.
const flat = (enemies) => [
  [COMPILER, "import {compile, MAX_VERTICES} from './wrc1.mjs';", `import {splitrail} from '../src/applications/game/splitrail.js';
import {packRows} from './flat-rows.mjs';
import {MAX_VERTICES, ring} from './wrc1.mjs';`],
  [COMPILER, 'const {bytes, report, ranges} = compile({modes, compact});', 'const {bytes, report, ranges} = packRows(splitrail(ring), modes);'],
  [COMPILER, "const OMIT: &[(usize,usize,usize)] = &[${omitted.join(',')}];\n", `const OMIT: &[(usize,usize,usize)] = &[\${omitted.join(',')}];
const ENEMIES: bool = ${enemies};
`],
  [OUTPUT, 'const RECIPE: &[u8]', '#[path = "rows.rs"]\npub(super) mod rows;\nconst RECIPE: &[u8]'],
  [OUTPUT, 'unsafe { generate(RECIPE, slot) }', 'if slot < SLOTS { unsafe { rows::build(RECIPE, slot, &raw mut crate::STATE) } } else { 0 }'],
  [OUTPUT, '    generate_with_omit(bytes, slot, omit)\n', '    let _ = omit;\n    rows::build(bytes, slot, &raw mut crate::STATE)\n'],
  [WEAPON, '    fn q(&mut self) -> f32 {\n', '    fn q(&mut self) -> f32 {\n        self.int() as f32 * 0.00001\n    }\n    fn int(&mut self) -> i32 {\n'],
  [WEAPON, 'return (n * scale) as f32 * 0.00001;', 'return n * scale;'],
  [WEAPON, 'return n as f32 * 0.00001;', 'return n;'],
  [WEAPON, '        self.bad = true;\n        0.\n', '        self.bad = true;\n        0\n'],
  [ENEMY, '    /// A block between two level rectangles (`mesh::corner`).', `    /// One of an enemy's shapes, or its mirror image.
    pub(super) fn shape(&mut self, op: u8, mat: i8, ints: &[i32; 24], side: i32) {
        let v: [i32; 10] = core::array::from_fn(|i| ints[i]);
        let [x0, x1, y0, y1, z0, .., z1] = v;
        let (x0, x1) = if side > 0 { (x0, x1) } else { (-x1, -x0) };
        match op as i8 {
            HULL => self.hull(v, mat, side),
            DRUM => structure::Sink::pipe(&mut self.core, [x0, y0, z0], [x1, y1, z1], true, mat, 2),
            _ => {
                let m = |half: i32| half as f32 / 200.;
                let mat = mat as i32;
                self.core.cuboid(m(x0), m(z0), m(-y1), m(x1), m(z1), m(-y0), mat, mat, mat, 0);
            }
        }
    }

    /// Turn the vertices from \`first\` on by \`angle\` around the part's axis.
    pub(super) fn around(&mut self, first: usize, angle: f32) {
        let (s, c) = (sn(angle), cs(angle));
        for v in &mut self.core.mesh.verts[first..self.core.mesh.nv] {
            for k in [1, 4] {
                (v[k], v[k + 1]) = (v[k] * c - v[k + 1] * s, v[k] * s + v[k + 1] * c);
            }
        }
    }

    /// A block between two level rectangles (\`mesh::corner\`).`],
  ...enemies ? [
    [ENEMY, `        for m in &MODELS {
            self.shapes(m.shapes, &MESHES);
`, `        for rows in MODEL_ROWS {
            // SAFETY: single-threaded, and it uses no other part of the state.
            unsafe { weapon_mesh::rows::build(rows, 9, self) };
`],
    [ROOMS, '    let mut tracked = 0;\n', `    let mut tracked = 0;
    let model_count = models.len();
    let model_rows = models.iter().map(|look| {
        let rows = look.shapes.iter().flat_map(|[op, material, lengths @ ..]| {
            let used = if op % entity::TWIN == entity::HULL || lengths[9] != 0 { 10 } else { 9 };
            let head = op / entity::COPY * 16 + if op & entity::TWIN != 0 { 8 } else { 0 } + op % entity::TWIN + 5;
            [head as u8, *material as u8, used as u8].into_iter().chain(lengths[..used].iter().map(|&n| n as u8))
        });
        format!("&{:?}", rows.collect::<Vec<_>>())
    }).collect::<Vec<_>>().join(", ");
`],
    [ROOMS, 'shapes: &{shapes:?}, parts:', 'shapes: &[], parts:'],
    [ROOMS, '        pub(super) const MODELS: [Model; {}] = [{}];\n', '        pub(super) const MODELS: [Model; {}] = [{}];\n        pub(super) const MODEL_ROWS: [&[u8]; {model_count}] = [{model_rows}];\n'],
  ] : [],
];
const flatFiles = {'tools/flat-rows.mjs': () => bench('rows.mjs'), 'src/applications/game/rows.rs': () => bench('rows.rs')};

// ------------------------------------------------------------ shared geometry

const HULL = `        for f in mesh::SIDES {
            // A twin is a mirror image, so its corners run backwards.
            let f = if side > 0 { f } else { [f[3], f[2], f[1], f[0]] };
            structure::Sink::quad(&mut self.core, f.map(|i| {
                let [x, y, z] = mesh::corner(&v, i);
                [side * x, y, z]
            }), mat);
        }
`;
const quad = `            // A twin is a mirror image, so its corners run backwards.
            let f = if side > 0 { f } else { [f[3], f[2], f[1], f[0]] };
            structure::Sink::quad(&mut self.core, f.map(|i| {
                let [x, y, z] = mesh::corner(&v, i);
                [side * x, y, z]
            }), mat);
`;
const BRIDGE = `    for i in 0..n {
        let j = (i + 1) % n;
        let r = if role == CUT { if i & 1 == 0 { CHAMFER } else { HARD } } else { role };
        tri(m, r, [(a[i], pa + i), (a[j], pa + j), (b[j], pb + j)]);
        tri(m, r, [(a[i], pa + i), (b[j], pb + j), (b[i], pb + i)]);
    }
`;
// The shared code goes here and not to src/modules/level/mesh.rs, which the build script compiles too.
const AFTER = '/// Its heading at its post.\n';

// The six faces of a box, from its corners' numbers: the hull's all, and of a weapon's box
// the walls, the chamfers around its caps and the caps. Other weapon prisms keep their rings.
const box = (signature, call) => [
  [ENEMY, AFTER, `/// The faces of a box by the numbers of their corners.
${signature}
    for (i, face) in mesh::SIDES.into_iter().enumerate() {
        emit(i, face);
    }
}

${AFTER}`],
  [ENEMY, HULL, `        box_faces(${call}|_, f| {
${quad}        });
`],
  [WEAPON, BRIDGE, `    if n == 4 {
        crate::enemy::box_faces(${call}|side, f| if side > 1 {
            let [p, q, r, s] = f.map(|i| if i < 4 { (a[i], pa + i) } else { (b[i - 4], pb + i - 4) });
            tri(m, role, [p, q, r]);
            tri(m, role, [p, r, s]);
        });
        return;
    }
${BRIDGE}`],
  [WEAPON, '    for i in 2..n {\n', `    if n == 4 {
        crate::enemy::box_faces(${call}|side, f| if side == 1 {
            let [a, b, c, d] = f.map(|i| (cap[i - 4], p + i - 4));
            tri(m, HARD, [a, b, c]);
            tri(m, HARD, [a, c, d]);
        });
        return;
    }
    for i in 2..n {
`],
];

// The walls between two rings of any number of corners, which every weapon prism has.
const walls = [
  [ENEMY, AFTER, `/// The faces between two rings of \`n\` corners by the numbers of those.
#[inline(always)]
pub fn walls(n: usize, mut emit: impl FnMut(usize, [usize; 4])) {
    for i in 0..n {
        let j = (i + 1) % n;
        emit(i, [i, j, n + j, n + i]);
    }
}

${AFTER}`],
  [ENEMY, HULL, `        let mut face = |f: [usize; 4]| {
${quad}        };
        face(mesh::SIDES[0]);
        face(mesh::SIDES[1]);
        walls(4, |_, f| face(f));
`],
  [WEAPON, BRIDGE, `    crate::enemy::walls(n, |i, f| {
        let r = if role == CUT { if i & 1 == 0 { CHAMFER } else { HARD } } else { role };
        let [p, q, s, t] = f.map(|i| if i < n { (a[i], pa + i) } else { (b[i - n], pb + i - n) });
        tri(m, r, [p, q, s]);
        tri(m, r, [p, s, t]);
    });
`],
];

// The weapons' own code draws the hull into their list, and the enemy's writer reads it there.
const writer = [
  [WEAPON, 'fn transform_point(', `/// A box between two rings, as the first 36 of OUT: its walls and both caps, wound as the low ring.
pub(super) unsafe fn hull(a: &[[f32; 3]; 64], b: &[[f32; 3]; 64]) -> &'static [[f32; 7]] {
    COUNT = 0;
    bridge(0., a, 0, b, 4, 4, HARD);
    fan(0., a, 0, 4);
    fan(0., b, 4, 4);
    core::slice::from_raw_parts((&raw const OUT).cast(), 36)
}

fn transform_point(`],
  [ENEMY, HULL, `        let mut rings = [[[0.; 3]; 64]; 2];
        for i in 0..8 {
            let [x, y, z] = mesh::corner(&v, i);
            rings[i / 4][i % 4] = [side * x, y, z].map(|cm| cm as f32);
        }
        // SAFETY: single-threaded, and the weapons are drawn afresh before they are read.
        for (i, q) in unsafe { weapon_mesh::hull(&rings[0], &rings[1]) }.chunks(6).enumerate() {
            let [a, b, c, d] = [0, 1, 2, 5].map(|k| [q[k][0], q[k][1], q[k][2]]);
            let f = if i == 4 { [a, d, c, b] } else { [a, b, c, d] };
            // A twin is a mirror image, so its corners run backwards.
            self.core.mesh.face(if side > 0 { f } else { [f[3], f[2], f[1], f[0]] }, mat);
        }
`],
  [ENEMY, 'use walker::Walk;\n', 'use walker::Walk;\nuse shapes::Shapes;\n'],
];

const inlined = box('#[inline(always)]\npub fn box_faces(mut emit: impl FnMut(usize, [usize; 4])) {', '');
const called = box('#[inline(never)]\npub fn box_faces(emit: &mut dyn FnMut(usize, [usize; 4])) {', '&mut ');

// By name: the changes, and files to add. `shared` ones also build the previews' generator.
// What is not `equal` draws less than the game: it only shows the most that sharing can save.
export const BUILDS = {
  'main': {edits: []},
  'rows written out': {edits: writtenOut},
  'flat rows': {edits: flat(false), files: flatFiles},
  'flat rows, enemies too': {edits: flat(true), files: flatFiles, shared: true},
  'shared box, inlined': {edits: inlined, shared: true},
  'shared box, one copy': {edits: called, shared: true},
  'shared walls': {edits: walls, shared: true},
  'shared triangle writer': {edits: writer, shared: true},
  'no hulls at all': {edits: [[ENEMY, HULL, '        let _ = (v, mat, side);\n        self.core.mesh.nv += 36;\n']], equal: false},
};

// The files that a build changes or adds, by path. `read` gives the text of one as it is.
export function edited(name, read) {
  const {edits, files = {}} = BUILDS[name];
  return {...applyEdits(name, edits, read), ...Object.fromEntries(Object.entries(files).map(([file, make]) => [file, make()]))};
}
