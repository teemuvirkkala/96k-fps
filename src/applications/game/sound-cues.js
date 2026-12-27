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

export const cues = readCues(readDocument(), FILE);
