// Rows that compiled materials have in common, and streams that store them once (#395). The page does not use
// them: bench/shared-rows/README.md has the results. The decoder is bench/shared-rows/unpack.rs, and
// tools/shared-rows-size.mjs builds the game with it.
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {OPERATORS, WARP} from './operators.mjs';

export const USE = 22, DECODER = new URL('../bench/shared-rows/unpack.rs', import.meta.url);
const NAMES = Object.fromEntries([...Object.entries(OPERATORS), ['warp', WARP]].map(([name, op]) => [op.code, {...op, name}]));
// The operands of each operator, as PARAM_COUNT in src/modules/materials/materials.rs.
export const SIZES = Array.from({length: USE}, (_, code) => NAMES[code]?.operands.length ?? 0);
const MOST = 255; // bytes of a fragment

// The rows of a program without its END, each as a list of bytes.
export function rowsOf(bytes) {
  const rows = [];
  let at = 0;
  for (; bytes[at]; at += rows.at(-1).length) rows.push([...bytes.slice(at, at + 1 + SIZES[bytes[at]])]);
  if (at !== bytes.length - 1) throw Error(`the program ends at byte ${at} of ${bytes.length}`);
  return rows;
}
const registersOf = ([code]) => (NAMES[code].result === 'new' ? 1 : 0) + NAMES[code].inputs.length;
export const flat = programs => Uint8Array.from(programs.flatMap(rows => [...rows.flat(), 0]));

// How two rows of one operator differ, or nothing for two operators.
function difference(a, b) {
  if (a[0] !== b[0]) return;
  const at = a.flatMap((v, k) => v === b[k] ? [] : [k]);
  return {at, registers: at.filter(k => k <= registersOf(a)).length};
}

// ------------------------------------------------------------ what repeats

// Every run of rows that two places share and that no row before or after makes longer. An `exact` one has the
// same bytes, another only the same operators. Places are [program, row]. `least` bytes long.
export function matches(programs, {least = 1} = {}) {
  const found = [], starts = programs.flatMap((rows, p) => rows.map((_, i) => [p, i]));
  for (const [k, [p, i]] of starts.entries()) for (const [q, j] of starts.slice(k + 1)) for (const exact of [true, false]) {
    const same = n => {
      const a = programs[p][i + n], b = programs[q][j + n], d = a && b && difference(a, b);
      return d && (!exact || !d.at.length) ? d : undefined;
    };
    if (same(-1)) continue;
    const match = {exact, places: [[p, i], [q, j]], rows: 0, bytes: 0, registers: 0, values: 0};
    // The two may touch but not lie across each other.
    for (let d; (p !== q || i + match.rows < j) && (d = same(match.rows)); match.rows++) {
      match.bytes += programs[p][i + match.rows].length;
      match.registers += d.registers;
      match.values += d.at.length - d.registers;
    }
    if (match.rows && match.bytes >= least) found.push(match);
  }
  return found;
}

// ------------------------------------------------------------ the streams

// Bytes in place of a run whose copy has `differ` other bytes.
const cost = ({table, patches}, differ) => (table ? 2 : 4) + (patches ? 1 + 2 * differ : differ ? Infinity : 0);
const patch = (size, from, to) => {
  const list = from.flatMap((v, k) => v === to[k] ? [] : [k, to[k]]);
  return [list.length / 2, ...list];
};

// The programs as one stream for unpack.rs. table: a list of fragments, or else copies of rows that came before.
// patches: a copy may have other operands. only: the layers that may share, or all. It takes what saves raw bytes.
// That only sorts out what cannot pay, since the page's packer has its own way with repeats: build the page to know.
// Returns the stream, the fragments and the copies.
export function encode(programs, {table = false, patches = false, only} = {}) {
  const how = {table, patches}, all = programs.flatMap((rows, p) => rows.map((row, i) => ({row, p, i, left: rows.length - i})));
  const from = [], uses = new Map(), fragments = [];
  let offset = 0;
  for (const {row, left} of all) { from.push(offset); offset += row.length + (left === 1 ? 1 : 0); }
  const shares = ({p}) => !only || only.includes(p);
  const bytesAt = (k, n) => all.slice(k, k + n).flatMap(({row}) => row);

  if (table) {
    const taken = new Set();
    for (let best; fragments.length < 255; ) {
      best = undefined;
      for (let k = 0; k < all.length; k++) {
        let size = 0, alive = shares(all[k]) ? all.flatMap((row, at) => shares(row) ? [{at, differ: 0}] : []) : [];
        for (let n = 0; n < all[k].left && !taken.has(k + n); n++) {
          const {row} = all[k + n];
          if ((size += row.length) > MOST) break;
          alive = alive.flatMap(({at, differ}) => {
            const d = n < all[at].left && !taken.has(at + n) && difference(row, all[at + n].row);
            return d && (patches || !d.at.length) ? [{at, differ: differ + d.at.length}] : [];
          });
          if (alive.length < 2) break;
          let next = 0, saved = -size - 1;
          const chosen = alive.filter(({at, differ}) => {
            const gain = size - cost(how, differ);
            if (at < next || gain <= 0) return false;
            next = at + n + 1;
            saved += gain;
            return true;
          });
          if (saved > (best?.saved ?? 0)) best = {k, rows: n + 1, saved, chosen};
        }
      }
      if (!best) break;
      const {k, rows, saved, chosen} = best, bytes = bytesAt(k, rows);
      for (const {at} of chosen) {
        uses.set(at, {rows, bytes: [USE, fragments.length, ...patches ? patch(bytes.length, bytes, bytesAt(at, rows)) : []]});
        for (let n = 0; n < rows; n++) taken.add(at + n);
      }
      fragments.push({bytes, rows, saved});
    }
  } else {
    // From the end: the fewest bytes for this row and all after it.
    const fewest = Array(all.length + 1).fill(0);
    for (let k = all.length - 1; k >= 0; k--) {
      fewest[k] = all[k].row.length + fewest[k + 1];
      for (let j = 0; j < k && shares(all[k]); j++) {
        if (!shares(all[j])) continue;
        let size = 0, differ = 0;
        for (let n = 0; j + n < k && n < all[j].left && n < all[k].left; n++) {
          const d = difference(all[j + n].row, all[k + n].row);
          if (!d || !patches && d.at.length || (size += all[k + n].row.length) > MOST) break;
          differ += d.at.length;
          const total = cost(how, differ) + fewest[k + n + 1];
          if (total < fewest[k]) {
            fewest[k] = total;
            uses.set(k, {rows: n + 1, source: j, size});
          }
        }
      }
    }
    for (const [k, use] of uses) use.bytes = [USE, from[use.source] & 255, from[use.source] >> 8, use.size,
      ...patches ? patch(use.size, bytesAt(use.source, use.rows), bytesAt(k, use.rows)) : []];
  }

  const stream = table ? [fragments.length, ...fragments.flatMap(({bytes}) => [bytes.length, ...bytes])] : [], copies = [];
  for (let k = 0, end = 0; k < all.length; k++) {
    const {row, p, i, left} = all[k];
    if (k >= end) {
      const use = uses.get(k);
      stream.push(...use?.bytes ?? row);
      end = k + (use?.rows ?? 1);
      if (use) copies.push({program: p, row: i, rows: use.rows, bytes: bytesAt(k, use.rows).length, stored: use.bytes.length});
    }
    if (left === 1) stream.push(0);
  }
  return {stream: Uint8Array.from(stream), fragments, copies};
}

// ------------------------------------------------------------ the same registers

// A program with other registers: each new value takes that of the row with the same number in `like`, if it is
// free. The compiler takes the lowest, so one value that lives longer moves all that follow.
export function alignRegisters(program, like) {
  const rows = rowsOf(program), hints = rowsOf(like), now = [];
  const steps = rows.map((row, i) => {
    const {result, inputs} = NAMES[row[0]], first = result === 'new' ? 2 : 1;
    const reads = inputs.map((_, k) => { const value = now[row[first + k]]; value.last = i; return value; });
    return {first, reads, made: result === 'new' ? now[row[1]] = {last: i} : undefined};
  });
  const registers = Array(8).fill(null);
  return Uint8Array.from([...rows.flatMap((row, i) => {
    const {first, reads, made} = steps[i], next = [...row];
    reads.forEach((value, k) => { next[first + k] = value.register; });
    for (const value of reads) if (value.last === i) registers[value.register] = null;
    if (made) {
      const hint = hints[i]?.[0] === row[0] ? hints[i][1] : -1;
      next[1] = made.register = registers[hint] === null ? hint : registers.indexOf(null);
      if (made.last > i) registers[made.register] = made;
    }
    return next;
  }), 0]);
}

// The programs by layer, with the registers of the tall plates (8) as in the full one (9).
export const alignPlates = programs => programs.with(8, alignRegisters(programs[8], programs[9]));

// ------------------------------------------------------------ the decoder

const FLAGS = [false, true];

// unpack.rs alone as Wasm. Returns a function that gives the rows of a stream, or nothing if the stream is broken.
// room: the bytes that it may write.
export function loadDecoder() {
  const dir = mkdtempSync(join(tmpdir(), '96k-unpack-'));
  try {
    const arms = FLAGS.flatMap(t => FLAGS.flatMap(p => FLAGS.map(c => `(${t}, ${p}, ${c}) => unpack::unpack::<${t}, ${p}, ${c}>(&SIZES, stream, out),`)));
    writeFileSync(join(dir, 'unpack.rs'), readFileSync(DECODER));
    writeFileSync(join(dir, 'page.rs'), `mod unpack;
const SIZES: [u8; ${USE}] = [${SIZES}];
static mut IN: [u8; 8192] = [0; 8192];
static mut OUT: [u8; 8192] = [0; 8192];
#[unsafe(no_mangle)] pub extern "C" fn input() -> *mut u8 { (&raw mut IN).cast() }
#[unsafe(no_mangle)] pub extern "C" fn output() -> *const u8 { (&raw const OUT).cast() }
#[unsafe(no_mangle)] pub extern "C" fn run(length: usize, room: usize, table: bool, patches: bool, check: bool) -> i32 {
    let (stream, out) = unsafe { (&(&*(&raw const IN))[..length], &mut (&mut *(&raw mut OUT))[..room]) };
    match (table, patches, check) { ${arms.join('\n')} }.map_or(-1, |n| n as i32)
}
`);
    execFileSync('rustc', ['--crate-type=cdylib', '--edition=2024', '--target=wasm32-unknown-unknown', '-Copt-level=s', '-Cpanic=abort', '-o', join(dir, 'page.wasm'), join(dir, 'page.rs')], {stdio: ['ignore', 'inherit', 'inherit']});
    const e = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(join(dir, 'page.wasm')))).exports;
    return (stream, {table = false, patches = false, check = true, room = 8192} = {}) => {
      new Uint8Array(e.memory.buffer, e.input(), 8192).set(stream);
      const length = e.run(stream.length, room, table, patches, check);
      return length < 0 ? undefined : new Uint8Array(e.memory.buffer, e.output(), length).slice();
    };
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}
