// The decoder of the shared rows (#395), which the page does not have. tools/shared-rows-size.mjs puts it into
// copies of the game, and test/shared-rows.test.mjs runs it with streams that are broken.
//
// The stream has the rows of every material as materials.bin does, and rows of one more operator:
//
//   TABLE    USE, fragment           The stream starts with the number of fragments, and each has its length first
//   else     USE, low, high, length  Those bytes of the rows so far
//   PATCHES  …, count, (at, value)…  Then these bytes of the copy change
//
// It writes the rows to `out` as they were. A fragment has no USE in it, so nothing nests, and no copy can be
// longer than 255 bytes.

pub const USE: u8 = 22;

// sizes: the operands of each operator. Returns the bytes written, or None if the stream is broken. Without CHECK
// it only stays within the stream and `out`, which is enough for a stream that a build has checked.
pub fn unpack<const TABLE: bool, const PATCHES: bool, const CHECK: bool>(sizes: &[u8], stream: &[u8], out: &mut [u8]) -> Option<usize> {
    let (mut pc, mut n, mut op) = (0, 0, 0);
    if TABLE {
        pc = 1;
        for _ in 0..*stream.first()? {
            let size = *stream.get(pc)? as usize;
            if CHECK && !is_rows(sizes, stream.get(pc + 1..pc + 1 + size)?) {
                return None;
            }
            pc += size + 1;
        }
    }
    while pc < stream.len() {
        op = stream[pc];
        if op != USE {
            for _ in 0..=*sizes.get(op as usize)? {
                *out.get_mut(n)? = *stream.get(pc)?;
                n += 1;
                pc += 1;
            }
            continue;
        }
        let (mut from, size);
        if TABLE {
            let index = *stream.get(pc + 1)?;
            if CHECK && index >= stream[0] {
                return None;
            }
            from = 1;
            for _ in 0..index {
                from += *stream.get(from)? as usize + 1;
            }
            size = *stream.get(from)? as usize;
            from += 1;
            pc += 2;
        } else {
            from = *stream.get(pc + 1)? as usize | (*stream.get(pc + 2)? as usize) << 8;
            size = *stream.get(pc + 3)? as usize;
            pc += 4;
            if CHECK && !(from + size <= n && starts_row(sizes, out, from) && is_rows(sizes, &out[from..from + size])) {
                return None;
            }
        }
        for k in from..from + size {
            *out.get_mut(n)? = if TABLE { *stream.get(k)? } else { *out.get(k)? };
            n += 1;
        }
        if PATCHES {
            let count = *stream.get(pc)?;
            pc += 1;
            for _ in 0..count {
                let at = *stream.get(pc)? as usize;
                // Another operator would move the rows after it.
                if CHECK && (at >= size || starts_row(sizes, &out[n - size..n], at)) {
                    return None;
                }
                *out.get_mut((n + at).wrapping_sub(size))? = *stream.get(pc + 1)?;
                pc += 2;
            }
        }
    }
    // The last program must have its end.
    if CHECK && op != 0 { None } else { Some(n) }
}

// Whether a fragment is one or more whole rows of one program.
fn is_rows(sizes: &[u8], bytes: &[u8]) -> bool {
    let mut p = 0;
    while p < bytes.len() {
        match sizes.get(bytes[p] as usize) {
            Some(size) if bytes[p] != 0 => p += *size as usize + 1,
            _ => return false,
        }
    }
    p > 0 && p == bytes.len()
}

fn starts_row(sizes: &[u8], rows: &[u8], at: usize) -> bool {
    let mut p = 0;
    while p < at {
        p += sizes[rows[p] as usize] as usize + 1;
    }
    p == at
}
