// The game's sound effects, assets/sounds/cues.json. Host only.
import {readFileSync} from 'node:fs';
import {readCues} from '../../modules/audio/cues.js';

const FILE = 'assets/sounds/cues.json';

function readDocument() {
  try {
    return JSON.parse(readFileSync(new URL('../../../' + FILE, import.meta.url), 'utf8'));
  } catch (error) {
    throw new Error(`${FILE}: ${error.message}`, {cause: error});
  }
}

// Those of a document that is not saved, for tools that try one.
export const cuesOf = document => readCues(document, FILE);
// A preview sets BUNDLED and fills in its own cues, whatever the file holds.
export const cues = globalThis.BUNDLED ? {} : cuesOf(readDocument());
