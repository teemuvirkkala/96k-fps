// Compiles the game's sound effects into cues.rs, the tables that
// src/modules/audio/synth.rs plays: node tools/compile-cues.mjs <folder>
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {cues} from '../src/applications/game/sound-cues.js';
import {compileCues} from '../src/modules/audio/cues.js';

writeFileSync(join(process.argv[2], 'cues.rs'), compileCues(cues));
