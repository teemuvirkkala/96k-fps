// The recipes in assets/ by kind, which is their folder there. A document's path starts
// with its kind and leaves .json out: `maps/rooms/cell`. Every read goes through the list
// of files, so no path leads out of the folder, and neither does a symbolic link.
import {createHash} from 'node:crypto';
import {closeSync, constants, openSync, readFileSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const ASSETS = join(resolve(fileURLToPath(import.meta.url), '../..'), 'assets');
const NAME = /^[a-z0-9][a-z0-9_-]*$/;

function filesIn(folder, path) {
  return readdirSync(folder, {withFileTypes: true}).flatMap(entry => {
    // A link is neither a file nor a folder here.
    if (entry.isDirectory()) return NAME.test(entry.name) ? filesIn(join(folder, entry.name), `${path}/${entry.name}`) : [];
    const name = entry.name.slice(0, -5);
    return entry.isFile() && entry.name.endsWith('.json') && NAME.test(name) ? [`${path}/${name}`] : [];
  });
}

// The paths of a kind's documents, sorted.
export function documentPaths(kind) {
  const folder = readdirSync(ASSETS, {withFileTypes: true}).find(entry => entry.name === kind && entry.isDirectory());
  return folder ? filesIn(join(ASSETS, kind), kind).sort() : [];
}

// The text of the file at a path of documentPaths(), and the hash of its bytes.
export function readRecipeFile(path) {
  const file = openSync(join(ASSETS, path + '.json'), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const bytes = readFileSync(file);
    return {text: bytes.toString('utf8'), hash: createHash('sha256').update(bytes).digest('hex')};
  } finally {
    closeSync(file);
  }
}

// The document in the text of a file at this path.
export function parseRecipe(path, text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`assets/${path}.json: ${error.message}`, {cause: error});
  }
}

// Both together.
export function readRecipeAt(path) {
  const file = readRecipeFile(path);
  return {...file, document: parseRecipe(path, file.text)};
}

// JSON text as the compilers in Rust read it. It takes no exponents, and whole numbers of up
// to 64 bits: a larger one goes as a fraction, so that a mistake still has a field.
export function recipeText(document) {
  return JSON.stringify(document, (_, v) => typeof v === 'number' && Number.isFinite(v) ? JSON.rawJSON(plain(v)) : v);
}

function plain(n) {
  if (Number.isInteger(n)) return Number.isSafeInteger(n) ? String(n) : BigInt(n) + '.0';
  const [digits, exponent] = String(n).split('e-');
  return exponent ? `${n < 0 ? '-' : ''}0.${'0'.repeat(exponent - 1)}${digits.replace(/[-.]/g, '')}` : digits;
}

// The kinds of recipe that have a folder.
export const recipeFolders = () => readdirSync(ASSETS, {withFileTypes: true}).filter(entry => entry.isDirectory() && NAME.test(entry.name)).map(({name}) => name).sort();

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// Whether a path is where files of a shape are.
function fits({path: pattern}, path) {
  const names = pattern.split('/'), [, ...inside] = path.split('/');
  return names.length === inside.length && names.every((name, i) => name === '*' ? NAME.test(inside[i]) : name === inside[i]);
}

// The name of the shape in a description that a document has: the first with its path.
export const shapeOf = ({shapes}, path, document) => Object.keys(shapes).find(name => fits(shapes[name], path) &&
  (!shapes[name].when || isObject(document) && Object.hasOwn(document, shapes[name].when)));

// Whether a kind has files at this path, so that a new one may go there.
export const isPlace = ({shapes}, path) => Object.values(shapes).some(shape => fits(shape, path));

// The names in a document that holds several things, such as all plants.
export function entriesOf({holds} = {}, document) {
  const held = holds && document?.[holds];
  return Array.isArray(held) ? held.map(entry => entry?.id).filter(id => typeof id === 'string') : isObject(held) ? Object.keys(held) : [];
}
