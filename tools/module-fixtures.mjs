// What each paired build of tools/module-size.mjs changes in a copy of the sources (#380): a
// list of [file, old text, new text], each found once, and the module folders that go away.
import {compileCues} from '../src/modules/audio/cues.js';
import {shippedMaterial} from './compile-materials.mjs';

const BUILD = 'tools/build.mjs';
const page = (name) => `src/applications/${name}/page.js`, rust = 'src/applications/walkable/page.rs';
const frag = 'src/applications/walkable/walkable.frag', SCRIPT = page('walkable'), CORE = page('core');
const modules = (from, to) => [BUILD, `modules: [${from.map(name => `'${name}'`).join(', ')}], folder:`, `modules: [${to.map(name => `'${name}'`).join(', ')}], folder:`];
const include = (path, name) => `#[path = "../../${path}.rs"]\nmod ${name};\n`;
const drop = (file, ...texts) => texts.map((text) => [file, text, '']);

const WALK = ['movement', 'environment', 'lighting', 'input'], LEVEL = ['level', 'shadows', 'post', 'input'];

// ------------------------------------------------------------ the walkable page

// The page does not listen: the player stands where they start.
const stand = [
  ...drop(SCRIPT, "import {createWalk, walkOnly} from '../../modules/input/walk.js';\n", '  const walk = createWalk(c, e, KEYS);\n', '    if (walk.paused) return;\n',
    '// Each key\'s bit of e.walk: right, left, forward and back.\nconst KEYS = {KeyD: 0, ArrowRight: 0, KeyA: 1, ArrowLeft: 1, KeyW: 2, ArrowUp: 2, KeyS: 3, ArrowDown: 3};\n'),
  [SCRIPT, 'walkOnly(c, walk)', "''"],
];
// Nothing moves: the camera is put on the floor under the start, which collision finds.
const still = [
  ...drop(rust, include('modules/movement/clock', 'clock'), include('modules/movement/movement', 'movement'), 'use clock::{Clock, DT};\n', 'use movement::{Player, WALK};\n',
    '    clock: Clock,\n    // What the player holds: movement bits and the stick, right and forward.\n    keys: u32,\n    stick: [f32; 2],\n    // The feet one tick ago. Frames draw between them and the present.\n    before: Vec3,\n',
    '    clock: Clock::NEW,\n    keys: 0,\n    stick: [0.; 2],\n    before: [0.; 3],\n', '    s.clock = Clock::NEW;\n    s.player.pos = SPAWN;\n    s.before = SPAWN;\n'),
  [rust, '    player: Player,\n', '    pos: Vec3,\n'],
  [rust, '    player: Player { pos: [0.; 3], vz: 0., airborne: false, yaw: 0., pitch: 0. },\n', '    pos: [0.; 3],\n'],
  [rust, `fn advance_to(at: f64) -> &'static mut Room {
    let s = room();
    s.clock.pass(at);
    while s.clock.due() {
        s.before = s.player.pos;
        let d = s.player.stride(s.keys, s.stick, WALK);
        s.player.walk(&s.solids[..s.nsolid], &s.supports[..s.nsupport], d, DT);
    }
    s
}
`, "fn advance_to(_: f64) -> &'static mut Room {\n    room()\n}\n"],
  [rust, '        structure::expand(p, s);\n    }\n', `        structure::expand(p, s);
    }
    s.pos = SPAWN;
    s.pos[2] = collision::probe(&s.solids[..s.nsolid], &s.supports[..s.nsupport], SPAWN, SPAWN[2]).0;
`],
  ...drop(rust, `/// Turn by a look delta in radians, received at \`at\`.
#[unsafe(no_mangle)]
pub extern "C" fn look(dyaw: f32, dpitch: f32, at: f64) {
    advance_to(at).player.turn(dyaw, dpitch);
}
`, `#[unsafe(no_mangle)]
pub extern "C" fn walk(keys: u32, x: f32, y: f32, at: f64) {
    let s = advance_to(at);
    s.keys = keys;
    s.stick = [x, y];
}
`, `#[unsafe(no_mangle)]
pub extern "C" fn pause(at: f64) {
    advance_to(at).clock.paused = true;
}
`, `#[unsafe(no_mangle)]
pub extern "C" fn resume(at: f64) {
    advance_to(at).clock.paused = false;
}
`, `    for (p, before) in feet.iter_mut().zip(s.before) {
        *p = before + (*p - before) * s.clock.part();
    }
`),
  [rust, 'let mut feet = s.player.pos;', 'let feet = s.pos;'],
  [rust, 'camera::camera(s.player.yaw, s.player.pitch,', 'camera::camera(0., 0.,'],
];
// The camera is where the scene says, and the records make triangles alone.
const pictures = [
  ...drop(rust, include('modules/collision/collision', 'collision'), '    nsolid: usize,\n    nsupport: usize,\n', '    nsolid: 0,\n    nsupport: 0,\n',
    '    solids: [Solid; SOLIDS],\n    supports: [Support; SUPPORTS],\n', '    solids: [[0.; 6]; SOLIDS],\n    supports: [[0.; 7]; SUPPORTS],\n',
    '        if flags & SOLID != 0 {\n            self.solids[self.nsolid] = collision::solid(x, y, z, X, Y, Z);\n            self.nsolid += 1;\n        }\n',
    '    s.pos[2] = collision::probe(&s.solids[..s.nsolid], &s.supports[..s.nsupport], SPAWN, SPAWN[2]).0;\n'),
  [rust, 'use collision::{Solid, Support, EYE_HEIGHT};', 'const EYE_HEIGHT: f32 = 1.65;'],
  [rust, `    fn support(&mut self, lo: [i32; 2], hi: [i32; 2], z: [i32; 2], axis: usize) {
        self.supports[self.nsupport] = collision::support(lo, hi, z, axis);
        self.nsupport += 1;
    }
`, '    fn support(&mut self, _: [i32; 2], _: [i32; 2], _: [i32; 2], _: usize) {}\n'],
  [rust, '(s.count, s.nsolid, s.nsupport) = (0, 0, 0);', 's.count = 0;'],
];

// The boxes that the records of scene.rs come to, in the same order: at, size, faces of
// [side, bottom, top], flags. Measured only if they make the same triangles.
const S = 4, B = 16, F = 2, SIDE = [0, -1, 0], ALL = [0, 0, 0], WALLS = [0, -1, -1];
const BOXES = [
  [[-420, -330, 0], [100, 100, 100], SIDE, S | B | F], [[-300, -310, 0], [100, 100, 100], SIDE, S | B | F], [[-370, -320, 100], [100, 100, 100], ALL, S | B | F],
  [[240, -250, 0], [160, 120, 25], SIDE, S], [[130, -20, 0], [50, 50, 320], WALLS, S | B],
  ...Array.from({length: 6}, (_, i) => { const x = (n) => Math.trunc(n * 220 / 6); return [[120 + x(i), 220, 0], [x(i + 1) - x(i), 180, (i + 1) * 20], SIDE, 0]; }),
  [[340, 220, 0], [160, 180, 120], SIDE, S],
  [[-250, 60, 220], [130, 20, 100], ALL, S], [[-500, 60, 0], [250, 20, 320], SIDE, S], [[-120, 60, 0], [120, 20, 320], SIDE, S],
  [[-500, 400, 0], [1000, 20, 320], WALLS, S], [[-500, -420, 0], [1000, 20, 320], WALLS, S], [[-520, -400, 0], [20, 800, 320], WALLS, S], [[500, -400, 0], [20, 800, 320], WALLS, S],
  [[-500, -400, -20], [1000, 800, 20], [-1, -1, 0], S], [[-500, -400, 320], [1000, 800, 20], [-1, 0, -1], S],
  [[-90, -190, 312], [180, 40, 8], [1, 1, -1], 0], [[-90, 210, 312], [180, 40, 8], [1, 1, -1], 0],
];
const SCENE = 'src/applications/walkable/scene.rs';
const boxes = [
  ...drop(rust, include('modules/environment/shapes', 'shapes'), include('modules/environment/structure', 'structure'), 'use shapes::render_box;\n', 'use structure::{Sink, SOLID};\n'),
  [rust, 'impl Sink for Room {\n    const KINDS: u32 = structure::kinds(&PARTS);\n', 'impl Room {'],
  [rust, '        let [x, y, z, X, Y, Z] = render_box(lo, hi);\n', `        let m = |cm: i32| cm as f32 / 100.;
        let [x, y, z, X, Y, Z] = [m(lo[0]), m(lo[2]), m(-hi[1]), m(hi[0]), m(hi[2]), m(-lo[1])];
`],
  [rust, 'if flags & SOLID != 0', 'if flags & 4 != 0'],
  ...drop(rust, `    // The scene has no record of these kinds.
    fn quad(&mut self, _: [[i32; 3]; 4], _: i8) {}
    fn pipe(&mut self, _: [i32; 3], _: [i32; 3], _: bool, _: i8, _: i8) {}
    fn vault(&mut self, _: [i32; 3], _: [i32; 3], _: bool, _: i32, _: i32, _: i32, _: [i8; 3]) {}
    fn mesh(&mut self, _: usize, _: usize, _: [i32; 3], _: u8) {}
`),
  [rust, '    for p in &PARTS {\n        structure::expand(p, s);\n    }\n', `    for (at, size, mat, flags) in &PARTS {
        let [a, b] = [at, size].map(|p| p.map(i32::from));
        s.block(a, [a[0] + b[0], a[1] + b[1], a[2] + b[2]], *mat, *flags);
    }
    s.support([120, 220], [340, 400], [0, 120], 0);
`],
  ...drop(SCENE, 'use super::structure::{Part, BEVEL, BOX, FIT, SOLID, STAIRS, WALK, WALL};\n'),
  [SCENE, /const M: i8[^]*?\n\];\n/, `pub(super) const PARTS: [([i16; 3], [i16; 3], [i8; 3], u8); ${BOXES.length}] = [${BOXES.map(([at, size, mat, flags]) => `([${at}], [${size}], [${mat}], ${flags})`)}];\n`],
];

const dark = [
  ...drop(frag, '#include ../../modules/lighting/basic.glsl\n', '#include ../../modules/lighting/tone.glsl\n', '  vec3 v = normalize(E - P);\n',
    '  c += lit(P, N, v, a, vec3(0, 3, 1.7), vec3(3.6, 3.1, 2.4));\n', '  c += lit(P, N, v, a, vec3(0, 3, -2.3), vec3(2.2, 2.8, 3.6));\n', 'uniform vec3 E;  // eye\n', 'in vec3 P;\n'),
  [frag, 'vec3 c = ambient(N, a, vec3(.1, .09, .08), vec3(.12, .14, .17));', 'vec3 c = sqrt(a);'],
  [frag, 'display(lamp > .5 ? vec3(3) : c)', 'lamp > .5 ? vec3(1) : c'],
  ...drop('src/applications/walkable/walkable.vert', 'out vec3 P;\n', '  P = p;\n'),
  ...drop(SCRIPT, ", uE = gl.getUniformLocation(program, 'E')", ', eye = F.subarray(FRAME_EYE_START)', '    gl.uniform3fv(uE, eye);\n'),
];

// The pillar is a door: it opens as the player comes near and shuts behind them, and the
// frame has how high it is.
const door = [
  [rust, 'mod collision;\n', 'mod collision;\n' + include('modules/animation/door', 'door')],
  [rust, '    keys: u32,\n', '    door: door::Door,\n    keys: u32,\n'],
  [rust, '    keys: 0,\n', '    door: door::Door::NEW,\n    keys: 0,\n'],
  [rust, '        let d = s.player.stride', `        let slab = collision::solid(1.3, 0., -0.3, 1.8, 3.2, 0.2);
        s.door.advance(&s.player, &slab);
        if s.player.in_reach(&slab) != s.door.opening {
            s.door.interact(&s.player, &slab);
        }
        let lift = s.door.height();
        s.solids[4] = [slab[0], slab[1], slab[2] + lift, slab[3], slab[4], slab[5] + lift];
        let d = s.player.stride`],
  [rust, '    s.frame[FRAME_EYE_START..', '    s.frame[FRAME_EYE_START + 3] = s.door.height();\n    s.frame[FRAME_EYE_START..'],
];

// One sound, at each click, and the voice that plays it.
const cue = {id: 'blip', ms: 120, gain: .12, layers: [{kind: 'slide', ms: 120, from: 900, to: 1300, attack: 10, release: 90, gain: 1, noise: 0}]};
const sound = [
  [rust, 'mod structure;\n', 'mod structure;\n' + include('modules/audio/synth', 'synth')],
  [rust, '/// Where the page reads', `#[unsafe(no_mangle)]
pub extern "C" fn cue_count() -> usize {
    synth::count()
}

#[unsafe(no_mangle)]
pub extern "C" fn cue_len(id: usize) -> usize {
    synth::length(id)
}

#[unsafe(no_mangle)]
pub extern "C" fn synth(id: usize) -> *const f32 {
    synth::samples(id)
}

/// Where the page reads`],
  ['build.rs', '&["lighting module"]', '&["lighting module", "audio module"]'],
  ['build.rs', '        layout(owners,', '        std::fs::copy("cues.rs", out.join("cues.rs")).unwrap();\n        layout(owners,'],
  [SCRIPT, 'import {createWalk,', "import {createVoices} from '../../modules/audio/voices.js';\nimport {createWalk,"],
  [SCRIPT, '  h.textContent = walkOnly(c, walk);\n', `  h.textContent = walkOnly(c, walk);
  const voices = createVoices(e);
  onclick = () => {
    voices.unlock();
    voices.play(0);
  };
`],
];

// The room's one material as textures, from a recipe, finer once it is made. The other layers are
// empty. The shader reads the two maps in place of its own pattern.
const textures = [
  [rust, 'mod math;\n', 'mod math;\n' + include('modules/materials/materials', 'materials') + include('modules/materials/simd', 'simd') + include('modules/materials/encode', 'encode')],
  [rust, '    keys: u32,\n', '    materials: materials::Materials,\n    keys: u32,\n'],
  [rust, '    keys: 0,\n', '    materials: materials::Materials::NEW,\n    keys: 0,\n'],
  [rust, '    s.clock = Clock::NEW;\n', '    s.clock = Clock::NEW;\n    if !s.materials.allocate(256) {\n        return 0;\n    }\n    s.materials.generate();\n'],
  [rust, `pub extern "C" fn ptr(i: usize) -> *const f32 {
    let s = room();
    if i == PTR_VERTICES { s.vertices.as_flattened().as_ptr() } else { s.frame.as_ptr() }
}
`, `pub extern "C" fn ptr(i: usize) -> *const f32 {
    let s = room();
    match i {
        PTR_VERTICES => s.vertices.as_flattened().as_ptr(),
        PTR_ALBEDO => s.materials.albedo.ptr().cast(),
        PTR_NORMALS => s.materials.normals.ptr().cast(),
        PTR_BLOCKS => s.materials.blocks.cast(),
        _ => s.frame.as_ptr(),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn generate_layer(size: i32, layer: i32) -> i32 {
    room().materials.generate_layer(size, layer)
}

#[unsafe(no_mangle)]
pub extern "C" fn encode_layer(size: i32, layer: i32, etc: bool) -> i32 {
    room().materials.encode_layer(size, layer, etc)
}
`],
  ['build.rs', '&["lighting module"]', '&["lighting module", "materials module"]'],
  ['build.rs', '        layout(owners,', '        std::fs::copy("materials.bin", out.join("materials.bin")).unwrap();\n        layout(owners,'],
  [SCRIPT, 'import {createWalk,', "import {compression, createMaterials, savedSide, workerProducer} from '../../modules/materials/refine.js';\nimport {createWalk,"],
  [SCRIPT, '.then(({instance:', '.then(({module, instance:'],
  [SCRIPT, '  const uV =', `  const packed = compression(gl, navigator.deviceMemory), target = savedSide(() => localStorage.maps, packed);
  const layers = (i) => new Uint8Array(M, e.ptr(i), 10 * 256 * 256 * 4);
  const materials = createMaterials(gl, () => {}, workerProducer(module, [PTR_ALBEDO, PTR_NORMALS, PTR_BLOCKS]));
  materials.fill(256, layers(PTR_ALBEDO), layers(PTR_NORMALS));
  gl.uniform1i(gl.getUniformLocation(program, 'B'), 1);
  if (target > 256) materials.refine(target, target > 1024 && packed);
  const uV =`],
  [SCRIPT, '    e.frame(now, w / h);\n', '    e.frame(now, w / h);\n    materials.frame();\n'],
  [frag, 'uniform vec3 E;', 'uniform mediump sampler2DArray A, B;\nuniform vec3 E;'],
  [frag, /float hash[^]*?(?=void main)/, ''],
  [frag, /  vec2 p = U \* 2[^]*?(?=  vec3 v)/, `  vec3 a = texture(A, vec3(U, 0)).rgb, X = normalize(dFdx(P)), t = texture(B, vec3(U, 0)).rgb * 2. - 1.;
  vec3 m = normalize(N + (X * t.x + cross(N, X) * t.y));
`],
  [frag, 'ambient(N,', 'ambient(m,'],
  [frag, 'c += lit(P, N, v, a, vec3(0, 3, 1.7)', 'c += lit(P, m, v, a, vec3(0, 3, 1.7)'],
  [frag, 'c += lit(P, N, v, a, vec3(0, 3, -2.3)', 'c += lit(P, m, v, a, vec3(0, 3, -2.3)'],
];

// ------------------------------------------------------------ the core page

// Measure targets with a multisampled LDR scene resolved straight to the canvas.
const ldr = `import {resizeScene} from '../../modules/targets/targets.js';
function createPost(gl) {
  const scene = gl.createFramebuffer(), colour = gl.createRenderbuffer(), depth = gl.createRenderbuffer();
  let size;
  return {scene, fit(w, h) {
    if (size != w + 'x' + h) resizeScene(gl, scene, colour, depth, gl.RGBA8, 4, w, h);
    size = w + 'x' + h;
  }, draw(w, h) {
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }};
}
`;
const core = (shadows, post, targets = false) => [
  modules(LEVEL, ['level', ...shadows ? ['shadows'] : [], ...post ? ['post'] : targets ? ['targets'] : [], 'input']),
  [BUILD, "shaders: {FS: 'room.frag', DF: 'depth.frag', PF: 'post.frag', VS: 'room.vert', SV: 'shadow.vert', PV: 'post.vert'},",
    `shaders: {FS: 'room.frag', DF: 'depth.frag', ${post ? "PF: 'post.frag', " : ''}VS: 'room.vert', ${shadows ? "SV: 'shadow.vert', " : ''}${post ? "PV: 'post.vert'" : ''}},`],
  [CORE, '{shadow: shadowProgram(gl), post: postProgram(gl)}', `{${[shadows && 'shadow: shadowProgram(gl)', post && 'post: postProgram(gl)'].filter(Boolean).join(', ')}}`],
  [CORE, '() => {}, createShadows, createPost)', `() => {}${post || targets ? `, ${shadows ? 'createShadows' : '0'}, createPost` : shadows ? ', createShadows' : ''})`],
  ...shadows ? [] : drop(CORE, "import {createShadows, shadowProgram} from '../../modules/shadows/shadows.js';\n"),
  // Without targets of its own, the scene needs the canvas's depth and antialiasing.
  ...post ? [] : targets ? [[CORE, "import {createPost, postProgram} from '../../modules/post/post.js';\n", ldr]] : [...drop(CORE, "import {createPost, postProgram} from '../../modules/post/post.js';\n"), [CORE, ', antialias: false, depth: false', '']],
];

// ------------------------------------------------------------ the builds

// By name: the page, its changes, the folders of src/modules/ that it goes without, files
// to add, and whether the room must have the same triangles as the page's.
export const BUILDS = {
  walkable: {page: 'walkable', edits: [], without: []},
  'no input': {page: 'walkable', edits: [modules(WALK, ['movement', 'environment', 'lighting']), ...stand], without: ['input']},
  'no movement': {page: 'walkable', edits: [modules(WALK, ['collision', 'environment', 'lighting']), ...stand, ...still], without: ['input', 'movement']},
  'no collision': {page: 'walkable', edits: [modules(WALK, ['environment', 'lighting']), ...stand, ...still, ...pictures], without: ['input', 'movement', 'collision']},
  'no environment': {page: 'walkable', edits: boxes, without: ['environment']},
  'no lighting': {page: 'walkable', edits: [modules(WALK, ['movement', 'environment', 'input']), ['build.rs', '&["lighting module"]', '&[]'], ...dark], without: ['lighting']},
  animation: {page: 'walkable', edits: [modules(WALK, [...WALK, 'animation']), ...door], without: []},
  audio: {page: 'walkable', edits: [modules(WALK, [...WALK, 'audio']), ...sound], without: [], files: {'cues.rs': () => compileCues([cue])}},
  materials: {page: 'walkable', edits: [modules(WALK, [...WALK, 'materials']), ...textures], without: [],
    files: {'materials.bin': () => Buffer.concat([shippedMaterial(1).bytes, Buffer.alloc(9)])}},
  core: {page: 'core', edits: [], without: []},
  'core, no shadows': {page: 'core', edits: core(false, true), without: ['shadows']},
  'core, targets': {page: 'core', edits: core(true, false, true), without: ['post']},
  'core, no post': {page: 'core', edits: core(true, false), without: ['post', 'targets']},
  'core, neither': {page: 'core', edits: core(false, false), without: ['shadows', 'post', 'targets']},
};

// A row for each module: the build with it, the one without, and what the difference holds
// besides the module. What it needs is in tools/modules.mjs.
export const PAIRS = [
  ['input', 'walkable', 'no input', "the page's key bindings"],
  ['movement', 'no input', 'no movement', 'the clock loop and the four exports that input calls'],
  ['collision', 'no movement', 'no collision', 'the lists of solids and supports'],
  ['environment', 'walkable', 'no environment', 'the scene as records, against a table of its boxes'],
  ['lighting', 'walkable', 'no lighting', 'basic light and tone mapping only: the lamps, probes and contacts come with a level'],
  ['animation', 'animation', 'walkable', 'one door that opens, without a slab to draw'],
  ['audio', 'audio', 'walkable', 'one sound'],
  ['materials', 'materials', 'walkable', "one recipe and its texture lookups, less the shader's own pattern"],
  ['shadows', 'core', 'core, no shadows', 'the lookups in the light'],
  ['targets', 'core, targets', 'core, no post', 'multisampled scene and canvas blit'],
  ['post', 'core', 'core, targets', ''],
  ['shadows and post', 'core', 'core, neither', ''],
];

// The files that a build changes, by path. `read` gives the text of one as it is.
export const edited = (name, read) => applyEdits(name, BUILDS[name].edits, read);

// The same for any list of [file, old text, new text]. name: whose, for the error.
export function applyEdits(name, edits, read) {
  const files = {};
  for (const [file, from, to] of edits) {
    const parts = (files[file] ??= read(file)).split(from);
    if (parts.length != 2) throw Error(`${name}: expected ${JSON.stringify(String(from).slice(0, 90))} once in ${file}, found it ${parts.length - 1} times`);
    files[file] = parts.join(to);
  }
  return files;
}
