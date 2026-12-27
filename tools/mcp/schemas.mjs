// Arguments that several tools take.
import {OPERATIONS} from '../changes.mjs';
import {VIEWS} from '../picture.mjs';

export const VIEW = {type: 'string', enum: Object.keys(VIEWS), description: 'Side to look at. "angle", the default, is from behind on the left, and "angle-right" from behind on the right'};

// tools/changes.mjs names the mistakes in one.
export const CHANGE = {type: 'object', properties: {op: {type: 'string', enum: OPERATIONS}, path: {type: 'string'}, value: {description: 'For add and replace'}}, required: ['op', 'path']};
const PLACES = '"add" puts a value before that place in a list, or at its end with "-", and also adds a whole document. "remove" also takes one away';
// kinds: those that a path may start with.
export const changesOf = kinds => ({type: 'array', items: CHANGE, description: 'Changes to try together, in order, as in JSON Patch. ' +
  `A path is that of the document as list_recipes gives it, then the field: /${kinds[0]}/<id>/<field>. ${PLACES}`});
// For a tool that also takes paths within its own kind. example: such a change.
export const changes = (kind, example) => ({type: 'array', items: CHANGE, description: `Changes to try, in order, the same as for check_recipes: ${JSON.stringify(example)}. ` +
  `${PLACES}. Paths may leave out /${kind}, if all do`});
export const BASE_HASHES = {type: 'object', description: 'The hash that get_recipe gave for each document that the changes are written for: {"<path>": "<hash>"}. If a file is another one by now, nothing is tried and the reply says which to read again'};
export const BEFORE = {type: 'boolean', description: 'With changes: show the files on disk too, from the same place and at the same scale'};
