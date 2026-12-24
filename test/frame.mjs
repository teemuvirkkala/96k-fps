// The values of src/layout.rs for tests. The build writes them into the page's
// JS; importing this file defines them as globals for tests that run modules
// from src/ directly.
import {readFileSync} from 'node:fs';
import {readLayout} from '../tools/layout.mjs';
import {drive} from '../tools/drive.mjs';

export {AIRLOCK, EXIT, drive, nextNode, place, sealIn, solve} from '../tools/drive.mjs';

export const layout = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
Object.assign(globalThis, layout);

// A live view of the frame. A level with more clip boxes per light only makes
// Rust's frame longer.
export const frameOf = (e) => new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), layout.FRAME_LEN);
// The camera rows and eye at its start, which rays take: 19 floats.
export const rayOf = (e) => frameOf(e).subarray(0, layout.FRAME_EYE_START + 3);

// Returns newGame(side, now): a driven instance just after init(side). Baking
// the level takes most of a second, so each texture side is generated once per
// starter and later games copy that instance's memory. The module has no
// imports and keeps all its state there. Tests of generation call init instead.
export function starter(module) {
  const started = new Map();
  return (side = 0, now = 0) => {
    const e = new WebAssembly.Instance(module).exports, saved = started.get(side);
    if (saved) {
      e.memory.grow((saved.length - e.memory.buffer.byteLength) / 65536);
      new Uint8Array(e.memory.buffer).set(saved);
    } else {
      if (!e.init(side)) throw new Error('init failed at side ' + side);
      started.set(side, new Uint8Array(e.memory.buffer).slice());
    }
    return drive(e, now);
  };
}
