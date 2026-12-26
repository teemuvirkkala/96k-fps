// Arguments that several tools take.
import {OPERATIONS} from '../changes.mjs';
import {VIEWS} from '../picture.mjs';

export const VIEW = {type: 'string', enum: Object.keys(VIEWS), description: 'Side to look at. "angle", the default, is from behind on the left, and "angle-right" from behind on the right'};

// tools/changes.mjs names the mistakes in one.
export const CHANGE = {type: 'object', properties: {op: {type: 'string', enum: OPERATIONS}, path: {type: 'string'}, value: {description: 'For add and replace'}}, required: ['op', 'path']};
export const changes = example => ({type: 'array', description: `Small changes to try, in order, on top of source and the files on disk, as in JSON Patch: ${JSON.stringify(example)}. ` +
  'A path starts with the document, as source names it. "add" puts a value before that place in a list, or at its end with "-". It also adds a whole document',
  items: CHANGE});
