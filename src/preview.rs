//! Opt-in development API. All calls reuse the shipping generator routines.
use crate::entity::{self, Gait, Joint, Leg, Recipe, MAX_LEGS, MAX_PARTS};
use crate::layout::{MAX_VERTICES, VERTEX_STRIDE};
use crate::enemy::portrait::PLAIN;
use crate::{materials, State, PARAM_COUNT, STATE, NMAT, DEFAULT_SIZE};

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
// registers included, both from 0.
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
            materials::SB | materials::PAINT | materials::TO => 2,
            _ => 1,
        };
        // tools/operators.mjs names these limits for authors.
        let limit = |k: usize| match (op, k) {
            // run() would wrap a register past the last one without a word.
            _ if k < registers => 0..=7,
            (materials::NOISE | materials::CELLS | materials::DOTS, 1) | (materials::BRICK, 1 | 2) => 1..=128,
            (materials::NOISE, 2) => 1..=8,
            (materials::CELLS, 2) => 0..=2,
            (materials::BRICK, 6) => 0..=1,
            _ => 0..=255,
        };
        if let Some(k) = bytes[at + 1..end].iter().enumerate().position(|(k, v)| !limit(k).contains(v)) {
            return Err((-3, instruction, k));
        }
        at = end;
        instruction += 1;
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
    let materials = unsafe { &mut (*(&raw mut STATE)).materials };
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
        let materials = &(*(&raw const STATE)).materials;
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
    unsafe { (*(&raw const STATE)).materials.ts }
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_material_height() -> usize {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    unsafe { (*(&raw const STATE)).materials.ts }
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
    let mut used = 0;
    let mut made = 0;
    while !record.0.is_empty() {
        let row = record.bytes().ok_or(SHORT)?.map(|b: u8| b as i8);
        *shapes.get_mut(used).ok_or(-6)? = row;
        used += 1;
        made += entity::vertices(&row);
    }
    // The host counted the same rows.
    if made != vertices || made > MAX_VERTICES {
        return Err(-5);
    }
    state.pose(&shapes[..used], parts, poses, mode, rows);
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

/// The parts' rows, as PTR_ENEMIES has them.
#[unsafe(no_mangle)]
pub extern "C" fn preview_enemy_rows() -> *const f32 {
    (&raw const ENEMY_ROWS).cast()
}

/// The parts' vertices, as PTR_ENEMY_MESH has them.
#[unsafe(no_mangle)]
pub extern "C" fn preview_enemy_output() -> *const f32 {
    // SAFETY: only the address is taken.
    unsafe { (&raw const (*(&raw const STATE)).mesh.verts).cast() }
}

#[unsafe(no_mangle)]
pub extern "C" fn preview_enemy_stride() -> usize { VERTEX_STRIDE }

#[cfg(test)]
#[path = "tests/preview.rs"]
mod tests;
