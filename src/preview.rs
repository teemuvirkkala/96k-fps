//! Opt-in development API. All calls reuse the shipping generator routines.
use crate::enemy::portrait::PLAIN;
#[cfg(feature = "preview-api")]
use crate::plant::Species;
use crate::entity::{self, Gait, Joint, Leg, Recipe, MAX_LEGS, MAX_PARTS};
use crate::structure::{self, Count, Part, Sink};
use crate::materials::{self, DEFAULT_SIZE, NMAT, PARAM_COUNT};
use crate::{mesh, Core, State, MAX_VERTICES, STATE, VERTEX_STRIDE};

const STAGE_CAPACITY: usize = 65_536;
static mut STAGE: [u8; STAGE_CAPACITY] = [0; STAGE_CAPACITY];
const OMIT_CAPACITY: usize = 512;
static mut OMIT_STAGE: [usize; OMIT_CAPACITY * 3] = [0; OMIT_CAPACITY * 3];

#[unsafe(no_mangle)]
pub extern "C" fn preview_stage_ptr() -> *mut u8 {
    (&raw mut STAGE).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_stage_capacity() -> usize {
    STAGE_CAPACITY
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_omit_ptr() -> *mut usize {
    (&raw mut OMIT_STAGE).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_omit_capacity() -> usize {
    OMIT_CAPACITY
}

// Why a program was refused: the status, the instruction and the operand in it,
// registers included, both from 0. A WARP counts as part of the pattern after it,
// as in the rows that tools/compile-materials.mjs reads.
type Fault = (i32, usize, usize);
static mut FAULT: (usize, usize) = (0, 0);

// The material interpreter only sees a fully checked slice.
fn check_program(bytes: &[u8]) -> Result<(), Fault> {
    if bytes.is_empty() || bytes.len() > STAGE_CAPACITY || *bytes.last().unwrap() != 0 {
        return Err((-1, 0, 0));
    }
    let mut at = 0;
    let mut instruction = 0usize;
    while at < bytes.len() - 1 {
        if instruction == 256 {
            return Err((-7, instruction, 0));
        }
        let op = bytes[at];
        if op == 0 || op as usize >= PARAM_COUNT.len() {
            return Err((-2, instruction, 0));
        }
        let end = at + PARAM_COUNT[op as usize] as usize + 1;
        if end >= bytes.len() {
            return Err((-1, instruction, 0));
        }
        // Register operands come first, the destination before the sources, so
        // an operator's own parameters start after them.
        let registers = match op {
            materials::MIX => 4,
            materials::ADD | materials::MUL => 3,
            materials::SB | materials::PAINT | materials::TO | materials::WARP | materials::BLUR => 2,
            _ => 1,
        };
        // tools/operators.mjs names these limits for authors.
        let limit = |k: usize| match (op, k) {
            // run() would wrap a register past the last one without a word.
            _ if k < registers => 0..=7,
            (materials::NOISE | materials::CELLS | materials::DOTS, 1) | (materials::BRICK, 1 | 2) => 1..=128,
            (materials::RECT, 3 | 4) | (materials::DISC, 3) => 1..=255,
            (materials::NOISE, 2) => 1..=8,
            (materials::BLUR, 2) => 0..=4,
            (materials::CELLS, 2) => 0..=2,
            (materials::BRICK, 6) => 0..=1,
            _ => 0..=255,
        };
        if let Some(k) = bytes[at + 1..end].iter().enumerate().position(|(k, v)| !limit(k).contains(v)) {
            return Err((-3, instruction, k));
        }
        at = end;
        instruction += (op != materials::WARP) as usize;
    }
    Ok(())
}

// Returns 0 on success; negative status codes identify input, slot, and
// generation errors.
#[unsafe(no_mangle)]
pub extern "C" fn preview_material(slot: usize, length: usize) -> i32 {
    if slot >= NMAT {
        return -4;
    }
    if length == 0 || length > STAGE_CAPACITY {
        return -1;
    }
    // SAFETY: single-threaded module; the host stages bytes before calling.
    let bytes = unsafe { &*(&raw const STAGE) };
    let program = &bytes[..length];
    if let Err((status, instruction, operand)) = check_program(program) {
        // SAFETY: single-threaded, non-reentrant wasm instance.
        unsafe { FAULT = (instruction, operand) };
        return status;
    }
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let materials = unsafe { &mut (*(&raw mut STATE)).core.materials };
    // Before init() the maps are not reserved yet; reserve the default size.
    if !materials.allocate(if materials.ts == 0 { DEFAULT_SIZE } else { materials.ts }) {
        return -1;
    }
    // A program without NORMAL would keep the slopes of the one before it.
    materials.normals[slot].fill([127, 127, 0, 0]);
    materials.run_fresh(slot, program);
    0
}

// Where preview_material() last refused a program: the instruction and the operand.
#[unsafe(no_mangle)]
pub extern "C" fn preview_fault_instruction() -> usize {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { FAULT.0 }
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_fault_operand() -> usize {
    // SAFETY: as above.
    unsafe { FAULT.1 }
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_material_output_for(slot: usize, channel: usize) -> *const u8 {
    if slot >= NMAT || channel > 1 {
        return core::ptr::null();
    }
    // SAFETY: pointer remains valid until a subsequent generation or memory growth.
    unsafe {
        let materials = &(*(&raw const STATE)).core.materials;
        if channel == 0 {
            materials.albedo[slot].as_ptr().cast()
        } else {
            materials.normals[slot].as_ptr().cast()
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_material_width() -> usize {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw const STATE)).core.materials.ts }
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_material_height() -> usize {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw const STATE)).core.materials.ts }
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_weapon(slot: usize, length: usize, omit_count: usize) -> i32 {
    if length == 0 || length > STAGE_CAPACITY {
        return -1;
    }
    if omit_count > OMIT_CAPACITY {
        return -6;
    }
    // SAFETY: the parser validates all offsets and sizes before emitting vertices.
    let bytes = unsafe { &*(&raw const STAGE) };
    let flattened = unsafe { &*(&raw const OMIT_STAGE) };
    let mut omitted = [(0usize, 0usize, 0usize); OMIT_CAPACITY];
    for (i, range) in omitted.iter_mut().take(omit_count).enumerate() {
        *range = (flattened[i * 3], flattened[i * 3 + 1], flattened[i * 3 + 2]);
    }
    let count = unsafe { crate::weapon_mesh::preview_generate(&bytes[..length], slot, &omitted[..omit_count]) };
    if count == 0 { -5 } else { count as i32 }
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_weapon_output() -> *const f32 {
    crate::weapon_mesh::weapon_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_weapon_stride() -> usize { 7 }

const ROWS: usize = 1 + 2 * MAX_LEGS;
static mut ENEMY_ROWS: [[f32; 16]; ROWS] = [[0.; 16]; ROWS];
const SHAPE_CAPACITY: usize = 128;

/// Reads a record from its start. What is past its end reads as None.
struct Record<'a>(&'a [u8]);

impl Record<'_> {
    fn bytes<const N: usize>(&mut self) -> Option<[u8; N]> {
        let (head, tail) = self.0.split_first_chunk()?;
        self.0 = tail;
        Some(*head)
    }

    fn floats<const N: usize>(&mut self) -> Option<[f32; N]> {
        let mut out = [0.; N];
        for v in &mut out {
            *v = f32::from_le_bytes(self.bytes()?);
        }
        Some(out)
    }
}

/// Build and pose the enemy of a record that `Species::record` in src/maps.rs
/// wrote. Returns its parts.
fn enemy(state: &mut State, mut record: Record, mode: usize, rows: &mut [[f32; 16]; ROWS]) -> Result<usize, i32> {
    const SHORT: i32 = -1;
    let [legs] = record.bytes().ok_or(SHORT)?;
    if legs > 0 {
        let mut gait = Gait { legs: [Leg { hip: [0.; 3], upper: 0., lower: 0., group: 0 }; MAX_LEGS], count: legs as usize, speed: 1., trigger: 1., height: 0., ticks: 1 };
        let [size, sensor_at, sensor_size] = [record.floats().ok_or(SHORT)?, record.floats().ok_or(SHORT)?, record.floats().ok_or(SHORT)?];
        for leg in gait.legs.get_mut(..legs as usize).ok_or(-5)? {
            let [x, y, z, upper, lower] = record.floats().ok_or(SHORT)?;
            *leg = Leg { hip: [x, y, z], upper, lower, group: 0 };
        }
        state.stand(Recipe { size, sensor_at, sensor_size, ..PLAIN }, &gait, mode, rows);
        return Ok(1 + 2 * legs as usize);
    }
    let [count] = record.bytes().ok_or(SHORT)?;
    let mut parts = [Joint { at: [0; 3], on: 0, moves: 0, vertices: 0 }; MAX_PARTS];
    let parts = parts.get_mut(..count as usize).ok_or(-5)?;
    let mut vertices = 0;
    for (i, part) in parts.iter_mut().enumerate() {
        let [x, y, z, on, moves, low, high] = record.bytes().ok_or(SHORT)?;
        *part = Joint { at: [x, y, z].map(|b| b as i8), on, moves, vertices: u16::from_le_bytes([low, high]) };
        vertices += part.vertices as usize;
        if on as usize > i || moves as usize >= entity::MOTIONS.len() {
            return Err(-5);
        }
    }
    let mut poses = [[0.; 5]; entity::STATES.len()];
    for pose in &mut poses {
        *pose = record.floats().ok_or(SHORT)?;
    }
    let mut shapes = [[0; 12]; SHAPE_CAPACITY];
    let mut meshes = [&[][..]; SHAPE_CAPACITY];
    let mut used = 0;
    let mut made = 0;
    while !record.0.is_empty() {
        let mut row = record.bytes().ok_or(SHORT)?.map(|b: u8| b as i8);
        let to = shapes.get_mut(used).ok_or(-6)?;
        if row[0] % entity::TWIN == entity::MESH {
            let length = u16::from_le_bytes(record.bytes().ok_or(SHORT)?) as usize;
            let (stream, rest) = record.0.split_at_checked(length).ok_or(SHORT)?;
            let stream = signed(stream);
            if check_mesh(stream)? != row[5].max(0) as usize {
                return Err(-5);
            }
            (meshes[used], record.0) = (stream, rest);
            row[1] = used as i8;
        }
        *to = row;
        used += 1;
        made += entity::vertices(&row);
    }
    // The host counted the same rows.
    if made != vertices || made > MAX_VERTICES {
        return Err(-5);
    }
    state.pose(&shapes[..used], &meshes, parts, poses, mode, rows);
    Ok(parts.len())
}

/// Build an enemy at rest in the state with this place in `STATES`, facing
/// north at the origin. Returns its drawn parts, or a negative status.
#[unsafe(no_mangle)]
pub extern "C" fn preview_enemy(length: usize, mode: usize) -> i32 {
    if length > STAGE_CAPACITY {
        return -1;
    }
    if mode >= entity::STATES.len() {
        return -4;
    }
    // SAFETY: single-threaded, non-reentrant wasm instance; the host stages
    // bytes before calling and copies the output before the next call.
    let (state, bytes, rows) = unsafe { (&mut *(&raw mut STATE), &*(&raw const STAGE), &mut *(&raw mut ENEMY_ROWS)) };
    match enemy(state, Record(&bytes[..length]), mode, rows) {
        Ok(parts) => parts as i32,
        Err(status) => status,
    }
}

/// The parts' rows, as PTR_PARTS has them.
#[unsafe(no_mangle)]
pub extern "C" fn preview_enemy_rows() -> *const f32 {
    (&raw const ENEMY_ROWS).cast()
}

/// The parts' vertices, as PTR_PART_MESH has them.
#[unsafe(no_mangle)]
pub extern "C" fn preview_enemy_output() -> *const f32 {
    // SAFETY: only the address is taken.
    unsafe { (&raw const (*(&raw const STATE)).core.mesh.verts).cast() }
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_enemy_stride() -> usize { VERTEX_STRIDE }

fn signed(bytes: &[u8]) -> &[i8] {
    // SAFETY: the two have the same layout.
    unsafe { core::slice::from_raw_parts(bytes.as_ptr().cast(), bytes.len()) }
}

/// The faces of a mesh's stream, or why it is refused.
fn check_mesh(stream: &[i8]) -> Result<usize, i32> {
    mesh::operators(stream).ok_or(-5)?;
    let faces = mesh::faces(stream);
    if faces > mesh::FACES { Err(-8) } else { Ok(faces) }
}

/// Build the mesh of the first `length` staged bytes, a stream of src/modules/level/mesh.rs, as an
/// enemy's part would hold it. Returns the vertex count or a negative status.
#[unsafe(no_mangle)]
pub extern "C" fn preview_mesh(length: usize) -> i32 {
    if length > STAGE_CAPACITY {
        return -1;
    }
    // SAFETY: as in preview_enemy().
    let (state, bytes) = unsafe { (&mut *(&raw mut STATE), &*(&raw const STAGE)) };
    let stream = signed(&bytes[..length]);
    match check_mesh(stream) {
        Ok(faces) => {
            state.core.mesh.nv = 0;
            state.shapes(&[[entity::MESH + entity::COPY, 0, 0, 0, 0, faces as i8, 0, 0, 0, 0, 0, 0]], &[stream]);
            state.core.mesh.nv as i32
        }
        Err(status) => status,
    }
}

/// The page's vertex buffer, which holds the mesh.
#[unsafe(no_mangle)]
pub extern "C" fn preview_mesh_output() -> *const f32 {
    preview_enemy_output()
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_mesh_stride() -> usize { VERTEX_STRIDE }

/// Grow the model of one plant from the staged floats, in the order of `FIELDS` in
/// recipes/src/plants.rs, as the plant in place `seed` of assets/plants. It is where
/// PTR_MODELS, PTR_MODEL_INDICES and the first row of PTR_MODEL_TABLE say, and
/// `island_count` has its size. Returns 0 or a negative status. One that needs more
/// room than all plants have together stops the module.
#[cfg(feature = "preview-api")]
#[unsafe(no_mangle)]
pub extern "C" fn preview_plant(length: usize, seed: u32) -> i32 {
    // SAFETY: as in preview_enemy().
    let (state, bytes) = unsafe { (&mut *(&raw mut STATE), &*(&raw const STAGE)) };
    const WORDS: usize = 21;
    if length != 4 * WORDS {
        return -1;
    }
    let w: [f32; WORDS] = core::array::from_fn(|i| f32::from_le_bytes([0, 1, 2, 3].map(|k| bytes[4 * i + k])));
    let [blade, height, trunk, shaft, limbs, from, length, thick, low, high, load, leaf, hang, cards, vines, crown, least, most, tall, reach, count] = w;
    let [limbs, cards, vines] = [limbs, cards, vines].map(|n| n as usize);
    let (range, roots) = ([least, most], [tall, reach, count]);
    let s = Species { blade, height, trunk, shaft, limbs, from, length, thick, low, high, load, leaf, hang, cards, vines, crown, range, roots };
    state.island.models.alone(&s, seed);
    0
}

// Words of a structural record as `Part::words` has them.
const RECORD_WORDS: usize = 17;

/// The next record and, for a mesh, its stream. As in a row of an enemy, that follows
/// after its length, whatever number the record gives the mesh.
fn record<'a>(bytes: &mut Record<'a>) -> Result<(Part, &'a [i8]), i32> {
    let mut w = [0; RECORD_WORDS];
    for w in &mut w {
        *w = i16::from_le_bytes(bytes.bytes().ok_or(-1)?);
    }
    let [kind, turn, x, y, z, width, length, height, a, b, c, d, side, bottom, top, flags, target] = w;
    let p = Part {
        kind: kind as u8,
        turn: turn as u8,
        at: [x, y, z],
        size: [width, length, height],
        arg: [a, b, c, d],
        mat: [side as i8, bottom as i8, top as i8],
        flags: flags as u8,
        target: target as i8,
    };
    let mut stream = &[][..];
    if p.kind == structure::MESH {
        let length = u16::from_le_bytes(bytes.bytes().ok_or(-1)?) as usize;
        (stream, bytes.0) = bytes.0.split_at_checked(length).ok_or(-1)?;
    }
    Ok((p, signed(stream)))
}

// How many vertices the records make, or why they are refused.
fn check_map(bytes: &[u8]) -> Result<usize, i32> {
    if bytes.is_empty() {
        return Err(-1);
    }
    let (mut count, mut bytes) = (Count::default(), Record(bytes));
    while !bytes.0.is_empty() {
        let (p, stream) = record(&mut bytes)?;
        if p.kind > structure::MESH {
            return Err(-3);
        }
        // The host counted the same faces.
        if p.kind == structure::MESH && check_mesh(stream)? != p.mat[0].max(0) as usize {
            return Err(-5);
        }
        structure::expand(&p, &mut count);
        if count.vertices > MAX_VERTICES {
            return Err(-8);
        }
    }
    Ok(count.vertices)
}

/// The page's own mesh of any map: every kind of record, each target intact,
/// and no collision, which has room for the level only. With the stream of the record,
/// if it is a mesh.
struct Drawn<'a>(&'a mut Core, &'a [i8]);

impl Sink for Drawn<'_> {
    fn block(&mut self, lo: [i32; 3], hi: [i32; 3], mat: [i8; 3], flags: u8) {
        self.0.block(lo, hi, mat, flags & !(structure::SOLID | structure::REST));
    }
    fn quad(&mut self, corners: [[i32; 3]; 4], mat: i8) {
        Sink::quad(self.0, corners, mat);
    }
    fn pipe(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, mat: i8, cap: i8) {
        self.0.pipe(lo, hi, across, mat, cap);
    }
    fn vault(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, spring: i32, flare: i32, rib: i32, mat: [i8; 3]) {
        self.0.vault(lo, hi, across, spring, flare, rib, mat);
    }
    fn mesh(&mut self, _: usize, _: usize, at: [i32; 3], turn: u8) {
        self.0.sculpt(self.1, at, turn, 1);
    }
    fn support(&mut self, _: [i32; 2], _: [i32; 2], _: [i32; 2], _: usize) {}
}

// Expands the structural records in the first `length` staged bytes into the
// page's vertex buffer. Returns the vertex count or a negative status.
#[unsafe(no_mangle)]
pub extern "C" fn preview_map(length: usize) -> i32 {
    if length > STAGE_CAPACITY {
        return -1;
    }
    // SAFETY: single-threaded module; the host stages bytes before calling.
    let bytes = unsafe { &(&*(&raw const STAGE))[..length] };
    if let Err(status) = check_map(bytes) {
        return status;
    }
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let core = unsafe { &mut (*(&raw mut STATE)).core };
    core.mesh.nv = 0;
    let mut bytes = Record(bytes);
    while let Ok((p, stream)) = record(&mut bytes) {
        structure::expand(&p, &mut Drawn(core, stream));
    }
    core.mesh.nv as i32
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_map_output() -> *const f32 {
    // SAFETY: the pointer stays valid; the next generation overwrites what it points at.
    unsafe { (&raw const STATE.core.mesh.verts).cast() }
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_map_stride() -> usize { VERTEX_STRIDE }

#[cfg(test)]
#[path = "tests/preview.rs"]
mod tests;
