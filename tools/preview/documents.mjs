// The recipes in assets/ and the arguments that name them, for every kind of preview.
import {readFileSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '../../..');

export const jsonFiles = folder => readdirSync(join(root, folder), {recursive: true}).filter(file => file.endsWith('.json')).map(file => file.slice(0, -5)).sort();
export const readDocument = file => JSON.parse(readFileSync(join(root, 'assets', file + '.json'), 'utf8'));

// One value or a list of them, from two arguments of which a call has one.
export function listOf(one, many, name) {
  if (one !== undefined && many) throw new Error(`${name}s: not together with ${name}`);
  if (many && !many.length) throw new Error(`${name}s: must have at least one`);
  return many ? [...new Set(many)] : [one];
}

export const ID = /^[a-z][a-z0-9_-]{0,31}$/;

// Refuses an ID that a new recipe cannot have, or that no file has.
export function checkId(kind, id, known, source) {
  if (source ? !ID.test(id) : !known.includes(id))
    throw new Error(source ? `${kind}: ${JSON.stringify(id)} is not an ID` : `${kind}: unknown ${JSON.stringify(id)}, must be one of ${known.join(', ')}`);
}
