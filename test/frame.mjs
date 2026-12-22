// The values of src/layout.rs for tests. The build writes them into the page's
// JS; importing this file defines them as globals for tests that run modules
// from src/ directly.
import {readFileSync} from 'node:fs';
import {readLayout} from '../tools/layout.mjs';

export const layout = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
Object.assign(globalThis, layout);

// A live view of the frame. A level with more clip boxes per light only makes
// Rust's frame longer.
export const frameOf = (e) => new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), layout.FRAME_LEN);
// The camera rows and eye at its start, which rays take: 19 floats.
export const rayOf = (e) => frameOf(e).subarray(0, layout.FRAME_EYE_START + 3);
