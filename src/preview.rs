//! Opt-in development API. All calls reuse the shipping generator routines.
use crate::{materials, PARAM_COUNT, STATE, NMAT, DEFAULT_SIZE};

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

// Returns 0 on success; negative status codes identify input, slot, and
// generation errors. The material interpreter only sees a fully checked slice.
fn material_program(bytes: &[u8]) -> Result<(), i32> {
    if bytes.is_empty() || bytes.len() > STAGE_CAPACITY || *bytes.last().unwrap() != 0 {
        return Err(-1);
    }
    let mut at = 0;
    let mut instructions = 0usize;
    while at < bytes.len() - 1 {
        instructions += 1;
        if instructions > 256 {
            return Err(-7);
        }
        let op = bytes[at] as usize;
        if op == 0 || op >= PARAM_COUNT.len() {
            return Err(-2);
        }
        let params = PARAM_COUNT[op] as usize;
        let end = at.checked_add(params + 1).ok_or(-1)?;
        if end >= bytes.len() {
            return Err(-1);
        }
        let a = &bytes[at + 1..end];
        // Register operands come first, the destination before the sources, so
        // an operator's own parameters start after them.
        let registers = match op as u8 {
            materials::MIX => 4,
            materials::ADD | materials::MUL => 3,
            materials::SB | materials::PAINT | materials::TO => 2,
            _ => 1,
        };
        let count = |n: u8| (1..=128).contains(&n);
        let valid = match op as u8 {
            materials::NOISE => count(a[1]) && (1..=8).contains(&a[2]),
            materials::CELLS => count(a[1]) && a[2] <= 2,
            materials::BRICK => count(a[1]) && count(a[2]) && a[6] <= 1,
            materials::DOTS => count(a[1]),
            _ => true,
        };
        // run() would wrap a register past the last one without a word.
        if !valid || a[..registers].iter().any(|&r| r >= 8) {
            return Err(-3);
        }
        at = end;
    }
    if at != bytes.len() - 1 {
        return Err(-1);
    }
    Ok(())
}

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
    if let Err(status) = material_program(program) {
        return status;
    }
    // SAFETY: single-threaded, non-reentrant wasm instance.
    let materials = unsafe { &mut (*(&raw mut STATE)).materials };
    // Before init() the maps are not reserved yet; reserve the default size.
    if !materials.allocate(if materials.ts == 0 { DEFAULT_SIZE } else { materials.ts }) {
        return -1;
    }
    materials.run_fresh(slot, program);
    0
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::materials::*;

    #[test]
    fn accepts_every_shipped_material() {
        for m in 0..NMAT {
            let program = crate::material_program(m);
            assert_eq!(material_program(program), Ok(()), "layer {m}");
        }
    }

    #[test]
    fn checks_parameters_after_the_registers() {
        let check = |op: &[u8]| material_program(&[op, &[NORMAL, 0, 12, END]].concat());
        for good in [&[NOISE, 0, 4, 3, 61][..], &[CELLS, 0, 5, 2, 9], &[BRICK, 0, 1, 2, 3, 2, 0, 1], &[DOTS, 7, 128], &[MIX, 7, 7, 7, 7]] {
            assert_eq!(check(good), Ok(()), "{good:?}");
        }
        for bad in [
            &[NOISE, 1, 0, 3, 61][..], &[NOISE, 1, 129, 3, 61], &[NOISE, 1, 4, 0, 61], &[NOISE, 1, 4, 9, 61],
            &[CELLS, 1, 0, 2, 9], &[CELLS, 1, 5, 3, 9],
            &[BRICK, 1, 0, 2, 3, 2, 0, 0], &[BRICK, 1, 2, 0, 3, 2, 0, 0], &[BRICK, 1, 2, 2, 3, 2, 0, 2],
            &[DOTS, 1, 0], &[DOTS, 8, 16], &[ADD, 0, 0, 8], &[MIX, 0, 0, 0, 8], &[TO, 0, 8, 20], &[SHADE, 8],
        ] {
            assert_eq!(check(bad), Err(-3), "{bad:?}");
        }
        assert_eq!(check(&[19]), Err(-2));
        assert_eq!(material_program(&[NOISE, 0, 4, END]), Err(-1));
    }
}
