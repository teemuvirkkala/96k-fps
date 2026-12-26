//! What tools/recipes.mjs calls. Strings and files go in and out through a buffer
//! each, one after the other, each behind its length as a little-endian u32.
use super::{check, describe, fields::Diagnostic};

static mut INPUT: Vec<u8> = vec![];
static mut OUTPUT: Vec<u8> = vec![];

/// Make room for `length` bytes of input and say where.
#[unsafe(no_mangle)]
pub extern "C" fn recipes_input(length: usize) -> *mut u8 {
    // SAFETY: a single-threaded module, and no reference outlives a call.
    let input = unsafe { &mut *(&raw mut INPUT) };
    input.clear();
    input.resize(length, 0);
    input.as_mut_ptr()
}

/// Where the output of the last call is.
#[unsafe(no_mangle)]
pub extern "C" fn recipes_output() -> *const u8 {
    // SAFETY: as in recipes_input().
    unsafe { (&*(&raw const OUTPUT)).as_ptr() }
}

/// The strings of the input. The caller writes whole ones in UTF-8.
fn input() -> Vec<String> {
    // SAFETY: as in recipes_input().
    let mut rest = unsafe { (&*(&raw const INPUT)).as_slice() };
    let mut out = vec![];
    while let Some((length, tail)) = rest.split_first_chunk() {
        let (text, tail) = tail.split_at(u32::from_le_bytes(*length) as usize);
        out.push(String::from_utf8_lossy(text).into_owned());
        rest = tail;
    }
    out
}

/// Write the output, and return its length, or minus that for mistakes: a path and a
/// message each.
fn answer(found: Result<Vec<Vec<u8>>, Vec<Diagnostic>>) -> i32 {
    let (sign, parts) = match found {
        Ok(parts) => (1, parts),
        Err(all) => (-1, all.into_iter().flat_map(|d| [d.path.into_bytes(), d.message.into_bytes()]).collect()),
    };
    // SAFETY: as in recipes_input().
    let output = unsafe { &mut *(&raw mut OUTPUT) };
    output.clear();
    for part in parts {
        output.extend((part.len() as u32).to_le_bytes());
        output.extend(part);
    }
    sign * output.len() as i32
}

/// The input is a kind and then an ID and a text for each document. The output is a
/// name and the bytes of each file.
#[unsafe(no_mangle)]
pub extern "C" fn recipes_check() -> i32 {
    let mut input = input().into_iter();
    let kind = input.next().unwrap_or_default();
    let documents: Vec<_> = std::iter::from_fn(|| input.next().zip(input.next())).collect();
    answer(check(&kind, &documents).map(|files| files.into_iter().flat_map(|(name, bytes)| [name.into(), bytes]).collect()))
}

/// The input is a kind and the output one JSON text.
#[unsafe(no_mangle)]
pub extern "C" fn recipes_describe() -> i32 {
    answer(describe(&input().concat()).map(|text| vec![text.into_bytes()]))
}
