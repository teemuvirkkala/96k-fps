// Checks sound effects for check_recipes with the compiler that the build runs.
import {compileCues, readCues} from '../../src/modules/audio/cues.js';
import {fromText} from './diagnose.mjs';

const PATH = 'sounds/cues', FILE = `assets/${PATH}.json`;

// Where a message of src/modules/audio/cues.js says its mistake is.
function split(text) {
  const [, cue, rest] = /^(?:([a-z][\w-]*): )?(.*)$/s.exec(text), [, field = '', message] = /^(?:([\w[\].]+) )?(.*)$/s.exec(rest);
  // `must be an object` is about the cue itself.
  const isField = field && !['must', 'is', 'has'].includes(field);
  return [[cue, isField && field].filter(Boolean).join('.'), isField ? message : rest];
}

export function checkSounds({tree}) {
  let document;
  const tryIt = document => { try { return {cues: readCues(document, FILE)}; } catch (error) { return {mistake: fromText(error.message, split)}; } };
  try {
    document = tree.read(PATH);
  } catch (error) {
    return {mistakes: [fromText(error.message, text => ['', text])]};
  }
  const {cues, mistake} = tryIt(document);
  if (mistake) {
    // The compiler stops at the first one. Alone, each cue has a mistake of its own.
    const each = Array.isArray(document.cues) ? document.cues.flatMap(cue => typeof cue?.id === 'string' ? tryIt({version: 1, cues: [cue]}).mistake ?? [] : []) : [];
    const all = [mistake, ...each];
    return {mistakes: all.filter(({file, message}, i) => all.findIndex(one => one.file === file && one.message === message) === i)};
  }
  const numbers = compileCues(cues).match(/\[\[f32; (\d+)\]; (\d+)\]/g).reduce((sum, size) => sum + size.match(/\d+/g).slice(1).reduce((a, b) => a * b), 0);
  return {mistakes: [], sizes: [{path: '/' + PATH, bytes: numbers * 4}]};
}
