// What each build of tools/geometry-size.mjs changes in a copy of the sources (#394): a list
// of [file, old text, new text], each found once.
import {applyEdits} from './module-fixtures.mjs';

const WEAPON = 'src/applications/game/weapon_rows.rs', ENEMY = 'src/applications/game/enemy.rs';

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
  [WEAPON, 'fn add(', `/// A box between two rings, as the first 36 of OUT: its walls and both caps, wound as the low ring.
pub(super) unsafe fn hull(a: &[[f32; 3]; 64], b: &[[f32; 3]; 64]) -> &'static [[f32; 7]] {
    COUNT = 0;
    bridge(0., a, 0, b, 4, 4, HARD);
    fan(0., a, 0, 4);
    fan(0., b, 4, 4);
    core::slice::from_raw_parts((&raw const OUT).cast(), 36)
}

fn add(`],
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

// By name: the changes. `shared` ones also build the previews' generator.
// What is not `equal` draws less than the game: it only shows the most that sharing can save.
export const BUILDS = {
  'main': {edits: []},
  'shared box, inlined': {edits: inlined, shared: true},
  'shared box, one copy': {edits: called, shared: true},
  'shared walls': {edits: walls, shared: true},
  'shared triangle writer': {edits: writer, shared: true},
  'no hulls at all': {edits: [[ENEMY, HULL, '        let _ = (v, mat, side);\n        self.core.mesh.nv += 36;\n']], equal: false},
};

// The files that a build changes, by path. `read` gives the text of one as it is.
export const edited = (name, read) => applyEdits(name, BUILDS[name].edits, read);
